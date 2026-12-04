// The second window's cache of what main published (item 163d): it only reads, resynchronizes and passes intents on. Run against the
// shell stand-in, so a missed hint, a gap, a stale read and a failed command are the shell's own answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowBridge } from "./bridge";
import { PROTOCOL_VERSION, type Intent, type Result, type Snapshot, type SnapshotIdentity } from "./protocol";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient } from "./viewClient";

const identity = (sequence: number, over: Partial<SnapshotIdentity> = {}): SnapshotIdentity => ({ version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: lane(), sequence, ...over });
const snapshot = (sequence: number, text = `v${sequence}`, over: Partial<SnapshotIdentity> = {}): Snapshot => ({ kind: "snapshot", identity: identity(sequence, over), view: { kind: "lane", title: "Lane", draft: "", offset: 0, hasMore: false, items: [{ kind: "text", itemId: "a", text }] } });
const intent = (operationId: number, seen = identity(1), action: Intent["action"] = { kind: "send", text: "hello" }): Intent => ({ kind: "intent", operationId, startDeadline: Date.now() + 5000, seen, action }) as Intent;
const textOf = (s: Snapshot | null) => (s && s.view.kind === "lane" && s.view.items[0].kind === "text" ? s.view.items[0].text : null);

let shell: FakeShell;
let owner: WindowBridge;
let secondary: WindowBridge;
const publish = async (s: Snapshot) => {
  const result = await owner.publish(s);
  expect(result.ok, JSON.stringify(result)).toBe(true);
};
// the page's window, as the client sees it: only focus and online listeners are used
const handlers = new Map<string, Set<() => void>>();
const fire = (name: string) => [...(handlers.get(name) ?? [])].forEach((fn) => fn());

beforeEach(() => {
  vi.useFakeTimers();
  handlers.clear();
  (globalThis as { window?: unknown }).window = {
    addEventListener: (name: string, fn: () => void) => (handlers.get(name) ?? handlers.set(name, new Set()).get(name)!).add(fn),
    removeEventListener: (name: string, fn: () => void) => handlers.get(name)?.delete(fn),
  };
  shell = new FakeShell(assignedTo(lane()));
  owner = shell.bridgeFor("main");
  secondary = shell.bridgeFor("secondary");
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
});

/** A client that has connected and read once. */
async function connected(bridge: WindowBridge = secondary) {
  const client = createViewClient(shell.assigned, bridge);
  await client.connect();
  return client;
}

