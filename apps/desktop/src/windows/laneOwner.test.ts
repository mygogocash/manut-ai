// Main's side of one lane in a second window (item 163d): it publishes the lane, and carries out what the second window asks of
// that lane through the paths the main window already uses. Run against the shell stand-in, with the real view client on the other
// end, so a hint, a poll, a refusal and a lost command are the shell's own answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Delivery, WindowBridge } from "./bridge";
import { bindLaneOwner, END_TELLS, KEEP_RECEIPTS, POLL_MS, PUBLISH_MS, type LaneAccess } from "./laneOwner";
import type { LanePresentation } from "./laneProjection";
import type { PaneOwner, Verdict } from "./paneOwner";
import { type Action, type Intent, type LaneTarget, type Receipt } from "./protocol";
import type { ChatItem } from "../state/types";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient } from "./viewClient";

let n = 0;
const say = (text: string, kind: "user" | "assistant" = "assistant"): ChatItem => ({ kind, id: `row-${++n}`, ts: n, text });

type Call = { op: "draft" | "send" | "interrupt" | "return"; laneId: string; text?: string };
/** The lane's side as the main window has it: what is read, what changes announce, and every effect with the lane it was for. */
function setup(over: { sendResult?: () => Promise<boolean>; interruptResult?: boolean; withReturn?: boolean } = {}) {
  const lanes: Record<string, LanePresentation> = {
    "lane-1": { title: "Fix the totals", draft: "", shop: "shop-a", items: [say("hello", "user")] },
    // the lane in view in the main window, which no action of the second window may reach
    "lane-2": { title: "Other lane", draft: "", shop: "shop-a", items: [say("elsewhere", "user")] },
  };
  const calls: Call[] = [];
  const wakers = new Set<() => void>();
  let scope = "mock|shop-a";
  const access: LaneAccess = {
    scope: () => scope,
    read: ({ laneId }) => lanes[laneId] ?? null,
    subscribe: (wake) => {
      wakers.add(wake);
      return () => wakers.delete(wake);
    },
    draft: ({ laneId }, text) => void calls.push({ op: "draft", laneId, text }),
    send: async ({ laneId }, text) => {
      calls.push({ op: "send", laneId, text });
      return over.sendResult ? over.sendResult() : true;
    },
    interrupt: async ({ laneId }) => {
      calls.push({ op: "interrupt", laneId });
      return over.interruptResult ?? true;
    },
    ...(over.withReturn ? { requestReturn: ({ laneId }: LaneTarget) => void calls.push({ op: "return", laneId }) } : {}),
  };
  return {
    lanes,
    calls,
    access,
    watchers: wakers,
    emit: () => wakers.forEach((w) => w()),
    setScope: (s: string) => (scope = s),
    /** The reducer replaces a lane's rows, never edits them. */
    change: (id: string, patch: Partial<LanePresentation>) => (lanes[id] = { ...lanes[id], ...patch }),
  };
}

let shell: FakeShell;
beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {} };
  shell = new FakeShell(assignedTo(lane("lane-1")));
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
});

const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function ownerFor(access: LaneAccess, bridge: WindowBridge = shell.bridgeFor("main")) {
  const binding = await bindLaneOwner(shell.assigned, bridge, access);
  await flush();
  return binding;
}
async function viewOf() {
  const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
  await client.connect();
  await flush();
  return client;
}
let op = 0;
const intentFor = (client: ReturnType<typeof createViewClient>, action: Action): Intent => ({ kind: "intent", operationId: ++op, startDeadline: Date.now() + 5000, seen: client.getSnapshot().snapshot!.identity, action }) as Intent;
async function ask(client: ReturnType<typeof createViewClient>, action: Action) {
  const intent = intentFor(client, action);
  const queued = await client.send(intent);
  expect(queued.ok, JSON.stringify(queued)).toBe(true);
  await flush();
  return intent.operationId;
}
const finalOf = (id: number): Pick<Receipt, "state" | "reason"> | undefined => {
  const r = shell.receiptOf(id);
  return r && { state: r.state, reason: r.reason } as Pick<Receipt, "state" | "reason">;
};
const texts = (s: { view: { kind: string; items?: { kind: string; text?: string }[] } } | null) => (s?.view.items ?? []).map((i) => i.text);

beforeEach(() => {
  op = 0;
});

