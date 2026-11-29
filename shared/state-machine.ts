/**
 * Machine à états des monitors — fonctions pures, partagées worker / tests.
 * Cf. CONTRACTS.md §3.
 */

export type MonitorState = 'PENDING' | 'UP' | 'LATE' | 'DOWN';

export interface MonitorTiming {
  id: string;
  state: MonitorState;
  kind: 'ping' | 'http';
  interval_sec: number;
  grace_sec: number;
  next_due_at: Date | string | null;
  paused: boolean;
}

export const LATE_EXTRA_MIN_SEC = 60;

/** LATE_EXTRA_SEC = max(60, grace_sec). */
export function lateExtraSec(graceSec: number): number {
  return Math.max(LATE_EXTRA_MIN_SEC, graceSec);
}

export function toMillis(value: Date | string | null): number | null {
  if (value === null) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** Échéance `next_due_at + grace_sec` (fin de la fenêtre "à l'heure"). */
export function graceDeadline(m: MonitorTiming): number | null {
  const due = toMillis(m.next_due_at);
  if (due === null) return null;
  return due + Math.max(0, m.grace_sec) * 1000;
}

/** Échéance `next_due_at + grace_sec + LATE_EXTRA_SEC` (bascule DOWN). */
export function downDeadline(m: MonitorTiming): number | null {
  const grace = graceDeadline(m);
  if (grace === null) return null;
  return grace + lateExtraSec(m.grace_sec) * 1000;
}

export type CronTransition = 'LATE' | 'DOWN';

/**
 * Décision du tick cron pour un monitor verrouillé (§3.3).
 * Retourne null si aucune transition n'est due.
 *
 * - PENDING / paused / next_due_at null : jamais d'évaluation (T9, T8).
 * - `now >= downDeadline` : DOWN (T3 depuis LATE, T4 depuis UP si le tick a sauté LATE).
 * - `now >= graceDeadline` : LATE depuis UP (T2), rien depuis LATE.
 */
export function evaluateCronTransition(
  m: MonitorTiming,
  now: Date = new Date(),
): CronTransition | null {
  if (m.paused || m.state === 'PENDING' || m.state === 'DOWN') return null;
  if (m.next_due_at === null) return null;
  const nowMs = now.getTime();
  const downAt = downDeadline(m);
  if (downAt === null) return null;
  if (nowMs >= downAt) return 'DOWN';
  const graceAt = graceDeadline(m);
  if (graceAt === null) return null;
  if (nowMs >= graceAt) return m.state === 'UP' ? 'LATE' : null;
  return null;
}

export type ProbeOutcome = 'UP' | 'DOWN';

/** Résultat d'un probe HTTP : succès si le code == expected_status. */
export interface ProbeResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  reason?: string | null;
}

/** Transition induite par un probe HTTP (§3.4) : succès => UP, échec => DOWN. */
export function probeOutcome(probe: Pick<ProbeResult, 'ok'>): ProbeOutcome {
  return probe.ok ? 'UP' : 'DOWN';
}

/** Transition induite par un ping entrant (§2.8) : ok => UP, fail => DOWN. */
export function pingOutcome(status: 'ok' | 'fail' | 'start'): ProbeOutcome | null {
  if (status === 'start') return null;
  return status === 'ok' ? 'UP' : 'DOWN';
}

/** Cause enregistrée dans l'incident pour un échec de probe. */
export function probeCause(probe: ProbeResult, expectedStatus: number): string {
  if (probe.reason) return probe.reason;
  if (probe.statusCode === null) return 'timeout';
  return `bad_status:${probe.statusCode}`;
}

/** Durée d'un incident, bornée à >= 0 (la colonne générée fait de même côté SQL). */
export function incidentDurationSec(
  startedAt: Date | string,
  resolvedAt: Date | string | null,
): number | null {
  if (!resolvedAt) return null;
  const start = toMillis(startedAt);
  const end = toMillis(resolvedAt);
  if (start === null || end === null) return null;
  return Math.max(0, Math.floor((end - start) / 1000));
}

/** Anti-flapping : plus de 5 incidents `down` ouverts en 24 h (§3.5.6). */
export const FLAPPING_THRESHOLD_24H = 5;

export function isFlapping(incidentsLast24h: number): boolean {
  return incidentsLast24h > FLAPPING_THRESHOLD_24H;
}
