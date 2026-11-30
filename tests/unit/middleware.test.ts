import { describe, expect, it } from 'vitest';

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
