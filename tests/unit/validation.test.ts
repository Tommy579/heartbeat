import { describe, expect, it } from 'vitest';
import {
  channelInputSchema,
  createMonitorSchema,
  fieldErrors,
  listMonitorsQuerySchema,
  SLUG_REGEX,
  slugify,
  updateMonitorSchema,
} from '../../shared/validation';

describe('schéma de création de monitor', () => {
  const base = { name: 'API prod', interval_sec: 300 };

  it('accepte un monitor ping minimal', () => {
    const parsed = createMonitorSchema.parse(base);
    expect(parsed).toMatchObject({
      kind: 'ping',
      expected_status: 200,
      http_method: 'GET',
      grace_sec: 60,
      interval_sec: 300,
    });
  });

  it('accepte un monitor http avec URL', () => {
    const parsed = createMonitorSchema.parse({
      ...base,
      kind: 'http',
      target_url: 'https://api.example.com/health',
      expected_status: 204,
      http_method: 'HEAD',
    });
    expect(parsed.kind).toBe('http');
    expect(parsed.target_url).toBe('https://api.example.com/health');
  });

  it('refuse target_url sur un monitor ping', () => {
    const result = createMonitorSchema.safeParse({ ...base, target_url: 'https://example.com' });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).target_url).toMatch(/interdit/);
  });

  it('refuse un monitor http sans target_url', () => {
    const result = createMonitorSchema.safeParse({ ...base, kind: 'http' });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error).target_url).toMatch(/requis/);
  });

  it('refuse les champs inconnus', () => {
    expect(createMonitorSchema.safeParse({ ...base, state: 'UP' }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, ping_token: 'tk_x' }).success).toBe(false);
  });

  it('borne intervalle et grâce', () => {
    expect(createMonitorSchema.safeParse({ ...base, interval_sec: 29 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, interval_sec: 86_401 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, grace_sec: 3_601 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, grace_sec: -1 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, expected_status: 99 }).success).toBe(false);
    expect(createMonitorSchema.safeParse({ ...base, expected_status: 600 }).success).toBe(false);
  });

  it('rejette les URL non http(s)', () => {
    const result = createMonitorSchema.safeParse({ ...base, kind: 'http', target_url: 'ftp://example.com' });
    expect(result.success).toBe(false);
  });

  it('normalise les espaces du nom', () => {
    const parsed = createMonitorSchema.parse({ ...base, name: '  API prod  ' });
    expect(parsed.name).toBe('API prod');
  });
});

describe('schéma de mise à jour', () => {
  it('accepte un patch partiel', () => {
    expect(updateMonitorSchema.parse({ paused: true })).toEqual({ paused: true });
    expect(updateMonitorSchema.parse({ interval_sec: 600 }).interval_sec).toBe(600);
  });

  it('refuse un patch vide et les champs inconnus', () => {
    expect(updateMonitorSchema.safeParse({}).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ kind: 'http' }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ state: 'UP' }).success).toBe(false);
  });
});

describe('query de listing', () => {
  it('applique les défauts', () => {
    expect(listMonitorsQuerySchema.parse({})).toEqual({ limit: 50 });
  });

  it('coerce limit et borne', () => {
    expect(listMonitorsQuerySchema.parse({ limit: '25' }).limit).toBe(25);
    expect(listMonitorsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listMonitorsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });

  it('valide state, paused et cursor', () => {
    expect(listMonitorsQuerySchema.parse({ state: 'DOWN', paused: 'true' }).paused).toBe('true');
    expect(listMonitorsQuerySchema.safeParse({ state: 'OK' }).success).toBe(false);
    expect(listMonitorsQuerySchema.safeParse({ cursor: 'abc' }).success).toBe(false);
    expect(
      listMonitorsQuerySchema.parse({ cursor: '11111111-1111-4111-8111-111111111111' }).cursor,
    ).toBe('11111111-1111-4111-8111-111111111111');
  });
});

describe('slugify', () => {
  it('produit des slugs conformes au CHECK SQL', () => {
    const samples = ['Sauvegarde quotidienne', 'ÉÀÜ accentué', 'a', '', 'API  prod / v2 !!!', 'x'.repeat(200)];
    for (const sample of samples) {
      const slug = slugify(sample);
      expect(SLUG_REGEX.test(slug), `${sample} -> ${slug}`).toBe(true);
    }
  });

  it('détails de transformation', () => {
    expect(slugify('Sauvegarde quotidienne')).toBe('sauvegarde-quotidienne');
    expect(slugify('  ---  ')).toBe('monitor');
    expect(slugify('a')).toBe('a-monitor');
    expect(slugify('ÉÀÜ')).toBe('eau');
  });
});

describe('canaux de notification', () => {
  it('valide Telegram', () => {
    expect(channelInputSchema.parse({ kind: 'telegram', chat_id: '-100123' }).kind).toBe('telegram');
    expect(channelInputSchema.safeParse({ kind: 'telegram', chat_id: '' }).success).toBe(false);
  });

  it('valide webhook et secret', () => {
    expect(
      channelInputSchema.parse({ kind: 'webhook', url: 'https://hook.test/x', secret: 'a'.repeat(16) }).kind,
    ).toBe('webhook');
    expect(channelInputSchema.safeParse({ kind: 'webhook', url: 'https://hook.test' }).success).toBe(true);
    expect(
      channelInputSchema.safeParse({ kind: 'webhook', url: 'https://hook.test', secret: 'court' }).success,
    ).toBe(false);
    expect(channelInputSchema.safeParse({ kind: 'webhook', url: 'ftp://hook.test' }).success).toBe(false);
  });
});
