import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { APIContext } from 'astro';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPolarCheckoutUrl,
  DEFAULT_POLAR_CHECKOUT_LINK,
  DEFAULT_POLAR_PORTAL_URL,
  DEFAULT_POLAR_PRODUCT_ID,
  normalizePolarStatus,
  verifyPolarWebhookSignature,
} from '../../shared/polar';
import { parsePolarEvent, processPolarEvent } from '../../src/lib/billing';
import { GET as checkoutGet, POST as checkoutPost } from '../../src/pages/api/billing/checkout';
import { GET as portalGet, POST as portalPost } from '../../src/pages/api/billing/portal';
import { POST as subscribePost } from '../../src/pages/api/billing/subscribe';
import type { ServerEnv } from '../../src/lib/env';

const RAW_KEY = Buffer.from('0123456789abcdef0123456789abcdef', 'utf8');
const SECRET = `whsec_${RAW_KEY.toString('base64')}`;
const NOW = 1_800_000_000;

function signStandardWebhook(
  id: string,
  timestamp: number,
  body: string,
  secret: string = SECRET,
): string {
  const keyB64 = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  const key = Buffer.from(keyB64, 'base64');
  const sig = createHmac('sha256', key)
    .update(`${id}.${timestamp}.${body}`, 'utf8')
    .digest('base64');
  return `v1,${sig}`;
}

