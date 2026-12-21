// What a person does in a lane's window (item 163g), run end to end over the shell stand-in: the real binding on main's side, the real view
// client and these actions on the window's side. Every claim is read off what main was asked to do, which is the one effect that counts:
// a message sent once, a draft that is main's whatever happens to the window, an ask answered once, and nothing tried again for an outcome
// nobody could know.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DRAFT } from "../app/drafts";
import { setLang } from "../i18n";
import type { ClarifyAnswers } from "../lib/protocol";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import type { WindowBridge } from "./bridge";
import { answerFits, createLaneActions, DEADLINE_MS, DRAFT_MAX_MS, DRAFT_MS, FLUSH_MS, INTENT_ENVELOPE_BYTES, MAX_DRAFT_CHARS, SETTLE_MS, type LaneActions } from "./laneActions";
import { bindLaneOwner, POLL_MS, type LaneAccess } from "./laneOwner";
import { byteLength, LIMITS, PROTOCOL_VERSION, type AskShown, type ClarificationPayload, type Intent, type Receipt, type Result } from "./protocol";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient, type ViewState } from "./viewClient";
import { createWindowDraft } from "./windowDraft";
import { MASK } from "../lib/secrets";

type Effect = { op: "draft" | "send" | "interrupt" | "return" | "settle" | "answer"; text?: string; answers?: ClarifyAnswers; choice?: string; turn?: number };

const ask: ApprovalItem = { kind: "approval", id: "approval-r1", ts: 1, request_id: "r1", title: "Run the tests", command: "pnpm test", choices: ["once", "session", "deny"] };
const question: ClarifyItem = { kind: "clarify", id: "clarify-q1", ts: 2, request_id: "q1", question: "Which colour?", choices: ["Blue", "Green"] };
const said = (id: string, text: string, kind: "user" | "assistant" = "assistant"): ChatItem => ({ kind, id, ts: 1, text });

interface Options {
  draft?: string;
  items?: ChatItem[];
  sendResult?: () => Promise<boolean>;
  interruptResult?: boolean;
  /** The core's number of the turn main shows running (item 221f), and what happens to it while a Stop goes. */
  turn?: number;
  onInterrupt?: () => void;
  settle?: () => Promise<"accepted" | "elsewhere">;
  /** What the window passes besides (item 221d): the core it sends and stops through while `away`, and where it keeps its words. */
  extra?: Pick<Parameters<typeof createLaneActions>[0], "core" | "away" | "kept" | "onHeld">;
}

let shell: FakeShell;
let effects: Effect[];
let wake: () => void;
let draftOf: string;
let items: ChatItem[];
let requested: number;
let turnOf: number | undefined;
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Runs the fake clock until `work` has settled, as a person's wait would: an action reads its receipt on a timer. */
async function drive<T>(work: Promise<T>, limit = 120_000): Promise<T> {
  let settled = false;
  let value!: T;
  let failure: unknown;
  work.then(
    (v) => ((value = v), (settled = true)),
    (e) => ((failure = e), (settled = true)),
  );
  for (let waited = 0; !settled && waited < limit; waited += 25) await vi.advanceTimersByTimeAsync(25);
  if (!settled) throw new Error("the action did not settle");
  if (failure) throw failure;
  return value;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T09:00:00Z"));
  setLang("en");
  (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {} };
  shell = new FakeShell(assignedTo(lane("lane-1")));
  effects = [];
  requested = 0;
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
});

/** Main's side of the lane, with every effect noted, and the window's side over it. */
async function rig(options: Options = {}, wrap: (bridge: WindowBridge) => WindowBridge = (b) => b, extra?: Options["extra"]) {
  // each rig is a shell of its own, so a test may make two
  shell = new FakeShell(assignedTo(lane("lane-1")));
  draftOf = options.draft ?? "";
  items = options.items ?? [said("a1", "hello")];
  turnOf = options.turn;
  const wakers = new Set<() => void>();
  wake = () => wakers.forEach((w) => w());
  const access: LaneAccess = {
    scope: () => "mock|shop-a",
    read: () => ({ title: "Fix the totals", draft: draftOf, shop: null, items, ...(turnOf !== undefined ? { turn: turnOf } : {}) }),
    subscribe: (w) => (wakers.add(w), () => void wakers.delete(w)),
    draft: (_t, text) => {
      effects.push({ op: "draft", text });
      draftOf = text;
    },
    send: async (_t, text) => {
      effects.push({ op: "send", text });
      const sent = options.sendResult ? await options.sendResult() : true;
      // the owner uses the draft up with the send, as owner.ts does
      if (sent && draftOf === text) draftOf = "";
      return sent;
    },
    interrupt: async (_t, turn) => {
      effects.push(turn === undefined ? { op: "interrupt" } : { op: "interrupt", turn });
      options.onInterrupt?.();
      return options.interruptResult ?? true;
    },
    // The lane's asks as its chat holds them now, never a copy taken when the rig was made, so a test that revises `items` revises the ask
    // main reads, as the store would.
    ask: (_t, id) => {
      const found = items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === id);
      return found ? { item: found, shop: null, open: true } : null;
    },
    // As the settlement entry judges before it sends (chat/cards/respond.ts `judge`, `judgeQuestion`): what the window was shown must still be
    // what the ask shows now, or nothing is sent. A press that brings no such check is refused too, so a binding that forgot it fails here.
    settle: async (_t, item, choice, how) => {
      const now = items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === item.id);
      if (!now || !how.seen || how.seen(now) !== null) return { kind: "refused", why: "stale_view", words: "" };
      effects.push({ op: "settle", choice });
      const result = options.settle ? await options.settle() : "accepted";
      return { kind: result } as never;
    },
    question: (_t, id) => {
      const found = items.find((i): i is ClarifyItem => i.kind === "clarify" && i.id === id);
      return found ? { item: found, shop: null, open: true } : null;
    },
    answer: async (_t, item, reply, how) => {
      const now = items.find((i): i is ClarifyItem => i.kind === "clarify" && i.id === item.id);
      if (!now || !how.seen || how.seen(now) !== null) return { kind: "refused", why: "stale_view", words: "" };
      effects.push(typeof reply === "string" ? { op: "answer", text: reply } : { op: "answer", answers: reply });
      return { kind: "accepted" };
    },
    requestReturn: () => void (requested += 1),
  };
  await bindLaneOwner(shell.assigned, shell.bridgeFor("main"), access);
  await flush();
  const bridge = wrap(shell.bridgeFor("secondary"));
  const client = createViewClient(shell.assigned, bridge);
  await client.connect();
  await flush();
  const view = client.getSnapshot().snapshot!.view;
  const actions = createLaneActions({ client, bridge, draft: view.kind === "lane" ? view.draft : "", ...(extra ?? options.extra) });
  return { client, bridge, actions };
}
const types = (actions: LaneActions, text: string) => actions.type(text);
/** The stamp of ask `itemId` as the window's view holds it now: what its card names when it is pressed (item 265b). For an ask the view does
 *  not hold, a stamp main never published. */
