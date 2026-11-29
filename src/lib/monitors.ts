/** Service monitors : quotas, CRUD, stats — utilisé par les routes API et les pages. */
import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../../shared/errors';
import type { CreateMonitorInput, UpdateMonitorInput } from '../../shared/validation';
import { slugify } from '../../shared/validation';
import type { MonitorRow, ProfileRow } from '../../shared/types';
import type { ServerEnv } from './env';
import { toIso, toMonitorDto, type MonitorDto, type MonitorStats } from './types';

type DbError = { message?: string; details?: string; hint?: string; code?: string } | null;

export interface ListMonitorsOptions {
  state?: string;
  paused?: boolean;
  limit: number;
  cursor?: string;
}

export interface ListMonitorsResult {
  data: MonitorDto[];
  next_cursor: string | null;
}

export function isSlugConflict(error: DbError): boolean {
  if (!error) return false;
  if (error.code !== '23505') return false;
  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  return /slug/i.test(text) || text.includes('user_id_slug');
}

function isCheckViolation(error: DbError): boolean {
  return error?.code === '23514' || error?.code === '22P02' || error?.code === '22003';
}

/** Traduit une erreur Postgres/Supabase en ApiError (jamais de fuite de détail interne). */
export function dbErrorToApi(error: DbError): ApiError {
  const message = error?.message ?? '';
  const details = error?.details ?? '';

  if (message.includes('QUOTA_MONITORS_EXCEEDED')) {
    const plan = /plan=([a-z]+)/.exec(details)?.[1] ?? 'free';
    const max = Number(/max=(\d+)/.exec(details)?.[1] ?? (plan === 'pro' ? 50 : 3));
    return new ApiError(
      'QUOTA_MONITORS_EXCEEDED',
      `Plan ${plan} limité à ${max} monitors.`,
      { plan, max },
      403,
    );
  }
  if (message.includes('QUOTA_INTERVAL_TOO_LOW')) {
    const plan = /plan=([a-z]+)/.exec(details)?.[1] ?? 'free';
    const min = Number(/min_interval_sec=(\d+)/.exec(details)?.[1] ?? (plan === 'pro' ? 30 : 300));
    return new ApiError(
      'QUOTA_INTERVAL_TOO_LOW',
      `Plan ${plan} : intervalle minimum ${min} s.`,
      { plan, min_interval_sec: min },
      422,
    );
  }
  if (message.includes('PROFILE_NOT_FOUND')) {
    return new ApiError('NOT_FOUND', 'Profil utilisateur introuvable.');
  }
  if (isSlugConflict(error)) {
    return new ApiError('SLUG_CONFLICT', 'Ce slug est déjà utilisé.');
  }
  if (isCheckViolation(error)) {
    return new ApiError('VALIDATION_ERROR', 'Valeurs hors contraintes.', {
      database: error?.message ?? 'check_violation',
    });
  }
  console.error(JSON.stringify({ level: 'error', msg: 'db_error', error, }));
  return new ApiError('INTERNAL_ERROR');
}

export async function assertQuota(
  admin: SupabaseClient,
  userId: string,
  monitorId: string | null,
  intervalSec: number | null,
): Promise<void> {
  const { error } = await admin.rpc('assert_monitor_quota', {
    p_user_id: userId,
    p_monitor_id: monitorId,
    p_interval_sec: intervalSec,
  });
  if (error) throw dbErrorToApi(error as DbError);
}

export async function getProfile(admin: SupabaseClient, userId: string): Promise<ProfileRow> {
  const { data, error } = await admin.from('users_profiles').select('*').eq('id', userId).maybeSingle();
  if (error) throw dbErrorToApi(error as DbError);
  if (!data) throw new ApiError('NOT_FOUND', 'Profil utilisateur introuvable.');
  return data as ProfileRow;
}

export async function countMonitors(admin: SupabaseClient, userId: string): Promise<number> {
  const { count, error } = await admin
    .from('monitors')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (error) throw dbErrorToApi(error as DbError);
  return count ?? 0;
}

function newPingToken(): string {
  return `tk_${randomBytes(16).toString('hex')}`;
}

function randomSuffix(): string {
  return randomBytes(2).toString('hex');
}

