/**
 * Simple fixed-window rate limiter keyed by client IP (in memory, per server instance).
 * Good enough for a single Node instance; swap for Redis/Upstash if you run several instances.
 */
import type { Context, Next } from "hono";

const buckets = new Map<string, { count: number; resetAt: number }>();

export function clientIp(c: Context): string {
  const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  const env = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
  return fwd || c.req.header("x-real-ip") || env || "unknown";
}

export function rateLimit(opts: { windowMs: number; max: number; key: string }) {
  return async (c: Context, next: Next) => {
    const id = `${opts.key}:${clientIp(c)}`;
    const now = Date.now();
    const b = buckets.get(id);
    if (!b || b.resetAt <= now) buckets.set(id, { count: 1, resetAt: now + opts.windowMs });
    else if (++b.count > opts.max) {
      c.header("Retry-After", String(Math.ceil((b.resetAt - now) / 1000)));
      return c.json({ error: "Too many requests. Please wait a few minutes and try again." }, 429);
    }
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    await next();
  };
}

export function resetRateLimits() {
  buckets.clear();
}