describe('Polar checkout URL & constants', () => {
  it('expose les constantes par défaut', () => {
    expect(DEFAULT_POLAR_CHECKOUT_LINK).toBe(
      'https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA',
    );
    expect(DEFAULT_POLAR_PRODUCT_ID).toBe('588149de-40a0-4330-8d7d-366758069289');
    expect(DEFAULT_POLAR_PORTAL_URL).toBe('https://polar.sh/heartbeat-monitoring/portal');
  });

  it('ajoute customer_email et reference_id si présents', () => {
    const url = buildPolarCheckoutUrl(DEFAULT_POLAR_CHECKOUT_LINK, {
      email: 'alice@example.com',
      userId: 'user-123',
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(DEFAULT_POLAR_CHECKOUT_LINK);
    expect(parsed.searchParams.get('customer_email')).toBe('alice@example.com');
    expect(parsed.searchParams.get('reference_id')).toBe('user-123');
  });

  it('n’ajoute pas de query params vides', () => {
    const url = buildPolarCheckoutUrl(DEFAULT_POLAR_CHECKOUT_LINK, {
      email: '   ',
      userId: null,
    });
    expect(url).toBe(DEFAULT_POLAR_CHECKOUT_LINK);
  });

  it('supporte un chemin relatif', () => {
    const url = buildPolarCheckoutUrl('/checkout/pro', {
      email: 'bob@example.com',
      userId: 'u2',
    });
    expect(url).toBe('/checkout/pro?customer_email=bob%40example.com&reference_id=u2');
  });
});

describe('Polar Standard Webhooks signature', () => {
  const body = JSON.stringify({ type: 'subscription.active', data: { id: 'sub_1' } });
  const id = 'msg_12345';

  it('valide une signature Standard Webhooks (Headers)', () => {
    const headers = new Headers({
      'webhook-id': id,
      'webhook-timestamp': String(NOW),
      'webhook-signature': signStandardWebhook(id, NOW, body),
    });
    expect(verifyPolarWebhookSignature(body, headers, SECRET, 300, NOW)).toEqual({ ok: true });
  });

  it('valide une signature avec objet brut et rotation de secret', () => {
    const valid = signStandardWebhook(id, NOW, body);
    const headers = {
      'Webhook-Id': id,
      'Webhook-Timestamp': String(NOW),
      'Webhook-Signature': `v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= ${valid}`,
    };
    expect(verifyPolarWebhookSignature(body, headers, SECRET, 300, NOW)).toEqual({ ok: true });
  });

  it('valide avec un secret Standard Webhooks base64 préfixé whsec_', () => {
    const sampleSecret = 'whsec_dGVzdC1wb2xhci1zdGFuZGFyZC13ZWJob29rLWtleSE=';
    const headers = new Headers({
      'webhook-id': id,
      'webhook-timestamp': String(NOW),
      'webhook-signature': signStandardWebhook(id, NOW, body, sampleSecret),
    });
    expect(verifyPolarWebhookSignature(body, headers, sampleSecret, 300, NOW)).toEqual({
      ok: true,
    });
  });

  it('refuse si des headers sont manquants', () => {
    const headers = new Headers({ 'webhook-id': id });
    expect(verifyPolarWebhookSignature(body, headers, SECRET, 300, NOW)).toEqual({
      ok: false,
      reason: 'missing_header',
    });
  });

  it('refuse un timestamp invalide ou hors tolérance', () => {
    const badTs = new Headers({
      'webhook-id': id,
      'webhook-timestamp': 'not-a-number',
      'webhook-signature': signStandardWebhook(id, NOW, body),
    });
    expect(verifyPolarWebhookSignature(body, badTs, SECRET, 300, NOW)).toEqual({
      ok: false,
      reason: 'malformed',
    });

    const oldTs = new Headers({
      'webhook-id': id,
      'webhook-timestamp': String(NOW - 301),
      'webhook-signature': signStandardWebhook(id, NOW - 301, body),
    });
    expect(verifyPolarWebhookSignature(body, oldTs, SECRET, 300, NOW)).toEqual({
      ok: false,
      reason: 'timestamp_out_of_tolerance',
    });
  });

  it('refuse un corps modifié ou un mauvais secret', () => {
    const headers = new Headers({
      'webhook-id': id,
      'webhook-timestamp': String(NOW),
      'webhook-signature': signStandardWebhook(id, NOW, body),
    });
    expect(verifyPolarWebhookSignature(`${body} `, headers, SECRET, 300, NOW)).toEqual({
      ok: false,
      reason: 'no_match',
    });
    expect(
      verifyPolarWebhookSignature(
        body,
        headers,
        `whsec_${Buffer.from('wrong_secret_32_bytes_padding_!!', 'utf8').toString('base64')}`,
        300,
        NOW,
      ),
    ).toEqual({
      ok: false,
      reason: 'no_match',
    });
  });
});

describe('normalizePolarStatus', () => {
  it('normalise tous les statuts Polar attendus', () => {
    expect(normalizePolarStatus('active')).toBe('active');
    expect(normalizePolarStatus('trialing')).toBe('trialing');
    expect(normalizePolarStatus('past_due')).toBe('past_due');
    expect(normalizePolarStatus('canceled')).toBe('canceled');
    expect(normalizePolarStatus('cancelled')).toBe('canceled');
    expect(normalizePolarStatus('revoked')).toBe('canceled');
    expect(normalizePolarStatus('unpaid')).toBe('unpaid');
    expect(normalizePolarStatus('incomplete')).toBe('incomplete');
    expect(normalizePolarStatus('incomplete_expired')).toBe('incomplete');
    expect(normalizePolarStatus(undefined)).toBe('incomplete');
    expect(normalizePolarStatus('unknown_state')).toBe('incomplete');
  });
});

function fakeEnv(overrides: Partial<ServerEnv> = {}): ServerEnv {
  return {
    PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    PUBLIC_SUPABASE_ANON_KEY: 'a'.repeat(32),
    SUPABASE_SERVICE_ROLE_KEY: 'b'.repeat(32),
    PUBLIC_SITE_URL: 'https://heartbeat.example.com',
    APP_VERSION: '1.0.0',
    NODE_ENV: 'test',
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'a'.repeat(32),
    serviceRoleKey: 'b'.repeat(32),
    siteUrl: 'https://heartbeat.example.com',
    contactEmail: 'contact@heartbeat-app.fr',
    version: '1.0.0',
    ...overrides,
  };
}

function makeContext(
  request: Request,
  locals: Partial<APIContext['locals']> = {},
): APIContext {
  return {
    request,
    locals: {
      supabase: null,
      user: null,
      env: null,
      envError: null,
      ...locals,
    },
    redirect: (location: string, status = 302) =>
      new Response(null, { status, headers: { location } }),
  } as unknown as APIContext;
}

describe('billing routes Polar checkout & subscribe', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('POST /api/billing/checkout utilise POLAR_CHECKOUT_LINK par défaut via buildPolarCheckoutUrl', async () => {
    const req = new Request('https://heartbeat.example.com/api/billing/checkout', { method: 'POST' });
    const ctx = makeContext(req, {
      env: fakeEnv({ POLAR_CHECKOUT_LINK: 'https://buy.polar.sh/polar_cl_custom' }),
      user: { id: 'u-42', email: 'pro@example.com' } as NonNullable<APIContext['locals']['user']>,
    });

    const res = await checkoutPost(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; id: string | null };
    expect(body.id).toBeNull();
    expect(body.url).toBe(
      'https://buy.polar.sh/polar_cl_custom?customer_email=pro%40example.com&reference_id=u-42',
    );
  });

  it('POST /api/billing/checkout appelle Polar API /v1/checkouts/ si POLAR_ACCESS_TOKEN est défini', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: 'chk_polar_1', url: 'https://polar.sh/checkout/chk_polar_1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const req = new Request('https://heartbeat.example.com/api/billing/checkout', { method: 'POST' });
    const ctx = makeContext(req, {
      env: fakeEnv({
        POLAR_ACCESS_TOKEN: 'polar_oat_secret_token',
        POLAR_PRODUCT_ID: '588149de-40a0-4330-8d7d-366758069289',
      }),
      user: { id: 'u-99', email: 'token@example.com' } as NonNullable<APIContext['locals']['user']>,
    });

    const res = await checkoutPost(ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 'chk_polar_1',
      url: 'https://polar.sh/checkout/chk_polar_1',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('https://api.polar.sh/v1/checkouts/');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(String(calledInit.body))).toMatchObject({
      products: ['588149de-40a0-4330-8d7d-366758069289'],
      customer_email: 'token@example.com',
      external_customer_id: 'u-99',
    });
  });

  it('GET /api/billing/checkout redirige 303 vers DEFAULT_POLAR_CHECKOUT_LINK sans session', async () => {
    const req = new Request('https://heartbeat.example.com/api/billing/checkout', { method: 'GET' });
    const ctx = makeContext(req, { env: fakeEnv() });

    const res = await checkoutGet(ctx);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(DEFAULT_POLAR_CHECKOUT_LINK);
  });

  it('POST /api/billing/subscribe redirige 303 vers Polar checkout (plus d’activation gratuite)', async () => {
    const form = new FormData();
    form.set('email', 'legacy@example.com');
    form.set('client_reference_id', 'u-legacy');

    const req = new Request('https://heartbeat.example.com/api/billing/subscribe', {
      method: 'POST',
      body: form,
    });
    const ctx = makeContext(req, { env: fakeEnv() });

    const res = await subscribePost(ctx);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(
      `${DEFAULT_POLAR_CHECKOUT_LINK}?customer_email=legacy%40example.com&reference_id=u-legacy`,
    );
  });

  it('POST /api/billing/subscribe retourne 410 JSON si Accept: application/json', async () => {
    const req = new Request('https://heartbeat.example.com/api/billing/subscribe', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ email: 'json@example.com', client_reference_id: 'u-json' }),
    });
    const ctx = makeContext(req, { env: fakeEnv() });

    const res = await subscribePost(ctx);
    expect(res.status).toBe(410);
    const body = (await res.json()) as { error: { code: string }; checkout_url: string };
    expect(body.error.code).toBe('GONE');
    expect(body.checkout_url).toBe(
      `${DEFAULT_POLAR_CHECKOUT_LINK}?customer_email=json%40example.com&reference_id=u-json`,
    );
  });
});