export async function createMonitor(
  admin: SupabaseClient,
  userId: string,
  input: CreateMonitorInput,
  env: ServerEnv,
): Promise<MonitorDto> {
  await assertQuota(admin, userId, null, input.interval_sec);

  const baseSlug = input.slug ?? slugify(input.name);
  const explicitSlug = Boolean(input.slug);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug =
      attempt === 0
        ? baseSlug
        : `${baseSlug.slice(0, 58).replace(/-+$/g, '')}-${randomSuffix()}`;

    const { data, error } = await admin
      .from('monitors')
      .insert({
        user_id: userId,
        name: input.name,
        slug,
        kind: input.kind,
        ping_token: input.kind === 'ping' ? newPingToken() : null,
        target_url: input.kind === 'http' ? input.target_url : null,
        expected_status: input.expected_status,
        http_method: input.http_method,
        interval_sec: input.interval_sec,
        grace_sec: input.grace_sec,
        state: 'PENDING',
        next_due_at: null,
      })
      .select('*')
      .single();

    if (!error && data) return toMonitorDto(data as MonitorRow, env.siteUrl);
    if (isSlugConflict(error as DbError)) {
      if (explicitSlug) throw new ApiError('SLUG_CONFLICT', 'Ce slug est déjà utilisé.');
      continue;
    }
    throw dbErrorToApi(error as DbError);
  }

  throw new ApiError('SLUG_CONFLICT', 'Impossible de générer un slug unique.');
}

export async function listMonitors(
  admin: SupabaseClient,
  userId: string,
  env: ServerEnv,
  options: ListMonitorsOptions,
): Promise<ListMonitorsResult> {
  let cursorCreatedAt: string | null = null;
  if (options.cursor) {
    const { data: cursorRow, error: cursorError } = await admin
      .from('monitors')
      .select('id, created_at')
      .eq('id', options.cursor)
      .eq('user_id', userId)
      .maybeSingle();
    if (cursorError) throw dbErrorToApi(cursorError as DbError);
    if (!cursorRow) throw new ApiError('VALIDATION_ERROR', 'Cursor inconnu.', { cursor: options.cursor });
    cursorCreatedAt = (cursorRow as { created_at: string }).created_at;
  }

  let query = admin
    .from('monitors')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(options.limit + 1);

  if (options.state) query = query.eq('state', options.state);
  if (options.paused !== undefined) query = query.eq('paused', options.paused);
  if (options.cursor && cursorCreatedAt) {
    const ts = new Date(cursorCreatedAt).toISOString();
    query = query.or(`created_at.lt.${ts},and(created_at.eq.${ts},id.lt.${options.cursor})`);
  }

  const { data, error } = await query;
  if (error) throw dbErrorToApi(error as DbError);

  const rows = (data ?? []) as MonitorRow[];
  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;
  return {
    data: page.map((row) => toMonitorDto(row, env.siteUrl)),
    next_cursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  };
}

/** Récupère un monitor avec contrôle d'appartenance (403 si autre propriétaire). */
export async function getOwnedMonitor(
  admin: SupabaseClient,
  userId: string,
  monitorId: string,
): Promise<MonitorRow> {
  const { data, error } = await admin.from('monitors').select('*').eq('id', monitorId).maybeSingle();
  if (error) throw dbErrorToApi(error as DbError);
  if (!data) throw new ApiError('NOT_FOUND', 'Monitor introuvable.');
  const row = data as MonitorRow;
  if (row.user_id !== userId) throw new ApiError('FORBIDDEN', 'Ce monitor appartient à un autre compte.');
  return row;
}

export async function getMonitorStats(
  admin: SupabaseClient,
  monitorId: string,
  now: Date = new Date(),
): Promise<MonitorStats> {
  const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();

  const pings = await admin
    .from('ping_events')
    .select('ok, latency_ms')
    .eq('monitor_id', monitorId)
    .gte('received_at', since)
    .limit(50_000);
  if (pings.error) throw dbErrorToApi(pings.error as DbError);

  const rows = (pings.data ?? []) as Array<{ ok: boolean; latency_ms: number | null }>;
  const total = rows.length;
  const okCount = rows.filter((row) => row.ok).length;
  const latencies = rows.map((row) => row.latency_ms).filter((value): value is number => typeof value === 'number');
  const avgLatency = latencies.length
    ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
    : null;

  const incidents = await admin
    .from('incidents')
    .select('id', { count: 'exact', head: true })
    .eq('monitor_id', monitorId)
    .gte('started_at', since);
  if (incidents.error) throw dbErrorToApi(incidents.error as DbError);

  return {
    pings: total,
    uptime_pct: total > 0 ? Math.round((okCount / total) * 10_000) / 100 : null,
    avg_latency_ms: avgLatency,
    incidents: incidents.count ?? 0,
  };
}

