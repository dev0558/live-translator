/**
 * Token-bucket limiter keyed by an arbitrary string (IP hash, session id).
 *
 * The in-memory store is fine for a single instance. For several instances behind a load
 * balancer, implement the same interface on Redis (a Lua script doing the refill-and-take).
 */
export interface RateLimiter {
  /** Take `cost` tokens. Returns false if the bucket does not have enough. */
  take(key: string, cost?: number): boolean;
}

interface Bucket {
  tokens: number;
  updated: number;
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;
  private lastSweep = 0;

  /**
   * @param capacity burst size
   * @param refillPerSecond sustained rate
   */
  constructor(capacity: number, refillPerSecond: number, now: () => number = Date.now) {
    this.capacity = capacity;
    this.refillPerMs = refillPerSecond / 1000;
    this.now = now;
  }

  /** Convenience: N events per minute, with a burst equal to N. */
  static perMinute(n: number, now?: () => number): MemoryRateLimiter {
    return new MemoryRateLimiter(n, n / 60, now);
  }

  take(key: string, cost = 1): boolean {
    const now = this.now();
    this.maybeSweep(now);
    const b = this.buckets.get(key) ?? { tokens: this.capacity, updated: now };
    b.tokens = Math.min(this.capacity, b.tokens + (now - b.updated) * this.refillPerMs);
    b.updated = now;
    const allowed = b.tokens >= cost;
    if (allowed) b.tokens -= cost;
    this.buckets.set(key, b);
    return allowed;
  }

  get size(): number {
    return this.buckets.size;
  }

  /** Drop buckets that have refilled completely, so memory stays bounded by active keys. */
  private maybeSweep(now: number): void {
    if (now - this.lastSweep < 30_000) return;
    this.lastSweep = now;
    const fullAfterMs = this.capacity / this.refillPerMs;
    for (const [key, b] of this.buckets) if (now - b.updated >= fullAfterMs) this.buckets.delete(key);
  }
}

/** Counts concurrent holders per key (open sockets per IP) with a global ceiling. */
export class ConcurrencyLimiter {
  private readonly perKey = new Map<string, number>();
  private total = 0;

  constructor(
    private readonly maxPerKey: number,
    private readonly maxTotal: number,
  ) {}

  /** Returns a release function, or a reason string if the limit is reached. */
  acquire(key: string): (() => void) | "per-key" | "total" {
    if (this.total >= this.maxTotal) return "total";
    const n = this.perKey.get(key) ?? 0;
    if (n >= this.maxPerKey) return "per-key";
    this.perKey.set(key, n + 1);
    this.total++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.total--;
      const left = (this.perKey.get(key) ?? 1) - 1;
      if (left <= 0) this.perKey.delete(key);
      else this.perKey.set(key, left);
    };
  }

  get active(): number {
    return this.total;
  }
}
