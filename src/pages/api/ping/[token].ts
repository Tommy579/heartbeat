import { isIP } from 'node:net';
import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { effectivePlan, PLAN_LIMITS } from '../../../../shared/plan';
import type { PlanProfile } from '../../../../shared/plan';
import { pingStatusSchema } from '../../../../shared/validation';
import { clientIp, json, readLimitedText, runApi } from '../../../lib/http';
import { requireEnv } from '../../../lib/env';
import { pingAbuseLimiter, pingRateLimiter } from '../../../lib/rate-limit';
import { getAdminClient } from '../../../lib/supabase';
import { toIso } from '../../../lib/types';

export const prerender = false;

const TOKEN_REGEX = /^tk_[0-9a-f]{32}$/i;
const BODY_LIMIT = 4096;
/** Plafond absolu, tous plans confondus : borne le travail SQL par token. */
const ABUSE_LIMIT = PLAN_LIMITS.pro.pingsPerMin;

function rateLimited(limit: number, retryAfterSec: number): Response {
  return json(
    new ApiError('RATE_LIMITED', `Limite de ${limit} pings/minute atteinte.`, {
      limit,
      retry_after: retryAfterSec,
    }).toJSON(),
    429,
    { 'retry-after': String(retryAfterSec) },
  );
}

async function handlePing(context: Parameters<APIRoute>[0]): Promise<Response> {
  const token = context.params.token ?? '';
  if (!TOKEN_REGEX.test(token)) {
    throw new ApiError('PING_TOKEN_INVALID');
  }

  const statusParam = context.url.searchParams.get('status') ?? 'ok';
  const status = pingStatusSchema.safeParse(statusParam);
  if (!status.success) {
    throw new ApiError('VALIDATION_ERROR', 'status doit valoir ok, start ou fail.', {
      status: statusParam,
    });
  }

  // Corps libre mais borné à 4 Ko, même pour GET (§2.8).
  if (context.request.body) await readLimitedText(context.request, BODY_LIMIT);

  // Garde-fou pré-SQL : un token valide ne doit pas pouvoir saturer la base
  // avant même que le plan ne soit connu.
  const abuse = pingAbuseLimiter.check(token, ABUSE_LIMIT);
  if (!abuse.allowed) return rateLimited(abuse.limit, abuse.retryAfterSec);

  const admin = getAdminClient(context.locals.env ?? requireEnv());
  const monitor = await admin
    .from('monitors')
    .select('id, user_id')
    .eq('ping_token', token)
    .eq('kind', 'ping')
    .maybeSingle();
  if (monitor.error) throw new ApiError('INTERNAL_ERROR');
  if (!monitor.data) throw new ApiError('PING_TOKEN_INVALID');

  const userId = (monitor.data as { user_id: string }).user_id;
  const profile = await admin
    .from('users_profiles')
    .select('plan, subscription_status, current_period_end')
    .eq('id', userId)
    .maybeSingle();

  const plan = profile.data ? effectivePlan(profile.data as PlanProfile) : 'free';
  const limit = PLAN_LIMITS[plan].pingsPerMin;
  const rate = pingRateLimiter.check(token, limit);
  if (!rate.allowed) return rateLimited(limit, rate.retryAfterSec);

  const ip = clientIp(context.request);
  const safeIp = ip && isIP(ip) ? ip : null;
  const userAgent = context.request.headers.get('user-agent');

  const { data, error } = await admin.rpc('record_ping', {
    p_token: token,
    p_status: status.data,
    p_ip: safeIp,
    p_user_agent: userAgent,
  });

  if (error) {
    const message = error.message ?? '';
    if (message.includes('PING_TOKEN_INVALID')) throw new ApiError('PING_TOKEN_INVALID');
    if (message.includes('MONITOR_PAUSED')) throw new ApiError('MONITOR_PAUSED');
    if (message.includes('VALIDATION_ERROR')) {
      throw new ApiError('VALIDATION_ERROR', 'Paramètres de ping invalides.');
    }
    console.error(
      JSON.stringify({ level: 'error', msg: 'record_ping_failed', error: error.message, code: error.code }),
    );
    throw new ApiError('INTERNAL_ERROR');
  }

  const payload = (data ?? {}) as { monitor_state?: string; next_due_at?: string | Date | null };
  return json({
    ok: true,
    monitor_state: payload.monitor_state ?? 'UP',
    next_due_at: toIso(payload.next_due_at),
  });
}

export const GET: APIRoute = async (context) => runApi(() => handlePing(context));
export const POST: APIRoute = async (context) => runApi(() => handlePing(context));
