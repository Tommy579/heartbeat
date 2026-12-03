/** Authentification des routes API : cookie Supabase ou Bearer token. */
import type { APIContext } from 'astro';
import type { User } from '@supabase/supabase-js';
import { ApiError } from '../../shared/errors';
import { readEnv, type ServerEnv } from './env';
import { createTokenClient } from './supabase';

export type SessionUser = User;

export interface Authenticated {
  user: User;
  env: ServerEnv;
}

export async function requireUser(context: APIContext): Promise<Authenticated> {
  const env = context.locals.env ?? readEnv().env;
  if (!env) {
    throw new ApiError('INTERNAL_ERROR', 'Configuration serveur incomplète.');
  }

  const authorization = context.request.headers.get('authorization');
  if (authorization?.toLowerCase().startsWith('bearer ')) {
    const token = authorization.slice(7).trim();
    if (!token) throw new ApiError('UNAUTHORIZED');
    const client = createTokenClient(env, token);
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) throw new ApiError('UNAUTHORIZED');
    return { user: data.user, env };
  }

  if (context.locals.user) return { user: context.locals.user, env };

  if (context.locals.supabase) {
    const { data, error } = await context.locals.supabase.auth.getUser();
    if (!error && data.user) return { user: data.user, env };
  }

  throw new ApiError('UNAUTHORIZED');
}
