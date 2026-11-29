import { defineMiddleware } from 'astro:middleware';
import { createServerClient, parseCookieHeader } from '@supabase/ssr';
import { readEnv } from './lib/env';

const PUBLIC_PATHS = ['/api/ping/', '/api/billing/webhook', '/api/health'];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

function isAsset(pathname: string): boolean {
  return (
    pathname.startsWith('/_astro/') ||
    pathname.startsWith('/_image') ||
    pathname === '/favicon.svg' ||
    pathname === '/robots.txt' ||
    /\.[a-z0-9]{2,5}$/i.test(pathname)
  );
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const { env, error } = readEnv();

  context.locals.env = env;
  context.locals.envError = error;
  context.locals.user = null;
  context.locals.supabase = null;

  if (isAsset(pathname) || isPublic(pathname) || !env) {
    return next();
  }

  const supabase = createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll: () => {
        const header = context.request.headers.get('cookie') ?? '';
        return parseCookieHeader(header).map(({ name, value }) => ({ name, value: value ?? '' }));
      },
      setAll: (cookiesToSet) => {
        for (const { name, value, options } of cookiesToSet) {
          context.cookies.set(name, value, options);
        }
      },
    },
  });

  context.locals.supabase = supabase;

  let user = null;
  try {
    const { data } = await supabase.auth.getUser();
    user = data.user ?? null;
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'auth_refresh_failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  context.locals.user = user;

  if (pathname.startsWith('/dashboard') && !user) {
    const next = encodeURIComponent(pathname + context.url.search);
    return context.redirect(`/login?next=${next}`);
  }

  const response = await next();
  if (pathname.startsWith('/dashboard') || pathname.startsWith('/api/')) {
    response.headers.set('cache-control', 'private, no-store');
  }
  return response;
});