interface FakePolarDbState {
  profiles: Array<Record<string, unknown>>;
  billingEvents: Set<string>;
  updates: Array<{ table: string; patch: Record<string, unknown>; id: string }>;
}

function fakePolarAdmin(state: FakePolarDbState): SupabaseClient {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    builder.select = chain;
    builder.eq = (column: string, value: unknown) => {
      filters[column] = value;
      return builder;
    };
    builder.order = chain;
    builder.in = chain;
    builder.maybeSingle = async () => {
      if (table === 'users_profiles') {
        const row = state.profiles.find((profile) =>
          Object.entries(filters).every(([key, value]) => profile[key] === value),
        );
        return { data: row ?? null, error: null };
      }
      return { data: null, error: null };
    };
    builder.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve);
    builder.single = async () => {
      if (table === 'billing_events') {
        const eventId = String(filters.event_id ?? '');
        if (state.billingEvents.has(eventId)) {
          return { data: null, error: { code: '23505', message: 'duplicate key' } };
        }
        state.billingEvents.add(eventId);
        return { data: { event_id: eventId }, error: null };
      }
      return { data: null, error: null };
    };
    builder.insert = (payload: Record<string, unknown>) => {
      filters.event_id = payload.event_id;
      return builder;
    };
    builder.update = (patch: Record<string, unknown>) => {
      const updateBuilder: Record<string, unknown> = {};
      updateBuilder.eq = (_column: string, value: unknown) => {
        state.updates.push({ table, patch, id: String(value) });
        return Promise.resolve({ data: null, error: null });
      };
      return updateBuilder;
    };
    builder.delete = () => {
      const deleteBuilder: Record<string, unknown> = {};
      deleteBuilder.eq = (_column: string, value: unknown) => {
        state.billingEvents.delete(String(value));
        return Promise.resolve({ data: null, error: null });
      };
      return deleteBuilder;
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

function newPolarState(profile: Record<string, unknown> = {}): FakePolarDbState {
  return {
    profiles: [
      {
        id: 'user-polar-1',
        email: 'polar@example.com',
        plan: 'free',
        subscription_status: 'inactive',
        current_period_end: null,
        stripe_customer_id: null,
        stripe_subscription_id: null,
        ...profile,
      },
    ],
    billingEvents: new Set<string>(),
    updates: [],
  };
}

describe('Polar webhook processing (processPolarEvent)', () => {
  it('active Pro sur subscription.active et absorbe les rejeux idempotents', async () => {
    const state = newPolarState();
    const admin = fakePolarAdmin(state);
    const event = parsePolarEvent(
      JSON.stringify({
        type: 'subscription.active',
        data: {
          id: 'sub_polar_1',
          customer_id: 'cust_polar_1',
          customer: { id: 'cust_polar_1', email: 'polar@example.com', external_id: 'user-polar-1' },
          status: 'active',
          current_period_end: '2026-07-01T00:00:00Z',
        },
      }),
    );
    expect(event).not.toBeNull();

    const first = await processPolarEvent(admin, event!, 'msg_polar_1');
    expect(first).toEqual({ handled: true, userId: 'user-polar-1' });
    const patch = state.updates.find((u) => u.table === 'users_profiles')?.patch;
    expect(patch).toMatchObject({
      plan: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cust_polar_1',
      stripe_subscription_id: 'sub_polar_1',
      current_period_end: '2026-07-01T00:00:00.000Z',
      max_monitors: 50,
      min_interval_sec: 30,
    });

    const replay = await processPolarEvent(admin, event!, 'msg_polar_1');
    expect(replay).toEqual({ handled: true, reason: 'duplicate' });
  });

  it('rétrograde en Free sur subscription.revoked et subscription.canceled', async () => {
    const state = newPolarState({
      plan: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cust_polar_1',
      stripe_subscription_id: 'sub_polar_1',
    });
    const admin = fakePolarAdmin(state);

    const res = await processPolarEvent(
      admin,
      {
        type: 'subscription.revoked',
        data: { id: 'sub_polar_1', customer_id: 'cust_polar_1', status: 'revoked' },
      },
      'msg_polar_revoked',
    );
    expect(res).toEqual({ handled: true, userId: 'user-polar-1' });
    const patch = state.updates.find((u) => u.table === 'users_profiles')?.patch;
    expect(patch).toMatchObject({
      plan: 'free',
      subscription_status: 'canceled',
      max_monitors: 3,
      min_interval_sec: 300,
    });
  });

  it('gère order.created et checkout.updated (succeeded vs open)', async () => {
    const state = newPolarState();
    const admin = fakePolarAdmin(state);

    const openRes = await processPolarEvent(
      admin,
      {
        type: 'checkout.updated',
        data: {
          id: 'chk_1',
          status: 'open',
          customer_email: 'polar@example.com',
          customer_id: 'cust_polar_2',
        },
      },
      'msg_chk_open',
    );
    expect(openRes).toMatchObject({ handled: true, reason: 'checkout_status:open' });
    expect(state.updates.find((u) => u.table === 'users_profiles')?.patch).not.toHaveProperty('plan');

    state.updates.length = 0;
    const orderRes = await processPolarEvent(
      admin,
      {
        type: 'order.created',
        data: {
          id: 'ord_1',
          paid: true,
          customer_id: 'cust_polar_2',
          subscription_id: 'sub_polar_2',
          customer: { email: 'POLAR@EXAMPLE.COM' },
        },
      },
      'msg_order_1',
    );
    expect(orderRes).toEqual({ handled: true, userId: 'user-polar-1' });
    expect(state.updates.find((u) => u.table === 'users_profiles')?.patch).toMatchObject({
      plan: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cust_polar_2',
      stripe_subscription_id: 'sub_polar_2',
    });
  });

  it('mappe incomplete vers inactive sur subscription.created (compatibilité contrainte SQL)', async () => {
    const state = newPolarState();
    const admin = fakePolarAdmin(state);
    await processPolarEvent(
      admin,
      {
        type: 'subscription.created',
        data: {
          id: 'sub_incomplete',
          customer_id: 'cust_inc',
          status: 'incomplete',
          metadata: { userId: 'user-polar-1' },
        },
      },
      'msg_sub_incomplete',
    );
    expect(state.updates.find((u) => u.table === 'users_profiles')?.patch).toMatchObject({
      plan: 'free',
      subscription_status: 'inactive',
    });
  });
});

describe('billing route Polar portal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('POST /api/billing/portal retourne DEFAULT_POLAR_PORTAL_URL sans POLAR_ACCESS_TOKEN', async () => {
    const req = new Request('https://heartbeat.example.com/api/billing/portal', { method: 'POST' });
    const ctx = makeContext(req, {
      env: fakeEnv(),
      user: { id: 'u-portal-1', email: 'pro@example.com' } as NonNullable<APIContext['locals']['user']>,
    });

    const res = await portalPost(ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: DEFAULT_POLAR_PORTAL_URL });
  });

  it('GET /api/billing/portal redirige 303 vers le portail Polar configuré', async () => {
    const req = new Request('https://heartbeat.example.com/api/billing/portal', { method: 'GET' });
    const ctx = makeContext(req, {
      env: fakeEnv({ POLAR_ORG_SLUG: 'heartbeat-monitoring' }),
      user: { id: 'u-portal-2', email: 'pro@example.com' } as NonNullable<APIContext['locals']['user']>,
    });

    const res = await portalGet(ctx);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://polar.sh/heartbeat-monitoring/portal');
  });
});
