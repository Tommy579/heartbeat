/**
 * Tests de durcissement (Phase 2) : SSRF, rate limiting, probes, webhooks.
 * Ces cas couvrent des contournements réels identifiés lors de l'audit.
 */
import { describe, expect, it } from 'vitest';
import {
  assertPublicTarget,
  createPinnedLookup,
  isPrivateIp,
  normalizeHostname,
  parseIpv6,
  resolvePublicTarget,
} from '../../shared/ssrf';
import { RateLimiter } from '../../src/lib/rate-limit';
import { probeHttp } from '../../worker/src/probe';
import type { MonitorRow } from '../../shared/types';

function monitor(overrides: Partial<MonitorRow> = {}): MonitorRow {
  return {
    id: 'm1',
    user_id: 'u1',
    name: 'api',
    slug: 'api',
    kind: 'http',
    ping_token: null,
    target_url: 'https://example.com/health',
    expected_status: 200,
    http_method: 'GET',
    interval_sec: 300,
    grace_sec: 60,
    state: 'UP',
    state_changed_at: new Date('2026-01-01T00:00:00Z'),
    last_ping_at: null,
    last_status_code: null,
    last_latency_ms: null,
    next_due_at: null,
    paused: false,
    open_incident_id: null,
    consecutive_failures: 0,
    last_notified_at: null,
    needs_review: false,
    needs_review_reason: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('SSRF — IPv6 encapsulant une IPv4 privée', () => {
  // Ces formes étaient toutes ACCEPTÉES avant le durcissement.
  const bypasses = [
    '::ffff:7f00:1', // IPv4-mapped loopback (notation hexadécimale)
    '::ffff:127.0.0.1', // IPv4-mapped loopback (notation pointée)
    '::ffff:a00:1', // IPv4-mapped 10.0.0.1
    '::ffff:a9fe:a9fe', // IPv4-mapped 169.254.169.254 (métadonnées cloud)
    '::ffff:0:127.0.0.1', // IPv4-translated (SIIT)
    '::127.0.0.1', // IPv4-compatible (déprécié)
    '64:ff9b::7f00:1', // NAT64 vers 127.0.0.1
    '64:ff9b::a9fe:a9fe', // NAT64 vers 169.254.169.254
    '2002:7f00:1::', // 6to4 embarquant 127.0.0.1
    '2002:a9fe:a9fe::', // 6to4 embarquant 169.254.169.254
    '0:0:0:0:0:ffff:7f00:1', // IPv4-mapped non compressé
  ];

  it('refuse toutes les formes encapsulées', () => {
    for (const ip of bypasses) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });

  it('refuse les URLs correspondantes', async () => {
    for (const ip of bypasses) {
      await expect(assertPublicTarget(`http://[${ip}]/`), ip).rejects.toThrow(/privée|interne/);
    }
  });

  it('continue d’autoriser les IPv6 publiques', () => {
    for (const ip of ['2001:4860:4860::8888', '2606:4700::1111', '2a00:1450:4007:80e::200e']) {
      expect(isPrivateIp(ip), ip).toBe(false);
    }
  });

  it('refuse une IPv6 illisible (fail closed)', () => {
    expect(isPrivateIp('fe80::zzzz')).toBe(true);
    expect(parseIpv6('fe80::zzzz')).toBeNull();
  });
});

describe('SSRF — normalisation des hostnames', () => {
  it('supprime le point final et les crochets', () => {
    expect(normalizeHostname('localhost.')).toBe('localhost');
    expect(normalizeHostname('[::1]')).toBe('::1');
    expect(normalizeHostname('LOCALHOST')).toBe('localhost');
  });

  it('refuse localhost avec point final et les suffixes internes', async () => {
    for (const url of [
      'http://localhost./',
      'http://LOCALHOST/',
      'http://metadata.google.internal/',
      'http://foo.internal/',
      'http://printer.local/',
      'http://box.home.arpa/',
    ]) {
      await expect(assertPublicTarget(url), url).rejects.toThrow(/interne/);
    }
  });

  it('refuse les notations IPv4 alternatives résolues par WHATWG', async () => {
    for (const url of ['http://2130706433/', 'http://0x7f000001/', 'http://127.1/', 'http://0177.0.0.1/']) {
      await expect(assertPublicTarget(url), url).rejects.toThrow(/privée|interne/);
    }
  });

  it('refuse si UNE SEULE adresse résolue est privée (round-robin DNS)', async () => {
    await expect(
      assertPublicTarget('https://rebind.example.com', {
        resolve: async () => ['93.184.216.34', '127.0.0.1'],
      }),
    ).rejects.toThrow(/privée/);
  });

  it('retourne les adresses validées pour l’épinglage DNS', async () => {
    const target = await resolvePublicTarget('https://example.com/health', {
      resolve: async () => ['93.184.216.34'],
    });
    expect(target.addresses).toEqual(['93.184.216.34']);
    expect(target.url.hostname).toBe('example.com');
  });
});

describe('SSRF — épinglage DNS (anti rebinding)', () => {
  it('ne retourne que les adresses validées', () => {
    const lookup = createPinnedLookup(['93.184.216.34']);
    let result: unknown;
    lookup('evil.example.com', { all: true }, (err, addresses) => {
      expect(err).toBeNull();
      result = addresses;
    });
    expect(result).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('échoue si aucune adresse n’est épinglée', () => {
    const lookup = createPinnedLookup([]);
    let code: string | undefined;
    lookup('evil.example.com', {}, (err) => {
      code = err?.code;
    });
    expect(code).toBe('ENOTFOUND');
  });

  it('filtre par famille demandée', () => {
    const lookup = createPinnedLookup(['93.184.216.34', '2606:4700::1111']);
    let single: { address?: string; family?: number } = {};
    lookup('example.com', { family: 6 }, (err, address, family) => {
      expect(err).toBeNull();
      single = { address: address as string, family };
    });
    expect(single.address).toBe('2606:4700::1111');
    expect(single.family).toBe(6);
  });
});

describe('probe HTTP — garde-fous', () => {
  it('bloque une cible privée sans émettre de requête', async () => {
    let called = false;
    const result = await probeHttp(monitor({ target_url: 'http://127.0.0.1:8080/' }), {
      fetchImpl: (async () => {
        called = true;
        return new Response('x');
      }) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ ok: false, reason: 'ssrf_blocked' });
    expect(called).toBe(false);
  });

  it('bloque une redirection vers une cible privée', async () => {
    const result = await probeHttp(monitor(), {
      // Résolution injectée : le test reste hermétique (aucun DNS réel).
      resolve: async () => ['93.184.216.34'],
      fetchImpl: (async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        })) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ ok: false, reason: 'ssrf_blocked' });
  });

  it('bloque une redirection vers un schéma non http', async () => {
    const result = await probeHttp(monitor(), {
      resolve: async () => ['93.184.216.34'],
      fetchImpl: (async () =>
        new Response(null, {
          status: 301,
          headers: { location: 'file:///etc/passwd' },
        })) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ ok: false, reason: 'bad_redirect' });
  });

  it('suit au plus 3 redirections puis échoue proprement', async () => {
    let hops = 0;
    const result = await probeHttp(monitor(), {
      resolve: async () => ['93.184.216.34'],
      fetchImpl: (async () => {
        hops += 1;
        return new Response(null, {
          status: 302,
          headers: { location: 'https://example.com/next' },
        });
      }) as unknown as typeof fetch,
    });
    expect(hops).toBe(4); // 1 requête + 3 redirections suivies
    expect(result.ok).toBe(false);
  });

  it('accepte un statut attendu', async () => {
    const result = await probeHttp(monitor(), {
      resolve: async () => ['93.184.216.34'],
      fetchImpl: (async () => new Response('ok', { status: 200 })) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ ok: true, statusCode: 200, reason: null });
  });

  it('signale un statut inattendu', async () => {
    const result = await probeHttp(monitor(), {
      resolve: async () => ['93.184.216.34'],
      fetchImpl: (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch,
    });
    expect(result).toMatchObject({ ok: false, statusCode: 503, reason: 'bad_status:503' });
  });

  it('retourne missing_target_url sans lever', async () => {
    const result = await probeHttp(monitor({ target_url: null }));
    expect(result).toMatchObject({ ok: false, reason: 'missing_target_url' });
  });
});

describe('rate limiting — robustesse', () => {
  it('autorise jusqu’à la limite puis refuse avec retry-after', () => {
    const limiter = new RateLimiter(60_000);
    const now = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.check('tk', 3, now + i).allowed).toBe(true);
    }
    const blocked = limiter.check('tk', 3, now + 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it('libère la fenêtre après expiration', () => {
    const limiter = new RateLimiter(60_000);
    const now = 1_000_000;
    for (let i = 0; i < 3; i += 1) limiter.check('tk', 3, now);
    expect(limiter.check('tk', 3, now + 60_001).allowed).toBe(true);
  });

  it('bloque tout quand la limite est nulle ou négative (fail closed)', () => {
    const limiter = new RateLimiter(60_000);
    expect(limiter.check('tk', 0).allowed).toBe(false);
    expect(limiter.check('tk', -5).allowed).toBe(false);
    expect(limiter.check('tk', Number.NaN).allowed).toBe(false);
  });

  it('borne le nombre de clés suivies (protection mémoire)', () => {
    const limiter = new RateLimiter(60_000, 100);
    const now = 1_000_000;
    for (let i = 0; i < 500; i += 1) limiter.check(`key-${i}`, 10, now);
    expect(limiter.size).toBeLessThanOrEqual(100);
  });

  it('isole les clés les unes des autres', () => {
    const limiter = new RateLimiter(60_000);
    const now = 1_000_000;
    expect(limiter.check('a', 1, now).allowed).toBe(true);
    expect(limiter.check('a', 1, now).allowed).toBe(false);
    expect(limiter.check('b', 1, now).allowed).toBe(true);
  });
});