describe("publishing a lane", () => {
  it("binds only a lane, and makes no window and no publish until it is bound", async () => {
    const t = setup();
    await expect(bindLaneOwner(assignedTo({ kind: "session-terminal", sessionId: "s" }), shell.bridgeFor("main"), t.access)).rejects.toThrow("lane_required");
    expect(shell.published).toEqual([]);
    expect(t.watchers.size).toBe(0);
  });

  it("publishes the lane as soon as it is bound, hints its secondary, and the view reads it", async () => {
    const t = setup();
    await ownerFor(t.access);
    expect(shell.published).toHaveLength(1);
    expect(shell.published[0].identity).toMatchObject({ sequence: 1, target: lane("lane-1") });
    expect(shell.hints).toContain("secondary");
    const client = await viewOf();
    expect(client.getSnapshot()).toMatchObject({ ready: true });
    expect(texts(client.getSnapshot().snapshot as never)).toEqual(["hello"]);
    expect(client.getSnapshot().snapshot?.view).toMatchObject({ title: "Fix the totals" });
  });

  it("publishes only this lane: another lane's words and draft are nowhere in what the shell holds", async () => {
    const t = setup();
    t.change("lane-2", { draft: "private draft of the other lane", items: [say("the other lane's secret plan")] });
    await ownerFor(t.access);
    t.emit();
    await flush(PUBLISH_MS);
    const wire = JSON.stringify(shell.published);
    expect(wire).not.toContain("secret plan");
    expect(wire).not.toContain("private draft");
    expect(wire).not.toContain("Other lane");
  });

  it("publishes a change after a short while, one publish for a burst of changes, and none for a change that shows nothing new", async () => {
    const t = setup();
    await ownerFor(t.access);
    for (let i = 0; i < 20; i++) {
      t.change("lane-1", { items: [...t.lanes["lane-1"].items, say(`row ${i}`)] });
      t.emit();
    }
    await flush(PUBLISH_MS - 1);
    expect(shell.published).toHaveLength(1);
    await flush(1);
    expect(shell.published).toHaveLength(2);
    expect(shell.published[1].identity.sequence).toBe(2);
    expect((shell.published[1].view as unknown as { items: unknown[] }).items).toHaveLength(21);
    // the same rows in a new array, or a new lane object, publish nothing
    t.change("lane-1", { items: [...t.lanes["lane-1"].items] });
    t.emit();
    await flush(PUBLISH_MS);
    t.change("lane-1", {});
    t.emit();
    await flush(PUBLISH_MS);
    expect(shell.published).toHaveLength(2);
  });

  it("publishes a change nobody announced on the timer, and the view catches up even when no hint is ever heard", async () => {
    shell.dropHints = true;
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("quiet change")] });
    await flush(POLL_MS);
    expect(shell.published).toHaveLength(2);
    await flush(POLL_MS);
    expect(texts(client.getSnapshot().snapshot as never)).toEqual(["hello", "quiet change"]);
  });

  it("reads a lane's words once, however often it is woken with the rows it already has", async () => {
    const t = setup();
    let reads = 0;
    const counted = { kind: "assistant", id: "counted", ts: 1, get text() { reads++; return "counted words"; } } as ChatItem;
    t.change("lane-1", { items: [counted] });
    await ownerFor(t.access);
    expect(reads).toBe(1);
    for (let i = 0; i < 5; i++) {
      t.emit();
      await flush(POLL_MS);
    }
    // a new object with the same row in a new array is not read again either: the row is kept by what it is
    t.change("lane-1", { items: [counted] });
    t.emit();
    await flush(POLL_MS);
    expect(reads).toBe(1);
  });

  it("stops publishing, and answering, when the runtime or shop it was bound under changes", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    t.setScope("mock|shop-b");
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("under the other shop")] });
    await flush(POLL_MS);
    expect(shell.published).toHaveLength(1);
    await client.send(intentFor(client, { kind: "send", text: "should not go" }));
    await flush(POLL_MS * 3);
    expect(t.calls).toEqual([]);
  });

  it("goes quiet when the lane is gone, rather than publishing another one", async () => {
    const t = setup();
    await ownerFor(t.access);
    delete t.lanes["lane-1"];
    await flush(POLL_MS);
    expect(shell.published).toHaveLength(1);
  });

  it("publishes by the timer alone when its hint listener could not be installed", async () => {
    const t = setup();
    const main = shell.bridgeFor("main");
    await ownerFor(t.access, { ...main, listen: async () => Promise.reject(new Error("no event permission")) });
    expect(shell.published).toHaveLength(1);
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("by the timer")] });
    await flush(POLL_MS);
    expect(shell.published).toHaveLength(2);
  });

  it("retries a publish the shell did not take, and a refused projection never reaches it", async () => {
    const t = setup();
    shell.failNext.set("publish", 2);
    await ownerFor(t.access);
    expect(shell.published).toHaveLength(0);
    await flush(POLL_MS);
    await flush(POLL_MS);
    expect(shell.published).toHaveLength(1);
    // an ask over the cap is refused by the projection: nothing is published and nothing is cut
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, { kind: "approval", id: "big", ts: 1, request_id: "r", title: "t", command: "x".repeat(40_000), choices: ["once"] }] });
    t.emit();
    await flush(POLL_MS * 2);
    expect(shell.published).toHaveLength(1);
  });

  it("is quiet once stopped: no publish, no drain, no listener and no timer left", async () => {
    const t = setup();
    const drain = vi.spyOn(shell.bridgeFor("main"), "drain");
    const binding = await ownerFor(t.access);
    binding.stop();
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("after stop")] });
    t.emit();
    await flush(POLL_MS * 3);
    expect(shell.published).toHaveLength(1);
    expect(t.watchers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(drain).not.toHaveBeenCalled();
    await binding.resync();
  });
});

