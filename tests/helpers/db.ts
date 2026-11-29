/**
 * Harnais de test : PostgreSQL réel (WASM via PGlite), migrations Supabase
 * appliquées, rôles Supabase simulés. Aucun mock de la base.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Queryable, Transactor } from '../../worker/src/db';
import { PgRepo } from '../../worker/src/repo';
import type { MonitorRow, NotificationChannelRow, ProfileRow } from '../../shared/types';
import type { WorkerConfig } from '../../worker/src/config';
import { silentLogger, type Logger } from '../../worker/src/logger';
import type { ConnectorRegistry, DeliveryResult } from '../../worker/src/connectors';
import type { NotificationJob } from '../../worker/src/repo';
import type { ProbeResult } from '../../shared/state-machine';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export interface TestDb {
  pglite: PGlite;
  db: Transactor;
  repo: PgRepo;
  close: () => Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const pglite = new PGlite();
  await pglite.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  `);

  for (const file of ['001_initial_schema.sql', '002_notifications_billing.sql']) {
    const sql = await readFile(path.join(ROOT, 'supabase/migrations', file), 'utf8');
    await pglite.exec(sql);
  }

  const db: Transactor = {
    query: async <R>(sql: string, params: unknown[] = []) => {
      const result = await pglite.query(sql, params);
      return { rows: result.rows as R[], rowCount: result.affectedRows ?? result.rows.length };
    },
    transaction: async <T>(fn: (tx: Queryable) => Promise<T>): Promise<T> => {
      await pglite.exec('begin');
      try {
        const out = await fn(db);
        await pglite.exec('commit');
        return out;
      } catch (error) {
        await pglite.exec('rollback');
        throw error;
      }
    },
  };

  return {
    pglite,
    db,
    repo: new PgRepo(db),
    close: async () => {
      await pglite.close();
    },
  };
}

let sequence = 0;

export function uniqueSlug(prefix = 'monitor'): string {
  sequence += 1;
  return `${prefix}-${sequence}-test`;
}

export interface CreateUserOptions {
  email?: string;
  plan?: 'free' | 'pro';
  status?: string;
  currentPeriodEnd?: Date | null;
  notifyEmail?: boolean;
}

export async function createUser(db: Queryable, options: CreateUserOptions = {}): Promise<string> {
  const id = randomUUID();
  const email = options.email ?? `user-${id.slice(0, 8)}@example.com`;
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
  await db.query(
    `update public.users_profiles
        set plan = $2,
            subscription_status = $3,
            max_monitors = $4,
            min_interval_sec = $5,
            current_period_end = $6,
            notify_email = $7
      where id = $1`,
    [
      id,
      options.plan ?? 'free',
      options.status ?? 'inactive',
      options.plan === 'pro' ? 50 : 3,
      options.plan === 'pro' ? 30 : 300,
      options.currentPeriodEnd ?? null,
      options.notifyEmail ?? true,
    ],
  );
  return id;
}

export async function getProfile(db: Queryable, userId: string): Promise<ProfileRow> {
  const { rows } = await db.query<ProfileRow>('select * from public.users_profiles where id = $1', [userId]);
  const row = rows[0];
  if (!row) throw new Error('profil introuvable');
  return row;
}

export interface CreateMonitorOptions {
  name?: string;
  slug?: string;
  kind?: 'ping' | 'http';
  intervalSec?: number;
  graceSec?: number;
  state?: 'PENDING' | 'UP' | 'LATE' | 'DOWN';
  nextDueAt?: Date | null;
  lastPingAt?: Date | null;
  targetUrl?: string;
  expectedStatus?: number;
  httpMethod?: 'GET' | 'HEAD' | 'POST';
  paused?: boolean;
  pingToken?: string;
}

export async function createMonitor(
  db: Queryable,
  userId: string,
  options: CreateMonitorOptions = {},
): Promise<MonitorRow> {
  const kind = options.kind ?? 'ping';
  const token = kind === 'ping' ? (options.pingToken ?? `tk_${randomUUID().replace(/-/g, '')}`) : null;
  const { rows } = await db.query<MonitorRow>(
    `insert into public.monitors
       (user_id, name, slug, kind, ping_token, target_url, expected_status, http_method,
        interval_sec, grace_sec, state, next_due_at, last_ping_at, paused)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     returning *`,
    [
      userId,
      options.name ?? 'Monitor test',
      options.slug ?? uniqueSlug(),
      kind,
      token,
      kind === 'http' ? (options.targetUrl ?? 'https://example.com/health') : null,
      options.expectedStatus ?? 200,
      options.httpMethod ?? 'GET',
      options.intervalSec ?? 300,
      options.graceSec ?? 60,
      options.state ?? 'PENDING',
      options.nextDueAt ?? null,
      options.lastPingAt ?? null,
      options.paused ?? false,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('monitor non créé');
  return row;
}

export async function getMonitor(db: Queryable, monitorId: string): Promise<MonitorRow> {
  const { rows } = await db.query<MonitorRow>('select * from public.monitors where id = $1', [monitorId]);
  const row = rows[0];
  if (!row) throw new Error('monitor introuvable');
  return row;
}

export async function setMonitor(db: Queryable, monitorId: string, patch: Record<string, unknown>): Promise<void> {
  const entries = Object.entries(patch);
  const sets = entries.map(([key], index) => `${key} = $${index + 2}`).join(', ');
  await db.query(`update public.monitors set ${sets} where id = $1`, [monitorId, ...entries.map(([, v]) => v)]);
}

export async function createChannel(
  db: Queryable,
  userId: string,
  kind: 'telegram' | 'webhook',
  config: Record<string, unknown>,
): Promise<NotificationChannelRow> {
  const { rows } = await db.query<NotificationChannelRow>(
    `insert into public.notification_channels (user_id, kind, label, config)
     values ($1,$2,$3,$4::jsonb) returning *`,
    [userId, kind, kind, JSON.stringify(config)],
  );
  const row = rows[0];
  if (!row) throw new Error('canal non créé');
  return row;
}

export async function resetData(db: Queryable): Promise<void> {
  await db.query(
    `truncate public.notifications, public.incidents, public.ping_events, public.monitors,
              public.notification_channels, public.users_profiles, public.billing_events cascade`,
  );
}

export async function countRows(db: Queryable, sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await db.query<{ n: number }>(sql, params);
  return rows[0]?.n ?? 0;
}

export class RecordingConnectors implements ConnectorRegistry {
  readonly jobs: NotificationJob[] = [];

  constructor(private readonly outcome: DeliveryResult = { ok: true }) {}

  async deliver(job: NotificationJob): Promise<DeliveryResult> {
    this.jobs.push(job);
    return this.outcome;
  }
}

export function testConfig(overrides: Partial<WorkerConfig> = {}): WorkerConfig {
  return {
    databaseUrl: 'postgres://test',
    intervalMs: 30_000,
    batchSize: 100,
    probeConcurrency: 2,
    probeTimeoutMs: 5_000,
    notifyCooldownSec: 300,
    incidentRetentionDays: 180,
    purgeIntervalMs: 24 * 3_600_000,
    siteUrl: 'https://hb.test',
    telegramBotToken: null,
    webhookAllowPrivate: false,
    allowPrivateTargets: false,
    resendApiKey: null,
    notifyFromEmail: null,
    once: false,
    logLevel: 'error',
    ...overrides,
  };
}

export const logger: Logger = silentLogger;

export function fixedProbe(result: ProbeResult): (monitor: MonitorRow) => Promise<ProbeResult> {
  return async () => result;
}
