/** Webhooks Stripe : idempotence, mapping des événements, quotas (§2.9, §4). */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../../shared/errors';
import {
  normalizeSubscriptionStatus,
  stripeId,
  stripePeriodEnd,
  type StripeEventLike,
} from '../../shared/stripe';
import type { MonitorRow, ProfileRow } from '../../shared/types';
import { dbErrorToApi } from './monitors';

export interface BillingResult {
  handled: boolean;
  reason?: string;
  userId?: string | null;
}

const PRO_LIMITS = { max_monitors: 50, min_interval_sec: 30 };
const FREE_LIMITS = { max_monitors: 3, min_interval_sec: 300 };

export async function processStripeEvent(
  admin: SupabaseClient,
  event: StripeEventLike,
  now: Date = new Date(),
): Promise<BillingResult> {
  const eventId = typeof event.id === 'string' ? event.id : '';
  const eventType = typeof event.type === 'string' ? event.type : '';
  if (!eventId || !eventType) {
    throw new ApiError('VALIDATION_ERROR', 'Événement Stripe invalide (id/type manquant).');
  }
  const object = event.data?.object;
  if (!object || typeof object !== 'object') {
    throw new ApiError('VALIDATION_ERROR', 'Événement Stripe sans data.object.');
  }

  // Idempotence: la clé primaire event_id absorbe les rejeux Stripe.
  const inserted = await admin
    .from('billing_events')
    .insert({ event_id: eventId, event_type: eventType, payload: event })
    .select('event_id')
    .single();

  if (inserted.error) {
    if (inserted.error.code === '23505') return { handled: true, reason: 'duplicate' };
    throw dbErrorToApi(inserted.error);
  }

  let result: BillingResult;
  try {
    result = await dispatch(admin, eventType, object, now);
  } catch (error) {
    // L'événement restera tracé mais Stripe doit réessayer : on retire la clé
    // d'idempotence pour permettre le rejeu.
    await admin.from('billing_events').delete().eq('event_id', eventId);
    throw error;
  }

  if (result.userId) {
    await admin.from('billing_events').update({ user_id: result.userId }).eq('event_id', eventId);
  }
  return result;
}

async function dispatch(
  admin: SupabaseClient,
  eventType: string,
  object: Record<string, unknown>,
  now: Date,
): Promise<BillingResult> {
  switch (eventType) {
    case 'checkout.session.completed':
      return handleCheckoutCompleted(admin, object, now);
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      return handleSubscriptionUpsert(admin, object);
    case 'customer.subscription.deleted':
      return handleSubscriptionDeleted(admin, object);
    case 'invoice.payment_failed':
      return handlePaymentFailed(admin, object);
    case 'invoice.paid':
      return handleInvoicePaid(admin, object);
    default:
      return { handled: false, reason: `unhandled_event:${eventType}` };
  }
}

async function findProfile(
  admin: SupabaseClient,
  criteria: {
    userId?: string | null;
    customerId?: string | null;
    subscriptionId?: string | null;
    email?: string | null;
  },
): Promise<ProfileRow | null> {
  if (criteria.userId) {
    const { data, error } = await admin
      .from('users_profiles')
      .select('*')
      .eq('id', criteria.userId)
      .maybeSingle();
    if (error) throw dbErrorToApi(error);
    if (data) return data as ProfileRow;
  }
  if (criteria.customerId) {
    const { data, error } = await admin
      .from('users_profiles')
      .select('*')
      .eq('stripe_customer_id', criteria.customerId)
      .maybeSingle();
    if (error) throw dbErrorToApi(error);
    if (data) return data as ProfileRow;
  }
  if (criteria.subscriptionId) {
    const { data, error } = await admin
      .from('users_profiles')
      .select('*')
      .eq('stripe_subscription_id', criteria.subscriptionId)
      .maybeSingle();
    if (error) throw dbErrorToApi(error);
    if (data) return data as ProfileRow;
  }
  if (criteria.email) {
    const normalizedEmail = criteria.email.trim().toLowerCase();
    if (normalizedEmail) {
      const { data, error } = await admin
        .from('users_profiles')
        .select('*')
        .eq('email', normalizedEmail)
        .maybeSingle();
      if (error) throw dbErrorToApi(error);
      if (data) return data as ProfileRow;
    }
  }
  return null;
}