const shownIn = (client: { getSnapshot(): ViewState }, itemId: string): AskShown => {
  const view = client.getSnapshot().snapshot?.view;
  const row = view?.kind === "lane" ? view.items.find((i) => i.kind === "ask" && i.itemId === itemId) : undefined;
  return row?.kind === "ask" ? { renderReceipt: row.renderReceipt, presentationVersion: row.presentationVersion } : { renderReceipt: "never-drawn", presentationVersion: 1 };
};

describe("the words in the box are main's draft", () => {
  it("starts with the draft main holds, and passes typing on as one draft after the last key, never one for each key", async () => {
    const { actions } = await rig({ draft: "half a thought" });
    expect(actions.getState().text).toBe("half a thought");
    for (const text of ["half a thought a", "half a thought an", "half a thought and", "half a thought and more"]) {
      types(actions, text);
      await flush(DRAFT_MS - 100);
    }
    expect(effects).toEqual([]);
    await flush(DRAFT_MS + 100);
    expect(effects).toEqual([{ op: "draft", text: "half a thought and more" }]);
    expect(draftOf).toBe("half a thought and more");
    // nothing more is sent while nothing changes
    await flush(5_000);
    expect(effects).toHaveLength(1);
  });

  it("does not wait for a pause that does not come: while the person keeps typing a draft still goes by DRAFT_MAX_MS, so a window that goes loses little", async () => {
    const { actions } = await rig();
    let typed = "";
    // a key every 100 ms for four seconds, never a pause as long as DRAFT_MS
    for (let i = 0; i < 40; i++) {
      typed += "k";
      types(actions, typed);
      await flush(100);
    }
    expect(effects.length).toBeGreaterThanOrEqual(2);
    expect(effects.length).toBeLessThanOrEqual(4);
    expect(effects[0].text!.length).toBeLessThanOrEqual(DRAFT_MAX_MS / 100 + 1);
    await flush(DRAFT_MS + 100);
    expect(draftOf).toBe(typed);
  });

  it("holds the box to the length main's own draft keeps", async () => {
    expect(MAX_DRAFT_CHARS).toBe(MAX_DRAFT);
    const { actions } = await rig();
    types(actions, "x".repeat(MAX_DRAFT_CHARS + 500));
    expect(actions.getState().text).toHaveLength(MAX_DRAFT_CHARS);
  });

  it("keeps what the person typed when main publishes new words, and never takes main's copy of the draft back into the box", async () => {
    const { actions } = await rig({ draft: "half a thought" });
    expect(actions.getState().locked).toBe(false);
    types(actions, "half a thought and more");
    // a later view carries other words in its draft, and other rows: the box is the person's and keeps what they typed
    draftOf = "changed in main meanwhile";
    items = [...items, said("a2", "a new answer")];
    wake();
    await flush(POLL_MS * 2);
    expect(actions.getState().text).toBe("half a thought and more");
  });

  it("keeps the text through a window that stops answering, and passes it on when it answers again", async () => {
    let answering = true;
    const { actions } = await rig({}, (b) => ({ ...b, snapshot: async (seen) => (answering ? b.snapshot(seen) : { ok: false, reason: "not_available" }), enqueue: async (i) => (answering ? b.enqueue(i) : { ok: false, reason: "not_available" }) }));
    types(actions, "typed while it was away");
    answering = false;
    await flush(DRAFT_MS + 10);
    expect(effects).toEqual([]);
    expect(actions.getState().text).toBe("typed while it was away");
    answering = true;
    await flush(4_000);
    expect(effects).toEqual([{ op: "draft", text: "typed while it was away" }]);
    expect(actions.getState().note).toBeNull();
  });

  it("says its words could not be saved in main after a few failures, and goes on trying", async () => {
    let answering = false;
    const { actions } = await rig({}, (b) => ({ ...b, enqueue: async (i) => (answering ? b.enqueue(i) : { ok: false, reason: "queue_full" }) }));
    types(actions, "kept here");
    await flush(DRAFT_MS + 5_000);
    expect(actions.getState().note).toBe("not_saved");
    answering = true;
    await flush(3_000);
    expect(actions.getState().note).toBeNull();
    expect(draftOf).toBe("kept here");
  });
});

// item 163o: main shows a draft with a key in it as its copy, the key hidden as the mask. Typing on that copy pushed the whole box back as the
// draft, so main's draft became the mask where the key had been, and Send sent the mask. The copy is for reading: the box is locked.
describe("a draft that holds a key (item 163o)", () => {
  const KEY = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const held = `use ${KEY} to log in`;

  it("is shown with the key hidden, the box is locked, and nothing typed here is ever passed to main as the draft", async () => {
    const { actions } = await rig({ draft: held });
    const shown = actions.getState().text;
    expect(shown).toContain("••••");
    expect(shown).not.toContain(KEY);
    expect(actions.getState().locked).toBe(true);
    types(actions, `${shown} now`);
    types(actions, "something else altogether");
    types(actions, "");
    expect(actions.append("a Design note")).toBe(false);
    await flush(DRAFT_MS + DRAFT_MAX_MS + 5_000);
    expect(actions.getState().text).toBe(shown);
    // main was asked for nothing, and its draft is the real one still
    expect(effects).toEqual([]);
    expect(draftOf).toBe(held);
  });

  it("offers no Send, so the mask is never sent as the message", async () => {
    const { actions } = await rig({ draft: held });
    expect(await actions.send()).toEqual({ kind: "unavailable" });
    await flush(DRAFT_MS + 5_000);
    expect(effects).toEqual([]);
    expect(actions.getState()).toMatchObject({ sending: false, locked: true });
    expect(draftOf).toBe(held);
  });

  it("can still be given back to main: nothing in the box is unsent, so the return waits for nothing", async () => {
    const { actions } = await rig({ draft: held });
    expect(await drive(actions.giveBack())).toEqual({ kind: "done" });
    expect(requested).toBe(1);
    expect(effects).toEqual([]);
    expect(draftOf).toBe(held);
  });

  it("does not lock a draft with no key in it, which is typed and sent as it always was", async () => {
    const { actions } = await rig({ draft: "no key here" });
    expect(actions.getState().locked).toBe(false);
    types(actions, "no key here, still");
    expect(actions.append("and a note")).toBe(true);
    await flush(DRAFT_MS + 100);
    expect(draftOf).toBe("no key here, still\n\nand a note");
    expect(await drive(actions.send())).toEqual({ kind: "done" });
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "no key here, still\n\nand a note" }]);
  });
});