describe("carrying out what the second window asks of the lane", () => {
  it("sends once, through the lane's own send, with the lane named, and answers accepted", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    const id = await ask(client, { kind: "send", text: "ship it" });
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "ship it" }]);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    // a stale replay of the same id is answered from the shell's record and never runs again
    await client.send(intentFor(client, { kind: "send", text: "ship it" }));
    await flush(POLL_MS * 2);
    expect(t.calls.filter((c) => c.op === "send")).toHaveLength(2);
  });

  it("writes a draft and interrupts, each on the lane it names, and refuses to stop what is not running", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    expect(finalOf(await ask(client, { kind: "draft", text: "half a thought" }))).toEqual({ state: "accepted", reason: "completed" });
    expect(finalOf(await ask(client, { kind: "interrupt" }))).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toEqual([
      { op: "draft", laneId: "lane-1", text: "half a thought" },
      { op: "interrupt", laneId: "lane-1" },
    ]);
    const none = setup({ interruptResult: false });
    const other = new FakeShell(assignedTo(lane("lane-1")));
    shell = other;
    await ownerFor(none.access);
    const view = await viewOf();
    expect(finalOf(await ask(view, { kind: "interrupt" }))).toEqual({ state: "refused", reason: "not_available" });
  });

  it("never reaches another lane, whichever is in view in the main window", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    for (const action of [{ kind: "send", text: "a" }, { kind: "draft", text: "b" }, { kind: "interrupt" }] as Action[]) await ask(client, action);
    expect(t.calls).toHaveLength(3);
    expect(t.calls.every((c) => c.laneId === "lane-1")).toBe(true);
  });

  it.each([
    ["an answer to an approval", { kind: "approval-response", itemId: "i", requestId: "r", renderReceipt: "t", presentationVersion: 1, choiceId: "yes" }],
    ["an answer to a question", { kind: "clarification-response", itemId: "i", requestId: "r", renderReceipt: "t", presentationVersion: 1, choiceId: "a", text: "b" }],
    ["a pane read", { kind: "pane-read", pane: "diff", resourceId: "x", offset: 0 }],
    ["a file edit", { kind: "file-edit", bufferId: "b", bufferVersion: 1, offset: 0, totalBytes: 1, text: "x" }],
    ["a file save", { kind: "file-save", bufferId: "b", bufferVersion: 1, conflict: "overwrite" }],
    ["a file reload", { kind: "file-reload", bufferId: "b", bufferVersion: 1 }],
    ["a file close", { kind: "file-close", bufferId: "b", bufferVersion: 1 }],
    ["a file discard", { kind: "file-discard", bufferId: "b", bufferVersion: 1 }],
    ["a preview reload", { kind: "preview-reload", resourceId: "p" }],
    ["a focus", { kind: "focus" }],
    ["a return", { kind: "return" }],
  ] as [string, Action][])("refuses %s with no effect, since no path for it exists yet", async (_name, action) => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    expect(finalOf(await ask(client, action))).toEqual({ state: "refused", reason: "not_available" });
    expect(t.calls).toEqual([]);
  });

  // item 163o: the view shows a draft that holds a key with the mask in its place; words that still carry the mask never replace that draft
  // or go out as a message, whichever page asks
  it("refuses words that still carry the mask, as a draft and as a send, while main's own draft holds a key, and writes and sends nothing", async () => {
    const KEY = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const t = setup();
    t.change("lane-1", { draft: `use ${KEY} to log in` });
    await ownerFor(t.access);
    const client = await viewOf();
    const view = client.getSnapshot().snapshot!.view;
    const shown = view.kind === "lane" ? view.draft : "";
    expect(shown).toContain("••••");
    expect(shown).not.toContain(KEY);
    for (const kind of ["draft", "send"] as const) {
      expect(finalOf(await ask(client, { kind, text: `${shown} now` })), kind).toEqual({ state: "refused", reason: "not_available" });
    }
    expect(t.calls).toEqual([]);
    // words without the mask are the person's own replacement, and go as they always did
    expect(finalOf(await ask(client, { kind: "draft", text: "a new start" }))).toEqual({ state: "accepted", reason: "completed" });
    expect(finalOf(await ask(client, { kind: "send", text: "a new start" }))).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toEqual([{ op: "draft", laneId: "lane-1", text: "a new start" }, { op: "send", laneId: "lane-1", text: "a new start" }]);
  });

  it("takes words that carry the mask's own characters when main's draft holds no key, since then they are only words", async () => {
    const t = setup();
    t.change("lane-1", { draft: "dots ••••" });
    await ownerFor(t.access);
    const client = await viewOf();
    expect(finalOf(await ask(client, { kind: "draft", text: "dots •••• more" }))).toEqual({ state: "accepted", reason: "completed" });
    expect(finalOf(await ask(client, { kind: "send", text: "dots •••• more" }))).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls.map((c) => c.op)).toEqual(["draft", "send"]);
  });

  it("refuses with no effect what the shell should never hand it: another sender, another lane, another body, another operation", async () => {
    const hostile: Record<string, (d: Delivery) => Delivery> = {
      "another sender": (d) => ({ ...d, sender: "main" as never }),
      "another lane": (d) => ({ ...d, target: lane("lane-2") }),
      "an intent with a field it does not know": (d) => ({ ...d, intent: { ...d.intent, by: "owner" } as never }),
      "a receipt for another operation": (d) => ({ ...d, receipt: { ...d.receipt, operationId: d.receipt.operationId + 50 } }),
      "a receipt that is not a started one": (d) => ({ ...d, receipt: { ...d.receipt, state: "accepted", reason: "completed" } as Receipt }),
    };
    for (const [name, tamper] of Object.entries(hostile)) {
      shell = new FakeShell(assignedTo(lane("lane-1")));
      const t = setup();
      const inner = shell.bridgeFor("main");
      await ownerFor(t.access, { ...inner, drain: async () => { const r = await inner.drain(); return r.ok && r.value ? { ok: true, value: tamper(r.value) } : r; } });
      const client = await viewOf();
      const id = await ask(client, { kind: "send", text: `from ${name}` });
      expect(t.calls, name).toEqual([]);
      expect(finalOf(id), name).toMatchObject({ state: "refused" });
    }
  });

  it("refuses an intent whose start deadline passed while it waited, and one that was queued under another scope", async () => {
    let t = setup();
    let inner = shell.bridgeFor("main");
    await ownerFor(t.access, { ...inner, drain: async () => { const r = await inner.drain(); vi.setSystemTime(Date.now() + 60_000); return r; } });
    let client = await viewOf();
    let id = await ask(client, { kind: "send", text: "too late" });
    expect(t.calls).toEqual([]);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "expired" });

    shell = new FakeShell(assignedTo(lane("lane-1")));
    t = setup();
    inner = shell.bridgeFor("main");
    await ownerFor(t.access, { ...inner, drain: async () => { const r = await inner.drain(); t.setScope("mock|shop-b"); return r; } });
    client = await viewOf();
    id = await ask(client, { kind: "send", text: "wrong shop now" });
    expect(t.calls).toEqual([]);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "stale_scope" });
  });

  it("judges a request against what main last published, which is what the person saw, not against changes not yet published", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    // the lane moves on in main, and the request that was made on the view the person had is taken before the new words go out
    shell.dropHints = true;
    const intent = intentFor(client, { kind: "send", text: "on the view I saw" });
    await client.send(intent);
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("newer")] });
    await flush(POLL_MS);
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "on the view I saw" }]);
    expect(finalOf(intent.operationId)).toEqual({ state: "accepted", reason: "completed" });
    // and the newer words went out after it
    expect(shell.published.at(-1)?.identity.sequence).toBe(2);
  });

  it("refuses with no effect a request for a view the person could not have yet", async () => {
    const t = setup();
    const inner = shell.bridgeFor("main");
    await ownerFor(t.access, { ...inner, drain: async () => { const r = await inner.drain(); return r.ok && r.value ? { ok: true, value: { ...r.value, intent: { ...r.value.intent, seen: { ...r.value.intent.seen, sequence: r.value.intent.seen.sequence + 1 } } as Intent } } : r; } });
    const client = await viewOf();
    const id = await ask(client, { kind: "send", text: "from the future" });
    expect(t.calls).toEqual([]);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "sequence_gap" });
  });

  it("refuses with no effect a request on a view older than the one main holds", async () => {
    const t = setup();
    const inner = shell.bridgeFor("main");
    await ownerFor(t.access, { ...inner, drain: async () => { const r = await inner.drain(); return r.ok && r.value ? { ok: true, value: { ...r.value, intent: { ...r.value.intent, seen: { ...r.value.intent.seen, sequence: r.value.intent.seen.sequence - 1 } } as Intent } } : r; } });
    // two snapshots are out, so a request on the first is on an older view
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("second view")] });
    await flush(POLL_MS);
    expect(shell.published).toHaveLength(2);
    const client = await viewOf();
    const id = await ask(client, { kind: "send", text: "from the past" });
    expect(t.calls).toEqual([]);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "stale_sequence" });
  });

  it("tells the shell a refusal when reading the lane throws before the effect, so its one active slot is not held for good", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    const read = t.access.read;
    let failNextRead = true;
    t.access.read = (target) => {
      if (failNextRead) {
        failNextRead = false;
        throw new Error("the lane could not be read");
      }
      return read(target);
    };
    const first = await ask(client, { kind: "send", text: "never read" });
    expect(t.calls).toEqual([]);
    expect(finalOf(first)).toEqual({ state: "refused", reason: "not_available" });
    // and the next request is taken: the slot was released
    const second = await ask(client, { kind: "send", text: "after it" });
    expect(finalOf(second)).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "after it" }]);
  });

  it("holds an outcome it cannot know, tells the shell once, runs nothing again, and starts nothing else", async () => {
    for (const how of ["throws"]) {
      shell = new FakeShell(assignedTo(lane("lane-1")));
      const t = setup({ sendResult: async () => { throw new Error("ipc died mid-send"); } });
      const inner = shell.bridgeFor("main");
      const complete = vi.fn(inner.complete);
      await ownerFor(t.access, { ...inner, complete });
      const client = await viewOf();
      const first = await ask(client, { kind: "send", text: "maybe sent" });
      expect(finalOf(first), how).toEqual({ state: "unknown", reason: "outcome_unknown" });
      // minutes of passes later: still one send, one telling, and a second request waits behind it
      const second = await ask(client, { kind: "send", text: "behind it" });
      await flush(POLL_MS * 30);
      expect(t.calls, how).toEqual([{ op: "send", laneId: "lane-1", text: "maybe sent" }]);
      expect(complete, how).toHaveBeenCalledTimes(1);
      expect(finalOf(second), how).toBeUndefined();
    }
  });

  it("takes the existing path's word that nothing was sent as a refusal with no effect, and starts the next request (item 163g)", async () => {
    // item 163d held this as unknown too, which kept the shell's one slot for ever after a send to a lane whose agent had gone
    let sends = 0;
    const t = setup({ sendResult: async () => ++sends > 1 });
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    const first = await ask(client, { kind: "send", text: "no agent to take it" });
    expect(finalOf(first)).toEqual({ state: "refused", reason: "not_available" });
    const second = await ask(client, { kind: "send", text: "once it is back" });
    expect(finalOf(second)).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls.map((c) => c.text)).toEqual(["no agent to take it", "once it is back"]);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("treats a draft that throws as unknown too, since it may have been written", async () => {
    const t = setup();
    t.access.draft = () => { throw new Error("storage full"); };
    await ownerFor(t.access);
    const client = await viewOf();
    expect(finalOf(await ask(client, { kind: "draft", text: "x" }))).toEqual({ state: "unknown", reason: "outcome_unknown" });
  });

  it("tells the shell again when its answer was lost, as a receipt only and never as another effect", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    shell.failNext.set("complete", 2);
    const id = await ask(client, { kind: "send", text: "once" });
    expect(finalOf(id)).toBeUndefined();
    await flush(POLL_MS * 3);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "once" }]);
  });

  it("keeps a few finished receipts for the view and releases the older ones to the shell, retrying a release that failed", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    shell.failNext.set("forget", 1);
    for (let i = 0; i < KEEP_RECEIPTS + 2; i++) await ask(client, { kind: "draft", text: `d${i}` });
    await flush(POLL_MS);
    expect(shell.forgotten).toEqual([1, 2]);
    expect(t.calls).toHaveLength(KEEP_RECEIPTS + 2);
  });

  it("carries on with the next request after a finished one", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    await ask(client, { kind: "send", text: "one" });
    await ask(client, { kind: "send", text: "two" });
    expect(t.calls.map((c) => c.text)).toEqual(["one", "two"]);
  });
});

