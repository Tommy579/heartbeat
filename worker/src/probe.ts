/** Probe HTTP avec timeout, redirections bornées et garde-fou SSRF (§3.4). */
import type { MonitorRow } from '../../shared/types';
import type { ProbeResult } from '../../shared/state-machine';
import {
  BlockedTargetError,
  createPinnedLookup,
  resolvePublicTarget,
  type PinnedLookup,
} from '../../shared/ssrf';

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
/** Plafond de la latence mesurée : évite un entier hors bornes côté SQL. */
const MAX_LATENCY_MS = 2_147_483_647;

export interface ProbeOptions {
  timeoutMs?: number;
  allowPrivateTargets?: boolean;
  fetchImpl?: typeof fetch;
  resolve?: (hostname: string) => Promise<string[]>;
  /**
   * Épingle la résolution DNS de la connexion sur les adresses validées
   * (anti DNS-rebinding). Désactivé par défaut pour rester compatible avec
   * les `fetchImpl` injectés en test.
   */
  pinDns?: boolean;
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

function latencySince(started: number): number {
  return Math.min(MAX_LATENCY_MS, Math.max(0, Math.round(performance.now() - started)));
}

/**
 * Construit un `fetch` dont la connexion TCP est épinglée sur `addresses`.
 * Retourne `null` si `undici` n'est pas disponible (on retombe alors sur le
 * `fetch` global, la validation statique restant appliquée).
 */
async function pinnedFetch(addresses: readonly string[]): Promise<typeof fetch | null> {
  try {
    const undici = (await import('undici')) as unknown as {
      Agent: new (options: unknown) => unknown;
      fetch: typeof fetch;
    };
    const dispatcher = new undici.Agent({
      connect: { lookup: createPinnedLookup(addresses) as PinnedLookup },
    });
    return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      undici.fetch(input, { ...(init ?? {}), dispatcher } as RequestInit)) as typeof fetch;
  } catch {
    return null;
  }
}

/**
 * Exécute le check d'un monitor `http`.
 * Retourne toujours un ProbeResult : aucune exception ne remonte au moteur.
 */
export async function probeHttp(monitor: MonitorRow, options: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const started = performance.now();
  const allowPrivate = options.allowPrivateTargets ?? false;

  if (!monitor.target_url) {
    return { ok: false, statusCode: null, latencyMs: null, reason: 'missing_target_url' };
  }

  const signal = AbortSignal.timeout(timeoutMs);
  const checkOptions = {
    allowPrivate,
    ...(options.resolve ? { resolve: options.resolve } : {}),
  };

  let current: URL;
  let pinned: typeof fetch | null = null;
  try {
    const target = await resolvePublicTarget(monitor.target_url, checkOptions);
    current = target.url;
    if (options.pinDns && !options.fetchImpl) {
      pinned = await pinnedFetch(target.addresses);
    }
  } catch (error) {
    let reason = 'ssrf_blocked';
    if (!(error instanceof BlockedTargetError)) reason = 'invalid_url';
    else if (/DNS/i.test(error.message)) reason = 'dns_error';
    return { ok: false, statusCode: null, latencyMs: null, reason };
  }

  const fetchImpl = options.fetchImpl ?? pinned ?? fetch;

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

      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        await response.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          statusCode: response.status,
          latencyMs: latencySince(started),
          reason: 'bad_redirect',
        };
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        await response.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          statusCode: response.status,
          latencyMs: latencySince(started),
          reason: 'bad_redirect',
        };
      }

      // Chaque saut est revalidé : une redirection ne peut pas contourner le SSRF.
      try {
        const target = await resolvePublicTarget(next.toString(), checkOptions);
        current = target.url;
        if (options.pinDns && !options.fetchImpl) {
          pinned = await pinnedFetch(target.addresses);
        }
      } catch {
        await response.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          statusCode: response.status,
          latencyMs: latencySince(started),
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
        latencyMs: latencySince(started),
        reason: 'network_error',
      };
    }

    await response.body?.cancel().catch(() => undefined);
    const latencyMs = latencySince(started);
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
      latencyMs: latencySince(started),
      reason,
    };
  }
}