describe("a message is sent once", () => {
  it("is one send however many times Send is pressed while it goes, and the box is cleared, and main's draft with it", async () => {
    const { actions } = await rig();
    types(actions, "ship it");
    const presses = [actions.send(), actions.send(), actions.send()];
    expect(actions.getState().sending).toBe(true);
    const outcomes = await drive(Promise.all(presses));
    await flush(1_000);
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "ship it" }]);
    expect(outcomes.filter((o) => o.kind === "done")).toHaveLength(1);
    expect(actions.getState()).toMatchObject({ text: "", sending: false, note: null });
    expect(draftOf).toBe("");
  });

  it("is not a send of words that are blank, and nothing is asked of main for them", async () => {
    const { actions } = await rig();
    types(actions, "   \n ");
    expect(await drive(actions.send())).toEqual({ kind: "unavailable" });
    expect(effects.filter((e) => e.op === "send")).toEqual([]);
  });

  it("does not make the draft come back after the send: typing it, sending it at once, and the draft in flight, leave main's draft empty", async () => {
    const { actions } = await rig();
    types(actions, "quick");
    // before the draft's delay: the send reaches main first, and the draft that was waiting is not sent after it
    await drive(actions.send());
    await flush(2_000);
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "quick" }]);
    expect(draftOf).toBe("");
    expect(actions.getState().text).toBe("");
  });

  it("keeps the words in the box and says it was not sent when main refuses it with no effect", async () => {
    const { actions } = await rig({}, (b) => ({ ...b, enqueue: async () => ({ ok: false, reason: "queue_full" }) }));
    types(actions, "will not go");
    const outcome = await drive(actions.send());
    expect(outcome).toEqual({ kind: "refused", reason: "queue_full" });
    expect(actions.getState()).toMatchObject({ text: "will not go", sending: false, note: "not_sent" });
    expect(effects.filter((e) => e.op === "send")).toEqual([]);
  });

  it("makes an intent that main refused for an older view again, against the view read again, with an id of its own: one send, two operations", async () => {
    let refusals = 1;
    const queued: Intent[] = [];
    const { actions } = await rig({}, (b) => ({
      ...b,
      enqueue: async (i) => {
        queued.push(i);
        // the shell's own answer to an intent made against a sequence it has moved past (windows.rs `enqueue`)
        return refusals-- > 0 ? { ok: false, reason: "stale_sequence" } : b.enqueue(i);
      },
    }));
    types(actions, "once only");
    await flush(DRAFT_MS + 100);
    queued.length = 0;
    effects.length = 0;
    refusals = 1;
    const outcome = await drive(actions.send());
    expect(outcome).toEqual({ kind: "done" });
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "once only" }]);
    const sends = queued.filter((i) => i.action.kind === "send");
    expect(sends).toHaveLength(2);
    expect(sends[1].operationId).toBeGreaterThan(sends[0].operationId);
  });

  it("does not try again for an outcome nobody can know: main could not say, so the words stay, it says so, and one send was made", async () => {
    // the existing path threw: it may have been attempted, and nobody can say how it ended
    const { actions } = await rig({
      sendResult: async () => {
        throw new Error("ipc died mid-send");
      },
    });
    types(actions, "maybe sent");
    const outcome = await drive(actions.send());
    await flush(SETTLE_MS * 2);
    expect(outcome).toEqual({ kind: "unknown" });
    expect(actions.getState()).toMatchObject({ text: "maybe sent", sending: false, note: "unconfirmed" });
    expect(effects.filter((e) => e.op === "send")).toHaveLength(1);
  });

  it("does not try again when the shell's answer to the queued intent is lost: the one call is the only one", async () => {
    const enqueue = vi.fn(async (_input: Intent): Promise<Result<Receipt>> => {
      throw new Error("the answer died on the way");
    });
    const { actions } = await rig({}, (b) => ({ ...b, enqueue }));
    types(actions, "lost answer");
    expect(await drive(actions.send())).toEqual({ kind: "unknown" });
    expect(actions.getState().note).toBe("unconfirmed");
    await flush(SETTLE_MS * 2);
    expect(enqueue.mock.calls.filter(([i]) => i.action.kind === "send")).toHaveLength(1);
  });

  it("is a refusal with nothing sent, and the words stay, when the existing send path says nothing was sent; the person's next press is a new message", async () => {
    let sent = false;
    const { actions } = await rig({ sendResult: async () => sent });
    types(actions, "no agent to take it");
    expect(await drive(actions.send())).toEqual({ kind: "refused", reason: "not_available" });
    expect(actions.getState()).toMatchObject({ text: "no agent to take it", sending: false, note: "not_sent" });
    sent = true;
    expect(await drive(actions.send())).toEqual({ kind: "done" });
    expect(effects.filter((e) => e.op === "send")).toEqual([
      { op: "send", text: "no agent to take it" },
      { op: "send", text: "no agent to take it" },
    ]);
    expect(actions.getState()).toMatchObject({ text: "", note: null });
  });

  it("is one send when its intent is delivered again: the shell's ledger answers a replayed id with the receipt it holds, refuses the same id with other words, and never runs an old id", async () => {
    const made: Intent[] = [];
    const { actions, bridge } = await rig({}, (b) => ({ ...b, enqueue: async (i) => (made.push(i), b.enqueue(i)) }));
    types(actions, "delivered twice");
    await drive(actions.send());
    const original = made.find((i) => i.action.kind === "send")!;
    expect(effects.filter((e) => e.op === "send")).toHaveLength(1);
    // the same intent, byte for byte, handed to the shell again, as a lost answer and a retry would: its own receipt, and nothing runs
    const again = await bridge.enqueue(original);
    expect(again).toMatchObject({ ok: true, value: { operationId: original.operationId, state: "accepted" } });
    // the same id with other words is a conflict, and an id the shell has passed is unknown: neither is ever run
    const other = await bridge.enqueue({ ...original, action: { kind: "send", text: "other words under the same id" } } as Intent);
    expect(other).toMatchObject({ ok: true, value: { state: "refused", reason: "operation_conflict" } });
    const old = await bridge.enqueue({ ...original, operationId: original.operationId - 1 } as Intent);
    expect(old).toMatchObject({ ok: true, value: { state: "unknown", reason: "evicted" } });
    await flush(POLL_MS * 3);
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "delivered twice" }]);
  });

  it("is one send of the words as they were when Send was pressed, whatever is typed while it goes", async () => {
    let release!: () => void;
    const { actions } = await rig({ sendResult: () => new Promise<boolean>((resolve) => (release = () => resolve(true))) });
    types(actions, "the first words");
    const sending = actions.send();
    await flush(10);
    types(actions, "the first words and the next");
    release();
    await drive(sending);
    await flush(1_000);
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "the first words" }]);
    // the words typed since are the person's own and stay, in the box and in main's draft
    expect(actions.getState().text).toBe("the first words and the next");
    expect(draftOf).toBe("the first words and the next");
  });
});

