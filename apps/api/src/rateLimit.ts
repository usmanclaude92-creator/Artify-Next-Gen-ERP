import { AppError } from './errors.ts';

/** Fixed-window counter per key (a signed-in user). In memory: it limits each API instance, not the whole fleet. */
export function createWindowLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    /** Counts one request for `key`; throws 429 with the seconds to wait when the window is used up. */
    hit(key: string): void {
      const t = now();
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= t) {
        entry = { count: 0, resetAt: t + windowMs };
        hits.set(key, entry);
      }
      entry.count++;
      if (entry.count > max) throw rateLimited(Math.max(1, Math.ceil((entry.resetAt - t) / 1000)));
    }
  };
}

export const rateLimited = (retryAfterSeconds: number) =>
  new AppError(429, 'rate_limited', 'Too many requests', `Slow down and retry in ${retryAfterSeconds} seconds`, { retryAfter: retryAfterSeconds });
