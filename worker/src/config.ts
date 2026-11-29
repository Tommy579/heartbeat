/** Configuration du worker (variables d'environnement). */

export interface WorkerConfig {
  databaseUrl: string;
  intervalMs: number;
  batchSize: number;
  probeConcurrency: number;
  probeTimeoutMs: number;
  notifyCooldownSec: number;
  incidentRetentionDays: number;
  purgeIntervalMs: number;
  siteUrl: string;
  telegramBotToken: string | null;
  webhookAllowPrivate: boolean;
  allowPrivateTargets: boolean;
  resendApiKey: string | null;
  notifyFromEmail: string | null;
  once: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

function int(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function bool(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL est requis (connexion Postgres Supabase, mode session).');
  }
  return {
    databaseUrl,
    intervalMs: Math.max(5_000, int(env.WORKER_INTERVAL_MS, 30_000)),
    batchSize: Math.min(500, Math.max(1, int(env.WORKER_BATCH_SIZE, 200))),
    probeConcurrency: Math.min(20, Math.max(1, int(env.WORKER_PROBE_CONCURRENCY, 5))),
    probeTimeoutMs: Math.min(30_000, Math.max(1_000, int(env.PROBE_TIMEOUT_MS, 10_000))),
    notifyCooldownSec: int(env.NOTIFY_COOLDOWN_SEC, 300),
    incidentRetentionDays: int(env.INCIDENT_RETENTION_DAYS, 180),
    purgeIntervalMs: Math.max(3_600_000, int(env.PURGE_INTERVAL_MS, 24 * 3_600_000)),
    siteUrl: (env.PUBLIC_SITE_URL ?? 'http://localhost:4321').replace(/\/$/, ''),
    telegramBotToken: env.TELEGRAM_BOT_TOKEN?.trim() || null,
    webhookAllowPrivate: bool(env.WEBHOOK_ALLOW_PRIVATE, false),
    allowPrivateTargets: bool(env.ALLOW_PRIVATE_TARGETS, false),
    resendApiKey: env.RESEND_API_KEY?.trim() || null,
    notifyFromEmail: env.NOTIFY_FROM_EMAIL?.trim() || null,
    once: bool(env.WORKER_ONCE, false),
    logLevel: (env.LOG_LEVEL as WorkerConfig['logLevel']) ?? 'info',
  };
}