describe("giving the display back (item 163g)", () => {
  it("takes the window's Return as one request to the display, with the lane it is for, and says it was taken", async () => {
    const t = setup({ withReturn: true });
    await ownerFor(t.access);
    const client = await viewOf();
    const id = await ask(client, { kind: "return" });
    expect(t.calls).toEqual([{ op: "return", laneId: "lane-1" }]);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    // a delivery that is replayed, or a request made again with the same id, asks nothing a second time
    await client.send({ ...intentFor(client, { kind: "return" }), operationId: id });
    await flush(POLL_MS);
    expect(t.calls).toHaveLength(1);
  });

  it("refuses the request with no effect when the lane has no way to be given back", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    const id = await ask(client, { kind: "return" });
    expect(t.calls).toEqual([]);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "not_available" });
  });

  it("does not wait for its own return: the operation that carried the request ends and is told while the return begins", async () => {
    const t = setup();
    let binding: Awaited<ReturnType<typeof bindLaneOwner>> | undefined;
    let returned: Promise<void> | undefined;
    // the display's request starts the quiesce at once, as it does, from inside the operation that carried it
    (t.access as { requestReturn?: () => void }).requestReturn = () => {
      returned = binding!.quiesce();
    };
    binding = await ownerFor(t.access);
    const client = await viewOf();
    const id = await ask(client, { kind: "return" });
    await returned;
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
  });
});

