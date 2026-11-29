/**
 * Dépôt de données du worker — SQL brut, verrous atomiques.
 * Toutes les transitions sont calculées à partir de l'état lu SOUS VERROU
 * (`FOR UPDATE SKIP LOCKED`), cf. CONTRACTS §3.3.
 */
import type { NotificationChannelRow, NotificationPayload, NotificationRow, MonitorRow, ProfileRow, IncidentRow } from '../../shared/types';
import type { ProbeResult } from '../../shared/state-machine';
import { evaluateCronTransition, incidentDurationSec, isFlapping, toMillis } from '../../shared/state-machine';
import { effectivePlan } from '../../shared/plan';
import type { Queryable, Transactor } from './db';
import { iso } from './db';

export interface NotificationTarget {
  channel_id: string | null;
  kind: 'telegram' | 'webhook' | 'email';
}

export interface NotificationJob extends NotificationRow {
  channel_kind: 'telegram' | 'webhook' | null;
  channel_config: NotificationChannelRow['config'] | null;
  channel_enabled: boolean | null;
  email: string;
  notify_email: boolean;
}

export interface ProbeApplyResult {
  applied: boolean;
  skipped?: 'not_found' | 'paused';
  state?: string;
  incidentOpened?: boolean;
  recovered?: boolean;
}

export interface EnqueueResult {
  down: number;
  recovery: number;
  digest: number;
  skipped: number;
}

export interface Repo {
  downgradeExpiredPro(now: Date): Promise<{ users: number; pausedMonitors: string[] }>;
  bootstrapHttpSchedules(now: Date): Promise<number>;
  evaluatePingMonitors(
    now: Date,
    limit: number,
  ): Promise<{ late: number; down: number; openedIncidents: string[] }>;
  claimDueHttpMonitors(now: Date, limit: number): Promise<MonitorRow[]>;
  applyProbeResult(monitorId: string, probe: ProbeResult, now: Date): Promise<ProbeApplyResult>;
  enqueueNotifications(now: Date, limit: number, cooldownSec: number): Promise<EnqueueResult>;
  claimDueNotifications(now: Date, limit: number): Promise<NotificationJob[]>;
  markNotificationSent(id: string, now: Date, attempts: number): Promise<void>;
  markNotificationRetry(id: string, attempts: number, error: string, nextAt: Date): Promise<void>;
  markNotificationFailed(id: string, attempts: number, error: string): Promise<void>;
  markNotificationSkipped(id: string, reason: string): Promise<void>;
  resetStaleSending(now: Date, staleMs: number): Promise<number>;
  purge(now: Date, incidentRetentionDays: number): Promise<Record<string, number>>;
}

interface IncidentNotificationRow extends IncidentRow {
  monitor_name: string;
  monitor_slug: string;
  monitor_state: MonitorRow['state'];
  monitor_kind: MonitorRow['kind'];
  interval_sec: number;
  paused: boolean;
  last_notified_at: Date | string | null;
  email: string;
  plan: 'free' | 'pro';
  subscription_status: string;
  current_period_end: Date | string | null;
  notify_email: boolean;
}

const COOLDOWN_MS_PER_SEC = 1000;

export class PgRepo implements Repo {
  constructor(private readonly db: Transactor) {}

  async downgradeExpiredPro(now: Date): Promise<{ users: number; pausedMonitors: string[] }> {
    return this.db.transaction(async (tx) => {
      const expired = await tx.query<{ id: string }>(
        `update public.users_profiles p
            set plan = 'free',
                subscription_status = 'canceled',
                max_monitors = 3,
                min_interval_sec = 300
          where p.plan = 'pro'
            and p.subscription_status = 'past_due'
            and p.current_period_end is not null
            and p.current_period_end < $1
          returning p.id`,
        [now],
      );
      if (expired.rows.length === 0) return { users: 0, pausedMonitors: [] };

      const userIds = expired.rows.map((row) => row.id);
      const paused = await tx.query<{ id: string }>(
        `with ranked as (
           select m.id,
                  row_number() over (partition by m.user_id order by m.created_at asc, m.id asc) as rn
             from public.monitors m
            where m.user_id = any($1::uuid[])
         )
         update public.monitors m
            set paused = true,
                needs_review = true,
                needs_review_reason = 'plan_downgrade'
           from ranked r
          where m.id = r.id
            and r.rn > 3
            and (m.paused = false or m.needs_review = false)
         returning m.id`,
        [userIds],
      );
      return { users: userIds.length, pausedMonitors: paused.rows.map((row) => row.id) };
    });
  }

