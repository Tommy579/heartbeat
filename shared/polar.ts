/** Utilitaires Polar.sh : liens de checkout, signature Standard Webhooks et normalisation des statuts. */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_POLAR_CHECKOUT_LINK =
  'https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA';

export const DEFAULT_POLAR_PRODUCT_ID = '588149de-40a0-4330-8d7d-366758069289';

export const DEFAULT_POLAR_PORTAL_URL = 'https://polar.sh/heartbeat-monitoring/portal';

export const DEFAULT_POLAR_TOLERANCE_SEC = 300;

export const POLAR_PRODUCTION_API_URL = 'https://api.polar.sh';
export const POLAR_SANDBOX_API_URL = 'https://sandbox-api.polar.sh';

export type PolarServer = 'production' | 'sandbox';

export type PolarEnvSource = Partial<
  Record<
    | 'POLAR_ACCESS_TOKEN'
    | 'POLAR_PRODUCT_ID'
    | 'POLAR_CHECKOUT_LINK'
    | 'POLAR_WEBHOOK_SECRET'
    | 'POLAR_SERVER',
    string | undefined
  >
>;

export interface PolarEnvConfig {
  accessToken?: string;
  productId?: string;
  checkoutLink?: string;
  webhookSecret?: string;
  server: PolarServer;
}

