/** Probe HTTP avec timeout, redirections bornées et garde-fou SSRF (§3.4). */
import type { MonitorRow } from '../../shared/types';
import type { ProbeResult } from '../../shared/state-machine';
import { BlockedTargetError, assertPublicTarget } from '../../shared/ssrf';

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;

export interface ProbeOptions {
  timeoutMs?: number;
  allowPrivateTargets?: boolean;
  fetchImpl?: typeof fetch;
  resolve?: (hostname: string) => Promise<string[]>;
}

function errorReason(error: unknown): string {
  if (!error || typeof error !== 'object') return 'network_error';
  const err = error as { name?: string; code?: string; message?: string; cause?: { code?: string } };
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'timeout';
  const code = err.code ?? err.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns_error';
  if (code === 'ECONNREFUSED') return 'connection_refused';
  if (code === 'ECONNRESET') return 'connection_reset';
  if (code === 'CERT_HAS_EXPIRED' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT') {
    return 'tls_error';
  }
  return 'network_error';
}

/**
 * Exécute le check d'un monitor `http`.
 * Retourne toujours un ProbeResult : aucune exception ne remonte au moteur.
 */
export async function probeHttp(monitor: MonitorRow, options: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const started = performance.now();

  if (!monitor.target_url) {
    return { ok: false, statusCode: null, latencyMs: null, reason: 'missing_target_url' };
  }

  const signal = AbortSignal.timeout(timeoutMs);
  let current: URL;
  try {
    current = await assertPublicTarget(monitor.target_url, {
      allowPrivate: options.allowPrivateTargets ?? false,
      ...(options.resolve ? { resolve: options.resolve } : {}),
    });
  } catch (error) {
    let reason = 'ssrf_blocked';
    if (!(error instanceof BlockedTargetError)) reason = 'invalid_url';
    else if (/DNS/i.test(error.message)) reason = 'dns_error';
    return { ok: false, statusCode: null, latencyMs: null, reason };
  }

  try {
    let response: Response | null = null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      response = await fetchImpl(current, {
        method: monitor.http_method,
        redirect: 'manual',
        signal,
        headers: {
          'user-agent': 'Heartbeat/1.0 (+https://github.com/Tommy579/heartbeat)',
          accept: '*/*',
        },
      });

      const location = response.headers.get('location');
      if (!REDIRECT_CODES.has(response.status) || !location || redirects === MAX_REDIRECTS) break;

      const next = new URL(location, current);
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        await response.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          statusCode: response.status,
          latencyMs: Math.round(performance.now() - started),
          reason: 'bad_redirect',
        };
      }
      try {
        current = await assertPublicTarget(next.toString(), {
          allowPrivate: options.allowPrivateTargets ?? false,
        });
      } catch {
        await response.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          statusCode: response.status,
          latencyMs: Math.round(performance.now() - started),
          reason: 'ssrf_blocked',
        };
      }
      await response.body?.cancel().catch(() => undefined);
      response = null;
    }

    if (!response) {
      return {
        ok: false,
        statusCode: null,
        latencyMs: Math.round(performance.now() - started),
        reason: 'network_error',
      };
    }

    await response.body?.cancel().catch(() => undefined);
    const latencyMs = Math.round(performance.now() - started);
    const ok = response.status === monitor.expected_status;
    return {
      ok,
      statusCode: response.status,
      latencyMs,
      reason: ok ? null : `bad_status:${response.status}`,
    };
  } catch (error) {
    const reason = errorReason(error);
    return {
      ok: false,
      statusCode: null,
      latencyMs: Math.round(performance.now() - started),
      reason,
    };
  }
}
