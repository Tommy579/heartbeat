/** Moteur du worker : un tick = un cycle complet, chaque étape isolée. */
import { shouldRetry, nextAttemptAt } from '../../shared/retry';
import type { MonitorRow } from '../../shared/types';
import type { ProbeResult } from '../../shared/state-machine';
import { probeHttp, type ProbeOptions } from './probe';
import type { ConnectorRegistry } from './connectors';
import type { WorkerConfig } from './config';
import type { Logger } from './logger';
import type { NotificationJob, ProbeApplyResult, Repo } from './repo';

export interface EngineDeps {
  repo: Repo;
  config: WorkerConfig;
  logger: Logger;
  connectors: ConnectorRegistry;
  now?: () => Date;
  probe?: (monitor: MonitorRow) => Promise<ProbeResult>;
  random?: () => number;
  probeOptions?: ProbeOptions;
}

export interface TickSummary {
  startedAt: string;
  durationMs: number;
  late: number;
  down: number;
  probes: number;
  probeFailures: number;
  notificationsEnqueued: number;
  notificationsSent: number;
  notificationsFailed: number;
  notificationsSkipped: number;
  errors: number;
}

const STALE_SENDING_MS = 10 * 60_000;
const NOTIFICATION_BATCH = 100;
/** Borne le `retry_after` fourni par un fournisseur (Telegram, etc.). */
const MAX_RETRY_AFTER_SEC = 3_600;

function clampRetryAfterSec(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(MAX_RETRY_AFTER_SEC, Math.max(1, Math.ceil(value)));
}

export class Engine {
  private lastPurgeAt = 0;
  private readonly now: () => Date;
  private readonly random: () => number;

  constructor(private readonly deps: EngineDeps) {
    this.now = deps.now ?? (() => new Date());
    this.random = deps.random ?? Math.random;
  }

  async runTick(): Promise<TickSummary> {
    const startedAt = new Date();
    const summary: TickSummary = {
      startedAt: startedAt.toISOString(),
      durationMs: 0,
      late: 0,
      down: 0,
      probes: 0,
      probeFailures: 0,
      notificationsEnqueued: 0,
      notificationsSent: 0,
      notificationsFailed: 0,
      notificationsSkipped: 0,
      errors: 0,
    };

    const now = this.now();

    await this.step('reset_stale_sending', summary, async () => {
      const reset = await this.deps.repo.resetStaleSending(now, STALE_SENDING_MS);
      if (reset > 0) this.deps.logger.warn('notifications bloquées libérées', { count: reset });
    });

    await this.step('downgrade_past_due', summary, async () => {
      const result = await this.deps.repo.downgradeExpiredPro(now);
      if (result.users > 0) {
        this.deps.logger.info('rétrogradation past_due -> free', {
          users: result.users,
          paused_monitors: result.pausedMonitors.length,
        });
      }
    });

    await this.step('bootstrap_http', summary, async () => {
      const count = await this.deps.repo.bootstrapHttpSchedules(now);
      if (count > 0) this.deps.logger.info('probes HTTP initialisés', { count });
    });

    await this.step('evaluate_ping_monitors', summary, async () => {
      const result = await this.deps.repo.evaluatePingMonitors(now, this.deps.config.batchSize);
      summary.late += result.late;
      summary.down += result.down;
      if (result.late || result.down) {
        this.deps.logger.info('transitions cron', {
          late: result.late,
          down: result.down,
          incidents: result.openedIncidents.length,
        });
      }
    });

    await this.step('probe_http_monitors', summary, async () => {
      const monitors = await this.deps.repo.claimDueHttpMonitors(now, this.deps.config.batchSize);
      if (monitors.length === 0) return;
      summary.probes = monitors.length;

      const results = await mapLimit(monitors, this.deps.config.probeConcurrency, async (monitor) => {
        let probe: ProbeResult;
        try {
          probe = await this.runProbe(monitor);
        } catch (error) {
          probe = {
            ok: false,
            statusCode: null,
            latencyMs: null,
            reason: error instanceof Error ? error.message : 'probe_error',
          };
        }
        if (!probe.ok) summary.probeFailures += 1;
        // Une erreur d'écriture sur un monitor ne doit pas annuler le lot :
        // `next_due_at` a déjà été avancé, les autres probes seraient perdues.
        try {
          const applied = await this.deps.repo.applyProbeResult(monitor.id, probe, this.now());
          if (applied.applied) {
            this.deps.logger.debug('probe appliqué', {
              monitor_id: monitor.id,
              state: applied.state,
              ok: probe.ok,
              status_code: probe.statusCode,
              latency_ms: probe.latencyMs,
            });
          }
          return applied;
        } catch (error) {
          summary.errors += 1;
          this.deps.logger.error('application du probe en échec', {
            monitor_id: monitor.id,
            error: error instanceof Error ? error.message : String(error),
          });
          return { applied: false } as ProbeApplyResult;
        }
      });
      summary.probes = results.length;
    });

    await this.step('enqueue_notifications', summary, async () => {
      const result = await this.deps.repo.enqueueNotifications(
        now,
        NOTIFICATION_BATCH,
        this.deps.config.notifyCooldownSec,
      );
      summary.notificationsEnqueued = result.down + result.recovery + result.digest;
      if (result.down || result.recovery || result.digest) {
        this.deps.logger.info('notifications mises en file', { ...result });
      }
    });

    await this.step('dispatch_notifications', summary, async () => {
      const jobs = await this.deps.repo.claimDueNotifications(now, NOTIFICATION_BATCH);
      if (jobs.length === 0) return;
      await mapLimit(jobs, 5, async (job) => {
        await this.deliver(job, now, summary);
      });
    });

    await this.step('purge', summary, async () => {
      if (now.getTime() - this.lastPurgeAt < this.deps.config.purgeIntervalMs) return;
      const purged = await this.deps.repo.purge(now, this.deps.config.incidentRetentionDays);
      this.lastPurgeAt = now.getTime();
      this.deps.logger.info('purge quotidienne', purged);
    });

    summary.durationMs = this.now().getTime() - startedAt.getTime();
    this.deps.logger.info('tick terminé', {
      duration_ms: summary.durationMs,
      late: summary.late,
      down: summary.down,
      probes: summary.probes,
      notifications_sent: summary.notificationsSent,
      errors: summary.errors,
    });
    return summary;
  }