describe("ending what main runs for the window (item 163g)", () => {
  it("takes no further request and publishes no more once it is asked to, and ends the effect that is running first, once", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const binding = await ownerFor(t.access);
    const client = await viewOf();
    const sending = intentFor(client, { kind: "send", text: "going out" });
    await client.send(sending);
    await flush();
    // started, and waiting on the existing send path
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "going out" }]);
    // another request waits in the shell's queue behind it, and the lane changes
    const behind = intentFor(client, { kind: "draft", text: "typed after" });
    await client.send({ ...behind, seen: sending.seen });
    const ended = binding.quiesce();
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("a change after the quiesce")] });
    t.emit();
    await flush(POLL_MS);
    let over = false;
    void ended.then(() => (over = true));
    await flush();
    // it has not ended while the effect runs, and nothing was published or started meanwhile
    expect(over).toBe(false);
    expect(shell.published).toHaveLength(1);
    finish(true);
    await ended;
    expect(finalOf(sending.operationId)).toEqual({ state: "accepted", reason: "completed" });
    await flush(POLL_MS * 3);
    // the one behind was never started: no draft, and the send was not run again
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "going out" }]);
    expect(shell.published).toHaveLength(1);
    expect(finalOf(behind.operationId)).toBeUndefined();
  });

  it("leaves an outcome it could not know unknown, told once, and never runs it again", async () => {
    const t = setup({ sendResult: async () => { throw new Error("ipc died mid-send"); } });
    const binding = await ownerFor(t.access);
    const client = await viewOf();
    const id = await ask(client, { kind: "send", text: "maybe" });
    await binding.quiesce();
    await flush(POLL_MS * 3);
    expect(finalOf(id)).toEqual({ state: "unknown", reason: "outcome_unknown" });
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "maybe" }]);
  });

  it("tells the shell how an effect that ended after the binding was let go ended, once, and runs nothing again", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    const binding = await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    const sending = intentFor(client, { kind: "send", text: "late" });
    await client.send(sending);
    await flush();
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "late" }]);
    // the display gave up waiting for it and let the binding go, and then the effect ends
    binding.stop();
    finish(true);
    await flush(POLL_MS * 3);
    expect(finalOf(sending.operationId)).toEqual({ state: "accepted", reason: "completed" });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(t.calls).toHaveLength(1);
  });

  // item 163o: the shell keeps its one active slot until main tells it how the started operation ended, and refuses every later window
  // while it does. A binding that is ending has no next pass, so one telling that fails must not be all it makes.
  async function lateSend(failures: number) {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    const binding = await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    const sending = intentFor(client, { kind: "send", text: "late" });
    await client.send(sending);
    await flush();
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "late" }]);
    // the display gave up waiting for it and let the binding go, and the shell does not take the first tellings
    binding.stop();
    shell.failNext.set("complete", failures);
    finish(true);
    return { complete, id: sending.operationId, calls: t.calls };
  }

  it("tells the shell again, a poll apart, when the telling after the binding was let go fails, so the shell's slot is not held for good", async () => {
    const late = await lateSend(2);
    await flush(POLL_MS * (END_TELLS + 1));
    expect(finalOf(late.id)).toEqual({ state: "accepted", reason: "completed" });
    expect(late.complete).toHaveBeenCalledTimes(3);
    expect(late.calls).toHaveLength(1);
  });

  it("gives up telling a shell that takes none of it after a bounded number of tries, and runs nothing again", async () => {
    const refusals = 1_000_000;
    const late = await lateSend(refusals);
    await flush(POLL_MS * 20);
    expect(finalOf(late.id)).toBeUndefined();
    expect(late.complete).toHaveBeenCalledTimes(END_TELLS);
    expect(refusals - (shell.failNext.get("complete") ?? 0)).toBe(END_TELLS);
    expect(late.calls).toHaveLength(1);
  });

  it("tells the shell again, a poll apart, when the telling that ends the display fails, so the slot is free when the binding is let go", async () => {
    const t = setup();
    const binding = await ownerFor(t.access);
    const client = await viewOf();
    // the shell takes none of the passes' tellings while the request is carried out, so the outcome main holds is not told yet
    shell.failNext.set("complete", 1_000_000);
    const id = await ask(client, { kind: "send", text: "once" });
    expect(finalOf(id)).toBeUndefined();
    // and then the display is given back: the first telling of the end fails too, and no later pass will try once the binding is let go
    shell.failNext.set("complete", 1);
    const ended = binding.quiesce();
    let over = false;
    void ended.then(() => (over = true));
    // the display lets the binding go the moment the end is over, as `giveBack` does, so time passes here only while it waits: the timer
    // that tells a live binding's shell again does not get to rescue a quiesce that gave up after one try
    for (let waited = 0; waited < POLL_MS * 5 && !over; waited += 50) await flush(50);
    binding.stop();
    await flush(POLL_MS * 5);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "once" }]);
  });

  it("makes one try a pass, and no more, while the binding lives and no return has begun: the next pass is a poll away", async () => {
    const t = setup();
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    const refusals = 1_000_000;
    shell.failNext.set("complete", refusals);
    await ask(client, { kind: "send", text: "once" });
    const before = refusals - (shell.failNext.get("complete") ?? 0);
    // a second passes ago nothing had been tried twice in one pass: after one more poll there is exactly one more try
    await flush(POLL_MS);
    expect(refusals - (shell.failNext.get("complete") ?? 0)).toBe(before + 1);
  });

  it("is nothing to wait for when nothing runs, and stops cleanly after", async () => {
    const t = setup();
    const binding = await ownerFor(t.access);
    await binding.quiesce();
    binding.stop();
    await binding.quiesce();
    expect(t.watchers.size).toBe(0);
  });
});

