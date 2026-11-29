import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  normalizeSubscriptionStatus,
  parseStripeEvent,
  signWebhookPayload,
  stripeId,
  stripePeriodEnd,
  verifyStripeSignature,
} from '../../shared/stripe';

const SECRET = 'whsec_test_secret';
const NOW = 1_800_000_000;

function sign(body: string, timestamp = NOW, secret = SECRET): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

describe('signature Stripe', () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'invoice.paid' });

  it('accepte une signature valide', () => {
    expect(verifyStripeSignature(body, sign(body), SECRET, NOW)).toEqual({ ok: true });
  });

  it('refuse une signature absente ou malformée', () => {
    expect(verifyStripeSignature(body, null, SECRET, NOW).reason).toBe('missing_header');
    expect(verifyStripeSignature(body, 't=abc,v1=zz', SECRET, NOW).reason).toBe('malformed');
    expect(verifyStripeSignature(body, `t=${NOW}`, SECRET, NOW).reason).toBe('malformed');
  });

  it('refuse un timestamp hors tolérance de 300 s', () => {
    expect(verifyStripeSignature(body, sign(body, NOW - 301), SECRET, NOW).reason).toBe(
      'timestamp_out_of_tolerance',
    );
    expect(verifyStripeSignature(body, sign(body, NOW - 299), SECRET, NOW).ok).toBe(true);
  });

  it('refuse un corps altéré ou un mauvais secret', () => {
    expect(verifyStripeSignature(`${body} `, sign(body), SECRET, NOW).reason).toBe('no_match');
    expect(verifyStripeSignature(body, sign(body), 'whsec_other', NOW).reason).toBe('no_match');
  });

  it('accepte plusieurs v1 dont une valide (rotation de secret)', () => {
    const header = `t=${NOW},v1=${'0'.repeat(64)},${sign(body).split(',')[1]}`;
    expect(verifyStripeSignature(body, header, SECRET, NOW).ok).toBe(true);
  });

  it('signe les webhooks sortants', () => {
    const signature = signWebhookPayload('secret-heartbeat', 123, '{"a":1}');
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(signature).toBe(createHmac('sha256', 'secret-heartbeat').update('123.{"a":1}').digest('hex'));
  });
});

describe('normalisation Stripe', () => {
  it('mappe les statuts vers le CHECK SQL', () => {
    expect(normalizeSubscriptionStatus('active')).toBe('active');
    expect(normalizeSubscriptionStatus('trialing')).toBe('trialing');
    expect(normalizeSubscriptionStatus('past_due')).toBe('past_due');
    expect(normalizeSubscriptionStatus('canceled')).toBe('canceled');
    expect(normalizeSubscriptionStatus('unpaid')).toBe('unpaid');
    expect(normalizeSubscriptionStatus('incomplete')).toBe('inactive');
    expect(normalizeSubscriptionStatus('incomplete_expired')).toBe('inactive');
    expect(normalizeSubscriptionStatus('paused')).toBe('inactive');
    expect(normalizeSubscriptionStatus(undefined)).toBe('inactive');
    expect(normalizeSubscriptionStatus('wat')).toBe('inactive');
  });

  it('extrait les ids objet ou chaîne', () => {
    expect(stripeId('cus_1')).toBe('cus_1');
    expect(stripeId({ id: 'cus_2' })).toBe('cus_2');
    expect(stripeId({})).toBeNull();
    expect(stripeId(null)).toBeNull();
  });

  it('normalise current_period_end', () => {
    expect(stripePeriodEnd(1_800_000_000)).toBe('2027-01-15T08:00:00.000Z');
    expect(stripePeriodEnd(String(1_800_000_000))).toBe('2027-01-15T08:00:00.000Z');
    expect(stripePeriodEnd('2026-01-01T00:00:00Z')).toBe('2026-01-01T00:00:00.000Z');
    expect(stripePeriodEnd('invalid')).toBeNull();
    expect(stripePeriodEnd(null)).toBeNull();
  });

  it('parse un événement', () => {
    expect(parseStripeEvent('{"id":"evt_1","type":"x"}')?.id).toBe('evt_1');
    expect(parseStripeEvent('not-json')).toBeNull();
    expect(parseStripeEvent('null')).toBeNull();
  });
});