export async function updateMonitor(
  admin: SupabaseClient,
  userId: string,
  monitorId: string,
  input: UpdateMonitorInput,
  env: ServerEnv,
  now: Date = new Date(),
): Promise<MonitorDto> {
  const row = await getOwnedMonitor(admin, userId, monitorId);

  if (input.target_url !== undefined) {
    if (row.kind === 'ping' && input.target_url !== null) {
      throw new ApiError('VALIDATION_ERROR', 'target_url interdit pour un monitor ping.', {
        target_url: 'interdit pour kind=ping',
      });
    }
    if (row.kind === 'http' && input.target_url === null) {
      throw new ApiError('VALIDATION_ERROR', 'target_url requis pour un monitor http.', {
        target_url: 'requis pour kind=http',
      });
    }
  }

  if (input.interval_sec !== undefined) {
    await assertQuota(admin, userId, monitorId, input.interval_sec);
  }

  const patch: Record<string, unknown> = {};
  for (const key of ['name', 'slug', 'interval_sec', 'grace_sec', 'expected_status', 'http_method', 'paused'] as const) {
    if (input[key] !== undefined) patch[key] = input[key];
  }
  if (input.target_url !== undefined && row.kind === 'http') {
    patch.target_url = input.target_url;
  }

  // Recalcul de l'échéance (§2.5)
  if (input.interval_sec !== undefined && !row.paused) {
    const interval = input.interval_sec;
    if (row.state === 'LATE' || row.state === 'DOWN') {
      patch.next_due_at = now.toISOString();
    } else if (row.last_ping_at) {
      patch.next_due_at = new Date(new Date(row.last_ping_at).getTime() + interval * 1000).toISOString();
    }
  }
  if (input.paused === false && row.paused) {
    const due = toIso(row.next_due_at);
    if (due && new Date(due).getTime() <= now.getTime()) patch.next_due_at = now.toISOString();
  }

  const { data, error } = await admin
    .from('monitors')
    .update(patch)
    .eq('id', row.id)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (error) throw dbErrorToApi(error as DbError);
  return toMonitorDto(data as MonitorRow, env.siteUrl);
}

export async function deleteMonitor(
  admin: SupabaseClient,
  userId: string,
  monitorId: string,
): Promise<void> {
  const row = await getOwnedMonitor(admin, userId, monitorId);

  // Clôture silencieuse de l'incident ouvert avant suppression (§2.6)
  if (row.open_incident_id) {
    const now = new Date().toISOString();
    const { error } = await admin
      .from('incidents')
      .update({ resolved_at: now, recovery_notified_at: now })
      .eq('id', row.open_incident_id)
      .is('resolved_at', null);
    if (error) throw dbErrorToApi(error as DbError);
  }

  const { error } = await admin.from('monitors').delete().eq('id', row.id).eq('user_id', userId);
  if (error) throw dbErrorToApi(error as DbError);
}

export async function rotatePingToken(
  admin: SupabaseClient,
  userId: string,
  monitorId: string,
  env: ServerEnv,
): Promise<string> {
  const row = await getOwnedMonitor(admin, userId, monitorId);
  if (row.kind !== 'ping') {
    throw new ApiError(
      'VALIDATION_ERROR',
      'Rotation réservée aux monitors de type ping.',
      { kind: row.kind },
      409,
    );
  }
  const token = newPingToken();
  const { error } = await admin
    .from('monitors')
    .update({ ping_token: token })
    .eq('id', row.id)
    .eq('user_id', userId);
  if (error) throw dbErrorToApi(error as DbError);
  return `${env.siteUrl}/api/ping/${token}`;
}

