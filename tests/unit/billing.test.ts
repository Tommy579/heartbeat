/**
 * Tests de durcissement des webhooks billing : idempotence, activation
 * conditionnée au paiement, préservation de `current_period_end`.
 */
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { processStripeEvent } from '../../src/lib/billing';

interface FakeState {
  profiles: Array<Record<string, unknown>>;
  billingEvents: Set<string>;
  updates: Array<{ table: string; patch: Record<string, unknown>; id: string }>;
  deletedEvents: string[];
}

/**
 * Client Supabase minimal : suffisant pour exercer `processStripeEvent`
 * sans base réelle (les appels sont chaînés en builder).
 */
function fakeAdmin(state: FakeState): SupabaseClient {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const builder: Record<string, unknown> = {};
    const chain = () => builder;

    builder.select = chain;
    builder.eq = (column: string, value: unknown) => {
      filters[column] = value;
      return builder;
    };
    builder.order = () => builder;
    builder.in = () => builder;
    builder.maybeSingle = async () => {
      if (table === 'users_profiles') {
        const row = state.profiles.find((profile) =>
          Object.entries(filters).every(([key, value]) => profile[key] === value),
        );
        return { data: row ?? null, error: null };
      }
      return { data: null, error: null };
    };
    // `pauseExcessMonitors` attend une liste de monitors : aucune ligne => no-op.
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
        state.deletedEvents.push(String(value));
        state.billingEvents.delete(String(value));
        return Promise.resolve({ data: null, error: null });
      };
      return deleteBuilder;
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

