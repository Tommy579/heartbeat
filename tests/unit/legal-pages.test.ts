import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { GET, PUBLIC_ROUTES } from '../../src/pages/sitemap.xml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (relative: string) => readFileSync(`${root}${relative}`, 'utf8');
/** Source brute + version à espaces normalisés (le texte est replié sur plusieurs lignes). */
const readFlat = (relative: string) => read(relative).replace(/\s+/g, ' ');

describe('pages légales', () => {
  it('expose /terms, /privacy et /mentions-legales dans le sitemap', () => {
    expect(PUBLIC_ROUTES).toContain('/terms');
    expect(PUBLIC_ROUTES).toContain('/privacy');
    expect(PUBLIC_ROUTES).toContain('/mentions-legales');
  });

  it('génère un sitemap XML contenant les routes légales', async () => {
    const response = await GET({
      locals: { env: { siteUrl: 'https://heartbeat.example' } },
      url: new URL('https://heartbeat.example/sitemap.xml'),
    } as never);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/xml');

    const xml = await response.text();
    expect(xml).toContain('<loc>https://heartbeat.example/terms</loc>');
    expect(xml).toContain('<loc>https://heartbeat.example/privacy</loc>');
    expect(xml).toContain('<loc>https://heartbeat.example/mentions-legales</loc>');
  });

  it('les pages légales utilisent BaseLayout et le design system', () => {
    for (const page of ['src/pages/terms.astro', 'src/pages/privacy.astro', 'src/pages/mentions-legales.astro']) {
      const source = read(page);
      expect(source).toContain("import BaseLayout from '../layouts/BaseLayout.astro'");
      expect(source).toContain('<BaseLayout');
      expect(source).toContain('container container-narrow page');
      expect(source).toContain('page-header');
    }
  });

  it('la page terms couvre le service, les plans et la facturation Polar', () => {
    const source = readFlat('src/pages/terms.astro');
    expect(source).toContain("Conditions d'utilisation");
    expect(source).toContain('3 monitors');
    expect(source).toContain('9 EUR / mois');
    expect(source).toContain('Polar.sh');
    expect(source).toContain('Merchant of Record');
    expect(source).toContain('30 jours');
    expect(source).toContain('90 jours');
    expect(source).toContain('contactEmail');
  });

  it('la page privacy couvre les données, durées, sous-traitants et cookies', () => {
    const source = readFlat('src/pages/privacy.astro');
    expect(source).toContain('Politique de confidentialité');
    expect(source).toContain('Supabase');
    expect(source).toContain('Polar.sh');
    expect(source).toContain('Resend');
    expect(source).toContain('Telegram Bot API');
    expect(source).toContain('180 jours');
    expect(source).toContain('hb_cookie_choice');
    expect(source).toContain('contactEmail');
  });

  it('le footer expose les trois pages légales et le contact', () => {
    const layout = read('src/layouts/BaseLayout.astro');
    expect(layout).toContain('<a href="/terms">Conditions d\'utilisation</a>');
    expect(layout).toContain('<a href="/privacy">Confidentialité</a>');
    expect(layout).toContain('<a href="/mentions-legales">Mentions légales</a>');
    expect(layout).toContain('mailto:${contactEmail}');
  });

  it('la bannière cookies renvoie vers /privacy', () => {
    const layout = read('src/layouts/BaseLayout.astro');
    expect(layout).toContain('<a class="text-link" href="/privacy">En savoir plus</a>');
    expect(layout).not.toContain('href="/mentions-legales">En savoir plus');
  });

  it('la page mentions légales renvoie vers /terms et /privacy', () => {
    const source = read('src/pages/mentions-legales.astro');
    expect(source).toContain('href="/terms"');
    expect(source).toContain('href="/privacy"');
  });
});