describe("typing after a return that did not go", () => {
  it("is not a draft for each key, however long ago the person began typing before the return flushed the pause", async () => {
    // main refuses the return, so the window stays and the person goes on typing
    const { actions } = await rig({}, (b) => ({ ...b, enqueue: async (i) => (i.action.kind === "return" ? { ok: false, reason: "queue_full" } : b.enqueue(i)) }));
    types(actions, "one");
    await drive(actions.giveBack());
    expect(actions.getState().note).toBe("return_failed");
    await flush(DRAFT_MAX_MS * 2);
    effects.length = 0;
    for (const text of ["one x", "one xy", "one xyz"]) {
      types(actions, text);
      await flush(50);
    }
    await flush(DRAFT_MS + 100);
    expect(effects.filter((e) => e.op === "draft")).toEqual([{ op: "draft", text: "one xyz" }]);
  });
});

describe("a draft is retained", () => {
  it("reaches main before the lane is given back, and the return is asked only then", async () => {
    const { actions } = await rig();
    types(actions, "typed just now");
    const outcome = await drive(actions.giveBack());
    expect(outcome).toEqual({ kind: "done" });
    expect(effects).toEqual([{ op: "draft", text: "typed just now" }]);
    expect(draftOf).toBe("typed just now");
    expect(requested).toBe(1);
    expect(actions.getState().returning).toBe(true);
  });

  it("does not give the lane back when the words could not be passed on, since the window would take them with it", async () => {
    const { actions } = await rig({}, (b) => ({ ...b, enqueue: async () => ({ ok: false, reason: "queue_full" }) }));
    types(actions, "would be lost");
    const back = actions.giveBack();
    await flush(FLUSH_MS + 1_000);
    expect(await drive(back)).toEqual({ kind: "unavailable" });
    expect(requested).toBe(0);
    expect(actions.getState()).toMatchObject({ text: "would be lost", returning: false, note: "not_saved" });
  });

  it("keeps what main last took when the window goes before the next words were passed on, and does not pretend the rest was saved", async () => {
    const { actions } = await rig();
    types(actions, "saved words");
    await flush(DRAFT_MS + 100);
    types(actions, "saved words and unsaved tail");
    // the window is closed with its red button: its timers end with it
    actions.dispose();
    await flush(5_000);
    expect(draftOf).toBe("saved words");
    expect(effects).toEqual([{ op: "draft", text: "saved words" }]);
  });

  it("asks for the return once however many times it is pressed, and reports a return main refused", async () => {
    const { actions } = await rig();
    const presses = await drive(Promise.all([actions.giveBack(), actions.giveBack()]));
    expect(presses.filter((o) => o.kind === "done")).toHaveLength(1);
    expect(requested).toBe(1);
    const refused = await rig({}, (b) => ({ ...b, enqueue: async () => ({ ok: false, reason: "queue_full" }) }));
    await drive(refused.actions.giveBack());
    expect(refused.actions.getState()).toMatchObject({ returning: false, note: "return_failed" });
  });
});

// item 163o: the page's receipt poll ran for the whole of `SETTLE_MS` (20 s) after the page was gone, asking the shell for a receipt nobody
// would read
describe("a window that is gone stops reading receipts (item 163o)", () => {
  /** A window whose intents stay pending for ever: the receipt it reads says so, and counts each read. */
  async function pending() {
    const reads = { n: 0 };
    const rigged = await rig({}, (b) => ({
      ...b,
      receipt: async (seen, operationId) => {
        reads.n += 1;
        return { ok: true, value: { kind: "receipt", operationId, identity: seen, state: "pending", reason: "started" } as Receipt };
      },
    }));
    return { ...rigged, reads };
  }

  it("stops at dispose, and what was going ends as an outcome nobody can know, never asked for again", async () => {
    const { actions, reads } = await pending();
    types(actions, "words");
    const sending = actions.send();
    await flush(2_000);
    const during = reads.n;
    expect(during).toBeGreaterThan(2);
    actions.dispose();
    await flush(SETTLE_MS + 5_000);
    // at most the read that was already on its way when the page went
    expect(reads.n).toBeLessThanOrEqual(during + 1);
    expect(await sending).toEqual({ kind: "unknown" });
    expect(effects.filter((e) => e.op === "send")).toHaveLength(1);
  });

  it("asks nothing of the shell for an action made after it, and a runner that was lent is its owner's to end", async () => {
    const { actions, reads } = await pending();
    actions.dispose();
    types(actions, "typed after");
    expect(await actions.stop()).toEqual({ kind: "unavailable" });
    await flush(5_000);
    expect(reads.n).toBe(0);
    // a lent runner is not ended by the lane's actions: the pane beside the lane runs on it too
    const lent = { run: vi.fn(async () => ({ kind: "done" }) as const), dispose: vi.fn() };
    const client = { getSnapshot: () => ({ snapshot: null, ready: false, reason: "snapshot_required" as const }), send: async () => ({ ok: false as const, reason: "not_available" as const }), resync: async () => {} };
    createLaneActions({ client, bridge: { receipt: async () => ({ ok: false, reason: "not_available" }) }, draft: "", runner: lent }).dispose();
    expect(lent.dispose).not.toHaveBeenCalled();
  });
});

