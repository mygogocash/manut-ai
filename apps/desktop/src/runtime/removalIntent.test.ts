import { describe, expect, it, vi } from "vitest";
import { leftOpen, RemovalIntent, RemovalSlot, type RemovalApproval } from "./removalIntent";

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

  it("Keep pressed while the yes is being decided stops the consume, with no outside check to lean on", async () => {
    let finish!: () => void;
    const consume = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: async () => approval, decide: () => new Promise(resolve => { finish = resolve; }) });
    const pressed = intent.perform(() => true, consume);
    await Promise.resolve();
    await Promise.resolve();
    await intent.cancel();
    finish();
    expect(await pressed).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });

  it("a Cancel that came while opening was pending settles no and never sends a yes", async () => {
    let finish!: (value: { id: string; revision: number }) => void;
    const decide = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: () => new Promise(resolve => { finish = resolve; }), decide });
    const pressed = intent.approve();
    const refused = pressed.then(() => null, (e: Error) => e);
    await intent.cancel();
    finish(approval);
    expect(await refused).toBeInstanceOf(Error);
    expect(decide.mock.calls).toEqual([[approval, false]]);
  });

  it("a no that failed in transit after a Cancel during opening is retried by the press, then reported if it fails again", async () => {
    const fail = async (): Promise<void> => { throw { code: "offline", message: "offline" }; };
    for (const [again, settles] of [[async () => undefined, true], [fail, false]] as const) {
      let finish!: (value: { id: string; revision: number }) => void;
      const decide = vi.fn(again).mockImplementationOnce(fail);
      const consume = vi.fn(async () => undefined);
      const intent = new RemovalIntent({ open: () => new Promise(resolve => { finish = resolve; }), decide });
      const pressed = intent.perform(() => true, consume);
      const outcome = pressed.then(value => ({ value }), (error: unknown) => ({ error }));
      await intent.cancel();
      finish(approval);
      const result = await outcome;
      if (settles) expect(result).toEqual({ value: false });
      else expect(result).toMatchObject({ error: { code: "offline" } });
      expect(decide.mock.calls).toEqual([[approval, false], [approval, false]]);
      expect(consume).not.toHaveBeenCalled();
    }
  });

  it("an uncertain yes followed by terminal Cancel closes without a consume", async () => {
    const decide = vi.fn().mockRejectedValueOnce({ code: "offline", message: "lost yes" }).mockRejectedValueOnce({ code: "already_decided", message: "settled" });
    const intent = new RemovalIntent({ open: async () => approval, decide });
    await expect(intent.approve()).rejects.toMatchObject({ code: "offline" });
    await intent.cancel();
    expect(decide.mock.calls).toEqual([[approval, true], [approval, false]]);
  });

  it("finishes the removal on a repeat press after a yes whose answer was lost, and never repeats a refused first yes", async () => {
    const decide = vi.fn().mockRejectedValueOnce({ code: "offline", message: "lost yes" }).mockRejectedValueOnce({ code: "already_decided", message: "settled" });
    const consume = vi.fn(async () => undefined);
    const intent = new RemovalIntent({ open: async () => approval, decide });
    await expect(intent.perform(() => true, consume)).rejects.toMatchObject({ code: "offline" });
    expect(consume).not.toHaveBeenCalled();
    await expect(intent.perform(() => true, consume)).resolves.toBe(true);
    expect(consume).toHaveBeenCalledWith(approval);
    // A first yes that the server refuses as already decided (another device said no) is still reported, and consumes nothing.
    const refused = new RemovalIntent({ open: async () => approval, decide: vi.fn().mockRejectedValue({ code: "already_decided", message: "no" }) });
    const never = vi.fn(async () => undefined);
    await expect(refused.perform(() => true, never)).rejects.toMatchObject({ code: "already_decided" });
    expect(never).not.toHaveBeenCalled();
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

describe("a Keep pressed while the removal is in flight", () => {
  it("still reports the removal as consumed so the page reads its list again (CodeRabbit, 6 Dec 2026)", async () => {
    let current = true;
    const intent = new RemovalIntent({ open: async () => approval, decide: async () => undefined });
    const went = await intent.perform(() => current, async () => { current = false; });
    expect(went).toBe(false);
    expect(intent.consumed).toBe(true);
  });

  it("does not report a removal that never started as consumed", async () => {
    const intent = new RemovalIntent({ open: async () => approval, decide: async () => undefined });
    expect(await intent.perform(() => false, async () => undefined)).toBe(false);
    expect(intent.consumed).toBe(false);
  });
});

describe("the one removal a page has open", () => {
  const make = (decide = vi.fn(async (_approval: RemovalApproval, _yes: boolean): Promise<void> => undefined)) => ({ decide, intent: new RemovalIntent({ open: async () => approval, decide }) });

  it("does not carry out a removal whose dialog another member's replaced while its approval was pending", async () => {
    const slot = new RemovalSlot();
    const first = make();
    const consume = vi.fn(async () => undefined);
    slot.hold(first.intent);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    first.decide.mockImplementation(async () => { await gate; });
    const went = first.intent.perform(() => slot.isCurrent(first.intent), consume);
    await Promise.resolve();
    slot.hold(make().intent);
    release();
    expect(await went).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });

  it("does not carry out a removal after the page was left, and settles the request no", async () => {
    const slot = new RemovalSlot();
    const { intent, decide } = make();
    slot.hold(intent);
    const consume = vi.fn(async () => undefined);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    decide.mockImplementation(async (_a: RemovalApproval, yes: boolean) => { if (yes) await gate; });
    const went = intent.perform(() => slot.isCurrent(intent), consume);
    await Promise.resolve();
    slot.drop();
    release();
    expect(await went).toBe(false);
    expect(consume).not.toHaveBeenCalled();
  });

  it("still carries out the removal when its own dialog stays the open one", async () => {
    const slot = new RemovalSlot();
    const { intent } = make();
    slot.hold(intent);
    const consume = vi.fn(async () => undefined);
    expect(await intent.perform(() => slot.isCurrent(intent), consume)).toBe(true);
    expect(consume).toHaveBeenCalledWith(approval);
  });

  it("closes only its own dialog once carried out: another member's, opened meanwhile, stays open and can still be carried out (CodeRabbit, 5 Dec 2026)", async () => {
    const slot = new RemovalSlot();
    const first = make();
    const second = make();
    slot.hold(first.intent);
    let open: { name: string; intent: RemovalIntent } | null = { name: "pim", intent: first.intent };
    // the owner opens the question for another member while the first removal is being carried out
    const went = await first.intent.perform(() => slot.isCurrent(first.intent), async () => {
      slot.hold(second.intent);
      open = { name: "nam", intent: second.intent };
    });
    expect(went).toBe(false);
    // what the page does once the first removal has answered
    slot.clear(first.intent);
    open = leftOpen(open, first.intent);
    expect(open?.name).toBe("nam");
    expect(slot.isCurrent(second.intent)).toBe(true);
    // the second question was not settled no, and its own Remove still goes through
    expect(second.decide).not.toHaveBeenCalledWith(approval, false);
    const consume = vi.fn(async () => undefined);
    expect(await second.intent.perform(() => slot.isCurrent(second.intent), consume)).toBe(true);
    expect(consume).toHaveBeenCalledWith(approval);
    slot.clear(second.intent);
    expect(leftOpen(open, second.intent)).toBeNull();
    expect(slot.isCurrent(second.intent)).toBe(false);
  });
});
