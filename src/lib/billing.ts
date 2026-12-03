/** Webhooks Polar & Stripe : idempotence, mapping des événements, quotas (§2.9, §4). */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../../shared/errors';
import type { SubscriptionStatus } from '../../shared/plan';
import { normalizePolarStatus } from '../../shared/polar';
import {
  normalizeSubscriptionStatus,
  stripeId,
  stripePeriodEnd,
  type StripeEventLike,
} from '../../shared/stripe';
import type { MonitorRow, ProfileRow } from '../../shared/types';
import { dbErrorToApi } from './monitors';

export interface PolarWebhookEvent {
  type: string;
  timestamp?: string;
  data: Record<string, unknown>;
}

export function parsePolarEvent(rawBody: string): PolarWebhookEvent | null {
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.type !== 'string' || obj.type.trim() === '') return null;
    if (!obj.data || typeof obj.data !== 'object' || Array.isArray(obj.data)) return null;
    return {
      type: obj.type.trim(),
      timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : undefined,
      data: obj.data as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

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

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parsePolarTimestamp(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

function mapPolarStatusToDb(status: unknown): SubscriptionStatus {
  const normalized = normalizePolarStatus(status);
  return normalized === 'incomplete' ? 'inactive' : normalized;
}

function extractPolarIdentifiers(
  data: Record<string, unknown>,
  kind: 'subscription' | 'order' | 'checkout',
): {
  userId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  email: string | null;
  periodEnd: string | null;
} {
  const customer = asRecord(data.customer);
  const user = asRecord(data.user);
  const metadata = asRecord(data.metadata);
  const customerMetadata = asRecord(data.customer_metadata);
  const customFieldData = asRecord(data.custom_field_data);
  const subscription = asRecord(data.subscription);

  const userId =
    nonEmptyString(customer?.external_id) ??
    nonEmptyString(data.external_customer_id) ??
    nonEmptyString(metadata?.userId) ??
    nonEmptyString(metadata?.user_id) ??
    nonEmptyString(metadata?.reference_id) ??
    nonEmptyString(customerMetadata?.userId) ??
    nonEmptyString(customerMetadata?.user_id) ??
    nonEmptyString(customerMetadata?.reference_id) ??
    nonEmptyString(customFieldData?.reference_id) ??
    nonEmptyString(data.reference_id);

  const customerId = nonEmptyString(data.customer_id) ?? nonEmptyString(customer?.id);

  const subscriptionId =
    kind === 'subscription'
      ? nonEmptyString(data.id)
      : nonEmptyString(data.subscription_id) ?? nonEmptyString(subscription?.id);

  const email =
    nonEmptyString(customer?.email) ??
    nonEmptyString(data.customer_email) ??
    nonEmptyString(user?.email) ??
    nonEmptyString(data.email);

  const periodEnd =
    parsePolarTimestamp(data.current_period_end) ??
    parsePolarTimestamp(data.ends_at) ??
    parsePolarTimestamp(subscription?.current_period_end);

  return { userId, customerId, subscriptionId, email, periodEnd };
}

export async function processPolarEvent(
  admin: SupabaseClient,
  event: PolarWebhookEvent,
  webhookId?: string,
  _now: Date = new Date(),
): Promise<BillingResult> {
  const eventType = typeof event.type === 'string' ? event.type.trim() : '';
  const data = asRecord(event.data);
  if (!eventType || !data) {
    throw new ApiError('VALIDATION_ERROR', 'Événement Polar invalide (type/data manquant).');
  }

  const rawId =
    nonEmptyString(webhookId) ??
    `${eventType}:${nonEmptyString(data.id) ?? 'unknown'}:${nonEmptyString(event.timestamp) ?? Date.now()}`;
  const eventId = rawId.startsWith('polar:') ? rawId : `polar:${rawId}`;

  // Idempotence : la clé primaire event_id absorbe les rejeux Polar.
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
    result = await dispatchPolar(admin, eventType, data);
  } catch (error) {
    await admin.from('billing_events').delete().eq('event_id', eventId);
    throw error;
  }

  if (result.userId) {
    await admin.from('billing_events').update({ user_id: result.userId }).eq('event_id', eventId);
  }
  return result;
}

async function dispatchPolar(
  admin: SupabaseClient,
  eventType: string,
  data: Record<string, unknown>,
): Promise<BillingResult> {
  switch (eventType) {
    case 'subscription.active':
      return handlePolarSubscriptionActive(admin, data);
    case 'subscription.created':
    case 'subscription.updated':
      return handlePolarSubscriptionUpsert(admin, data);
    case 'subscription.canceled':
    case 'subscription.revoked':
      return handlePolarSubscriptionCanceled(admin, data);
    case 'order.created':
    case 'order.paid':
      return handlePolarOrder(admin, data);
    case 'checkout.updated':
      return handlePolarCheckoutUpdated(admin, data);
    default:
      return { handled: false, reason: `unhandled_event:${eventType}` };
  }
}

async function handlePolarSubscriptionActive(
  admin: SupabaseClient,
  data: Record<string, unknown>,
): Promise<BillingResult> {
  const { userId, customerId, subscriptionId, email, periodEnd } = extractPolarIdentifiers(
    data,
    'subscription',
  );
  const profile = await findProfile(admin, { userId, customerId, subscriptionId, email });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: 'pro',
      subscription_status: 'active',
      ...(periodEnd ? { current_period_end: periodEnd } : {}),
      ...(customerId ? { stripe_customer_id: customerId } : {}),
      ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
      ...PRO_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);
  return { handled: true, userId: profile.id };
}