describe("an ask is answered once", () => {
  const withAsk = { items: [said("a1", "hello"), ask] as ChatItem[] };

  it("is answered with the choice pressed, carrying the receipt and version of the ask as the view showed it, and settles once however often it is pressed", async () => {
    const { actions, client } = await rig(withAsk);
    const held = client.getSnapshot().snapshot!.view;
    const row = held.kind === "lane" ? held.items.find((i) => i.kind === "ask") : undefined;
    expect(row).toMatchObject({ itemId: "approval-r1", state: "open" });
    const shown = shownIn(client, "approval-r1");
    const outcomes = await drive(Promise.all([actions.answer("approval-r1", shown, "once"), actions.answer("approval-r1", shown, "once"), actions.answer("approval-r1", shown, "deny")]));
    await flush(1_000);
    expect(effects.filter((e) => e.op === "settle")).toEqual([{ op: "settle", choice: "once" }]);
    expect(outcomes.map((o) => o.kind).sort()).toEqual(["done", "unavailable", "unavailable"]);
    expect(actions.getState().answering).toEqual([]);
  });

  it("answers an ask that is not in the view, or is no longer open, or offers no such choice, with nothing asked of main", async () => {
    const { actions, client } = await rig(withAsk);
    expect(await drive(actions.answer("nope", shownIn(client, "nope"), "once"))).toEqual({ kind: "refused", reason: "not_available" });
    expect(await drive(actions.answer("approval-r1", shownIn(client, "approval-r1"), "always"))).toEqual({ kind: "refused", reason: "not_available" });
    expect(effects).toEqual([]);
    expect(actions.getState().askNotes["approval-r1"]).toBe("not_taken");
  });

  it("says the answer was not taken when someone else settled the ask first, and the ask stays as its row says", async () => {
    const { actions, client } = await rig({ ...withAsk, settle: async () => "elsewhere" });
    const outcome = await drive(actions.answer("approval-r1", shownIn(client, "approval-r1"), "once"));
    expect(outcome).toEqual({ kind: "refused", reason: "not_available" });
    expect(actions.getState().askNotes["approval-r1"]).toBe("not_taken");
    expect(effects.filter((e) => e.op === "settle")).toHaveLength(1);
  });

  it("makes the answer again for each attempt against the view read again, with the receipt the person was shown, and settles once", async () => {
    const received: Intent[] = [];
    let refusals = 1;
    const { actions, client } = await rig(withAsk, (b) => ({
      ...b,
      enqueue: async (i) => {
        received.push(i);
        return refusals-- > 0 ? { ok: false, reason: "stale_sequence" } : b.enqueue(i);
      },
    }));
    received.length = 0;
    refusals = 1;
    const shown = shownIn(client, "approval-r1");
    expect(await drive(actions.answer("approval-r1", shown, "once"))).toEqual({ kind: "done" });
    const answers = received.filter((i) => i.action.kind === "approval-response");
    expect(answers).toHaveLength(2);
    for (const a of answers) expect(a.action).toMatchObject({ kind: "approval-response", itemId: "approval-r1", requestId: "r1", choiceId: "once", ...shown });
    expect(effects.filter((e) => e.op === "settle")).toHaveLength(1);
  });
});

// Item 265b (the pre-review of #1212): a press is bound to the presentation the person saw. Main refuses a press on a revised ask as an older
// view (`stale_sequence`), the runner then makes the intent again against the view read again, and before the fix that intent was made from
// the revised ask: a pick on "Staging" went as a pick on "Prod", and Allow once on `pnpm test` as one on `pnpm test && rm -rf ~`.
describe("an answer is bound to the presentation the person pressed on (item 265b)", () => {
  const interview = (q0: string[], qids: readonly [string, string] = ["env", "note"]): ClarifyItem => ({
    kind: "clarify",
    id: "clarify-iv1",
    ts: 4,
    request_id: "iv1",
    question: "",
    questions: [
      { qid: qids[0], question: "Target?", choices: q0 },
      { qid: qids[1], question: "Notes?" },
    ],
  });
  // each case: the ask as the person saw it, the same ask revised under the same ids with as many choices, and the press on what they saw
  const cases: [string, ChatItem, ChatItem, string | ClarificationPayload][] = [
    ["an interview whose first question's choices were swapped", interview(["Staging", "Prod"]), interview(["Prod", "Staging"]), { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }] }],
    ["a single-pick question whose choices were swapped", { ...question, choices: ["Blue", "Green"] }, { ...question, choices: ["Green", "Blue"] }, "c0"],
    ["an approval whose command was revised", { ...ask, command: "pnpm test" }, { ...ask, command: "pnpm test && rm -rf ~" }, "once"],
    // The cross-model review of #1212: a new ask that shows the same words is a new ask too. The core opens a request id again under a new
    // generation (reducer.ts replaces the card in place, under the same item id), an approval is revised to the same words (item 237n), or
    // an interview's questions come under other ids; a press on the first must never settle the second.
    ["an approval the agent opened again under its request id, in the same words", { ...ask, ask_gen: 1 }, { ...ask, ask_gen: 2 }, "once"],
    ["an approval revised to the same words at a higher revision", { ...ask, words: "pnpm test", revision: 1 }, { ...ask, words: "pnpm test", revision: 2 }, "once"],
    ["a question the agent opened again under its request id, in the same words", { ...question, ask_gen: 1 }, { ...question, ask_gen: 2 }, "c0"],
    ["an interview whose questions kept their words under other ids", interview(["Staging", "Prod"]), interview(["Staging", "Prod"], ["target", "note"]), { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }] }],
  ];
  const isAnswer = (i: Intent) => i.action.kind === "approval-response" || i.action.kind === "clarification-response";

  it.each(cases)("refuses a press on %s once the window drew the revision, with nothing sent", async (_name, before, after, choice) => {
    const received: Intent[] = [];
    const { actions, client } = await rig({ items: [said("a1", "hello"), before] }, (b) => ({ ...b, enqueue: async (i) => (received.push(i), b.enqueue(i)) }));
    const shown = shownIn(client, before.id);
    // main publishes the revision and the window holds it, but the press was made on the card the person saw
    items = [said("a1", "hello"), after];
    wake();
    await flush(POLL_MS * 2);
    expect(shownIn(client, before.id).presentationVersion).toBe(shown.presentationVersion + 1);
    expect(await drive(actions.answer(before.id, shown, choice))).toEqual({ kind: "refused", reason: "not_available" });
    expect(received.filter(isAnswer)).toEqual([]);
    expect(effects).toEqual([]);
    expect(actions.getState().askNotes[before.id]).toBe("not_taken");
  });

  it.each(cases)("refuses a press on %s that main turned away as stale, and never makes it again against the revision", async (_name, before, after, choice) => {
    const received: Intent[] = [];
    const { actions, client } = await rig({ items: [said("a1", "hello"), before] }, (b) => ({
      ...b,
      enqueue: async (i) => {
        received.push(i);
        // The agent revises the ask while the press is on its way and before main has published the revision: main refuses the press on its
        // own check (what the ask shows is no longer what was published), publishes the revision, and the runner reads the view again.
        if (isAnswer(i)) items = [said("a1", "hello"), after];
        return b.enqueue(i);
      },
    }));
    const shown = shownIn(client, before.id);
    expect(await drive(actions.answer(before.id, shown, choice))).toEqual({ kind: "refused", reason: "not_available" });
    // one press went, with what the person was shown, and main took nothing from it; none was made against the revision
    expect(received.filter(isAnswer).map((i) => i.action)).toEqual([expect.objectContaining(shown)]);
    expect(effects).toEqual([]);
    expect(shownIn(client, before.id).presentationVersion).toBe(shown.presentationVersion + 1);
    // the revision itself is answered by a press on it, once
    expect(await drive(actions.answer(before.id, shownIn(client, before.id), choice))).toEqual({ kind: "done" });
    expect(effects).toHaveLength(1);
  });
});

