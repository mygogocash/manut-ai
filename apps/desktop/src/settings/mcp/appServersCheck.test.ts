// Format-check state machine tests (UX U05): generation guards against stale answers, edit-after-pass reset, exact
// 10,000 ms timeout boundary, busy cleanup in finally, and zero save/switch side effects.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHECK_TIMEOUT_MS, createFormatChecker, type CheckState } from "./appServersCheck";
import type { AppServersShell, CheckOutcome } from "./appServersShell";

afterEach(() => {
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createFormatChecker", () => {
  it("drops a late answer when an edit happens while checking and the answer arrives last", async () => {
    vi.useFakeTimers();
    const seen: CheckState[] = [];
    const checker = createFormatChecker((s) => seen.push(s));
    const pending = deferred<CheckOutcome>();

    const run = checker.run(() => pending.promise);
    expect(checker.state).toEqual({ kind: "checking", gen: 0 });
    expect(checker.busy).toBe(true);

    expect(vi.getTimerCount()).toBe(1);
    // User edits the form before the answer comes back.
    checker.invalidate();
    expect(vi.getTimerCount()).toBe(0);
    expect(checker.formGen).toBe(1);
    expect(checker.state).toEqual({ kind: "idle", gen: 1 });
    expect(checker.busy).toBe(false);

    // The earlier check finally resolves as passed; it must be dropped.
    pending.resolve({ ok: true });
    await run;

    expect(checker.state).toEqual({ kind: "idle", gen: 1 });
    expect(checker.busy).toBe(false);
    expect(seen).toEqual([
      { kind: "checking", gen: 0 },
      { kind: "idle", gen: 1 },
    ]);
  });

  it("drops a late refusal when a server switch or close happens mid-check, and never clears a newer check's busy flag", async () => {
    const checker = createFormatChecker();
    const first = deferred<CheckOutcome>();
    const second = deferred<CheckOutcome>();

    const r1 = checker.run(() => first.promise);
    checker.invalidate(); // switch server or close form -> gen 1
    const r2 = checker.run(() => second.promise);
    expect(checker.state).toEqual({ kind: "checking", gen: 1 });
    expect(checker.busy).toBe(true);

    // First check arrives late with a refusal; must not overwrite gen 1 or clear busy.
    first.resolve({ ok: false, refusal: { field: "name", why: "listed" } });
    await r1;
    expect(checker.state).toEqual({ kind: "checking", gen: 1 });
    expect(checker.busy).toBe(true);

    // Second check completes cleanly.
    second.resolve({ ok: true });
    await r2;
    expect(checker.state).toEqual({ kind: "passed", gen: 1 });
    expect(checker.busy).toBe(false);
  });

  it("returns to idle when an edit follows a passed check", async () => {
    vi.useFakeTimers();
    const checker = createFormatChecker();
    await checker.run(async () => ({ ok: true }));
    expect(vi.getTimerCount()).toBe(0);
    expect(checker.state).toEqual({ kind: "passed", gen: 0 });
    expect(checker.busy).toBe(false);

    checker.invalidate();
    expect(checker.formGen).toBe(1);
    expect(checker.state).toEqual({ kind: "idle", gen: 1 });
  });

  it("records a refusal with its generation and clears busy", async () => {
    const checker = createFormatChecker();
    const refusal = { field: "address", why: "scheme" } as const;
    await checker.run(async () => ({ ok: false, refusal }));
    expect(checker.state).toEqual({ kind: "refused", gen: 0, refusal });
    expect(checker.busy).toBe(false);
  });

  it("transitions to failed on rejection and clears busy in finally", async () => {
    const checker = createFormatChecker();
    await checker.run(async () => {
      throw new Error("bridge offline");
    });
    expect(checker.state).toEqual({ kind: "failed", gen: 0 });
    expect(checker.busy).toBe(false);
  });

  it("is still checking at 9,999 ms and fails at 10,000 ms", async () => {
    vi.useFakeTimers();
    expect(CHECK_TIMEOUT_MS).toBe(10_000);
    const checker = createFormatChecker();
    const neverAnswers = deferred<CheckOutcome>();

    const run = checker.run(() => neverAnswers.promise);
    expect(checker.state).toEqual({ kind: "checking", gen: 0 });
    expect(checker.busy).toBe(true);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(checker.state).toEqual({ kind: "checking", gen: 0 });
    expect(checker.busy).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(checker.state).toEqual({ kind: "failed", gen: 0 });
    expect(checker.busy).toBe(false);

    // An even later answer after the timeout cannot flip failed back to passed.
    neverAnswers.resolve({ ok: true });
    await Promise.resolve();
    expect(checker.state).toEqual({ kind: "failed", gen: 0 });
  });

  it("never calls save or switch when running a check", async () => {
    const shell: AppServersShell = {
      list: vi.fn(async () => ({ ok: true as const, list: { available: true, readable: true, keychain: true, servers: [] } })),
      save: vi.fn(async () => ({ ok: true as const, list: { available: true, readable: true, keychain: true, servers: [] } })),
      check: vi.fn(async () => ({ ok: true as const })),
      switch: vi.fn(async () => ({ ok: true as const, list: { available: true, readable: true, keychain: true, servers: [] } })),
      remove: vi.fn(async () => ({ ok: true as const, list: { available: true, readable: true, keychain: true, servers: [] } })),
      forgetFolder: vi.fn(async () => ({ ok: true as const, list: { available: true, readable: true, keychain: true, servers: [] } })),
    };
    const checker = createFormatChecker();
    await checker.run(() =>
      shell.check({ adding: true, digest: "", name: "shop-db", kind: "program", program: "npx", args: [], address: "", bearer: false, secrets: [] }),
    );
    expect(shell.check).toHaveBeenCalledTimes(1);
    expect(shell.save).not.toHaveBeenCalled();
    expect(shell.switch).not.toHaveBeenCalled();
    expect(shell.remove).not.toHaveBeenCalled();
    expect(shell.forgetFolder).not.toHaveBeenCalled();
  });
});
