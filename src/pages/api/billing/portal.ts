import type { APIContext, APIRoute } from 'astro';
import {
  createPolarCustomerPortalUrl,
  DEFAULT_POLAR_PORTAL_URL,
  type PolarEnvSource,
} from '../../../../shared/polar';
import { requireUser } from '../../../lib/auth';
import { readEnv, type ServerEnv } from '../../../lib/env';
import { json, runApi } from '../../../lib/http';
import { getProfile } from '../../../lib/monitors';
import { getAdminClient } from '../../../lib/supabase';

export const prerender = false;

function getPolarPortalFallbackUrl(env: ServerEnv | null | undefined): string {
  const slug = env?.POLAR_ORG_SLUG?.trim();
  return slug ? `https://polar.sh/${encodeURIComponent(slug)}/portal` : DEFAULT_POLAR_PORTAL_URL;
}

function toPolarEnv(env: ServerEnv): PolarEnvSource {
  return {
    POLAR_ACCESS_TOKEN: env.POLAR_ACCESS_TOKEN,
    POLAR_SERVER: process.env.POLAR_SERVER,
  };
}

async function resolvePolarPortalUrl(env: ServerEnv, userId: string): Promise<string> {
  const fallbackUrl = getPolarPortalFallbackUrl(env);
  if (!env.POLAR_ACCESS_TOKEN) {
    return fallbackUrl;
  }

  const polarEnv = toPolarEnv(env);
  let polarCustomerId: string | null = null;
  try {
    const profile = await getProfile(getAdminClient(env), userId);
    const storedId = profile.stripe_customer_id?.trim() ?? '';
    if (storedId && !storedId.startsWith('cus_')) {
      polarCustomerId = storedId;
    }
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        msg: 'polar_portal_profile_lookup_failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  if (polarCustomerId) {
    try {
      return await createPolarCustomerPortalUrl({ customerId: polarCustomerId }, polarEnv);
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: 'polar_portal_customer_id_failed',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  try {
    return await createPolarCustomerPortalUrl({ externalCustomerId: userId }, polarEnv);
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        msg: 'polar_portal_session_fallback',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return fallbackUrl;
  }
}

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const url = await resolvePolarPortalUrl(env, user.id);
    return json({ url });
  });

export const GET: APIRoute = async (context: APIContext) => {
  const env = context.locals.env ?? readEnv().env;
  const user = context.locals.user;

  if (!user) {
    return context.redirect('/login?next=/dashboard/billing', 303);
  }

  if (!env) {
    return context.redirect(DEFAULT_POLAR_PORTAL_URL, 303);
  }

  const url = await resolvePolarPortalUrl(env, user.id);
  return context.redirect(url, 303);
};
