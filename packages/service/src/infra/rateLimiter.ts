import type { NextFunction, Request, Response } from "express";

export interface Window {
  count: number;
  resetAt: number;
}

/** Pure and unit-testable on its own: removes windows whose lockout period has
 * already elapsed. Exported (not just used internally) specifically so the fix
 * can be verified by a real test rather than by re-reading the source. */
export function sweepExpired(windows: Map<string, Window>, now: number): number {
  let removed = 0;
  for (const [key, w] of windows) {
    if (w.resetAt <= now) {
      windows.delete(key);
      removed += 1;
    }
  }
  return removed;
}

/**
 * Fixed-window per-IP limiter. Previously never pruned `windows`, so a
 * long-running process accumulated one entry per distinct client IP forever —
 * a real memory leak caught during brownfield review (see
 * docs/brownfield/impact-analysis.md). Now sweeps expired entries every
 * `sweepEvery` requests, bounding memory to roughly the number of *active*
 * clients rather than the number of clients ever seen.
 */
export function rateLimiter(opts: { windowMs: number; max: number; sweepEvery?: number }) {
  const windows = new Map<string, Window>();
  const sweepEvery = opts.sweepEvery ?? 500;
  let requestsSinceSweep = 0;

  return (req: Request, res: Response, next: NextFunction) => {
    requestsSinceSweep += 1;
    if (requestsSinceSweep >= sweepEvery) {
      requestsSinceSweep = 0;
      sweepExpired(windows, Date.now());
    }

    const key = req.ip ?? "unknown";
    const now = Date.now();
    const existing = windows.get(key);

    if (!existing || existing.resetAt <= now) {
      windows.set(key, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }

    if (existing.count >= opts.max) {
      const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({
        error: { code: "RATE_LIMITED", message: `Too many requests. Retry after ${retryAfterSeconds}s.` },
      });
    }

    existing.count += 1;
    return next();
  };
}
