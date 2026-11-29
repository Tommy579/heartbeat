/**
 * Quotas et plan effectif — source de vérité partagée API / worker / UI.
 * Cf. CONTRACTS.md §4.
 */

export type Plan = 'free' | 'pro';

export type SubscriptionStatus =
  | 'inactive'
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'unpaid';

export interface PlanProfile {
  plan: string;
  subscription_status: string;
  current_period_end?: string | Date | null;
}

export interface PlanLimits {
  maxMonitors: number;
  minIntervalSec: number;
  retentionDays: number;
  pingsPerMin: number;
  httpChecksPerMonth: number;
  incidentHistoryDays: number;
  webhookChannels: boolean;
}

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: {
    maxMonitors: 3,
    minIntervalSec: 300,
    retentionDays: 30,
    pingsPerMin: 60,
    httpChecksPerMonth: 10_000,
    incidentHistoryDays: 90,
    webhookChannels: false,
  },
  pro: {
    maxMonitors: 50,
    minIntervalSec: 30,
    retentionDays: 90,
    pingsPerMin: 120,
    httpChecksPerMonth: 500_000,
    incidentHistoryDays: 365,
    webhookChannels: true,
  },
};

const PRO_STATUSES = new Set(['active', 'trialing']);

/**
 * Plan effectif (§4.3). `past_due` conserve l'accès Pro jusqu'à la fin de la
 * période payée, puis bascule Free au tick worker suivant.
 */
export function effectivePlan(profile: PlanProfile, now: Date = new Date()): Plan {
  if (profile.plan !== 'pro') return 'free';
  if (PRO_STATUSES.has(profile.subscription_status)) return 'pro';
  if (profile.subscription_status === 'past_due' && profile.current_period_end) {
    const end = new Date(profile.current_period_end);
    if (!Number.isNaN(end.getTime()) && end.getTime() > now.getTime()) return 'pro';
  }
  return 'free';
}

export function limitsFor(profile: PlanProfile, now: Date = new Date()): PlanLimits {
  return PLAN_LIMITS[effectivePlan(profile, now)];
}

/** true si un compte `past_due` doit être rétrogradé (§4.3). */
export function isExpiredPastDue(profile: PlanProfile, now: Date = new Date()): boolean {
  if (profile.plan !== 'pro' || profile.subscription_status !== 'past_due') return false;
  if (!profile.current_period_end) return false;
  const end = new Date(profile.current_period_end);
  return !Number.isNaN(end.getTime()) && end.getTime() <= now.getTime();
}

export interface QuotaSnapshot {
  used: number;
  max: number;
  remaining: number;
  minIntervalSec: number;
  plan: Plan;
}

export function quotaSnapshot(
  profile: PlanProfile,
  used: number,
  now: Date = new Date(),
): QuotaSnapshot {
  const plan = effectivePlan(profile, now);
  const limits = PLAN_LIMITS[plan];
  return {
    plan,
    used,
    max: limits.maxMonitors,
    remaining: Math.max(0, limits.maxMonitors - used),
    minIntervalSec: limits.minIntervalSec,
  };
}

/** Un monitor dont l'intervalle est sous le minimum du plan doit être revu (§4.4). */
export function intervalTooLowForPlan(
  profile: PlanProfile,
  intervalSec: number,
  now: Date = new Date(),
): boolean {
  return intervalSec < limitsFor(profile, now).minIntervalSec;
}
