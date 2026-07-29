import { describe, expect, it } from "vitest";
import { sweepExpired, type Window } from "../src/infra/rateLimiter.js";

describe("sweepExpired", () => {
  it("removes only windows whose resetAt has passed", () => {
    const windows = new Map<string, Window>([
      ["expired-client", { count: 3, resetAt: 1_000 }],
      ["active-client", { count: 1, resetAt: 5_000 }],
    ]);
    const removed = sweepExpired(windows, 2_000);
    expect(removed).toBe(1);
    expect(windows.has("expired-client")).toBe(false);
    expect(windows.has("active-client")).toBe(true);
  });

  it("is a no-op when nothing has expired", () => {
    const windows = new Map<string, Window>([["client", { count: 1, resetAt: 9_000 }]]);
    expect(sweepExpired(windows, 1_000)).toBe(0);
    expect(windows.size).toBe(1);
  });

  it("bounds memory: many distinct clients past their window are all reclaimed", () => {
    const windows = new Map<string, Window>();
    for (let i = 0; i < 10_000; i++) windows.set(`client-${i}`, { count: 1, resetAt: 0 });
    const removed = sweepExpired(windows, Date.now());
    expect(removed).toBe(10_000);
    expect(windows.size).toBe(0);
  });
});