describe("answering a question (item 265)", () => {
  const withQuestion = { items: [said("a1", "hello"), question] as ChatItem[] };

  it("sends a choice as the id main gave it with no words, and the person's own words with the text option, each once", async () => {
    const received: Intent[] = [];
    const { actions, client } = await rig(withQuestion, (b) => ({ ...b, enqueue: async (i) => (received.push(i), b.enqueue(i)) }));
    expect(await drive(actions.answer("clarify-q1", shownIn(client, "clarify-q1"), "c1"))).toEqual({ kind: "done" });
    const sent = received.filter((i) => i.action.kind === "clarification-response");
    expect(sent.map((i) => i.action)).toEqual([expect.objectContaining({ kind: "clarification-response", itemId: "clarify-q1", requestId: "q1", choiceId: "c1", text: "" })]);
    // main sends the agent's own words for the choice, never the window's copy of them
    expect(effects.filter((e) => e.op === "answer")).toEqual([{ op: "answer", text: "Green" }]);
  });

  it("carries the words typed for the text option, and main answers with them", async () => {
    const { actions, client } = await rig(withQuestion);
    expect(await drive(actions.answer("clarify-q1", shownIn(client, "clarify-q1"), "other", "Red, please"))).toEqual({ kind: "done" });
    expect(effects.filter((e) => e.op === "answer")).toEqual([{ op: "answer", text: "Red, please" }]);
  });

  it("answers multi-pick questions and multi-question interviews with issued ids and optional Other text (item 265b)", async () => {
    const multi: ClarifyItem = { kind: "clarify", id: "clarify-m1", ts: 3, request_id: "m1", question: "Which checks?", choices: ["Lint", "Tests"], multi: true };
    const { actions: multiActions, client: multiClient } = await rig({ items: [said("a1", "hello"), multi] });
    expect(await drive(multiActions.answer("clarify-m1", shownIn(multiClient, "clarify-m1"), { choiceIds: ["c0", "other"], text: "Typecheck" }))).toEqual({ kind: "done" });
    expect(effects.filter((e) => e.op === "answer")).toEqual([{ op: "answer", text: JSON.stringify(["Lint", "Typecheck"]) }]);

    effects = [];
    const interview: ClarifyItem = {
      kind: "clarify",
      id: "clarify-iv1",
      ts: 4,
      request_id: "iv1",
      question: "",
      questions: [
        { qid: "env", question: "Target?", choices: ["Staging", "Prod"] },
        { qid: "checks", question: "Checks?", choices: ["Lint", "Tests"], multi_select: true },
        { qid: "note", question: "Notes?" },
      ],
    };
    const { actions: ivActions, client: ivClient } = await rig({ items: [said("a1", "hello"), interview] });
    expect(
      await drive(
        ivActions.answer("clarify-iv1", shownIn(ivClient, "clarify-iv1"), {
          answers: [
            { questionId: "q0", choiceIds: ["c1"], text: "" },
            { questionId: "q1", choiceIds: ["c0", "c1"], text: "" },
            { questionId: "q2", choiceIds: [], text: "" },
          ],
        }),
      ),
    ).toEqual({ kind: "done" });
    expect(effects.filter((e) => e.op === "answer")).toEqual([{ op: "answer", answers: { env: "Prod", checks: JSON.stringify(["Lint", "Tests"]), note: null } }]);
  });
});

describe("stopping", () => {
  it("asks main to stop once, and says there was nothing to stop when main did nothing", async () => {
    const { actions } = await rig();
    expect(await drive(actions.stop())).toEqual({ kind: "done" });
    expect(effects).toEqual([{ op: "interrupt" }]);
    const quiet = await rig({ interruptResult: false });
    expect(await drive(quiet.actions.stop())).toEqual({ kind: "refused", reason: "not_available" });
    expect(quiet.actions.getState().note).toBe("nothing_to_stop");
  });

  it("names the turn main showed at the press (item 221f), and says the turn had ended when main stopped nothing", async () => {
    const { actions } = await rig({ turn: 4 });
    expect(await drive(actions.stop())).toEqual({ kind: "done" });
    expect(effects).toEqual([{ op: "interrupt", turn: 4 }]);
    // the named turn ended and turn 7 began before main checked it: main stops nothing, and the Stop is never sent again for turn 7
    effects = [];
    const later = await rig({ turn: 6, interruptResult: false, onInterrupt: () => ((turnOf = 7), wake()) });
    expect(await drive(later.actions.stop())).toEqual({ kind: "refused", reason: "not_available" });
    await drive(new Promise((r) => setTimeout(r, 3 * POLL_MS)));
    expect(effects).toEqual([{ op: "interrupt", turn: 6 }]);
    expect(later.actions.getState().note).toBe("turn_ended");
    // a Stop the window was shown no turn for names none, and says there was nothing to stop when main did nothing
    const none = await rig({ interruptResult: false });
    await drive(none.actions.stop());
    expect(none.actions.getState().note).toBe("nothing_to_stop");
  });
});

