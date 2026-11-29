import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { requireUser } from '../../../lib/auth';
import { json, runApi } from '../../../lib/http';
import { getProfile } from '../../../lib/monitors';
import { getAdminClient } from '../../../lib/supabase';

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PRICE_ID) {
      throw new ApiError('INTERNAL_ERROR', 'Facturation Stripe non configurée.');
    }

    const admin = getAdminClient(env);
    const profile = await getProfile(admin, user.id);

    const params = new URLSearchParams();
    params.set('mode', 'subscription');
    params.set('line_items[0][price]', env.STRIPE_PRICE_ID);
    params.set('line_items[0][quantity]', '1');
    params.set('success_url', `${env.siteUrl}/dashboard/billing?checkout=success`);
    params.set('cancel_url', `${env.siteUrl}/dashboard/billing?checkout=cancel`);
    params.set('client_reference_id', user.id);
    params.set('metadata[user_id]', user.id);
    params.set('subscription_data[metadata][user_id]', user.id);
    params.set('allow_promotion_codes', 'true');
    params.set('locale', 'fr');
    if (profile.stripe_customer_id) {
      params.set('customer', profile.stripe_customer_id);
    } else if (user.email) {
      params.set('customer_email', user.email);
    }

    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': `heartbeat-checkout-${user.id}-${Math.floor(Date.now() / 60_000)}`,
      },
      body: params.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const body = (await response.json().catch(() => null)) as
      | { url?: string; id?: string; error?: { message?: string } }
      | null;

    if (!response.ok || !body?.url) {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'stripe_checkout_failed',
          status: response.status,
          error: body?.error?.message,
        }),
      );
      throw new ApiError('INTERNAL_ERROR', body?.error?.message ?? 'Stripe a refusé la session.');
    }

    return json({ url: body.url, id: body.id ?? null });
  });
