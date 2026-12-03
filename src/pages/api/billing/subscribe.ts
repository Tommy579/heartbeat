import type { APIContext, APIRoute } from 'astro';
import {
  buildPolarCheckoutLink,
  DEFAULT_POLAR_CHECKOUT_LINK,
} from '../../../../shared/polar';
import { readEnv } from '../../../lib/env';

export const prerender = false;

async function extractSubscribeHints(request: Request): Promise<{
  email: string | null;
  userId: string | null;
}> {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const url = new URL(request.url);
    return {
      email: url.searchParams.get('customer_email') ?? url.searchParams.get('email'),
      userId: url.searchParams.get('reference_id') ?? url.searchParams.get('client_reference_id'),
    };
  }

  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      email: typeof body.email === 'string'
        ? body.email
        : typeof body.customer_email === 'string'
          ? body.customer_email
          : null,
      userId: typeof body.reference_id === 'string'
        ? body.reference_id
        : typeof body.client_reference_id === 'string'
          ? body.client_reference_id
          : null,
    };
  }

  const form = await request.formData().catch(() => null);
  const rawEmail = form?.get('email') ?? form?.get('customer_email');
  const rawUserId = form?.get('reference_id') ?? form?.get('client_reference_id');
  return {
    email: typeof rawEmail === 'string' ? rawEmail : null,
    userId: typeof rawUserId === 'string' ? rawUserId : null,
  };
}

async function handleLegacySubscribe(context: APIContext): Promise<Response> {
  const env = context.locals.env ?? readEnv().env;
  const hints = await extractSubscribeHints(context.request);
  const email = hints.email?.trim() || context.locals.user?.email || null;
  const userId = hints.userId?.trim() || context.locals.user?.id || null;

  const checkoutLink = env?.POLAR_CHECKOUT_LINK ?? DEFAULT_POLAR_CHECKOUT_LINK;
  const checkoutUrl = buildPolarCheckoutLink(
    { email, userId },
    { POLAR_CHECKOUT_LINK: checkoutLink },
  );

  const accept = context.request.headers.get('accept') ?? '';
  if (accept.toLowerCase().includes('application/json')) {
    return new Response(
      JSON.stringify({
        error: {
          code: 'GONE',
          message: 'Souscription directe désactivée. Utilisez Polar Checkout via /api/billing/checkout.',
        },
        checkout_url: checkoutUrl,
      }),
      {
        status: 410,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      },
    );
  }

  return context.redirect(checkoutUrl, 303);
}

export const POST: APIRoute = handleLegacySubscribe;
export const GET: APIRoute = handleLegacySubscribe;
