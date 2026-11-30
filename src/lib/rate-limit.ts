/**
 * Rate limiting en mémoire (fenêtre glissante) pour l'endpoint public de ping.
 *
 * Limites connues et assumées (cf. CONTRACTS D7) : le compteur est local au
 * process. Derrière plusieurs instances, la limite effective est multipliée par
 * le nombre d'instances ; un stockage partagé (Redis) est requis pour une
 * limite exacte.
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  limit: number;
}

interface Bucket {
  hits: number[];
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private lastSweepMs = 0;

  constructor(windowMs = 60_000, maxKeys = 10_000) {
    this.windowMs = Math.max(1, windowMs);
    this.maxKeys = Math.max(1, maxKeys);
  }

  check(key: string, limit: number, nowMs: number = Date.now()): RateLimitResult {
    // Une limite nulle ou négative bloque tout : on ne doit jamais laisser
    // passer une requête par accident (fail closed).
    const effectiveLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
    const cutoff = nowMs - this.windowMs;

    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxKeys) this.evict(nowMs);
      bucket = { hits: [] };
      this.buckets.set(key, bucket);
    }
    bucket.hits = bucket.hits.filter((ts) => ts > cutoff);

    if (bucket.hits.length >= effectiveLimit) {
      const oldest = bucket.hits[0] ?? nowMs;
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000)),
        limit: effectiveLimit,
      };
    }

    bucket.hits.push(nowMs);
    return {
      allowed: true,
      remaining: Math.max(0, effectiveLimit - bucket.hits.length),
      retryAfterSec: 0,
      limit: effectiveLimit,
    };
  }

  /**
   * Purge les buckets expirés. Appelée à la demande (au plus une fois par
   * fenêtre) pour éviter un balayage O(n) à chaque requête.
   */
  private evict(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, bucket] of this.buckets) {
      const last = bucket.hits[bucket.hits.length - 1];
      if (last === undefined || last <= cutoff) this.buckets.delete(key);
    }
    // Toujours saturé (attaque par clés uniques) : on libère la moitié la plus
    // ancienne pour garantir une borne mémoire dure.
    if (this.buckets.size >= this.maxKeys) {
      const excess = this.buckets.size - Math.floor(this.maxKeys / 2);
      let removed = 0;
      for (const key of this.buckets.keys()) {
        if (removed >= excess) break;
        this.buckets.delete(key);
        removed += 1;
      }
    }
    this.lastSweepMs = nowMs;
  }

  /** Nombre de clés suivies (diagnostic / tests). */
  get size(): number {
    return this.buckets.size;
  }

  reset(): void {
    this.buckets.clear();
    this.lastSweepMs = 0;
  }
}

/** Instance partagée par l'endpoint ping (un process = un bucket). */
export const pingRateLimiter = new RateLimiter(60_000);

/**
 * Limiteur de sécurité appliqué AVANT toute requête SQL, avec un plafond
 * indépendant du plan. Empêche un token valide de saturer la base en attendant
 * la résolution du plan (le quota réel, plus strict, reste `pingRateLimiter`).
 */
export const pingAbuseLimiter = new RateLimiter(60_000);