async function handleCheckoutCompleted(
  admin: SupabaseClient,
  session: Record<string, unknown>,
  _now: Date,
): Promise<BillingResult> {
  const metadata = (session.metadata ?? {}) as Record<string, unknown>;
  const customerDetails = (session.customer_details ?? {}) as Record<string, unknown>;
  const userId = typeof session.client_reference_id === 'string'
    ? session.client_reference_id
    : typeof metadata.user_id === 'string'
      ? metadata.user_id
      : null;
  const customerId = stripeId(session.customer);
  const subscriptionId = stripeId(session.subscription);
  const customerEmail = typeof customerDetails.email === 'string'
    ? customerDetails.email
    : typeof session.customer_email === 'string'
      ? session.customer_email
      : null;

  // Une session de checkout peut être « completed » sans paiement encaissé
  // (moyens de paiement différés : SEPA, virement…). Accorder Pro dans ce cas
  // ouvrirait le service gratuitement : on attend `invoice.paid` /
  // `customer.subscription.updated` pour l'activation.
  const paymentStatus = typeof session.payment_status === 'string' ? session.payment_status : null;
  if (paymentStatus !== null && paymentStatus !== 'paid' && paymentStatus !== 'no_payment_required') {
    const profile = await findProfile(admin, { userId, customerId, email: customerEmail });
    if (!profile) return { handled: false, reason: 'customer_inconnu' };
    // On lie tout de même les identifiants Stripe pour que les événements
    // suivants retrouvent le profil, sans toucher au plan.
    const { error } = await admin
      .from('users_profiles')
      .update({
        ...(customerId ? { stripe_customer_id: customerId } : {}),
        ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
      })
      .eq('id', profile.id);
    if (error) throw dbErrorToApi(error);
    return { handled: true, reason: `payment_status:${paymentStatus}`, userId: profile.id };
  }

  const profile = await findProfile(admin, { userId, customerId, email: customerEmail });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: 'pro',
      subscription_status: 'active',
      ...(customerId ? { stripe_customer_id: customerId } : {}),
      ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
      ...PRO_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);
  return { handled: true, userId: profile.id };
}

function subscriptionPeriodEnd(subscription: Record<string, unknown>): string | null {
  const direct = stripePeriodEnd(subscription.current_period_end);
  if (direct) return direct;
  const items = subscription.items as { data?: Array<Record<string, unknown>> } | undefined;
  const first = items?.data?.[0];
  if (first) {
    const period = first.current_period_end ?? (first.period as Record<string, unknown> | undefined)?.end;
    return stripePeriodEnd(period);
  }
  return null;
}

async function handleSubscriptionUpsert(
  admin: SupabaseClient,
  subscription: Record<string, unknown>,
): Promise<BillingResult> {
  const customerId = stripeId(subscription.customer);
  const subscriptionId = stripeId(subscription.id);
  const profile = await findProfile(admin, { customerId, subscriptionId });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const status = normalizeSubscriptionStatus(subscription.status);
  const periodEnd = subscriptionPeriodEnd(subscription);
  const keepPro = status === 'active' || status === 'trialing' || status === 'past_due';
  const limits = keepPro ? PRO_LIMITS : FREE_LIMITS;

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: keepPro ? 'pro' : 'free',
      subscription_status: status,
      // Ne jamais écraser une échéance connue par `null` : un événement Stripe
      // partiel ferait perdre l'accès Pro d'un `past_due` avant terme (§4.3).
      ...(periodEnd ? { current_period_end: periodEnd } : {}),
      ...(customerId ? { stripe_customer_id: customerId } : {}),
      ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
      ...limits,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);

  if (!keepPro) await pauseExcessMonitors(admin, profile.id);
  return { handled: true, userId: profile.id };
}

async function handleSubscriptionDeleted(
  admin: SupabaseClient,
  subscription: Record<string, unknown>,
): Promise<BillingResult> {
  const customerId = stripeId(subscription.customer);
  const subscriptionId = stripeId(subscription.id);
  const profile = await findProfile(admin, { customerId, subscriptionId });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: 'free',
      subscription_status: 'canceled',
      ...FREE_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);

  await pauseExcessMonitors(admin, profile.id);
  return { handled: true, userId: profile.id };
}

async function handlePaymentFailed(
  admin: SupabaseClient,
  invoice: Record<string, unknown>,
): Promise<BillingResult> {
  const customerId = stripeId(invoice.customer);
  const profile = await findProfile(admin, { customerId });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const periodEnd = invoicePeriodEnd(invoice);
  const { error } = await admin
    .from('users_profiles')
    .update({
      subscription_status: 'past_due',
      plan: 'pro',
      ...(periodEnd ? { current_period_end: periodEnd } : {}),
      ...PRO_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);
  return { handled: true, userId: profile.id };
}

async function handleInvoicePaid(
  admin: SupabaseClient,
  invoice: Record<string, unknown>,
): Promise<BillingResult> {
  const customerId = stripeId(invoice.customer);
  const profile = await findProfile(admin, { customerId });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const periodEnd = invoicePeriodEnd(invoice);
  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: 'pro',
      subscription_status: 'active',
      ...(periodEnd ? { current_period_end: periodEnd } : {}),
      ...PRO_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);
  return { handled: true, userId: profile.id };
}

function invoicePeriodEnd(invoice: Record<string, unknown>): string | null {
  const lines = invoice.lines as { data?: Array<Record<string, unknown>> } | undefined;
  const first = lines?.data?.[0];
  if (!first) return null;
  const period = first.period as Record<string, unknown> | undefined;
  return stripePeriodEnd(period?.end ?? first.period);
}

/** §4.4 : au-delà de 3 monitors en Free, les plus récents sont mis en pause. */
export async function pauseExcessMonitors(admin: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('monitors')
    .select('id, created_at, paused, needs_review')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throw dbErrorToApi(error);

  const rows = (data ?? []) as Array<Pick<MonitorRow, 'id' | 'created_at' | 'paused' | 'needs_review'>>;
  const excess = rows.slice(3).map((row) => row.id);
  if (excess.length === 0) return [];

  const { error: updateError } = await admin
    .from('monitors')
    .update({ paused: true, needs_review: true, needs_review_reason: 'plan_downgrade' })
    .in('id', excess)
    .eq('user_id', userId);
  if (updateError) throw dbErrorToApi(updateError);
  return excess;
}
