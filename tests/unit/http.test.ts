import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../shared/errors';
import { json, noContent, readJson, readLimitedText, runApi, clientIp } from '../../src/lib/http';
import { RateLimiter } from '../../src/lib/rate-limit';
import { HttpConnectors } from '../../worker/src/connectors';
import type { NotificationJob } from '../../worker/src/repo';
import { testConfig } from '../helpers/db';

describe('helpers HTTP', () => {
  it('sérialise les réponses JSON avec les en-têtes de sécurité', async () => {
    const response = json({ ok: true }, 201);
    expect(response.status).toBe(201);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('répond 204 sans corps', async () => {
    const response = noContent();
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it('lit un corps sous la limite', async () => {
    const request = new Request('https://hb.test/api', { method: 'POST', body: 'hello' });
    expect(await readLimitedText(request, 1024)).toBe('hello');
  });

  it('refuse un corps trop grand via content-length', async () => {
    const request = new Request('https://hb.test/api', {
      method: 'POST',
      body: 'x',
      headers: { 'content-length': '5000' },
    });
    await expect(readLimitedText(request, 4096)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    });
  });

  it('refuse un corps trop grand sans content-length', async () => {
    const request = new Request('https://hb.test/api', { method: 'POST', body: 'x'.repeat(300) });
    request.headers.delete('content-length');
    await expect(readLimitedText(request, 100)).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('exige application/json pour readJson', async () => {
    const request = new Request('https://hb.test/api', {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'text/plain' },
    });
    await expect(readJson(request)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('parse le JSON et refuse un JSON invalide', async () => {
    const ok = new Request('https://hb.test/api', {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'application/json' },
    });
    expect(await readJson(ok)).toEqual({ a: 1 });

    const bad = new Request('https://hb.test/api', {
      method: 'POST',
      body: '{broken',
      headers: { 'content-type': 'application/json' },
    });
    await expect(readJson(bad)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('extrait l’IP client', () => {
    const forwarded = new Request('https://hb.test', { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } });
    expect(clientIp(forwarded)).toBe('203.0.113.9');
    const real = new Request('https://hb.test', { headers: { 'x-real-ip': '198.51.100.4' } });
    expect(clientIp(real)).toBe('198.51.100.4');
    expect(clientIp(new Request('https://hb.test'))).toBeNull();
  });
});

describe('runApi', () => {
  it('laisse passer une réponse normale', async () => {
    const response = await runApi(async () => json({ ok: true }));
    expect(response.status).toBe(200);
  });

  it('traduit ApiError', async () => {
    const response = await runApi(async () => {
      throw new ApiError('MONITOR_PAUSED');
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: 'MONITOR_PAUSED', message: 'Monitor en pause.' },
    });
  });

  it('traduit ZodError en 422 avec details', async () => {
    const { z } = await import('zod');
    const response = await runApi(async () => {
      z.object({ name: z.string().min(2) }).parse({ name: 'x' });
      return json({});
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string; details: Record<string, string> } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.name).toBeDefined();
  });

  it('masque les erreurs inconnues en INTERNAL_ERROR', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await runApi(async () => {
      throw new Error('boom secret');
    });
    spy.mockRestore();
    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('boom secret');
  });
});

describe('rate limiter', () => {
  it('autorise jusqu’à la limite puis refuse', () => {
    const limiter = new RateLimiter(60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.check('tok', 3, t0 + i).allowed).toBe(true);
    }
    const denied = limiter.check('tok', 3, t0 + 10);
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSec).toBeGreaterThan(0);
  });

  it('libère la fenêtre après 60 s', () => {
    const limiter = new RateLimiter(60_000);
    const t0 = 1_000_000;
    limiter.check('tok', 1, t0);
    expect(limiter.check('tok', 1, t0 + 30).allowed).toBe(false);
    expect(limiter.check('tok', 1, t0 + 60_001).allowed).toBe(true);
  });

  it('isole les tokens', () => {
    const limiter = new RateLimiter(60_000);
    limiter.check('a', 1, 1_000);
    expect(limiter.check('b', 1, 1_000).allowed).toBe(true);
  });

  it('purge les buckets anciens', () => {
    const limiter = new RateLimiter(1_000, 2);
    limiter.check('a', 1, 1_000);
    limiter.check('b', 1, 1_000);
    limiter.check('c', 1, 100_000);
    expect(limiter.check('a', 1, 100_000).allowed).toBe(true);
  });
});

function job(overrides: Partial<NotificationJob> = {}): NotificationJob {
  return {
    id: 'notif-1',
    user_id: 'user-1',
    monitor_id: 'monitor-1',
    incident_id: 'incident-1',
    channel_id: 'channel-1',
    kind: 'down',
    payload: {
      monitor: {
        id: 'monitor-1',
        name: 'API prod',
        slug: 'api-prod',
        state: 'DOWN',
        kind: 'ping',
        interval_sec: 300,
      },
      incident: { id: 'incident-1', started_at: '2026-01-01T10:00:00Z', cause: 'no_ping' },
      at: '2026-01-01T10:05:00Z',
    },
    status: 'sending',
    attempts: 0,
    next_attempt_at: '2026-01-01T10:05:00Z',
    last_error: null,
    sent_at: null,
    claimed_at: '2026-01-01T10:05:00Z',
    created_at: '2026-01-01T10:05:00Z',
    channel_kind: 'telegram',
    channel_config: { chat_id: '42' },
    channel_enabled: true,
    email: 'ops@example.com',
    notify_email: true,
    ...overrides,
  };
}

describe('connecteurs de notification', () => {
  const now = new Date('2026-01-01T10:05:00Z');

  it('envoie un message Telegram HTML', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const connectors = new HttpConnectors(
      testConfig({ telegramBotToken: 'bot-token' }),
      fetchMock as unknown as typeof fetch,
    );
    const result = await connectors.deliver(job(), now);
    expect(result).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('bot-token/sendMessage');
    const body = JSON.parse(String(init.body)) as { chat_id: string; text: string; parse_mode: string };
    expect(body.chat_id).toBe('42');
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toContain('API prod');
  });

  it('propage retry_after sur un 429 Telegram', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, description: 'Too Many Requests', parameters: { retry_after: 17 } }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const connectors = new HttpConnectors(
      testConfig({ telegramBotToken: 'bot-token' }),
      fetchMock as unknown as typeof fetch,
    );
    const result = await connectors.deliver(job(), now);
    expect(result.ok).toBe(false);
    expect(result.retryAfterSec).toBe(17);
  });

  it('ignore un canal désactivé ou supprimé', async () => {
    const connectors = new HttpConnectors(testConfig(), vi.fn() as unknown as typeof fetch);
    expect(await connectors.deliver(job({ channel_enabled: false }), now)).toMatchObject({ skipped: true });
    expect(await connectors.deliver(job({ channel_kind: null }), now)).toMatchObject({ skipped: true });
    expect(await connectors.deliver(job({ channel_config: null }), now)).toMatchObject({ skipped: true });
  });

  it('signe les webhooks sortants', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(null, { status: 204 }),
    );
    const connectors = new HttpConnectors(testConfig(), fetchMock as unknown as typeof fetch);
    const result = await connectors.deliver(
      job({
        channel_kind: 'webhook',
        channel_config: { url: 'https://93.184.216.34/hook', secret: 'secret-heartbeat-123' },
      }),
      now,
    );
    expect(result).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://93.184.216.34/hook');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-heartbeat-event']).toBe('down');
    expect(headers['x-heartbeat-delivery']).toBe('notif-1');

    const signature = headers['x-heartbeat-signature'] ?? '';
    const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature);
    expect(match).not.toBeNull();
    const expected = createHmac('sha256', 'secret-heartbeat-123')
      .update(`${match![1]}.${String(init.body)}`)
      .digest('hex');
    expect(match![2]).toBe(expected);
  });

  it('refuse un webhook vers une cible privée (SSRF)', async () => {
    const fetchMock = vi.fn();
    const connectors = new HttpConnectors(testConfig(), fetchMock as unknown as typeof fetch);
    const result = await connectors.deliver(
      job({ channel_kind: 'webhook', channel_config: { url: 'http://127.0.0.1:8080/hook' } }),
      now,
    );
    expect(result).toMatchObject({ ok: false, skipped: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignore l’e-mail non configuré', async () => {
    const connectors = new HttpConnectors(testConfig(), vi.fn() as unknown as typeof fetch);
    const result = await connectors.deliver(
      job({ channel_id: null, channel_kind: null, channel_config: null }),
      now,
    );
    expect(result).toMatchObject({ ok: false, skipped: true });
  });

  it('envoie l’e-mail via Resend quand configuré', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: 'email_1' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const connectors = new HttpConnectors(
      testConfig({ resendApiKey: 're_test', notifyFromEmail: 'alerts@hb.test' }),
      fetchMock as unknown as typeof fetch,
    );
    const result = await connectors.deliver(
      job({ channel_id: null, channel_kind: null, channel_config: null }),
      now,
    );
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    const body = JSON.parse(String(init.body)) as { to: string[]; subject: string };
    expect(body.to).toEqual(['ops@example.com']);
    expect(body.subject).toContain('hors ligne');
  });

  it('marque un payload invalide comme ignoré', async () => {
    const connectors = new HttpConnectors(testConfig(), vi.fn() as unknown as typeof fetch);
    const result = await connectors.deliver(job({ payload: {} }), now);
    expect(result).toMatchObject({ skipped: true });
  });
});
