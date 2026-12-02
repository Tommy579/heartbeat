/** Client Supabase navigateur — config injectée par le SSR dans <body data-*>. */
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

let cached: SupabaseClient | null = null;

export function browserSupabase(): SupabaseClient {
  if (cached) return cached;
  const body = document.body;
  const url = body.dataset.supabaseUrl ?? '';
  const key = body.dataset.supabaseAnon ?? '';
  if (!url || !key) {
    throw new Error('Configuration Supabase absente (rendu serveur incomplet).');
  }
  cached = createBrowserClient(url, key);
  return cached;
}

export function userId(): string | null {
  return document.body.dataset.userId ?? null;
}
