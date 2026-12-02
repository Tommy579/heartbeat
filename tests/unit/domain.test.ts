import { describe, expect, it } from 'vitest';
import {
  downDeadline,
  evaluateCronTransition,
  graceDeadline,
  incidentDurationSec,
  isFlapping,
  lateExtraSec,
  pingOutcome,
  probeCause,
  probeOutcome,
  type MonitorTiming,
} from '../../shared/state-machine';
import {
  effectivePlan,
  intervalTooLowForPlan,
  isExpiredPastDue,
  limitsFor,
  PLAN_LIMITS,
  quotaSnapshot,
} from '../../shared/plan';
import { backoffDelayMs, MAX_NOTIFICATION_ATTEMPTS, nextAttemptAt, shouldRetry } from '../../shared/retry';
import { escapeHtml, formatDuration, renderPlainMessage, buildWebhookPayload } from '../../shared/messages';
import { assertPublicTarget, isPrivateIp } from '../../shared/ssrf';
import { formatInterval, formatRelative, stateTone } from '../../src/lib/format';

const DUE = new Date('2026-01-01T10:00:00.000Z');

function monitor(overrides: Partial<MonitorTiming> = {}): MonitorTiming {
  return {
    id: 'm1',
    state: 'UP',
    kind: 'ping',
    interval_sec: 300,
    grace_sec: 60,
    next_due_at: DUE,
    paused: false,
    ...overrides,
  };
}

function at(offsetSec: number): Date {
  return new Date(DUE.getTime() + offsetSec * 1000);
}

describe('machine à états — fenêtres de temps', () => {
  it('LATE_EXTRA_SEC = max(60, grace_sec)', () => {
    expect(lateExtraSec(0)).toBe(60);
    expect(lateExtraSec(30)).toBe(60);
    expect(lateExtraSec(300)).toBe(300);
    expect(lateExtraSec(3600)).toBe(3600);
  });

  it('calcule les seuils grace et down', () => {
    const m = monitor({ grace_sec: 60 });
    expect(graceDeadline(m)).toBe(at(60).getTime());
    expect(downDeadline(m)).toBe(at(120).getTime());
  });

  it('UP reste UP tant que now < next_due + grace', () => {
    expect(evaluateCronTransition(monitor(), at(59))).toBeNull();
    expect(evaluateCronTransition(monitor(), new Date(at(60).getTime() - 1))).toBeNull();
  });

  it('UP -> LATE exactement à next_due + grace', () => {
    expect(evaluateCronTransition(monitor(), at(60))).toBe('LATE');
    expect(evaluateCronTransition(monitor(), at(119))).toBe('LATE');
  });

  it('LATE -> DOWN exactement à next_due + grace + late_extra', () => {
    const late = monitor({ state: 'LATE' });
    expect(evaluateCronTransition(late, at(119))).toBeNull();
    expect(evaluateCronTransition(late, at(120))).toBe('DOWN');
  });

  it('UP -> DOWN direct si le tick a sauté LATE (T4)', () => {
    expect(evaluateCronTransition(monitor(), at(500))).toBe('DOWN');
  });

  it('grace 300 => fenêtre LATE de 600 s', () => {
    const m = monitor({ grace_sec: 300 });
    expect(downDeadline(m)).toBe(at(600).getTime());
    expect(evaluateCronTransition(m, at(599))).toBe('LATE');
    expect(evaluateCronTransition(monitor({ state: 'LATE', grace_sec: 300 }), at(600))).toBe('DOWN');
  });

  it('PENDING ne produit jamais de transition (T9)', () => {
    const pending = monitor({ state: 'PENDING', next_due_at: null });
    expect(evaluateCronTransition(pending, at(86_400 * 365))).toBeNull();
    expect(evaluateCronTransition(monitor({ state: 'PENDING', next_due_at: DUE }), at(10_000))).toBeNull();
  });

  it('paused et DOWN ne sont jamais réévalués', () => {
    expect(evaluateCronTransition(monitor({ paused: true }), at(10_000))).toBeNull();
    expect(evaluateCronTransition(monitor({ state: 'DOWN' }), at(10_000))).toBeNull();
  });

  it('accepte les timestamptz en chaîne ISO', () => {
    expect(evaluateCronTransition(monitor({ next_due_at: DUE.toISOString() }), at(60))).toBe('LATE');
  });
});

