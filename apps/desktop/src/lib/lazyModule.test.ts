// The lazy loader: one import at a time, the module at hand once it has landed, and a failure that a retry really asks
// again about (a rejection is never kept).
import { describe, expect, it } from "vitest";
import { lazyModule } from "./lazyModule";

describe("lazyModule", () => {
  it("imports once for callers that ask together, then answers from memory", async () => {
    let calls = 0;
    const m = lazyModule(async () => ({ n: ++calls }));
    expect(m.peek()).toBeNull();
    const [a, b] = await Promise.all([m.load(), m.load()]);
    expect(a).toBe(b);
    expect(calls).toBe(1);
    expect(m.peek()).toBe(a);
    await m.load();
    expect(calls).toBe(1);
  });

  it("a failed import rejects, leaves nothing kept, and the next load asks again", async () => {
    let calls = 0;
    const m = lazyModule(async () => {
      if (++calls === 1) throw new Error("offline");
      return { ok: true };
    });
    await expect(m.load()).rejects.toThrow("offline");
    expect(m.peek()).toBeNull();
    await expect(m.load()).resolves.toEqual({ ok: true });
    expect(calls).toBe(2);
  });
});
