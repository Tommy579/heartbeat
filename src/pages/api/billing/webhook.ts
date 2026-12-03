import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { verifyPolarWebhook } from '../../../../shared/polar';
import { parseStripeEvent, verifyStripeSignature } from '../../../../shared/stripe';
import { parsePolarEvent, processPolarEvent, processStripeEvent } from '../../../lib/billing';
import { requireEnv } from '../../../lib/env';
import { json, readLimitedText, runApi } from '../../../lib/http';
import { getAdminClient } from '../../../lib/supabase';

export const prerender = false;

const BODY_LIMIT = 64 * 1024;

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const env = requireEnv();
    const rawBody = await readLimitedText(context.request, BODY_LIMIT);
    const stripeSignature = context.request.headers.get('stripe-signature');

    // Compatibilité Stripe si un webhook Stripe signé arrive explicitement.
    if (stripeSignature && env.STRIPE_WEBHOOK_SECRET) {
      const check = verifyStripeSignature(rawBody, stripeSignature, env.STRIPE_WEBHOOK_SECRET);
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
    }

    if (!env.POLAR_WEBHOOK_SECRET) {
      throw new ApiError('INTERNAL_ERROR', 'POLAR_WEBHOOK_SECRET non configuré.');
    }

    const check = verifyPolarWebhook(rawBody, context.request.headers, env.POLAR_WEBHOOK_SECRET);
    if (!check.ok) {
      console.warn(
        JSON.stringify({ level: 'warn', msg: 'polar_signature_rejected', reason: check.reason }),
      );
      throw new ApiError('INVALID_SIGNATURE', 'Signature Polar invalide ou expirée.', undefined, 400);
    }

    const event = parsePolarEvent(rawBody);
    if (!event) {
      throw new ApiError('VALIDATION_ERROR', 'JSON Polar invalide.', undefined, 400);
    }

    const webhookId = context.request.headers.get('webhook-id')?.trim() ?? '';
    const result = await processPolarEvent(getAdminClient(env), event, webhookId);
    if (!result.handled) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: 'polar_event_unhandled',
          reason: result.reason,
          event_type: event.type,
          webhook_id: webhookId,
        }),
      );
    }
    return json({ received: true, handled: result.handled });
  });