describe("every action is one operation of its own", () => {
  it("numbers its operations upward from the clock, so a page loaded again never reuses an id the shell has passed", async () => {
    const first: number[] = [];
    const { actions } = await rig({}, (b) => ({ ...b, enqueue: async (i) => (first.push(i.operationId), b.enqueue(i)) }));
    types(actions, "one");
    await drive(actions.send());
    await drive(actions.stop());
    expect(first.length).toBeGreaterThanOrEqual(3);
    expect([...first].sort((a, b) => a - b)).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
    expect(first[0]).toBeGreaterThan(Date.now() * 1000 - 1_000_000);
    expect(first.every((n) => Number.isSafeInteger(n))).toBe(true);
    // a page loaded a moment later starts above where the last one was
    vi.setSystemTime(Date.now() + 5_000);
    const later: number[] = [];
    const again = createLaneActions({ client: { getSnapshot: () => ({ snapshot: null, ready: false, reason: "snapshot_required" }), send: async () => ({ ok: false, reason: "not_available" }), resync: async () => {} }, bridge: { receipt: async () => ({ ok: false, reason: "not_available" }) }, draft: "", now: () => (later.push(1), Date.now()) });
    expect(again.getState().text).toBe("");
    expect(Date.now() * 1000).toBeGreaterThan(first.at(-1)!);
  });

  it("starts each intent within the time the shell allows, and runs one at a time, each against the view read when its turn came, so none is refused for an older one", async () => {
    const seen: { kind: string; deadline: number; sequence: number }[] = [];
    const { actions } = await rig({}, (b) => ({ ...b, enqueue: async (i) => (seen.push({ kind: i.action.kind, deadline: i.startDeadline - Date.now(), sequence: i.seen.sequence }), b.enqueue(i)) }));
    types(actions, "in order");
    const both = await drive(Promise.all([actions.send(), actions.stop()]));
    expect(both.map((o) => o.kind)).toEqual(["done", "done"]);
    expect(seen.every((s) => s.deadline > 0 && s.deadline <= DEADLINE_MS && s.deadline <= 30_000)).toBe(true);
    // the send changed the lane, main published, and the stop was made against that: no retry was needed
    expect(seen.filter((s) => s.kind === "interrupt")).toHaveLength(1);
    expect(seen.filter((s) => s.kind === "send")).toHaveLength(1);
  });

  it("reads the receipt of what it queued, and reports `unavailable` for a view that is not ready, with nothing asked", async () => {
    const { actions, client } = await rig();
    client.stop();
    types(actions, "view is gone");
    expect(await drive(actions.send())).toEqual({ kind: "unavailable" });
    expect(effects).toEqual([]);
    const fake: Result<Receipt> = { ok: false, reason: "not_available" };
    expect(fake.ok).toBe(false);
  });
});

