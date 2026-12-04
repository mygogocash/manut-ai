import { describe, expect, it, vi } from "vitest";
import { RemovalIntent } from "./removalIntent";

const approval = { id: "exact-removal", revision: 1 };

describe("a removal confirmation", () => {
  it("only opens on construction; only the destructive press settles yes, once", async () => {
    const open = vi.fn(async () => approval);
    const decide = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open, decide });
    await Promise.resolve();
    expect(open).toHaveBeenCalledOnce();
    expect(decide).not.toHaveBeenCalled();
    expect(await intent.approve()).toEqual(approval);
    expect(await intent.approve()).toEqual(approval);
    expect(decide.mock.calls).toEqual([[approval, true]]);
  });

  it("an early Cancel waits for opening, settles no and can never become yes", async () => {
    let finish!: (value: { id: string; revision: number }) => void;
    const decide = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: () => new Promise(resolve => { finish = resolve; }), decide });
    const cancelled = intent.cancel();
    expect(decide).not.toHaveBeenCalled();
    finish(approval);
    await cancelled;
    expect(decide.mock.calls).toEqual([[approval, false]]);
    await expect(intent.approve()).rejects.toThrow();
  });

  it.each(["approval_expired", "already_decided", "approval_owner_mismatch"])("Cancel can close a terminal %s request", async code => {
    const intent = new RemovalIntent({ open: async () => approval, decide: async () => { throw { code, message: "terminal" }; } });
    await expect(intent.cancel()).resolves.toBeUndefined();
    await expect(intent.approve()).rejects.toThrow();
  });

  it("Cancel retries a transport failure rather than silently losing a still-open request", async () => {
    const decide = vi.fn(async (): Promise<void> => { throw { code: "offline", message: "offline" }; });
    const intent = new RemovalIntent({ open: async () => approval, decide });
    await expect(intent.cancel()).rejects.toMatchObject({ code: "offline" });
    decide.mockImplementation(async () => undefined);
    await intent.cancel();
    expect(decide).toHaveBeenCalledTimes(2);
  });

  it("invalidation while a yes is on its way prevents consumption and any following UI update", async () => {
    let finish!: () => void;
    let current = true;
    const consume = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: async () => approval, decide: () => new Promise(resolve => { finish = resolve; }) });
    const pressed = intent.perform(() => current, consume);
    await Promise.resolve();
    await Promise.resolve();
    current = false;
    finish();
    expect(await pressed).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });

  it("unmount invalidates a delayed yes even though cancelling a busy press returns immediately", async () => {
    let finish!: () => void;
    const consume = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: async () => approval, decide: () => new Promise(resolve => { finish = resolve; }) });
    const active: { current: RemovalIntent | null } = { current: intent };
    const pressed = intent.perform(() => active.current === intent, consume);
    await Promise.resolve();
    await Promise.resolve();
    await intent.cancel();
    active.current = null;
    finish();
    expect(await pressed).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });

  it("an uncertain yes followed by terminal Cancel closes without a consume", async () => {
    const decide = vi.fn().mockRejectedValueOnce({ code: "offline", message: "lost yes" }).mockRejectedValueOnce({ code: "already_decided", message: "settled" });
    const intent = new RemovalIntent({ open: async () => approval, decide });
    await expect(intent.approve()).rejects.toMatchObject({ code: "offline" });
    await intent.cancel();
    expect(decide.mock.calls).toEqual([[approval, true], [approval, false]]);
  });

  it("a failed opening cannot decide or consume anything", async () => {
    const decide = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: async () => { throw new Error("offline"); }, decide });
    await expect(intent.approve()).rejects.toThrow("offline");
    await intent.cancel();
    expect(decide).not.toHaveBeenCalled();
  });

  it("an uncertain decision never invents a new approval", async () => {
    const open = vi.fn(async () => approval);
    const decide = vi.fn(async () => { throw new Error("no reply"); });
    const intent = new RemovalIntent({ open, decide });
    await expect(intent.approve()).rejects.toThrow("no reply");
    await expect(intent.approve()).rejects.toThrow("no reply");
    expect(open).toHaveBeenCalledOnce();
    expect(decide.mock.calls).toEqual([[approval, true], [approval, true]]);
  });

  it("says an opening that failed needs a new intent, and a failure after the yes was sent does not", async () => {
    const down = new RemovalIntent({ open: async () => { throw new Error("offline"); }, decide: async () => undefined });
    expect(down.failedToOpen).toBe(false);
    await expect(down.approve()).rejects.toThrow("offline");
    expect(down.failedToOpen).toBe(true);
    const lost = new RemovalIntent({ open: async () => approval, decide: async () => { throw new Error("no reply"); } });
    await expect(lost.approve()).rejects.toThrow("no reply");
    expect(lost.failedToOpen).toBe(false);
  });

  it("consumes nothing when the question was dropped while the yes was on its way", async () => {
    let held = true;
    const consume = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: async () => approval, decide: async () => { held = false; } });
    expect(await intent.perform(() => held, consume)).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });
});