async function handlePolarSubscriptionUpsert(
  admin: SupabaseClient,
  data: Record<string, unknown>,
): Promise<BillingResult> {
  const { userId, customerId, subscriptionId, email, periodEnd } = extractPolarIdentifiers(
    data,
    'subscription',
  );
  const profile = await findProfile(admin, { userId, customerId, subscriptionId, email });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const status = mapPolarStatusToDb(data.status);
  const keepPro = status === 'active' || status === 'trialing' || status === 'past_due';
  const limits = keepPro ? PRO_LIMITS : FREE_LIMITS;

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: keepPro ? 'pro' : 'free',
      subscription_status: status,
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

async function handlePolarSubscriptionCanceled(
  admin: SupabaseClient,
  data: Record<string, unknown>,
): Promise<BillingResult> {
  const { userId, customerId, subscriptionId, email, periodEnd } = extractPolarIdentifiers(
    data,
    'subscription',
  );
  const profile = await findProfile(admin, { userId, customerId, subscriptionId, email });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: 'free',
      subscription_status: 'canceled',
      ...(periodEnd ? { current_period_end: periodEnd } : {}),
      ...(customerId ? { stripe_customer_id: customerId } : {}),
      ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
      ...FREE_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);

  await pauseExcessMonitors(admin, profile.id);
  return { handled: true, userId: profile.id };
}

async function handlePolarOrder(
  admin: SupabaseClient,
  data: Record<string, unknown>,
): Promise<BillingResult> {
  const { userId, customerId, subscriptionId, email, periodEnd } = extractPolarIdentifiers(
    data,
    'order',
  );
  const profile = await findProfile(admin, { userId, customerId, subscriptionId, email });
  if (!profile) return { handled: false, reason: 'customer_inconnu' };

  const rawStatus = nonEmptyString(data.status)?.toLowerCase() ?? null;
  const isUnpaid =
    data.paid === false || (rawStatus !== null && rawStatus !== 'paid' && rawStatus !== 'succeeded');

  if (isUnpaid) {
    if (customerId || subscriptionId) {
      const { error } = await admin
        .from('users_profiles')
        .update({
          ...(customerId ? { stripe_customer_id: customerId } : {}),
          ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
        })
        .eq('id', profile.id);
      if (error) throw dbErrorToApi(error);
    }
    return { handled: true, reason: `order_status:${rawStatus ?? 'unpaid'}`, userId: profile.id };
  }

  const { error } = await admin
    .from('users_profiles')
    .update({
      plan: 'pro',
      subscription_status: 'active',
      ...(periodEnd ? { current_period_end: periodEnd } : {}),
      ...(customerId ? { stripe_customer_id: customerId } : {}),
      ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
      ...PRO_LIMITS,
    })
    .eq('id', profile.id);
  if (error) throw dbErrorToApi(error);
  return { handled: true, userId: profile.id };
}

async function handlePolarCheckoutUpdated(
  admin: SupabaseClient,
  data: Record<string, unknown>,
): Promise<BillingResult> {
  const { userId, customerId, subscriptionId, email } = extractPolarIdentifiers(data, 'checkout');
  const status = nonEmptyString(data.status)?.toLowerCase() ?? 'unknown';
  const profile = await findProfile(admin, { userId, customerId, subscriptionId, email });

  if (status !== 'succeeded') {
    if (profile && (customerId || subscriptionId)) {
      const { error } = await admin
        .from('users_profiles')
        .update({
          ...(customerId ? { stripe_customer_id: customerId } : {}),
          ...(subscriptionId ? { stripe_subscription_id: subscriptionId } : {}),
        })
        .eq('id', profile.id);
      if (error) throw dbErrorToApi(error);
    }
    return { handled: true, reason: `checkout_status:${status}`, userId: profile?.id ?? null };
  }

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