describe('machine à états — helpers', () => {
  it('probe et ping mapping', () => {
    expect(probeOutcome({ ok: true })).toBe('UP');
    expect(probeOutcome({ ok: false })).toBe('DOWN');
    expect(pingOutcome('ok')).toBe('UP');
    expect(pingOutcome('fail')).toBe('DOWN');
    expect(pingOutcome('start')).toBeNull();
  });

  it('cause de probe', () => {
    expect(probeCause({ ok: false, statusCode: 503, latencyMs: 12 }, 200)).toBe('bad_status:503');
    expect(probeCause({ ok: false, statusCode: null, latencyMs: 12, reason: 'timeout' }, 200)).toBe('timeout');
    expect(probeCause({ ok: false, statusCode: null, latencyMs: null }, 200)).toBe('timeout');
  });

  it('durée d’incident bornée à zéro', () => {
    const start = '2026-01-01T10:00:00Z';
    expect(incidentDurationSec(start, '2026-01-01T10:05:00Z')).toBe(300);
    expect(incidentDurationSec(start, null)).toBeNull();
    expect(incidentDurationSec('2026-01-01T10:05:00Z', start)).toBe(0);
  });

  it('flapping au-delà de 5 incidents / 24 h', () => {
    expect(isFlapping(5)).toBe(false);
    expect(isFlapping(6)).toBe(true);
  });
});

describe('quotas et plan effectif', () => {
  const now = new Date('2026-01-01T12:00:00Z');

  it('free par défaut', () => {
    expect(effectivePlan({ plan: 'free', subscription_status: 'active' }, now)).toBe('free');
    expect(limitsFor({ plan: 'free', subscription_status: 'inactive' }, now)).toEqual(PLAN_LIMITS.free);
  });

  it('pro actif ou en essai', () => {
    expect(effectivePlan({ plan: 'pro', subscription_status: 'active' }, now)).toBe('pro');
    expect(effectivePlan({ plan: 'pro', subscription_status: 'trialing' }, now)).toBe('pro');
  });

  it('past_due conserve Pro jusqu’à la fin de période', () => {
    const profile = {
      plan: 'pro',
      subscription_status: 'past_due',
      current_period_end: '2026-01-10T00:00:00Z',
    };
    expect(effectivePlan(profile, now)).toBe('pro');
    expect(effectivePlan({ ...profile, current_period_end: '2025-12-01T00:00:00Z' }, now)).toBe('free');
    expect(isExpiredPastDue(profile, now)).toBe(false);
    expect(isExpiredPastDue({ ...profile, current_period_end: '2025-12-01T00:00:00Z' }, now)).toBe(true);
  });

  it('canceled / unpaid / inactive => free', () => {
    for (const status of ['canceled', 'unpaid', 'inactive']) {
      expect(effectivePlan({ plan: 'pro', subscription_status: status }, now)).toBe('free');
    }
  });

  it('snapshot de quota', () => {
    const snapshot = quotaSnapshot({ plan: 'free', subscription_status: 'inactive' }, 2, now);
    expect(snapshot).toMatchObject({ plan: 'free', used: 2, max: 3, remaining: 1, minIntervalSec: 300 });
    expect(quotaSnapshot({ plan: 'pro', subscription_status: 'active' }, 49, now).remaining).toBe(1);
    expect(quotaSnapshot({ plan: 'free', subscription_status: 'inactive' }, 10, now).remaining).toBe(0);
  });

  it('intervalle trop bas pour le plan', () => {
    expect(intervalTooLowForPlan({ plan: 'free', subscription_status: 'inactive' }, 299, now)).toBe(true);
    expect(intervalTooLowForPlan({ plan: 'free', subscription_status: 'inactive' }, 300, now)).toBe(false);
    expect(intervalTooLowForPlan({ plan: 'pro', subscription_status: 'active' }, 30, now)).toBe(false);
  });
});

describe('backoff des notifications', () => {
  it('progression exponentielle sans jitter', () => {
    expect(backoffDelayMs(0, () => 0)).toBe(30_000);
    expect(backoffDelayMs(1, () => 0)).toBe(60_000);
    expect(backoffDelayMs(2, () => 0)).toBe(120_000);
    expect(backoffDelayMs(3, () => 0)).toBe(240_000);
  });

  it('jitter borné à +30 %', () => {
    expect(backoffDelayMs(0, () => 1)).toBe(39_000);
    expect(backoffDelayMs(0, () => 0.5)).toBe(34_500);
  });

  it('plafond à 1 heure', () => {
    expect(backoffDelayMs(10, () => 0)).toBe(3_600_000);
  });

  it('5 tentatives maximum', () => {
    expect(shouldRetry(0)).toBe(true);
    expect(shouldRetry(MAX_NOTIFICATION_ATTEMPTS - 1)).toBe(true);
    expect(shouldRetry(MAX_NOTIFICATION_ATTEMPTS)).toBe(false);
  });

  it('nextAttemptAt ajoute le délai', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(nextAttemptAt(0, now, () => 0).toISOString()).toBe('2026-01-01T00:00:30.000Z');
  });
});

