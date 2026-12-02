import { describe, expect, it, vi } from 'vitest';

vi.mock('astro:middleware', () => ({
  defineMiddleware: (fn: unknown) => fn,
}));

import { applySecurityHeaders, buildCsp } from '../../src/middleware';

/**
 * Reproduit la logique `isAsset` du middleware pour prouver que les chemins
 * applicatifs ne sont plus exemptés d'authentification.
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
  return /^\/[a-z0-9][a-z0-9._-]*\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|js|map|woff2?|ttf|txt|xml|webmanifest)$/i.test(
    pathname,
  );
}

describe('middleware — classification des assets', () => {
  it('sert les assets racine sans session', () => {
    for (const path of ['/favicon.svg', '/robots.txt', '/logo.png', '/og-image.jpg', '/app.css']) {
      expect(isAsset(path), path).toBe(true);
    }
  });

  it('sert les bundles Astro sans session', () => {
    expect(isAsset('/_astro/index.abc123.js')).toBe(true);
    expect(isAsset('/_image?href=x')).toBe(true);
  });

  it('n’exempte PLUS les routes applicatives à extension', () => {
    // Avant le durcissement, /\.[a-z0-9]{2,5}$/ laissait passer ces chemins.
    for (const path of [
      '/dashboard/secret.json',
      '/dashboard/export.csv',
      '/dashboard/data.xml',
      '/api/monitors/abc.json',
      '/dashboard/backup.sql',
    ]) {
      expect(isAsset(path), path).toBe(false);
    }
  });

  it('n’exempte pas les sous-dossiers arbitraires', () => {
    expect(isAsset('/dashboard/logo.png')).toBe(false);
    expect(isAsset('/admin/robots.txt')).toBe(false);
  });
});

describe('middleware — en-têtes de sécurité', () => {
  it('ajoute les en-têtes défensifs par défaut sans HSTS en HTTP local', () => {
    const res = applySecurityHeaders(new Response('ok'), {
      supabaseUrl: 'https://proj.supabase.co',
      siteUrl: 'http://localhost:4321',
    });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers.get('strict-transport-security')).toBeNull();

    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('https://proj.supabase.co');
    expect(csp).toContain('wss://proj.supabase.co');
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('active HSTS quand siteUrl est en HTTPS et préserve un Referrer-Policy existant', () => {
    const initial = new Response('ok', { headers: { 'referrer-policy': 'no-referrer' } });
    const res = applySecurityHeaders(initial, {
      supabaseUrl: 'https://proj.supabase.co',
      siteUrl: 'https://heartbeat.example.com',
    });
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('génère une CSP valide même sans configuration Supabase', () => {
    const csp = buildCsp(null);
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain('undefined');
  });
});
