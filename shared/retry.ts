/** Backoff exponentiel plafonné, avec jitter — utilisé par l'outbox de notifications. */

export const MAX_NOTIFICATION_ATTEMPTS = 5;
export const BASE_BACKOFF_MS = 30_000;
export const MAX_BACKOFF_MS = 3_600_000;

/**
 * Délai avant la prochaine tentative : `min(1h, 30s * 2^attempts)` + jitter (0-30 %).
 * `random` est injectable pour les tests.
 */
export function backoffDelayMs(attempts: number, random: () => number = Math.random): number {
  const safeAttempts = Math.max(0, Math.floor(attempts));
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** safeAttempts);
  const jitter = base * 0.3 * clamp01(random());
  return Math.round(base + jitter);
}

export function shouldRetry(attempts: number): boolean {
  return attempts < MAX_NOTIFICATION_ATTEMPTS;
}

/** Prochain instant de tentative à partir de `now` (Date), en Date. */
export function nextAttemptAt(
  attempts: number,
  now: Date = new Date(),
  random: () => number = Math.random,
): Date {
  return new Date(now.getTime() + backoffDelayMs(attempts, random));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
