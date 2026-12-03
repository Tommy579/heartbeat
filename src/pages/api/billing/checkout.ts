import type { APIContext, APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import {
  buildPolarCheckoutLink,
  createPolarCheckoutSession,
  DEFAULT_POLAR_CHECKOUT_LINK,
  DEFAULT_POLAR_PRODUCT_ID,
  type PolarEnvSource,
} from '../../../../shared/polar';
import { requireUser, type SessionUser } from '../../../lib/auth';
import { readEnv, type ServerEnv } from '../../../lib/env';
import { json, runApi } from '../../../lib/http';

export const prerender = false;

function toPolarEnv(env: ServerEnv | null | undefined): PolarEnvSource {
  return {
    POLAR_ACCESS_TOKEN: env?.POLAR_ACCESS_TOKEN,
    POLAR_PRODUCT_ID: env?.POLAR_PRODUCT_ID ?? DEFAULT_POLAR_PRODUCT_ID,
    POLAR_CHECKOUT_LINK: env?.POLAR_CHECKOUT_LINK ?? DEFAULT_POLAR_CHECKOUT_LINK,
    POLAR_SERVER: process.env.POLAR_SERVER,
  };
}

async function createCheckoutSession(
  env: ServerEnv,
  user: SessionUser,
): Promise<{ url: string; id: string | null }> {
  try {
    return await createPolarCheckoutSession(
      {
        email: user.email,
        userId: user.id,
        successUrl: `${env.siteUrl}/dashboard/billing?checkout=success`,
        returnUrl: `${env.siteUrl}/dashboard/billing?checkout=cancel`,
      },
      toPolarEnv(env),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'polar_checkout_failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    throw new ApiError('INTERNAL_ERROR', 'Polar a refusé la création de la session de paiement.');
  }
}

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const session = await createCheckoutSession(env, user);
    return json(session);
  });

export const GET: APIRoute = async (context: APIContext) => {
  const env = context.locals.env ?? readEnv().env;
  const user = context.locals.user;
  const polarEnv = toPolarEnv(env);

  if (!user) {
    return context.redirect(buildPolarCheckoutLink({}, polarEnv), 303);
  }

  if (env) {
    try {
      const session = await createCheckoutSession(env, user);
      return context.redirect(session.url, 303);
    } catch {
      return context.redirect(
        buildPolarCheckoutLink({ email: user.email, userId: user.id }, polarEnv),
        303,
      );
    }
  }

  return context.redirect(
    buildPolarCheckoutLink({ email: user.email, userId: user.id }, polarEnv),
    303,
  );
};
