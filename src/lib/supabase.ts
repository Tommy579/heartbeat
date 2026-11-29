/** Clients Supabase : service role (serveur) et client lié à un JWT utilisateur. */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ServerEnv } from './env';

export type AdminClient = SupabaseClient;

let cachedAdmin: { key: string; client: AdminClient } | null = null;

/** Client service role — jamais exposé au navigateur. */
export function getAdminClient(env: ServerEnv): AdminClient {
  const key = `${env.supabaseUrl}|${env.serviceRoleKey}`;
  if (!cachedAdmin || cachedAdmin.key !== key) {
    cachedAdmin = {
      key,
      client: createClient(env.supabaseUrl, env.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { headers: { 'x-heartbeat-runtime': 'server' } },
      }),
    };
  }
  return cachedAdmin.client;
}

/** Client anon lié à un access token (support `Authorization: Bearer`). */
export function createTokenClient(env: ServerEnv, accessToken: string): AdminClient {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/** Client navigateur (cookies partagés avec le SSR via @supabase/ssr). */
export function createBrowserSupabase(env: ServerEnv): AdminClient {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}
