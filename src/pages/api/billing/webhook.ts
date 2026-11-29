import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { parseStripeEvent, verifyStripeSignature } from '../../../../shared/stripe';
import { processStripeEvent } from '../../../lib/billing';
import { requireEnv } from '../../../lib/env';
import { json, readLimitedText, runApi } from '../../../lib/http';
import { getAdminClient } from '../../../lib/supabase';

export const prerender = false;

const BODY_LIMIT = 64 * 1024;

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const env = requireEnv();
    if (!env.STRIPE_WEBHOOK_SECRET) {
      throw new ApiError('INTERNAL_ERROR', 'STRIPE_WEBHOOK_SECRET non configuré.');
    }

    const rawBody = await readLimitedText(context.request, BODY_LIMIT);
    const check = verifyStripeSignature(
      rawBody,
      context.request.headers.get('stripe-signature'),
      env.STRIPE_WEBHOOK_SECRET,
    );
    if (!check.ok) {
      console.warn(
        JSON.stringify({ level: 'warn', msg: 'stripe_signature_rejected', reason: check.reason }),
      );
      throw new ApiError('INVALID_SIGNATURE', 'Signature Stripe invalide ou expirée.', undefined, 400);
    }

    const event = parseStripeEvent(rawBody);
    if (!event) throw new ApiError('VALIDATION_ERROR', 'JSON Stripe invalide.', undefined, 400);

    const result = await processStripeEvent(getAdminClient(env), event);
    if (!result.handled) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: 'stripe_event_unhandled',
          reason: result.reason,
          event_id: event.id,
        }),
      );
    }
    return json({ received: true, handled: result.handled });
  });