function readEnvValue(env: PolarEnvSource, key: keyof PolarEnvSource): string | undefined {
  const raw = env[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Lit la configuration Polar depuis les variables d'environnement fournies
 * (ou `process.env` par défaut).
 */
export function getPolarConfig(env: PolarEnvSource = process.env): PolarEnvConfig {
  const serverRaw = readEnvValue(env, 'POLAR_SERVER')?.toLowerCase();
  return {
    accessToken: readEnvValue(env, 'POLAR_ACCESS_TOKEN'),
    productId: readEnvValue(env, 'POLAR_PRODUCT_ID'),
    checkoutLink: readEnvValue(env, 'POLAR_CHECKOUT_LINK'),
    webhookSecret: readEnvValue(env, 'POLAR_WEBHOOK_SECRET'),
    server: serverRaw === 'sandbox' ? 'sandbox' : 'production',
  };
}

export function getPolarApiBaseUrl(server: PolarServer = getPolarConfig().server): string {
  return server === 'sandbox' ? POLAR_SANDBOX_API_URL : POLAR_PRODUCTION_API_URL;
}

/**
 * Vérifie qu'au moins `POLAR_ACCESS_TOKEN` + `POLAR_PRODUCT_ID` ou `POLAR_CHECKOUT_LINK`
 * est configuré.
 */
export function isPolarConfigured(env: PolarEnvSource = process.env): boolean {
  const cfg = getPolarConfig(env);
  return Boolean((cfg.accessToken && cfg.productId) || cfg.checkoutLink);
}

export interface PolarCheckoutUrlOptions {
  email?: string | null;
  userId?: string | null;
}

/**
 * Construit l'URL de checkout Polar en ajoutant `customer_email` et `reference_id`
 * s'ils sont fournis.
 */
export function buildPolarCheckoutUrl(
  baseUrl: string = DEFAULT_POLAR_CHECKOUT_LINK,
  options: PolarCheckoutUrlOptions = {},
): string {
  const rawBase = typeof baseUrl === 'string' && baseUrl.trim() !== ''
    ? baseUrl.trim()
    : DEFAULT_POLAR_CHECKOUT_LINK;
  const isAbsolute = /^https?:\/\//i.test(rawBase);
  const url = new URL(rawBase, 'http://localhost:4321');

  const email = typeof options.email === 'string' ? options.email.trim() : '';
  const userId = typeof options.userId === 'string' ? options.userId.trim() : '';

  if (email) {
    url.searchParams.set('customer_email', email);
  }
  if (userId) {
    url.searchParams.set('reference_id', userId);
  }

  return isAbsolute ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Construit le lien de checkout Polar à partir de `POLAR_CHECKOUT_LINK`
 * en ajoutant `customer_email` et `reference_id`.
 */
export function buildPolarCheckoutLink(
  opts: PolarCheckoutUrlOptions = {},
  env: PolarEnvSource = process.env,
): string {
  const { checkoutLink } = getPolarConfig(env);
  if (!checkoutLink) {
    throw new Error('POLAR_CHECKOUT_LINK is not configured');
  }
  return buildPolarCheckoutUrl(checkoutLink, opts);
}

export interface PolarCheckoutSessionOptions {
  email?: string | null;
  userId?: string | null;
  successUrl: string;
  returnUrl?: string;
}

export interface PolarCheckoutSessionResult {
  url: string;
  id: string | null;
}

/**
 * Crée une session de checkout Polar via `POST /v1/checkouts/`.
 * Bascule sur `buildPolarCheckoutLink` si aucun access token n'est configuré
 * mais que `POLAR_CHECKOUT_LINK` est défini.
 */
export async function createPolarCheckoutSession(
  opts: PolarCheckoutSessionOptions,
  env: PolarEnvSource = process.env,
): Promise<PolarCheckoutSessionResult> {
  const cfg = getPolarConfig(env);

  if (cfg.accessToken && cfg.productId) {
    const email = typeof opts.email === 'string' ? opts.email.trim() : '';
    const userId = typeof opts.userId === 'string' ? opts.userId.trim() : '';

    const payload: Record<string, unknown> = {
      products: [cfg.productId],
      success_url: opts.successUrl,
    };
    if (opts.returnUrl) {
      payload.return_url = opts.returnUrl;
    }
    if (email) {
      payload.customer_email = email;
    }
    if (userId) {
      payload.external_customer_id = userId;
      payload.metadata = { userId };
    }

    const response = await fetch(`${getPolarApiBaseUrl(cfg.server)}/v1/checkouts/`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.accessToken}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    const body = (await response.json().catch(() => null)) as
      | { url?: string; id?: string; detail?: unknown; error?: string; error_description?: string }
      | null;

    if (!response.ok || !body?.url) {
      const detail =
        body?.error_description ??
        body?.error ??
        (typeof body?.detail === 'string' ? body.detail : undefined);
      throw new Error(
        `Polar checkout session failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }

    return { url: body.url, id: body.id ?? null };
  }

  if (cfg.checkoutLink) {
    return {
      url: buildPolarCheckoutLink({ email: opts.email, userId: opts.userId }, env),
      id: null,
    };
  }

  throw new Error(
    'Polar is not configured (missing POLAR_ACCESS_TOKEN+POLAR_PRODUCT_ID or POLAR_CHECKOUT_LINK)',
  );
}

export interface PolarCustomerPortalParams {
  customerId?: string;
  externalCustomerId?: string;
}

/**
 * Crée une session portail client Polar via `POST /v1/customer-sessions/`
 * et retourne `customer_portal_url`.
 */
export async function createPolarCustomerPortalUrl(
  params: PolarCustomerPortalParams,
  env: PolarEnvSource = process.env,
): Promise<string> {
  const cfg = getPolarConfig(env);
  if (!cfg.accessToken) {
    throw new Error('POLAR_ACCESS_TOKEN is not configured');
  }

  const customerId = typeof params.customerId === 'string' ? params.customerId.trim() : '';
  const externalCustomerId =
    typeof params.externalCustomerId === 'string' ? params.externalCustomerId.trim() : '';

  if (!customerId && !externalCustomerId) {
    throw new Error('Either customerId or externalCustomerId is required');
  }

  const payload = customerId
    ? { customer_id: customerId }
    : { external_customer_id: externalCustomerId };

  const response = await fetch(`${getPolarApiBaseUrl(cfg.server)}/v1/customer-sessions/`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${cfg.accessToken}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  const body = (await response.json().catch(() => null)) as
    | { customer_portal_url?: string; detail?: unknown; error?: string; error_description?: string }
    | null;

  if (!response.ok || !body?.customer_portal_url) {
    const detail =
      body?.error_description ??
      body?.error ??
      (typeof body?.detail === 'string' ? body.detail : undefined);
    throw new Error(
      `Polar customer portal session failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  return body.customer_portal_url;
}

export type PolarHeaderMap =
  | Headers
  | Record<string, string | string[] | undefined>;

export interface PolarSignatureCheck {
  ok: boolean;
  reason?: 'missing_header' | 'malformed' | 'timestamp_out_of_tolerance' | 'no_match';
}

function readWebhookHeader(headers: PolarHeaderMap | null | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    const value = (headers as Headers).get(name);
    return value && value.trim() !== '' ? value.trim() : null;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue;
    if (Array.isArray(value)) {
      const first = value.find((item) => typeof item === 'string' && item.trim() !== '');
      return first ? first.trim() : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return null;
}

/**
 * Vérifie la signature Standard Webhooks utilisée par Polar :
 * HMAC-SHA256 sur `${webhook-id}.${webhook-timestamp}.${rawBody}` avec la clé
 * base64 (après préfixe `whsec_`), puis comparaison constante des jetons `v1,<base64>`.
 */
export function verifyPolarWebhookSignature(
  rawBody: string,
  headers: PolarHeaderMap | null | undefined,
  secret: string,
  toleranceSec: number = DEFAULT_POLAR_TOLERANCE_SEC,
  nowSec: number = Math.floor(Date.now() / 1000),
): PolarSignatureCheck {
  const webhookId = readWebhookHeader(headers, 'webhook-id');
  const timestampRaw = readWebhookHeader(headers, 'webhook-timestamp');
  const signatureHeader = readWebhookHeader(headers, 'webhook-signature');

  if (!webhookId || !timestampRaw || !signatureHeader) {
    return { ok: false, reason: 'missing_header' };
  }

  if (!/^\d+$/.test(timestampRaw)) {
    return { ok: false, reason: 'malformed' };
  }
  const timestamp = Number(timestampRaw);
  if (!Number.isSafeInteger(timestamp)) {
    return { ok: false, reason: 'malformed' };
  }

  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    return { ok: false, reason: 'timestamp_out_of_tolerance' };
  }

  if (!secret || typeof secret !== 'string') {
    return { ok: false, reason: 'malformed' };
  }
  const trimmedSecret = secret.trim();
  const hasPrefix = trimmedSecret.startsWith('whsec_');
  const rawSecret = hasPrefix ? trimmedSecret.slice('whsec_'.length) : trimmedSecret;
  if (!rawSecret) {
    return { ok: false, reason: 'malformed' };
  }

  const candidateKeys: Buffer[] = [];
  const base64Key = Buffer.from(rawSecret, 'base64');
  if (base64Key.length > 0) {
    candidateKeys.push(base64Key);
  }
  if (!hasPrefix) {
    const utf8Key = Buffer.from(rawSecret, 'utf8');
    if (utf8Key.length > 0 && !utf8Key.equals(base64Key)) {
      candidateKeys.push(utf8Key);
    }
  }
  if (candidateKeys.length === 0) {
    return { ok: false, reason: 'malformed' };
  }

  const v1Signatures: string[] = [];
  for (const token of signatureHeader.split(/\s+/)) {
    if (!token.startsWith('v1,')) continue;
    const candidate = token.slice(3).trim();
    if (candidate.length > 0) {
      v1Signatures.push(candidate);
    }
  }
  if (v1Signatures.length === 0) {
    return { ok: false, reason: 'malformed' };
  }

  const signedPayload = `${webhookId}.${timestampRaw}.${rawBody}`;
  const matched = candidateKeys.some((key) => {
    const expected = createHmac('sha256', key).update(signedPayload, 'utf8').digest();
    return v1Signatures.some((candidate) => {
      const provided = Buffer.from(candidate, 'base64');
      return provided.length === expected.length && timingSafeEqual(provided, expected);
    });
  });

  return matched ? { ok: true } : { ok: false, reason: 'no_match' };
}

/**
 * Alias Standard Webhooks pour la vérification d'un webhook Polar.
 */
export function verifyPolarWebhook(
  rawBody: string,
  headers: PolarHeaderMap,
  secret: string,
  toleranceSec: number = DEFAULT_POLAR_TOLERANCE_SEC,
  nowSec: number = Math.floor(Date.now() / 1000),
): PolarSignatureCheck {
  return verifyPolarWebhookSignature(rawBody, headers, secret, toleranceSec, nowSec);
}

export type PolarNormalizedStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'incomplete';

const POLAR_STATUS_MAP: Record<string, PolarNormalizedStatus> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  canceled: 'canceled',
  cancelled: 'canceled',
  revoked: 'canceled',
  unpaid: 'unpaid',
  incomplete: 'incomplete',
  incomplete_expired: 'incomplete',
};

export function normalizePolarStatus(status: unknown): PolarNormalizedStatus {
  if (typeof status !== 'string') return 'incomplete';
  return POLAR_STATUS_MAP[status.trim().toLowerCase()] ?? 'incomplete';
}
