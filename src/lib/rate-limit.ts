/** Rate limiting en mémoire (fenêtre glissante) pour l'endpoint public de ping. */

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

  constructor(windowMs = 60_000, maxKeys = 10_000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  check(key: string, limit: number, nowMs: number = Date.now()): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxKeys) this.evict(nowMs);
      bucket = { hits: [] };
      this.buckets.set(key, bucket);
    }
    bucket.hits = bucket.hits.filter((ts) => ts > cutoff);

    if (bucket.hits.length >= limit) {
      const oldest = bucket.hits[0] ?? nowMs;
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000)),
        limit,
      };
    }

    bucket.hits.push(nowMs);
    return { allowed: true, remaining: Math.max(0, limit - bucket.hits.length), retryAfterSec: 0, limit };
  }

  private evict(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, bucket] of this.buckets) {
      const last = bucket.hits[bucket.hits.length - 1];
      if (last === undefined || last <= cutoff) this.buckets.delete(key);
    }
    if (this.buckets.size >= this.maxKeys) {
      const keys = [...this.buckets.keys()].slice(0, Math.floor(this.maxKeys / 2));
      for (const key of keys) this.buckets.delete(key);
    }
  }

  reset(): void {
    this.buckets.clear();
  }
}

/** Instance partagée par l'endpoint ping (un process = un bucket). */
export const pingRateLimiter = new RateLimiter(60_000);