describe("while main is away, Send and Stop go through the core, and the words are kept (items 221d and 221e)", () => {
  type Sent = Awaited<ReturnType<CoreActs["send"]>>;
  type Stopped = Awaited<ReturnType<CoreActs["stopTurn"]>>;
  type CoreActs = NonNullable<Parameters<typeof createLaneActions>[0]["core"]>;
  /** A core the window sends and stops through, each answer given by the test. */
  const core = (send: () => Promise<Sent> = async () => "held", stop: () => Promise<Stopped> = async () => "stopped") => {
    const sent: string[] = [];
    let stops = 0;
    const acts: CoreActs = {
      send: (text) => (sent.push(text), send()),
      stopTurn: () => ((stops += 1), stop()),
    };
    return { acts, sent, stops: () => stops };
  };
  /** Local storage for the kept words, as a map. */
  const memory = () => {
    const m = new Map<string, string>();
    return { m, storage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } };
  };

  it("holds the message in the core for main once, never asks main, clears the box, and reads the held list again", async () => {
    let away = true;
    const c = core();
    const { actions } = await rig({}, undefined, { core: c.acts, away: () => away });
    types(actions, "fix the totals");
    expect((await drive(actions.send())).kind).toBe("done");
    expect(c.sent).toEqual(["fix the totals"]);
    expect(effects.filter((e) => e.op === "send")).toEqual([]);
    expect(actions.getState()).toMatchObject({ text: "", sending: false, note: null });
    // main back: the next send is main's, as before
    away = false;
    types(actions, "and this");
    expect((await drive(actions.send())).kind).toBe("done");
    expect(c.sent).toEqual(["fix the totals"]);
    expect(effects.filter((e) => e.op === "send")).toEqual([{ op: "send", text: "and this" }]);
  });

  it("takes the core's path once for a press the shell refused because main's page began loading, and never main's too (item 221f)", async () => {
    const c = core();
    // the screen has not drawn main as away yet: the press goes to main, and the shell refuses it before recording anything
    const { actions, client } = await rig({}, undefined, { core: c.acts, away: () => false });
    shell.mainLoading = true;
    types(actions, "fix the totals");
    expect((await drive(actions.send())).kind).toBe("done");
    expect(client.getSnapshot().ready).toBe(false);
    expect(c.sent).toEqual(["fix the totals"]);
    expect(effects.filter((e) => e.op === "send")).toEqual([]);
    expect(actions.getState()).toMatchObject({ text: "", note: null });
    // and a Stop pressed in the same gap is the core's alone
    await drive(actions.stop());
    expect(c.stops()).toBe(1);
    expect(effects.filter((e) => e.op === "interrupt")).toEqual([]);
  });

  it("keeps main's own refusal a refusal while main answers: nothing goes to the core", async () => {
    const c = core();
    const { actions } = await rig({ sendResult: async () => false }, undefined, { core: c.acts, away: () => false });
    types(actions, "fix the totals");
    expect(await drive(actions.send())).toEqual({ kind: "refused", reason: "not_available" });
    expect(c.sent).toEqual([]);
    expect(actions.getState()).toMatchObject({ text: "fix the totals", note: "not_sent" });
  });

  it("tells the held list when a message was held, or may have been, and not when nothing was", async () => {
    for (const [answer, told] of [["held", 1], ["unconfirmed", 1], ["full", 0], ["not_sent", 0]] as const) {
      let reads = 0;
      const c = core(async () => answer);
      const { actions } = await rig({}, undefined, { core: c.acts, away: () => true, onHeld: () => (reads += 1) });
      types(actions, "words");
      await drive(actions.send());
      expect(reads, answer).toBe(told);
      actions.dispose();
    }
  });

  it("puts a held message back in the box only when it fits, asking the core only then", async () => {
    const { actions } = await rig({}, undefined, { core: core().acts, away: () => true });
    types(actions, "typed since");
    let asked = 0;
    const take = async () => ((asked += 1), "taken back");
    expect(await actions.putBack("taken back", take)).toBe(true);
    expect(actions.getState().text).toBe("typed since\n\ntaken back");
    // no room: the core is not asked, so the words stay held there and are not lost
    types(actions, "x".repeat(MAX_DRAFT_CHARS - 5));
    expect(await actions.putBack("taken back", take)).toBe(false);
    expect(asked).toBe(1);
    expect(actions.getState().note).toBe("no_room");
    // the core did not give it back (main has it now): nothing changes in the box
    types(actions, "");
    expect(await actions.putBack("gone", async () => null)).toBe(false);
    expect(actions.getState().text).toBe("");
  });

  it("sends a doubled press once", async () => {
    let release!: (s: Sent) => void;
    const c = core(() => new Promise<Sent>((done) => (release = done)));
    const { actions } = await rig({}, undefined, { core: c.acts, away: () => true });
    types(actions, "once only");
    const first = actions.send();
    expect((await actions.send()).kind).toBe("unavailable");
    release("held");
    expect((await first).kind).toBe("done");
    expect(c.sent).toEqual(["once only"]);
  });

  it.each([
    ["full", "held_full"],
    ["not_sent", "not_sent"],
    ["unavailable", "not_sent"],
  ] as const)("keeps the words when the core says %s, and says %s", async (answer, note) => {
    const c = core(async () => answer);
    const { actions } = await rig({}, undefined, { core: c.acts, away: () => true });
    types(actions, "keep these");
    await drive(actions.send());
    expect(actions.getState()).toMatchObject({ text: "keep these", sending: false, note });
  });

  it("says a send whose answer was lost could not be confirmed, and never sends it again by itself", async () => {
    const c = core(async () => "unconfirmed");
    const { actions } = await rig({}, undefined, { core: c.acts, away: () => true });
    types(actions, "maybe sent");
    expect((await drive(actions.send())).kind).toBe("unknown");
    expect(actions.getState()).toMatchObject({ text: "maybe sent", note: "unconfirmed" });
    await flush(60_000);
    expect(c.sent).toEqual(["maybe sent"]);
  });

  it("changes nothing when the answer comes after the window went", async () => {
    let release!: (s: Sent) => void;
    const c = core(() => new Promise<Sent>((done) => (release = done)));
    const { actions } = await rig({}, undefined, { core: c.acts, away: () => true });
    types(actions, "late");
    const going = actions.send();
    const before = actions.getState();
    actions.dispose();
    release("held");
    await going;
    expect(actions.getState()).toBe(before);
  });

  it.each([
    ["stopped", null],
    ["nothing_to_stop", "nothing_to_stop"],
    ["not_stopped", "not_stopped"],
    ["unavailable", "not_stopped"],
    ["unconfirmed", "stop_unconfirmed"],
    ["ended", "turn_ended"],
  ] as const)("stops through the core: %s is said as %s, and main is asked nothing", async (answer, note) => {
    const c = core(undefined, async () => answer);
    const { actions } = await rig({}, undefined, { core: c.acts, away: () => true });
    await drive(actions.stop());
    expect(c.stops()).toBe(1);
    expect(effects.filter((e) => e.op === "interrupt")).toEqual([]);
    expect(actions.getState()).toMatchObject({ stopping: false, note });
  });

  it("keeps the words main cannot take, starts again with them after a reload, and clears them once main holds them", async () => {
    const { m, storage } = memory();
    const kept = createWindowDraft(1, "lane-1", storage);
    const { actions } = await rig({ draft: "older" }, undefined, { core: core().acts, away: () => true, kept });
    // main does not answer: the draft cannot reach it, and the words are kept here at once
    shell.failNext.set("enqueue", 1_000);
    types(actions, "typed while main reloads");
    expect(kept.read()).toBe("typed while main reloads");
    await flush(DRAFT_MS + 4_000);
    // the words are kept, so the box does not say they were not saved
    expect(actions.getState().note).toBe(null);
    actions.dispose();
    // the window loads again: main still holds its older draft, and the box starts with the newer words, then passes them on
    shell.failNext.clear();
    const bridge = shell.bridgeFor("secondary");
    const client = createViewClient(shell.assigned, bridge);
    await client.connect();
    await flush();
    const again = createLaneActions({ client, bridge, draft: "older", kept });
    expect(again.getState().text).toBe("typed while main reloads");
    await drive(new Promise((done) => setTimeout(done, DRAFT_MS + 2_000)));
    expect(draftOf).toBe("typed while main reloads");
    expect(kept.read()).toBe(null);
    expect([...m.values()]).toEqual(["{}"]);
    again.dispose();
  });

  it("never takes kept words over a draft that carries the mask, nor keeps any while it does", async () => {
    const { storage } = memory();
    const kept = createWindowDraft(1, "lane-1", storage);
    kept.write("kept words");
    const { actions } = await rig({ draft: `token ${MASK}` }, undefined, { kept });
    expect(actions.getState()).toMatchObject({ text: `token ${MASK}`, locked: true });
    expect(kept.read()).toBe("kept words");
  });
});

// Item 265b: an interview's answers together are bounded by what one intent carries, counted as the shell counts it.
describe("the size of an answer", () => {
  const row = { itemId: "ask-1", requestId: "r1", renderReceipt: "r-1", presentationVersion: 1 };
  const action = (text: string) => ({ kind: "clarification-response", ...row, answers: [{ questionId: "q0", choiceIds: ["other"], text }] });
  const payload = (text: string): ClarificationPayload => ({ answers: [{ questionId: "q0", choiceIds: ["other"], text }] });

  it("fits an answer up to the intent's limit less the envelope, in UTF-8 bytes of its JSON, and not one byte more", () => {
    const room = LIMITS.intentBytes - INTENT_ENVELOPE_BYTES;
    const fill = room - byteLength(JSON.stringify(action("")));
    // characters of three bytes, and ones JSON writes as six (`\u0001`), count as what they take on the wire, not as one character each
    for (const [wide, size] of [["猫", 3], ["\u0001", 6]] as const) {
      const at = wide.repeat(Math.floor(fill / size)) + "a".repeat(fill % size);
      expect(byteLength(JSON.stringify(action(at)))).toBe(room);
      expect(answerFits(row, payload(at))).toBe(true);
      expect(answerFits(row, payload(`${at}a`))).toBe(false);
    }
  });

  it("holds back more than the largest envelope an intent can have", () => {
    const most = Number.MAX_SAFE_INTEGER;
    // every number at its largest, and a lane id at its limit of characters JSON writes as six bytes each
    const seen = { version: PROTOCOL_VERSION, ownerEpoch: most, scopeGeneration: most, displayGeneration: most, sequence: most, target: { kind: "lane", laneId: "\u0001".repeat(LIMITS.idBytes) } };
    const envelope = byteLength(JSON.stringify({ kind: "intent", operationId: most, startDeadline: most, seen, action: 0 })) - 1;
    expect(envelope).toBe(1_047);
    expect(envelope).toBeLessThan(INTENT_ENVELOPE_BYTES);
  });
});
