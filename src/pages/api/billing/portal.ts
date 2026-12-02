import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { requireUser } from '../../../lib/auth';
import { json, runApi } from '../../../lib/http';
import { getProfile } from '../../../lib/monitors';
import { getAdminClient } from '../../../lib/supabase';

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    if (!env.STRIPE_SECRET_KEY) {
      throw new ApiError('INTERNAL_ERROR', 'Facturation Stripe non configurée.');
    }

    const admin = getAdminClient(env);
    const profile = await getProfile(admin, user.id);
    if (!profile.stripe_customer_id) {
      throw new ApiError('VALIDATION_ERROR', 'Aucun compte client Stripe associé.');
    }

    const params = new URLSearchParams();
    params.set('customer', profile.stripe_customer_id);
    params.set('return_url', `${env.siteUrl}/dashboard/billing`);

    const response = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const body = (await response.json().catch(() => null)) as
      | { url?: string; error?: { message?: string } }
      | null;

    if (!response.ok || !body?.url) {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'stripe_portal_failed',
          status: response.status,
          error: body?.error?.message,
        }),
      );
      throw new ApiError('INTERNAL_ERROR', body?.error?.message ?? 'Stripe a refusé la session portail.');
    }

    return json({ url: body.url });
  });