describe('messages de notification', () => {
  const payload = {
    monitor: { id: 'm1', name: 'API <prod>', slug: 'api-prod', state: 'DOWN' as const, kind: 'ping' as const, interval_sec: 300 },
    incident: { id: 'i1', started_at: '2026-01-01T10:00:00Z', cause: 'no_ping', duration_sec: 312 },
    at: '2026-01-01T10:05:12Z',
  };

  it('formate les durées', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(312)).toBe('5 min 12 s');
    expect(formatDuration(3660)).toBe('1 h 1 min');
    expect(formatDuration(90_061)).toBe('1 j 1 h');
    expect(formatDuration(null)).toBe('—');
  });

  it('rend un message down en texte', () => {
    const text = renderPlainMessage({ kind: 'down', payload, siteUrl: 'https://hb.test/' });
    expect(text).toContain('API <prod> est hors ligne');
    expect(text).toContain('Cause : no_ping');
    expect(text).toContain('https://hb.test/dashboard');
  });

  it('rend un message recovery et un digest', () => {
    expect(renderPlainMessage({ kind: 'recovery', payload })).toContain('de nouveau en ligne');
    expect(
      renderPlainMessage({ kind: 'digest', payload: { ...payload, digest: true, incidents_24h: 7 } }),
    ).toContain('7 incidents');
  });

  it('échappe le HTML', () => {
    expect(escapeHtml('<b>&"')).toBe('&lt;b&gt;&amp;&quot;');
  });

  it('construit un payload webhook stable', () => {
    const hook = buildWebhookPayload({ kind: 'down', payload });
    expect(hook.event).toBe('down');
    expect(hook.monitor.slug).toBe('api-prod');
    expect(hook.incident?.cause).toBe('no_ping');
  });
});

describe('garde-fou SSRF', () => {
  it('détecte les plages privées IPv4', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
  });

  it('détecte les plages privées IPv6', () => {
    for (const ip of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    expect(isPrivateIp('2001:4860:4860::8888')).toBe(false);
  });

  it('refuse localhost, les schémas non http et les résolutions privées', async () => {
    await expect(assertPublicTarget('http://localhost:3000')).rejects.toThrow(/interne/);
    await expect(assertPublicTarget('file:///etc/passwd')).rejects.toThrow(/protocole/);
    await expect(
      assertPublicTarget('https://internal.example.com', { resolve: async () => ['10.0.0.7'] }),
    ).rejects.toThrow(/privée/);
    await expect(assertPublicTarget('https://example.com', { resolve: async () => [] })).rejects.toThrow(/DNS/);
  });

  it('autorise une cible publique et le mode self-hosted', async () => {
    const url = await assertPublicTarget('https://example.com/health', {
      resolve: async () => ['93.184.216.34'],
    });
    expect(url.hostname).toBe('example.com');
    const local = await assertPublicTarget('http://192.168.1.10:8080', { allowPrivate: true });
    expect(local.port).toBe('8080');
  });
});

describe('formatage UI', () => {
  it('formatte les intervalles', () => {
    expect(formatInterval(30)).toBe('30 s');
    expect(formatInterval(300)).toBe('5 min');
    expect(formatInterval(3600)).toBe('1 h');
  });

  it('formatte les dates relatives', () => {
    const now = new Date('2026-01-01T12:00:00Z');
    expect(formatRelative('2026-01-01T12:03:00Z', now)).toBe('dans 3 min');
    expect(formatRelative('2026-01-01T11:59:30Z', now)).toBe('il y a 30 s');
    expect(formatRelative(null, now)).toBe('-');
  });

  it('associe un ton aux états', () => {
    expect(stateTone('UP')).toBe('ok');
    expect(stateTone('LATE')).toBe('warn');
    expect(stateTone('DOWN')).toBe('down');
    expect(stateTone('PENDING')).toBe('idle');
    expect(stateTone('DOWN', true)).toBe('idle');
  });
});