describe("subscribing and reading", () => {
  it("listens before it reads, so a publish that lands during the first read is not missed", async () => {
    const order: string[] = [];
    let published = false;
    const spy: WindowBridge = {
      ...secondary,
      listen: async (wake) => {
        order.push("listen");
        return secondary.listen(wake);
      },
      snapshot: async (seen) => {
        order.push("snapshot");
        if (!published) {
          // main publishes while the first read is on its way: the hint it sends must find the listener already there
          published = true;
          await publish(snapshot(1, "late"));
          await owner.hint("secondary");
        }
        return secondary.snapshot(seen);
      },
    };
    const client = await connected(spy);
    expect(order.slice(0, 2)).toEqual(["listen", "snapshot"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(textOf(client.getSnapshot().snapshot)).toBe("late");
  });

  it("says it is not ready until main has published, then shows the snapshot and is ready", async () => {
    const client = await connected();
    expect(client.getSnapshot()).toEqual({ snapshot: null, ready: false, reason: "snapshot_required" });
    await publish(snapshot(1));
    await owner.hint("secondary");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.getSnapshot()).toMatchObject({ ready: true, reason: null });
    expect(textOf(client.getSnapshot().snapshot)).toBe("v1");
  });

  it("tells its subscribers only of a change, and keeps one stable state while nothing changed", async () => {
    await publish(snapshot(1));
    const client = await connected();
    const told = vi.fn();
    client.subscribe(told);
    const first = client.getSnapshot();
    for (let i = 0; i < 5; i++) await client.resync();
    expect(told).not.toHaveBeenCalled();
    expect(client.getSnapshot()).toBe(first);
    await publish(snapshot(2, "v2"));
    await client.resync();
    expect(told).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot()).not.toBe(first);
    // and a subscriber that left hears nothing more, while the one that stayed does
    const left = vi.fn();
    client.subscribe(left)();
    await publish(snapshot(3, "v3"));
    await client.resync();
    expect(told).toHaveBeenCalledTimes(2);
    expect(left).not.toHaveBeenCalled();
  });

  it("catches up after a hint it never heard: the timer, a focus and a return online each read again", async () => {
    shell.dropHints = true;
    const client = await connected();
    await publish(snapshot(1));
    await owner.hint("secondary");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.getSnapshot().snapshot).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(textOf(client.getSnapshot().snapshot)).toBe("v1");
    await publish(snapshot(2, "v2"));
    fire("focus");
    await vi.advanceTimersByTimeAsync(0);
    expect(textOf(client.getSnapshot().snapshot)).toBe("v2");
    await publish(snapshot(3, "v3"));
    fire("online");
    await vi.advanceTimersByTimeAsync(0);
    expect(textOf(client.getSnapshot().snapshot)).toBe("v3");
  });

  it("reads again when the listener could not be installed, since a hint only saves time", async () => {
    const client = await connected({ ...secondary, listen: async () => Promise.reject(new Error("no event permission")) });
    await publish(snapshot(1));
    await vi.advanceTimersByTimeAsync(1000);
    expect(textOf(client.getSnapshot().snapshot)).toBe("v1");
  });

  it("answers a burst of hints with at most one read under way and one more after it", async () => {
    let reads = 0;
    let release: () => void = () => {};
    const slow: WindowBridge = {
      ...secondary,
      snapshot: async (seen) => {
        reads++;
        await new Promise<void>((resolve) => (release = resolve));
        return secondary.snapshot(seen);
      },
    };
    await publish(snapshot(1));
    const client = createViewClient(shell.assigned, slow);
    const connecting = client.connect();
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 20; i++) void shell.bridgeFor("secondary").hint("secondary");
    expect(reads).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(2);
    release();
    await connecting;
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(2);
  });
});

describe("what it will not believe", () => {
  it("jumps over a gap to the newest full snapshot, and is ready only on that one", async () => {
    await publish(snapshot(1));
    const client = await connected();
    await publish(snapshot(5, "v5"));
    await client.resync();
    expect(client.getSnapshot()).toMatchObject({ ready: true });
    expect(client.getSnapshot().snapshot?.identity.sequence).toBe(5);
  });

  it("is not ready on an older sequence, or another body for the sequence it holds, and keeps the last good view", async () => {
    let next: Result<Snapshot> = { ok: true, value: snapshot(3, "v3") };
    const client = await connected({ ...secondary, snapshot: async () => next });
    expect(textOf(client.getSnapshot().snapshot)).toBe("v3");
    for (const bad of [snapshot(2, "old"), snapshot(3, "forged body")]) {
      next = { ok: true, value: bad };
      await client.resync();
      expect(client.getSnapshot()).toMatchObject({ ready: false, reason: "stale_sequence" });
      expect(textOf(client.getSnapshot().snapshot)).toBe("v3");
    }
    // the shell saying the same thing again makes it ready again
    next = { ok: true, value: snapshot(3, "v3") };
    await client.resync();
    expect(client.getSnapshot()).toMatchObject({ ready: true, reason: null });
  });

  it.each([
    ["another owner epoch", { ownerEpoch: 2 }, "stale_owner"],
    ["another scope", { scopeGeneration: 2 }, "stale_scope"],
    ["another display", { displayGeneration: 2 }, "stale_display"],
    ["another lane", { target: lane("lane-2") }, "wrong_target"],
    ["another protocol version", { version: 2 as never }, "unsupported_version"],
  ])("refuses a snapshot of %s and keeps what it showed", async (_name, over, reason) => {
    await publish(snapshot(1));
    let next: Result<Snapshot> | null = null;
    const bridge: WindowBridge = { ...secondary, snapshot: async (seen) => next ?? secondary.snapshot(seen) };
    const client = await connected(bridge);
    next = { ok: true, value: snapshot(2, "foreign", over) };
    await client.resync();
    expect(client.getSnapshot()).toMatchObject({ ready: false });
    expect(client.getSnapshot().reason).toBe(reason);
    expect(textOf(client.getSnapshot().snapshot)).toBe("v1");
  });

  it("is not ready on a malformed snapshot, on a refusal and on a command that throws, and recovers when the shell answers", async () => {
    await publish(snapshot(1));
    let next: (() => Promise<Result<Snapshot>>) | null = null;
    const client = await connected({ ...secondary, snapshot: async (seen) => (next ? next() : secondary.snapshot(seen)) });
    next = async () => ({ ok: true, value: { kind: "snapshot", extra: 1 } as never });
    await client.resync();
    expect(client.getSnapshot()).toMatchObject({ ready: false, reason: "malformed" });
    next = async () => ({ ok: false, reason: "stale_display" });
    await client.resync();
    expect(client.getSnapshot().reason).toBe("stale_display");
    next = async () => {
      throw new Error("ipc died");
    };
    await client.resync();
    expect(client.getSnapshot()).toMatchObject({ ready: false, reason: "not_available" });
    next = null;
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.getSnapshot()).toMatchObject({ ready: true, reason: null });
  });

  it("stops: no read after it, no listener left and no timer", async () => {
    const reads = vi.fn();
    const client = await connected({ ...secondary, snapshot: async (seen) => (reads(), secondary.snapshot(seen)) });
    const before = reads.mock.calls.length;
    client.stop();
    expect(client.getSnapshot().ready).toBe(false);
    await owner.hint("secondary");
    fire("focus");
    await vi.advanceTimersByTimeAsync(5000);
    expect(reads.mock.calls.length).toBe(before);
    expect([...(handlers.get("focus") ?? [])]).toEqual([]);
    expect(await client.resync()).toBeUndefined();
  });
});