function newState(profile: Record<string, unknown> = {}): FakeState {
  return {
    profiles: [
      {
        id: 'user-1',
        email: 'a@b.test',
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
    deletedEvents: [],
  };
}

function profileUpdate(state: FakeState): Record<string, unknown> | undefined {
  return state.updates.find((update) => update.table === 'users_profiles')?.patch;
}

describe('webhook Stripe — idempotence', () => {
  it('absorbe un rejeu du même event_id', async () => {
    const state = newState();
    const admin = fakeAdmin(state);
    const event = {
      id: 'evt_1',
      type: 'invoice.paid',
      data: { object: { customer: 'cus_1' } },
    };
    state.profiles[0]!.stripe_customer_id = 'cus_1';

    const first = await processStripeEvent(admin, event);
    expect(first.handled).toBe(true);

    const replay = await processStripeEvent(admin, event);
    expect(replay).toMatchObject({ handled: true, reason: 'duplicate' });
  });

  it('libère la clé d’idempotence si le traitement échoue (rejeu possible)', async () => {
    const state = newState();
    const admin = fakeAdmin(state);
    // `data.object` absent => ApiError avant insertion, donc pas de clé posée.
    await expect(
      processStripeEvent(admin, { id: 'evt_2', type: 'invoice.paid' } as never),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(state.billingEvents.has('evt_2')).toBe(false);
  });
});

describe('webhook Stripe — checkout.session.completed', () => {
  it('active Pro quand le paiement est encaissé', async () => {
    const state = newState();
    const admin = fakeAdmin(state);
    const result = await processStripeEvent(admin, {
      id: 'evt_3',
      type: 'checkout.session.completed',
      data: {
        object: {
          client_reference_id: 'user-1',
          customer: 'cus_1',
          subscription: 'sub_1',
          payment_status: 'paid',
        },
      },
    });
    expect(result.handled).toBe(true);
    expect(profileUpdate(state)).toMatchObject({
      plan: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cus_1',
      stripe_subscription_id: 'sub_1',
    });
  });

  it('n’active PAS Pro si le paiement est différé (SEPA, virement)', async () => {
    const state = newState();
    const admin = fakeAdmin(state);
    const result = await processStripeEvent(admin, {
      id: 'evt_4',
      type: 'checkout.session.completed',
      data: {
        object: {
          client_reference_id: 'user-1',
          customer: 'cus_1',
          subscription: 'sub_1',
          payment_status: 'unpaid',
        },
      },
    });
    expect(result).toMatchObject({ handled: true, reason: 'payment_status:unpaid' });
    const patch = profileUpdate(state);
    // Les identifiants sont liés, mais le plan reste inchangé.
    expect(patch).toMatchObject({ stripe_customer_id: 'cus_1' });
    expect(patch).not.toHaveProperty('plan');
    expect(patch).not.toHaveProperty('subscription_status');
  });

  it('active Pro si aucun paiement n’est requis (essai gratuit)', async () => {
    const state = newState();
    const admin = fakeAdmin(state);
    await processStripeEvent(admin, {
      id: 'evt_5',
      type: 'checkout.session.completed',
      data: {
        object: {
          client_reference_id: 'user-1',
          customer: 'cus_1',
          subscription: 'sub_1',
          payment_status: 'no_payment_required',
        },
      },
    });
    expect(profileUpdate(state)).toMatchObject({ plan: 'pro', subscription_status: 'active' });
  });

  it('retrouve le profil par e-mail si client_reference_id est absent (Stripe Payment Link)', async () => {
    const state = newState();
    const admin = fakeAdmin(state);
    const result = await processStripeEvent(admin, {
      id: 'evt_5b',
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: 'cus_link_1',
          subscription: 'sub_link_1',
          payment_status: 'paid',
          customer_details: { email: 'A@B.TEST' },
        },
      },
    });
    expect(result).toMatchObject({ handled: true, userId: 'user-1' });
    expect(profileUpdate(state)).toMatchObject({
      plan: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cus_link_1',
      stripe_subscription_id: 'sub_link_1',
    });
  });
});

describe('webhook Stripe — préservation de current_period_end', () => {
  it('ne remplace pas une échéance connue par null', async () => {
    const state = newState({
      plan: 'pro',
      subscription_status: 'past_due',
      current_period_end: '2026-06-01T00:00:00.000Z',
      stripe_customer_id: 'cus_1',
    });
    const admin = fakeAdmin(state);
    await processStripeEvent(admin, {
      id: 'evt_6',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_1', customer: 'cus_1', status: 'past_due' } },
    });
    const patch = profileUpdate(state);
    expect(patch).toMatchObject({ plan: 'pro', subscription_status: 'past_due' });
    // L'échéance n'est pas écrasée : l'accès Pro court jusqu'au terme payé.
    expect(patch).not.toHaveProperty('current_period_end');
  });

  it('met à jour l’échéance quand Stripe la fournit', async () => {
    const state = newState({ stripe_customer_id: 'cus_1' });
    const admin = fakeAdmin(state);
    await processStripeEvent(admin, {
      id: 'evt_7',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_1',
          customer: 'cus_1',
          status: 'active',
          current_period_end: 1_800_000_000,
        },
      },
    });
    expect(profileUpdate(state)).toMatchObject({
      plan: 'pro',
      subscription_status: 'active',
      current_period_end: new Date(1_800_000_000 * 1000).toISOString(),
    });
  });

  it('rétrograde en Free sur customer.subscription.deleted', async () => {
    const state = newState({
      plan: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cus_1',
    });
    const admin = fakeAdmin(state);
    await processStripeEvent(admin, {
      id: 'evt_8',
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled' } },
    });
    expect(profileUpdate(state)).toMatchObject({
      plan: 'free',
      subscription_status: 'canceled',
      max_monitors: 3,
      min_interval_sec: 300,
    });
  });

  it('conserve Pro sur invoice.payment_failed (past_due)', async () => {
    const state = newState({ stripe_customer_id: 'cus_1' });
    const admin = fakeAdmin(state);
    await processStripeEvent(admin, {
      id: 'evt_9',
      type: 'invoice.payment_failed',
      data: { object: { customer: 'cus_1' } },
    });
    expect(profileUpdate(state)).toMatchObject({ plan: 'pro', subscription_status: 'past_due' });
  });
});
