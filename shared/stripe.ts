/** Vérification de signature Stripe et normalisation des statuts d'abonnement. */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_TOLERANCE_SEC = 300;

export interface SignatureCheck {
  ok: boolean;
  reason?: 'missing_header' | 'malformed' | 'timestamp_out_of_tolerance' | 'no_match';
}

/**
 * Vérifie l'en-tête `Stripe-Signature` :
 * `t=<unix>,v1=<hex>[,v1=<hex>...]` — HMAC-SHA256 de `${t}.${rawBody}`.
 * Fenêtre de tolérance : 300 s par défaut (CONTRACTS §2.9).
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000),
  toleranceSec: number = DEFAULT_TOLERANCE_SEC,
): SignatureCheck {
  if (!header) return { ok: false, reason: 'missing_header' };
  if (!secret) return { ok: false, reason: 'malformed' };

  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(',')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't') {
      if (!/^\d+$/.test(value)) return { ok: false, reason: 'malformed' };
      timestamp = Number(value);
    } else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) {
      signatures.push(value.toLowerCase());
    }
  }

  if (timestamp === null || signatures.length === 0) return { ok: false, reason: 'malformed' };
  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    return { ok: false, reason: 'timestamp_out_of_tolerance' };
  }

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest();
  const matched = signatures.some((candidate) => {
    const provided = Buffer.from(candidate, 'hex');
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  });
  return matched ? { ok: true } : { ok: false, reason: 'no_match' };
}

/** Signature sortante pour les webhooks Heartbeat (canaux utilisateur). */
export function signWebhookPayload(secret: string, timestamp: number, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
}

const STRIPE_STATUS_MAP: Record<string, string> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  canceled: 'canceled',
  unpaid: 'unpaid',
  incomplete: 'inactive',
  incomplete_expired: 'inactive',
  paused: 'inactive',
};

export function normalizeSubscriptionStatus(status: unknown): string {
  if (typeof status !== 'string') return 'inactive';
  return STRIPE_STATUS_MAP[status] ?? 'inactive';
}

/** Extrait un id depuis `string | { id } | null`. */
export function stripeId(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value && typeof value === 'object' && 'id' in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === 'string' && id.length > 0) return id;
  }
  return null;
}

/** `current_period_end` peut être un timestamp Unix (secondes) ou une date ISO. */
export function stripePeriodEnd(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value * 1000).toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    const asNumber = Number(value);
    const date = /^\d+$/.test(value) ? new Date(asNumber * 1000) : new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}

export interface StripeEventLike {
  id?: string;
  type?: string;
  created?: number;
  data?: { object?: Record<string, unknown> };
}

export function parseStripeEvent(raw: string): StripeEventLike | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as StripeEventLike;
  } catch {
    return null;
  }
}