describe("the pane beside the lane (item 163h)", () => {
  const side = { kind: "pane", pane: "tests", resourceId: "tests:00000001", offset: 0, hasMore: false, text: "No tests have run in this lane yet.", frame: null, entries: [] } as const;
  /** A pane that says what it shows and what it was asked, with every call noted. */
  function pane(over: Partial<PaneOwner> = {}): PaneOwner & { asked: Action[]; stopped: number; wakers: Set<() => void> } {
    const wakers = new Set<() => void>();
    const made = {
      asked: [] as Action[],
      stopped: 0,
      wakers,
      side: () => side,
      revision: () => 0,
      run(action: Action): Verdict | null {
        made.asked.push(action);
        return { kind: "done" };
      },
      subscribe: (wake: () => void) => (wakers.add(wake), () => void wakers.delete(wake)),
      stop: () => void (made.stopped += 1),
      ...over,
    };
    return made as PaneOwner & { asked: Action[]; stopped: number; wakers: Set<() => void> };
  }

  it("is published with the conversation, carried out for the lane's pane alone, and let go with the binding", async () => {
    const t = setup();
    const p = pane();
    const binding = await ownerFor({ ...t.access, pane: () => p });
    const client = await viewOf();
    const view = client.getSnapshot().snapshot!.view;
    expect(view.kind === "lane" && view.side).toEqual(side);
    expect(view.kind === "lane" && view.items.length).toBe(1);
    const read = await ask(client, { kind: "pane-read", pane: "tests", resourceId: "tests", offset: 0 });
    expect(finalOf(read)).toEqual({ state: "accepted", reason: "completed" });
    expect(p.asked).toEqual([{ kind: "pane-read", pane: "tests", resourceId: "tests", offset: 0 }]);
    // an action that is not the pane's never reaches it
    await ask(client, { kind: "draft", text: "words" });
    expect(p.asked).toHaveLength(1);
    expect(p.wakers.size).toBe(1);
    binding.stop();
    expect(p.stopped).toBe(1);
    expect(p.wakers.size).toBe(0);
  });

  it("ends a request as the pane judged it: refused is no effect, and an outcome nobody can know is held as unknown", async () => {
    const t = setup();
    const verdicts: Verdict[] = [{ kind: "refused", reason: "stale_sequence" }, { kind: "unknown" }];
    const p = pane({ run: () => verdicts.shift()! });
    await ownerFor({ ...t.access, pane: () => p });
    const client = await viewOf();
    const first = await ask(client, { kind: "pane-read", pane: "diff", resourceId: "diff", offset: 0 });
    expect(finalOf(first)).toEqual({ state: "refused", reason: "stale_sequence" });
    const second = await ask(client, { kind: "file-reload", bufferId: "b:1", bufferVersion: 1 });
    expect(finalOf(second)).toEqual({ state: "unknown", reason: "outcome_unknown" });
  });

  it("is refused with no effect for a lane that has no pane, whichever pane action is asked", async () => {
    const t = setup();
    await ownerFor(t.access);
    const client = await viewOf();
    expect(client.getSnapshot().snapshot!.view).not.toHaveProperty("side");
    for (const action of [
      { kind: "pane-read", pane: "files", resourceId: "files", offset: 0 },
      { kind: "file-edit", bufferId: "b:1", bufferVersion: 1, offset: 0, totalBytes: 1, text: "x" },
      { kind: "file-save", bufferId: "b:1", bufferVersion: 1, conflict: "check" },
      { kind: "file-reload", bufferId: "b:1", bufferVersion: 1 },
      { kind: "file-close", bufferId: "b:1", bufferVersion: 1 },
      { kind: "file-discard", bufferId: "b:1", bufferVersion: 1 },
      { kind: "preview-reload", resourceId: "preview" },
    ] as Action[]) {
      expect(finalOf(await ask(client, action)), action.kind).toEqual({ state: "refused", reason: "not_available" });
    }
  });

  it("never lets a pane stop the conversation: one that cannot be made, or that throws when asked what it shows, leaves the lane published without it", async () => {
    const t = setup();
    // cannot be made
    await ownerFor({ ...t.access, pane: () => { throw new Error("no pane"); } });
    let client = await viewOf();
    expect(texts(client.getSnapshot().snapshot as never)).toEqual(["hello"]);
    expect(client.getSnapshot().snapshot!.view).not.toHaveProperty("side");
    // throws when asked
    shell = new FakeShell(assignedTo(lane("lane-1")));
    const t2 = setup();
    await ownerFor({ ...t2.access, pane: () => pane({ side: () => { throw new Error("boom"); } }) });
    client = await viewOf();
    expect(texts(client.getSnapshot().snapshot as never)).toEqual(["hello"]);
    expect(client.getSnapshot().snapshot!.view).not.toHaveProperty("side");
    // and the conversation still moves
    t2.change("lane-1", { items: [say("hello", "user"), say("a new row")] });
    t2.emit();
    await flush(PUBLISH_MS + 50);
    await client.resync();
    expect(texts(client.getSnapshot().snapshot as never)).toEqual(["hello", "a new row"]);
  });

  it("publishes again when the pane says what it shows has moved, and not for a wake that moved nothing", async () => {
    const t = setup();
    let revision = 0;
    let shown: Record<string, unknown> = side;
    const p = pane({ side: () => shown as never, revision: () => revision });
    await ownerFor({ ...t.access, pane: () => p });
    const published = () => shell.published.length;
    const before = published();
    await flush(POLL_MS * 2);
    expect(published()).toBe(before);
    shown = { ...side, text: "Finished at 09:30." };
    revision += 1;
    for (const wake of p.wakers) wake();
    await flush(PUBLISH_MS + 50);
    expect(published()).toBe(before + 1);
    const view = shell.snapshot!.view;
    expect(view.kind === "lane" && view.side?.kind === "pane" && view.side.text).toBe("Finished at 09:30.");
  });

  // item 163o: a bind that fails part of the way lets go of what it had taken, or its listener would go on publishing a lane nobody holds
  it("lets go of its listener, its subscriptions and the lane's asks when it could not be bound, so nothing goes on for a window that was never given the lane", async () => {
    const t = setup();
    const listeners = new Set<() => void>();
    const main = shell.bridgeFor("main");
    const bridge: WindowBridge = { ...main, listen: async (wake) => (listeners.add(wake), () => void listeners.delete(wake)) };
    let released = 0;
    const p = pane({ subscribe: () => { throw new Error("no pane subscription"); } });
    await expect(bindLaneOwner(shell.assigned, bridge, { ...t.access, hold: () => () => void (released += 1), pane: () => p })).rejects.toThrow("no pane subscription");
    expect(listeners.size).toBe(0);
    expect(t.watchers.size).toBe(0);
    expect(released).toBe(1);
    expect(p.stopped).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    // and what the lane does afterwards reaches no shell: no hint wakes a pass, no change is published
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("after the failed bind")] });
    t.emit();
    await flush(POLL_MS * 3);
    expect(shell.published).toEqual([]);
  });

  it("lets go once however often it is told to", async () => {
    const t = setup();
    let released = 0;
    const p = pane();
    const binding = await ownerFor({ ...t.access, hold: () => () => void (released += 1), pane: () => p });
    binding.stop();
    binding.stop();
    expect(released).toBe(1);
    expect(p.stopped).toBe(1);
  });
});