describe("sending an intent", () => {
  it("passes on only an intent the protocol accepts, once, and hints main after the shell took it", async () => {
    await publish(snapshot(1));
    const client = await connected();
    const sent = intent(1);
    const result = await client.send(sent);
    expect(result).toMatchObject({ ok: true, value: { state: "pending", reason: "queued", operationId: 1 } });
    expect(shell.hints.at(-1)).toBe("main");
    // the one operation is drained by main, as the shell hands it over
    const drained = await owner.drain();
    expect(drained.ok && drained.value?.intent).toEqual(sent);
  });

  it.each([
    ["a command by name", { kind: "dispatch", method: "approve" }],
    ["an intent with an extra field", { ...intent(1), by: "owner" }],
    ["an action of no known kind", { ...intent(1), action: { kind: "eval", code: "1" } }],
    ["a terminal action for a lane", { ...intent(1), action: { kind: "terminal-input", data: "x" } }],
    ["a closure", () => {}],
  ])("refuses %s before the shell hears of it", async (_name, input) => {
    await publish(snapshot(1));
    const enqueue = vi.fn(secondary.enqueue);
    const client = await connected({ ...secondary, enqueue });
    expect((await client.send(input)).ok).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("refuses before the first snapshot, on an older sequence, another generation and a deadline that has passed", async () => {
    const enqueue = vi.fn(secondary.enqueue);
    const client = await connected({ ...secondary, enqueue });
    expect(await client.send(intent(1))).toEqual({ ok: false, reason: "snapshot_required" });
    await publish(snapshot(2));
    await client.resync();
    expect(await client.send(intent(1, identity(1)))).toEqual({ ok: false, reason: "stale_sequence" });
    expect(await client.send(intent(1, identity(3)))).toEqual({ ok: false, reason: "sequence_gap" });
    expect(await client.send(intent(1, identity(2, { displayGeneration: 9 })))).toEqual({ ok: false, reason: "stale_display" });
    expect(await client.send({ ...intent(1, identity(2)), startDeadline: Date.now() - 1 })).toEqual({ ok: false, reason: "expired" });
    expect(await client.send({ ...intent(1, identity(2)), startDeadline: Date.now() + 10 * 60_000 })).toEqual({ ok: false, reason: "deadline_too_far" });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("passes the shell's refusal on, and does not hint main for work that was not queued", async () => {
    await publish(snapshot(1));
    const client = await connected();
    shell.failNext.set("enqueue", 1);
    const hints = shell.hints.length;
    expect(await client.send(intent(1))).toEqual({ ok: false, reason: "not_available" });
    expect(shell.hints.length).toBe(hints);
  });

  it("keeps the view when the shell refuses the intent itself, and reads again, so a person typing in it loses nothing", async () => {
    await publish(snapshot(1));
    // the shell's own answer to an intent made against a sequence it has moved past (windows.rs `enqueue`)
    let refusing = true;
    const enqueue = vi.fn(async (input: Intent): Promise<Result<import("./protocol").Receipt>> => (refusing ? { ok: false, reason: "stale_sequence" } : secondary.enqueue(input)));
    const reads = vi.fn(secondary.snapshot);
    const client = await connected({ ...secondary, enqueue, snapshot: reads });
    const before = reads.mock.calls.length;
    await publish(snapshot(2));
    expect(await client.send(intent(1))).toEqual({ ok: false, reason: "stale_sequence" });
    expect(client.getSnapshot()).toMatchObject({ ready: true, reason: null });
    await vi.advanceTimersByTimeAsync(0);
    // it was read again, and what it holds now is what the shell holds
    expect(reads.mock.calls.length).toBeGreaterThan(before);
    expect(client.getSnapshot().snapshot?.identity.sequence).toBe(2);
    // and the next intent, made against that, is queued
    refusing = false;
    expect(await client.send(intent(2, identity(2)))).toMatchObject({ ok: true, value: { state: "pending", reason: "queued" } });
  });

  // An older owner's refusal is read again against the shell's registration first (item 221): see "a window kept through a load of main's page".
  it.each(["stale_scope", "wrong_target", "stale_display", "unsupported_version", "not_available"] as const)("takes the view away when the shell says %s, which no waiting changes", async (reason) => {
    await publish(snapshot(1));
    const client = await connected({ ...secondary, enqueue: async () => ({ ok: false, reason }) });
    expect(await client.send(intent(1))).toEqual({ ok: false, reason });
    expect(client.getSnapshot()).toMatchObject({ ready: false, reason });
  });

  it("does not believe a receipt that is for another operation or another generation", async () => {
    await publish(snapshot(1));
    const wrongId = { kind: "receipt", operationId: 99, identity: identity(1), state: "pending", reason: "queued" } as const;
    const other = { kind: "receipt", operationId: 1, identity: identity(1, { ownerEpoch: 2 }), state: "pending", reason: "queued" } as const;
    for (const receipt of [wrongId, other]) {
      const client = await connected({ ...secondary, enqueue: async () => ({ ok: true, value: receipt }) });
      expect(await client.send(intent(1))).toEqual({ ok: false, reason: "malformed" });
      client.stop();
    }
  });

  it("never sends again by itself when the command's answer is lost: the outcome is unknown and one call was made", async () => {
    await publish(snapshot(1));
    const enqueue = vi.fn(async () => {
      throw new Error("ipc died after the shell may have queued it");
    });
    const client = await connected({ ...secondary, enqueue });
    expect(await client.send(intent(4))).toMatchObject({ ok: true, value: { operationId: 4, state: "unknown", reason: "outcome_unknown" } });
    expect(client.getSnapshot().ready).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});

// Item 221: a page of main that loads again keeps a lane's window for the page after it. The shell then holds the same window under a new
// owner epoch, refuses the window's old identity as the old owner's, and has nothing published until the new page publishes.
describe("a window kept through a load of main's page", () => {
  const registrationOf = (g: { ownerEpoch: number; scopeGeneration: number; displayGeneration: number; target: SnapshotIdentity["target"] }) =>
    ({ label: "secondary", role: "secondary", target: g.target, lifecycle: "ready", ownerEpoch: g.ownerEpoch, scopeGeneration: g.scopeGeneration, displayGeneration: g.displayGeneration }) as const;
  /** The secondary's commands, against whichever shell holds the window now, and its registration read from that shell. */
  function kept(over: { bootstrap?: () => Promise<ReturnType<typeof registrationOf>> } = {}) {
    let current = shell;
    const bridge = (): WindowBridge => current.bridgeFor("secondary");
    const window: WindowBridge = {
      bootstrap: over.bootstrap ?? (async () => registrationOf(current.assigned)),
      snapshot: (seen) => bridge().snapshot(seen),
      enqueue: (input) => bridge().enqueue(input),
      receipt: (seen, id) => bridge().receipt(seen, id),
      publish: (input) => bridge().publish(input),
      drain: () => bridge().drain(),
      complete: (input) => bridge().complete(input),
      forget: (seen, through) => bridge().forget(seen, through),
      listen: (wake) => bridge().listen(wake),
      hint: (label) => bridge().hint(label),
    };
    /** Main's page loads again: the shell holds the window under `over`, with nothing published. */
    const reload = (over: Partial<SnapshotIdentity> = { ownerEpoch: 2 }) => {
      current = new FakeShell(assignedTo(lane(), over));
      return current;
    };
    return { window, reload };
  }

  it("takes the new epoch for the same window, keeps the words it had while it waits, and shows the new owner's first snapshot", async () => {
    const { window, reload } = kept();
    await publish(snapshot(5, "before"));
    const client = createViewClient(shell.assigned, window);
    await client.connect();
    expect(textOf(client.getSnapshot().snapshot)).toBe("before");
    const next = reload();
    await vi.advanceTimersByTimeAsync(1000);
    // not refused for good: the view still has the old words, waiting for the new owner, which a lane's screen draws as waiting
    expect(client.getSnapshot()).toMatchObject({ ready: false, reason: "snapshot_required" });
    expect(textOf(client.getSnapshot().snapshot)).toBe("before");
    // the new owner counts from the start again, and its first snapshot is taken whole
    const fresh = await next.bridgeFor("main").publish(snapshot(1, "after", { ownerEpoch: 2 }));
    expect(fresh.ok).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.getSnapshot()).toMatchObject({ ready: true, reason: null });
    expect(textOf(client.getSnapshot().snapshot)).toBe("after");
    expect(client.getSnapshot().snapshot?.identity.ownerEpoch).toBe(2);
    // and an intent from it carries the new epoch and is taken
    const sent = await client.send(intent(Date.now() * 1000, identity(1, { ownerEpoch: 2 })));
    expect(sent.ok && sent.value.state).toBe("pending");
  });

  it("re-reads its registration when an intent is refused as the old owner's, and keeps the view while it does", async () => {
    const { window, reload } = kept();
    await publish(snapshot(1));
    const client = createViewClient(shell.assigned, window);
    await client.connect();
    // the new owner has published already, so the old identity is refused by the generation, before anything is queued
    const next = reload();
    expect((await next.bridgeFor("main").publish(snapshot(1, "after", { ownerEpoch: 2 }))).ok).toBe(true);
    const sent = await client.send(intent(1));
    expect(sent).toEqual({ ok: false, reason: "stale_owner" });
    // never "failed": the view is read again under the new epoch, and nothing the old owner was asked is sent again
    expect(client.getSnapshot().reason).not.toBe("stale_owner");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.getSnapshot()).toMatchObject({ ready: true, reason: null });
    expect(textOf(client.getSnapshot().snapshot)).toBe("after");
    expect(next.ledger.receipt(1, identity(1, { ownerEpoch: 2 })).ok).toBe(false);
  });

  it("stays refused as the old owner's when the shell holds another window, another display, the same epoch, or no registration", async () => {
    const cases: { bootstrap: () => Promise<ReturnType<typeof registrationOf>>; over?: Partial<SnapshotIdentity> }[] = [
      { bootstrap: async () => registrationOf({ ...shell.assigned, ownerEpoch: 2, displayGeneration: 9 }) },
      { bootstrap: async () => registrationOf({ ...shell.assigned, ownerEpoch: 2, target: lane("lane-2") }) },
      { bootstrap: async () => registrationOf({ ...shell.assigned, ownerEpoch: 2, scopeGeneration: 3 }) },
      { bootstrap: async () => registrationOf(shell.assigned) },
      {
        bootstrap: async () => {
          throw new Error("not allowed");
        },
      },
    ];
    for (const c of cases) {
      shell = new FakeShell(assignedTo(lane()));
      owner = shell.bridgeFor("main");
      await publish(snapshot(1));
      const { window, reload } = kept({ bootstrap: c.bootstrap });
      const client = createViewClient(shell.assigned, window);
      await client.connect();
      reload();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.getSnapshot()).toMatchObject({ ready: false, reason: "stale_owner" });
      client.stop();
    }
  });
});