  private async runProbe(monitor: MonitorRow): Promise<ProbeResult> {
    if (this.deps.probe) return this.deps.probe(monitor);
    return probeHttp(monitor, {
      timeoutMs: this.deps.config.probeTimeoutMs,
      allowPrivateTargets: this.deps.config.allowPrivateTargets,
      // Épingle la résolution DNS sur les adresses validées (anti rebinding).
      pinDns: true,
      ...this.deps.probeOptions,
    });
  }

  private async deliver(job: NotificationJob, now: Date, summary: TickSummary): Promise<void> {
    const attempts = job.attempts + 1;
    let result;
    try {
      result = await this.deps.connectors.deliver(job, now);
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }

    if (result.ok) {
      await this.deps.repo.markNotificationSent(job.id, this.now(), attempts);
      summary.notificationsSent += 1;
      return;
    }

    if (result.skipped) {
      await this.deps.repo.markNotificationSkipped(job.id, result.error ?? 'ignoré');
      summary.notificationsSkipped += 1;
      this.deps.logger.warn('notification ignorée', { id: job.id, reason: result.error });
      return;
    }

    const error = result.error ?? 'erreur inconnue';
    if (!shouldRetry(attempts)) {
      await this.deps.repo.markNotificationFailed(job.id, attempts, error);
      summary.notificationsFailed += 1;
      this.deps.logger.error('notification abandonnée après retries', {
        id: job.id,
        attempts,
        error,
      });
      return;
    }

    const nextAt = result.retryAfterSec
      ? new Date(now.getTime() + clampRetryAfterSec(result.retryAfterSec) * 1000)
      : nextAttemptAt(attempts, now, this.random);
    await this.deps.repo.markNotificationRetry(job.id, attempts, error, nextAt);
    this.deps.logger.warn('notification reportée (backoff)', {
      id: job.id,
      attempts,
      error,
      next_attempt_at: nextAt.toISOString(),
    });
  }

  private async step(
    name: string,
    summary: TickSummary,
    fn: () => Promise<void>,
  ): Promise<void> {
    try {
      await fn();
    } catch (error) {
      summary.errors += 1;
      this.deps.logger.error(`étape ${name} en échec`, {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  const workers = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const current = index;
        index += 1;
        if (current >= items.length) return;
        const item = items[current];
        if (item !== undefined) results[current] = await fn(item);
      }
    }),
  );
  return results;
}