describe("what main publishes and runs when an answer is lost or never comes (item 163m)", () => {
  it("publishes above a snapshot the shell took whose answer was lost, so the window is shown newer words and its next request is carried out", async () => {
    const t = setup();
    const inner = shell.bridgeFor("main");
    let lose = 0;
    // the shell takes the snapshot, and its answer never reaches main (163d left this for 163m)
    const lossy: WindowBridge = {
      ...inner,
      publish: async (snapshot) => {
        const taken = await inner.publish(snapshot);
        if (taken.ok && lose > 0) {
          lose -= 1;
          return { ok: false, reason: "not_available" };
        }
        return taken;
      },
    };
    await ownerFor(t.access, lossy);
    const client = await viewOf();
    lose = 1;
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("taken, its answer lost")] });
    t.emit();
    await flush(PUBLISH_MS);
    expect(shell.published.map((s) => s.identity.sequence)).toEqual([1, 2]);
    // main does not know the shell holds 2: the next try is not offered at 2 again, which the shell would refuse for good, but above it
    await flush(POLL_MS);
    expect(shell.published.map((s) => s.identity.sequence)).toEqual([1, 2, 3]);
    t.change("lane-1", { items: [...t.lanes["lane-1"].items, say("newer words")] });
    t.emit();
    await flush(PUBLISH_MS);
    expect(shell.published.map((s) => s.identity.sequence)).toEqual([1, 2, 3, 4]);
    await client.resync();
    expect(texts(client.getSnapshot().snapshot as never)).toContain("newer words");
    // and what the person asks of the view they now see is carried out, once
    const id = await ask(client, { kind: "send", text: "after the lost answer" });
    await flush(POLL_MS);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "after the lost answer" }]);
  });

  it("gives up as unknown an operation that never ends when the display stops waiting for it, and tells nobody what it comes to later", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    const binding = await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    // with nothing running there is nothing to give up, and the shell is told nothing
    await binding.abandon();
    expect(complete).not.toHaveBeenCalled();
    const sending = intentFor(client, { kind: "send", text: "never answered" });
    await client.send(sending);
    await flush();
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "never answered" }]);
    // The display waited for it and it has not ended: the return gives it up. The shell does not take the first telling, so it is told
    // again a poll apart, as a binding that is ending tells.
    void binding.quiesce();
    shell.failNext.set("complete", 1);
    const giving = binding.abandon();
    await flush(POLL_MS);
    await giving;
    // held by the shell as unknown (owner_timeout), which main's give-back lets go of (windows.rs `close_secondary`): never read as taken
    // or as not taken
    expect(finalOf(sending.operationId)).toEqual({ state: "unknown", reason: "owner_timeout" });
    expect(complete).toHaveBeenCalledTimes(2);
    // giving it up again is the same one time
    await binding.abandon();
    expect(complete).toHaveBeenCalledTimes(2);
    binding.stop();
    // what it comes to later is told to nobody, and it is never run again
    finish(true);
    await flush(POLL_MS * 5);
    expect(finalOf(sending.operationId)).toEqual({ state: "unknown", reason: "owner_timeout" });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(t.calls).toHaveLength(1);
  });

  // Item 163n, the lead's review of 163m: the flag that drops a late outcome was set before any telling succeeded, so when the shell took none
  // of them it still held the operation as started, and the late outcome, the one thing that could free its slot, was dropped.
  it("tells a given-up operation's own outcome when it ends, when the shell took none of the tellings that gave it up", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    const binding = await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    const sending = intentFor(client, { kind: "send", text: "never answered in time" });
    await client.send(sending);
    await flush();
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "never answered in time" }]);
    void binding.quiesce();
    // the shell takes none of the tellings
    shell.failNext.set("complete", END_TELLS);
    const giving = binding.abandon();
    await flush(POLL_MS * END_TELLS);
    await giving;
    expect(complete).toHaveBeenCalledTimes(END_TELLS);
    expect(finalOf(sending.operationId)).toBeUndefined();
    binding.stop();
    // the send ends after all: its outcome is told, once, and the shell's slot is free; it is never run again
    finish(true);
    await flush(POLL_MS * 5);
    expect(finalOf(sending.operationId)).toEqual({ state: "accepted", reason: "completed" });
    expect(t.calls).toHaveLength(1);
  });

  it("says which operation main is still carrying out for the window, which settles when it ends, so a switch of shop can wait for it", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const binding = await ownerFor(t.access);
    const client = await viewOf();
    expect(binding.lingering()).toBeNull();
    await client.send(intentFor(client, { kind: "send", text: "slow" }));
    await flush();
    const running = binding.lingering();
    expect(running).toBeInstanceOf(Promise);
    let ended = false;
    void running!.then(() => (ended = true));
    await flush(POLL_MS);
    expect(ended).toBe(false);
    finish(true);
    await flush();
    expect(ended).toBe(true);
    expect(binding.lingering()).toBeNull();
    binding.stop();
  });

  it("is bound once the first words are out, though the first pass goes on to a slow request the window made after them", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const inner = shell.bridgeFor("main");
    let queued = false;
    // the window reads the first snapshot at once and asks to send, before main's first pass has taken a request
    const publish: WindowBridge["publish"] = async (snapshot) => {
      const out = await inner.publish(snapshot);
      if (!queued) {
        queued = true;
        const client = await viewOf();
        await client.send(intentFor(client, { kind: "send", text: "slow" }));
      }
      return out;
    };
    let bound = false;
    const binding = bindLaneOwner(shell.assigned, { ...inner, publish }, t.access).then((b) => ((bound = true), b));
    await flush(POLL_MS);
    await flush(POLL_MS);
    expect(t.calls).toEqual([{ op: "send", laneId: "lane-1", text: "slow" }]);
    expect(bound).toBe(true);
    const owner = await binding;
    expect(owner.lingering()).toBeInstanceOf(Promise);
    // let go while the effect still runs: it is carried to its end, and nothing else is published or taken
    owner.stop();
    finish(true);
    await flush(POLL_MS * 5);
    expect(t.calls).toHaveLength(1);
  });

  it("gives up nothing when the operation ends while the giving up is being told", async () => {
    let finish!: (sent: boolean) => void;
    const t = setup({ sendResult: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    const inner = shell.bridgeFor("main");
    const complete = vi.fn(inner.complete);
    const binding = await ownerFor(t.access, { ...inner, complete });
    const client = await viewOf();
    const sending = intentFor(client, { kind: "send", text: "ends during the giving up" });
    await client.send(sending);
    await flush();
    void binding.quiesce();
    shell.failNext.set("complete", 1);
    const giving = binding.abandon();
    // the first telling was refused; the send ends before the next one
    finish(true);
    await flush(POLL_MS * 3);
    await giving;
    expect(finalOf(sending.operationId)).toEqual({ state: "accepted", reason: "completed" });
    binding.stop();
  });
});
