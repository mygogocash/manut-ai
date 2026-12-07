import { describe, expect, it } from "vitest";
import { withinRateLimitWindow } from "./rate-limit-window";

describe("withinRateLimitWindow", () => {
  it("returns the first attempt without retrying when the limit is hit", async () => {
    let attempts = 0;
    const result = await withinRateLimitWindow(
      async () => {
        attempts += 1;
        return { status: 429 };
      },
      (answer) => answer.status === 429,
    );
    expect(attempts).toBe(1);
    expect(result).toEqual({ status: 429 });
  });

  it("retries once with a fresh bucket when the first attempt crosses a 60-second epoch boundary", async () => {
    // Simulate Miniflare's fixed-window counter (`Math.floor(nowMs / 60_000)`): the first run straddles
    // 59,990 ms -> 60,010 ms so the bucket resets mid-loop, while the retry starts cleanly in the new minute.
    let nowMs = 59_990;
    const buckets = new Map<string, { epoch: number; count: number }>();
    const hit = (key: string): number => {
      nowMs += 1;
      const epoch = Math.floor(nowMs / 60_000);
      const current = buckets.get(key);
      const count = current && current.epoch === epoch ? current.count : 0;
      if (count >= 60) return 429;
      buckets.set(key, { epoch, count: count + 1 });
      return 401;
    };

    let attempts = 0;
    const status = await withinRateLimitWindow(
      async () => {
        attempts += 1;
        const key = `bucket-${attempts}`;
        for (let i = 0; i < 60; i++) expect(hit(key)).toBe(401);
        return hit(key);
      },
      (code) => code === 429,
    );

    expect(attempts).toBe(2);
    expect(status).toBe(429);
  });

  it("stops after one retry so a genuine limiter regression still fails", async () => {
    let attempts = 0;
    const status = await withinRateLimitWindow(
      async () => {
        attempts += 1;
        return 401;
      },
      (code) => code === 429,
    );
    expect(attempts).toBe(2);
    expect(status).toBe(401);
  });
});
