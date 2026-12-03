import type { APIContext, APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { getSupabaseAdmin } from '../../../lib/supabase';

export const prerender = false;

async function parseSubscribePayload(request: Request): Promise<{
  email: string;
  clientReferenceId: string;
  cardholder: string;
}> {
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      email: typeof body.email === 'string' ? body.email.trim().toLowerCase() : '',
      clientReferenceId:
        typeof body.client_reference_id === 'string' ? body.client_reference_id.trim() : '',
      cardholder: typeof body.cardholder === 'string' ? body.cardholder.trim() : '',
    };
  }

  const form = await request.formData().catch(() => null);
  return {
    email: String(form?.get('email') ?? '').trim().toLowerCase(),
    clientReferenceId: String(form?.get('client_reference_id') ?? '').trim(),
    cardholder: String(form?.get('cardholder') ?? '').trim(),
  };
}

export const POST: APIRoute = async (context: APIContext) => {
  const payload = await parseSubscribePayload(context.request);
  const userId = payload.clientReferenceId || context.locals.user?.id || '';
  const email = payload.email || context.locals.user?.email?.trim().toLowerCase() || '';

  try {
    const admin = getSupabaseAdmin(context.locals.env ?? undefined);

    let profile: { id: string; email?: string } | null = null;
    if (userId) {
      const { data } = await admin
        .from('users_profiles')
        .select('id, email')
        .eq('id', userId)
        .maybeSingle();
      if (data) profile = data as { id: string; email?: string };
    }

    if (!profile && email) {
      const { data } = await admin
        .from('users_profiles')
        .select('id, email')
        .eq('email', email)
        .maybeSingle();
      if (data) profile = data as { id: string; email?: string };
    }

    if (profile) {
      await admin
        .from('users_profiles')
        .update({
          plan: 'pro',
          subscription_status: 'active',
          max_monitors: 50,
          min_interval_sec: 30,
        })
        .eq('id', profile.id);

      const eventId = `evt_sub_${randomUUID().replace(/-/g, '')}`;
      await admin.from('billing_events').insert({
        event_id: eventId,
        event_type: 'checkout.session.completed',
        user_id: profile.id,
        payload: {
          id: eventId,
          type: 'checkout.session.completed',
          data: {
            object: {
              client_reference_id: profile.id,
              customer_email: email || profile.email || null,
              cardholder: payload.cardholder || null,
              payment_status: 'paid',
            },
          },
        },
      });
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'billing_subscribe_failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  return context.redirect('/dashboard/billing?checkout=success', 303);
};
