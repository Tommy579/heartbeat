/** Helpers HTTP : réponses JSON normalisées, lecture bornée, gestion d'erreurs. */
import { ZodError } from 'zod';
import { ApiError } from '../../shared/errors';
import { fieldErrors } from '../../shared/validation';

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...headers,
    },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: SECURITY_HEADERS });
}

export function redirect(location: string, status = 303): Response {
  return new Response(null, { status, headers: { location } });
}

/** Enveloppe une route API : traduit exceptions et erreurs de validation. */
export async function runApi(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ZodError) {
      return json(
        new ApiError('VALIDATION_ERROR', 'Payload invalide.', fieldErrors(error)).toJSON(),
        422,
      );
    }
    if (error instanceof ApiError) {
      return json(error.toJSON(), error.status);
    }
    if (error instanceof Error && error.name === 'ConfigError') {
      console.error(JSON.stringify({ level: 'error', msg: 'configuration serveur', error: error.message }));
      return json(
        new ApiError('INTERNAL_ERROR', 'Configuration serveur incomplète.').toJSON(),
        500,
      );
    }
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'api_unhandled_error',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }),
    );
    return json(new ApiError('INTERNAL_ERROR').toJSON(), 500);
  }
}

/**
 * Lit un corps texte en refusant tout dépassement (stream, pas de buffering
 * illimité). Lève 413 PAYLOAD_TOO_LARGE.
 */
export async function readLimitedText(request: Request, maxBytes: number): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const size = Number(declared);
    if (Number.isFinite(size) && size > maxBytes) {
      throw new ApiError('PAYLOAD_TOO_LARGE', `Corps limité à ${maxBytes} octets.`, { max_bytes: maxBytes });
    }
  }
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError('PAYLOAD_TOO_LARGE', `Corps limité à ${maxBytes} octets.`, {
          max_bytes: maxBytes,
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

/** Lit et parse un corps JSON (Content-Type `application/json` exigé). */
export async function readJson(request: Request, maxBytes = 64 * 1024): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new ApiError('VALIDATION_ERROR', 'Content-Type application/json requis.', {
      'content-type': 'application/json',
    });
  }
  const text = await readLimitedText(request, maxBytes);
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'JSON invalide.');
  }
}

export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const real = request.headers.get('x-real-ip');
  return real?.trim() || null;
}