  async bootstrapHttpSchedules(now: Date): Promise<number> {
    const result = await this.db.query(
      `update public.monitors
          set next_due_at = $1
        where kind = 'http'
          and state = 'PENDING'
          and next_due_at is null
          and paused = false`,
      [now],
    );
    return result.rowCount ?? 0;
  }

  async evaluatePingMonitors(
    now: Date,
    limit: number,
  ): Promise<{ late: number; down: number; openedIncidents: string[] }> {
    let late = 0;
    let down = 0;
    const openedIncidents: string[] = [];

    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<MonitorRow>(
        `select *
           from public.monitors
          where paused = false
            and state in ('UP', 'LATE')
            and next_due_at is not null
            -- on sélectionne dès la fin de la grâce : la décision LATE vs DOWN
            -- est prise par evaluateCronTransition (cf. journal des divergences)
            and next_due_at + make_interval(secs => grace_sec) <= $1
          order by next_due_at asc
          limit $2
          for update skip locked`,
        [now, limit],
      );

      for (const monitor of rows) {
        const transition = evaluateCronTransition(monitor, now);
        if (transition === 'LATE') {
          await tx.query(
            `update public.monitors
                set state = 'LATE', state_changed_at = $2
              where id = $1`,
            [monitor.id, now],
          );
          late += 1;
        } else if (transition === 'DOWN') {
          const incidentId = await openDownIncident(tx, monitor, now, 'no_ping', {
            transition: 'cron',
            policy: 'grace_plus_late_extra',
          });
          await tx.query(
            `update public.monitors
                set state = 'DOWN',
                    state_changed_at = $2,
                    consecutive_failures = consecutive_failures + 1,
                    open_incident_id = coalesce(open_incident_id, $3)
              where id = $1`,
            [monitor.id, now, incidentId],
          );
          if (incidentId) openedIncidents.push(incidentId);
          down += 1;
        }
      }
    });

    return { late, down, openedIncidents };
  }

  async claimDueHttpMonitors(now: Date, limit: number): Promise<MonitorRow[]> {
    const { rows } = await this.db.query<MonitorRow>(
      `update public.monitors m
          set next_due_at = $1::timestamptz + make_interval(secs => m.interval_sec)
        where m.id in (
          select id
            from public.monitors
           where kind = 'http'
             and paused = false
             and target_url is not null
             and next_due_at is not null
             and next_due_at <= $1
           order by next_due_at asc
           limit $2
           for update skip locked
        )
        returning m.*`,
      [now, limit],
    );
    return rows;
  }

  async applyProbeResult(monitorId: string, probe: ProbeResult, now: Date): Promise<ProbeApplyResult> {
    return this.db.transaction(async (tx) => {
      const found = await tx.query<MonitorRow>(
        `select * from public.monitors where id = $1 for update`,
        [monitorId],
      );
      const monitor = found.rows[0];
      if (!monitor) return { applied: false, skipped: 'not_found' };
      if (monitor.paused) return { applied: false, skipped: 'paused' };

      const ok = probe.ok;
      const incomingState = ok ? 'UP' : 'DOWN';

      await tx.query(
        `insert into public.ping_events
           (monitor_id, received_at, source, status_code, latency_ms, ok, state_after, meta)
         values ($1, $2, 'http_probe', $3, $4, $5, $6, $7::jsonb)`,
        [
          monitor.id,
          now,
          probe.statusCode,
          probe.latencyMs,
          ok,
          incomingState,
          JSON.stringify({
            reason: probe.reason ?? null,
            expected_status: monitor.expected_status,
            http_method: monitor.http_method,
          }),
        ],
      );

      await tx.query(
        `update public.monitors
            set last_status_code = $2,
                last_latency_ms = $3,
                next_due_at = $4::timestamptz + make_interval(secs => interval_sec)
          where id = $1`,
        [monitor.id, probe.statusCode, probe.latencyMs, now],
      );

      if (ok) {
        const updated = await tx.query<{ state: string }>(
          `update public.monitors
              set state = 'UP',
                  state_changed_at = case when state <> 'UP' then $2 else state_changed_at end,
                  last_ping_at = $2,
                  consecutive_failures = 0
            where id = $1
            returning state`,
          [monitor.id, now],
        );

        let recovered = false;
        if (monitor.open_incident_id) {
          const resolved = await tx.query<{ id: string }>(
            `update public.incidents
                set resolved_at = $2
              where id = $1 and resolved_at is null
              returning id`,
            [monitor.open_incident_id, now],
          );
          await tx.query(`update public.monitors set open_incident_id = null where id = $1`, [monitor.id]);
          recovered = resolved.rows.length > 0;
        }
        return { applied: true, state: updated.rows[0]?.state ?? 'UP', recovered };
      }

      const updated = await tx.query<{ state: string; consecutive_failures: number }>(
        `update public.monitors
            set state = 'DOWN',
                state_changed_at = case when state <> 'DOWN' then $2 else state_changed_at end,
                consecutive_failures = consecutive_failures + 1
          where id = $1
          returning state, consecutive_failures`,
        [monitor.id, now],
      );

      let incidentOpened = false;
      if (!monitor.open_incident_id) {
        const incidentId = await openDownIncident(
          tx,
          monitor,
          now,
          probe.reason ?? (probe.statusCode ? `bad_status:${probe.statusCode}` : 'probe_failed'),
          { status_code: probe.statusCode, latency_ms: probe.latencyMs },
        );
        if (incidentId) {
          await tx.query(`update public.monitors set open_incident_id = $2 where id = $1`, [
            monitor.id,
            incidentId,
          ]);
          incidentOpened = monitor.state !== 'DOWN';
        }
      }

      return {
        applied: true,
        state: updated.rows[0]?.state ?? 'DOWN',
        incidentOpened,
      };
    });
  }

  async enqueueNotifications(now: Date, limit: number, cooldownSec: number): Promise<EnqueueResult> {
    const result: EnqueueResult = { down: 0, recovery: 0, digest: 0, skipped: 0 };
    const cooldownMs = Math.max(0, cooldownSec) * COOLDOWN_MS_PER_SEC;

    await this.db.transaction(async (tx) => {
      const opened = await tx.query<IncidentNotificationRow>(
        `select i.id, i.monitor_id, i.user_id, i.kind, i.started_at, i.resolved_at, i.duration_sec,
                i.cause, i.details, i.notified_at, i.recovery_notified_at, i.created_at,
                m.name as monitor_name, m.slug as monitor_slug, m.state as monitor_state,
                m.kind as monitor_kind, m.interval_sec, m.paused, m.last_notified_at,
                p.email, p.plan, p.subscription_status, p.current_period_end, p.notify_email
           from public.incidents i
           join public.monitors m on m.id = i.monitor_id
           join public.users_profiles p on p.id = i.user_id
          where i.kind = 'down'
            and i.resolved_at is null
            and i.notified_at is null
            and m.paused = false
          order by i.started_at asc
          limit $1
          for update of i skip locked`,
        [limit],
      );

      for (const incident of opened.rows) {
        if (isWithinCooldown(incident.last_notified_at, now, cooldownMs)) {
          result.skipped += 1;
          continue;
        }
        const profile = profileOf(incident);
        const targets = await loadTargets(tx, profile, now);
        if (targets.length === 0) {
          await tx.query(`update public.incidents set notified_at = $2 where id = $1 and notified_at is null`, [
            incident.id,
            now,
          ]);
          result.skipped += 1;
          continue;
        }
        const payload = buildIncidentPayload(incident, now);
        for (const target of targets) {
          await insertNotification(tx, incident, target, 'down', payload, now);
        }
        await tx.query(`update public.incidents set notified_at = $2 where id = $1 and notified_at is null`, [
          incident.id,
          now,
        ]);
        await tx.query(`update public.monitors set last_notified_at = $2 where id = $1`, [
          incident.monitor_id,
          now,
        ]);
        result.down += 1;
      }

      const resolved = await tx.query<IncidentNotificationRow>(
        `select i.id, i.monitor_id, i.user_id, i.kind, i.started_at, i.resolved_at, i.duration_sec,
                i.cause, i.details, i.notified_at, i.recovery_notified_at, i.created_at,
                m.name as monitor_name, m.slug as monitor_slug, m.state as monitor_state,
                m.kind as monitor_kind, m.interval_sec, m.paused, m.last_notified_at,
                p.email, p.plan, p.subscription_status, p.current_period_end, p.notify_email
           from public.incidents i
           join public.monitors m on m.id = i.monitor_id
           join public.users_profiles p on p.id = i.user_id
          where i.kind = 'down'
            and i.resolved_at is not null
            and i.recovery_notified_at is null
            and i.notified_at is not null
            and m.paused = false
          order by i.resolved_at asc
          limit $1
          for update of i skip locked`,
        [limit],
      );

      for (const incident of resolved.rows) {
        if (isWithinCooldown(incident.last_notified_at, now, cooldownMs)) {
          result.skipped += 1;
          continue;
        }
        const profile = profileOf(incident);
        const targets = await loadTargets(tx, profile, now);
        if (targets.length === 0) {
          await tx.query(
            `update public.incidents set recovery_notified_at = $2 where id = $1 and recovery_notified_at is null`,
            [incident.id, now],
          );
          result.skipped += 1;
          continue;
        }

        const count = await tx.query<{ n: number }>(
          `select count(*)::int as n
             from public.incidents
            where monitor_id = $1
              and kind = 'down'
              and started_at > $2::timestamptz - interval '24 hours'`,
          [incident.monitor_id, now],
        );
        const incidents24h = count.rows[0]?.n ?? 0;
        const flap = isFlapping(incidents24h);
        const payload = buildIncidentPayload(incident, now, flap ? incidents24h : undefined);

        if (flap) {
          const existing = await tx.query<{ exists: boolean }>(
            `select exists(
               select 1 from public.notifications
                where monitor_id = $1
                  and kind = 'digest'
                  and created_at > $2::timestamptz - interval '1 hour'
            ) as exists`,
            [incident.monitor_id, now],
          );
          if (!existing.rows[0]?.exists) {
            for (const target of targets) {
              await insertNotification(tx, incident, target, 'digest', payload, now);
            }
            result.digest += 1;
          } else {
            result.skipped += 1;
          }
        } else {
          for (const target of targets) {
            await insertNotification(tx, incident, target, 'recovery', payload, now);
          }
          result.recovery += 1;
        }

        await tx.query(
          `update public.incidents set recovery_notified_at = $2 where id = $1 and recovery_notified_at is null`,
          [incident.id, now],
        );
        await tx.query(`update public.monitors set last_notified_at = $2 where id = $1`, [
          incident.monitor_id,
          now,
        ]);
      }
    });

    return result;
  }

  async claimDueNotifications(now: Date, limit: number): Promise<NotificationJob[]> {
    return this.db.transaction(async (tx) => {
      const claimed = await tx.query<{ id: string }>(
        `update public.notifications
            set status = 'sending', claimed_at = $1
          where id in (
            select id
              from public.notifications
             where status = 'pending'
               and next_attempt_at <= $1
             order by next_attempt_at asc
             limit $2
             for update skip locked
          )
          returning id`,
        [now, limit],
      );
      const ids = claimed.rows.map((row) => row.id);
      if (ids.length === 0) return [];

      const jobs = await tx.query<NotificationJob>(
        `select n.*, c.kind as channel_kind, c.config as channel_config,
                c.enabled as channel_enabled, p.email, p.notify_email
           from public.notifications n
           join public.users_profiles p on p.id = n.user_id
           left join public.notification_channels c on c.id = n.channel_id
          where n.id = any($1::uuid[])`,
        [ids],
      );
      return jobs.rows;
    });
  }

  async markNotificationSent(id: string, now: Date, attempts: number): Promise<void> {
    await this.db.query(
      `update public.notifications
          set status = 'sent', sent_at = $2, claimed_at = null, attempts = $3, last_error = null
        where id = $1`,
      [id, now, attempts],
    );
  }

  async markNotificationRetry(id: string, attempts: number, error: string, nextAt: Date): Promise<void> {
    await this.db.query(
      `update public.notifications
          set status = 'pending', attempts = $2, last_error = left($3, 1000),
              next_attempt_at = $4, claimed_at = null
        where id = $1`,
      [id, attempts, error, nextAt],
    );
  }

  async markNotificationFailed(id: string, attempts: number, error: string): Promise<void> {
    await this.db.query(
      `update public.notifications
          set status = 'failed', attempts = $2, last_error = left($3, 1000), claimed_at = null
        where id = $1`,
      [id, attempts, error],
    );
  }

  async markNotificationSkipped(id: string, reason: string): Promise<void> {
    await this.db.query(
      `update public.notifications
          set status = 'skipped', last_error = left($2, 1000), claimed_at = null
        where id = $1`,
      [id, reason],
    );
  }

  async resetStaleSending(now: Date, staleMs: number): Promise<number> {
    const before = new Date(now.getTime() - staleMs);
    const result = await this.db.query(
      `update public.notifications
          set status = 'pending', claimed_at = null
        where status = 'sending'
          and claimed_at is not null
          and claimed_at < $1`,
      [before],
    );
    return result.rowCount ?? 0;
  }

  async purge(_now: Date, incidentRetentionDays: number): Promise<Record<string, number>> {
    const result = await this.db.query<{ result: Record<string, number> }>(
      `select public.purge_old_data($1) as result`,
      [incidentRetentionDays],
    );
    return result.rows[0]?.result ?? {};
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function openDownIncident(
  tx: Queryable,
  monitor: MonitorRow,
  now: Date,
  cause: string,
  details: Record<string, unknown>,
): Promise<string | null> {
  const inserted = await tx.query<{ id: string }>(
    `insert into public.incidents (monitor_id, user_id, kind, started_at, cause, details)
     values ($1, $2, 'down', $3, $4, $5::jsonb)
     on conflict do nothing
     returning id`,
    [monitor.id, monitor.user_id, now, cause, JSON.stringify(details)],
  );
  const direct = inserted.rows[0]?.id;
  if (direct) return direct;

  const existing = await tx.query<{ id: string }>(
    `select id
       from public.incidents
      where monitor_id = $1 and resolved_at is null and kind = 'down'
      limit 1`,
    [monitor.id],
  );
  return existing.rows[0]?.id ?? null;
}

function profileOf(row: IncidentNotificationRow): ProfileRow {
  return {
    id: row.user_id,
    email: row.email,
    display_name: null,
    plan: row.plan,
    max_monitors: 0,
    min_interval_sec: 0,
    stripe_customer_id: null,
    stripe_subscription_id: null,
    subscription_status: row.subscription_status,
    current_period_end: row.current_period_end,
    timezone: 'UTC',
    notify_email: row.notify_email,
    created_at: row.created_at,
    updated_at: row.created_at,
  };
}

async function loadTargets(
  tx: Queryable,
  profile: ProfileRow,
  now: Date,
): Promise<NotificationTarget[]> {
  const targets: NotificationTarget[] = [];
  if (profile.notify_email) targets.push({ channel_id: null, kind: 'email' });

  const channels = await tx.query<NotificationChannelRow>(
    `select * from public.notification_channels
      where user_id = $1 and enabled = true
      order by created_at asc`,
    [profile.id],
  );
  const plan = effectivePlan(profile, now);
  for (const channel of channels.rows) {
    if (channel.kind === 'webhook' && plan !== 'pro') continue;
    targets.push({ channel_id: channel.id, kind: channel.kind });
  }
  return targets;
}

function buildIncidentPayload(
  incident: IncidentNotificationRow,
  now: Date,
  flappingCount?: number,
): NotificationPayload {
  return {
    monitor: {
      id: incident.monitor_id,
      name: incident.monitor_name,
      slug: incident.monitor_slug,
      state: incident.monitor_state,
      kind: incident.monitor_kind,
      interval_sec: incident.interval_sec,
    },
    incident: {
      id: incident.id,
      started_at: iso(incident.started_at) ?? now.toISOString(),
      resolved_at: iso(incident.resolved_at),
      duration_sec: incident.duration_sec ?? incidentDurationSec(incident.started_at, incident.resolved_at),
      cause: incident.cause,
    },
    ...(flappingCount !== undefined
      ? { digest: true, incidents_24h: flappingCount }
      : {}),
    at: now.toISOString(),
  };
}

async function insertNotification(
  tx: Queryable,
  incident: IncidentNotificationRow,
  target: NotificationTarget,
  kind: 'down' | 'recovery' | 'digest',
  payload: NotificationPayload,
  now: Date,
): Promise<void> {
  await tx.query(
    `insert into public.notifications
       (user_id, monitor_id, incident_id, channel_id, kind, payload, status, next_attempt_at)
     values ($1, $2, $3, $4, $5, $6::jsonb, 'pending', $7)
     on conflict do nothing`,
    [
      incident.user_id,
      incident.monitor_id,
      incident.id,
      target.channel_id,
      kind,
      JSON.stringify(payload),
      now,
    ],
  );
}

function isWithinCooldown(
  lastNotifiedAt: Date | string | null,
  now: Date,
  cooldownMs: number,
): boolean {
  const last = toMillis(lastNotifiedAt);
  if (last === null) return false;
  return now.getTime() - last < cooldownMs;
}
