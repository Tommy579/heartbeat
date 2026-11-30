import { defineMiddleware } from 'astro:middleware';
import { createServerClient, parseCookieHeader } from '@supabase/ssr';
import { readEnv } from './lib/env';

const PUBLIC_PATHS = ['/api/ping/', '/api/billing/webhook', '/api/health'];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

/**
 * Fichiers statiques servis sans session.
 * Volontairement restreint : un test « contient une extension » laisserait
 * passer `/dashboard/secret.json`, ce qui contournerait l'authentification.
 */
const ASSET_PREFIXES = ['/_astro/', '/_image', '/_server-islands/'];
const ASSET_FILES = new Set([
  '/favicon.svg',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/manifest.webmanifest',
  '/site.webmanifest',
  '/apple-touch-icon.png',
]);

function isAsset(pathname: string): boolean {
  if (ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true;
  if (ASSET_FILES.has(pathname)) return true;
  // Assets racine uniquement (pas de sous-dossier) : /logo.png, /og-image.jpg…
  return /^\/[a-z0-9][a-z0-9._-]*\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|js|map|woff2?|ttf|txt|xml|webmanifest)$/i.test(
    pathname,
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
