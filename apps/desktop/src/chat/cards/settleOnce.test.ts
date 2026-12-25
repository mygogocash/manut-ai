// The settlement entry's guard (item 163e): one answer at a time for an ask, whichever surfaces press at once, and the truth about who
// won. Raced on the demo runtime, which settles each approval once, and over a stand-in store where a test holds the runtime's answer
// back, loses it or refuses it. The runtime and approval-core stay the final judge: every case counts the requests that reached the
// store's own respondApproval, which is the one call that goes on to the runtime.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { askDisplay, holdAsks, resetAskDisplay } from "../../windows/askDisplay";
import { MockHost, MockRuntime } from "../../runtime/mock";
import { approveFromNotification, createStore, selectAsks, type AnswerRun, type ApprovalItem } from "../../state/store";
import { settleApproval, settleApprovalOutcome, type Settlement } from "./respond";

const PHONE = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";

/** A demo store with Nam's scripted approval waiting, and every call to its respondApproval counted. */
async function waitingApproval() {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  await store.actions.selectBot("nam");
  const sent = store.actions.send("/approve");
  await vi.advanceTimersByTimeAsync(2_000);
  await sent;
  const [ask] = selectAsks(store.getState());
  const reached = vi.spyOn(store.actions, "respondApproval");
  return { store, bot: ask.bot, item: ask.item as ApprovalItem, reached };
}

/** A store of one chat with one ask, whose runtime a test steers: each request to it is answered by `answer`. */
function standIn(over: Partial<ApprovalItem> = {}, shop = "shop-a") {
  const first: ApprovalItem = { kind: "approval", id: "approval-r1", ts: 1, request_id: "r1", title: "Send", command: "send the order", choices: ["once", "deny"], ...over };
  const state = { chats: { buddy: { items: [first] as unknown[] } }, lastError: null as string | null, shops: { current: shop } };
  const calls: unknown[][] = [];
  const held: ((run: AnswerRun) => void)[] = [];
  const edit = (patch: Partial<ApprovalItem>) => (state.chats.buddy.items = state.chats.buddy.items.map((i) => ((i as ApprovalItem).id === first.id ? { ...(i as ApprovalItem), ...patch } : i)));
  const actions = {
    respondApproval: (...args: unknown[]) => {
      calls.push(args);
      return new Promise<AnswerRun>((resolve) => {
        held.push((run) => {
          if (run.ok) edit({ resolved: args[1] as ApprovalItem["resolved"], ...(args[3] ? { decidedBy: args[3] as string } : {}) });
          else if (run.code) state.lastError = `refused: ${run.code}`;
          resolve(run);
        });
      });
    },
  };
  const store = { getState: () => state, actions } as never;
  return { store, state, calls, edit, item: first, answer: (run: AnswerRun = { ok: true }) => held.shift()!(run), waiting: () => held.length };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => setLang("en"));
afterEach(() => {
  vi.useRealTimers();
  resetAskDisplay();
});

describe("two choices raced on one ask", () => {
  it("lets the card's through and tells the phone who won, with one request", async () => {
    vi.useFakeTimers();
    const { store, bot, item, reached } = await waitingApproval();
    const card = settleApprovalOutcome(store, bot, item, "deny", undefined, { from: "card" });
    const phone = settleApprovalOutcome(store, bot, item, "once", PHONE, { from: "phone" });
    expect(await card).toEqual({ kind: "accepted", choice: "deny" });
    expect(await phone).toMatchObject({ kind: "elsewhere", how: "decided", choice: "deny", words: "Not approved" });
    expect(reached).toHaveBeenCalledTimes(1);
    // the scripted reply carries its revision (item 237n), and the answer names the one the card showed
    expect(reached).toHaveBeenCalledWith(item.request_id, "deny", bot, undefined, undefined, 1);
    expect((store.getState().chats[bot].items.find((i) => i.id === item.id) as ApprovalItem).resolved).toBe("deny");
  });

  it("lets the phone's through and tells the card, which hears the phone's device id and not its own choice", async () => {
    vi.useFakeTimers();
    const { store, bot, item, reached } = await waitingApproval();
    const phone = settleApprovalOutcome(store, bot, item, "once", PHONE, { from: "phone" });
    const card = settleApprovalOutcome(store, bot, item, "deny", undefined, { from: "card" });
    expect(await phone).toEqual({ kind: "accepted", choice: "once" });
    expect(await card).toMatchObject({ kind: "elsewhere", how: "decided", choice: "once", by: PHONE });
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it("lets a notification's Approve through against the card's, with the card hearing the winner", async () => {
    vi.useFakeTimers();
    const { store, bot, item, reached } = await waitingApproval();
    const note = approveFromNotification(store, bot, item.request_id);
    const card = settleApprovalOutcome(store, bot, item, "deny", undefined, { from: "card" });
    await note;
    expect(await card).toMatchObject({ kind: "elsewhere", choice: "once" });
    expect(reached).toHaveBeenCalledTimes(1);
    expect(reached).toHaveBeenCalledWith(item.request_id, "once", bot, undefined, undefined, 1);
  });

  it("answers one request however many surfaces press, and the same words each of the others reads as a line", async () => {
    vi.useFakeTimers();
    const { store, bot, item, reached } = await waitingApproval();
    const lines = await Promise.all(
      (["card", "home", "notification", "phone"] as const).map((from) => settleApproval(store, bot, item, "once", from === "phone" ? PHONE : undefined, { from })),
    );
    expect(lines.filter((l) => l === null)).toHaveLength(1);
    expect(lines.filter((l) => l === "Approved")).toHaveLength(3);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it("reserves before any await: a press made in the same turn of the event loop cannot pass too", async () => {
    const t = standIn();
    const a = settleApprovalOutcome(t.store, "buddy", t.item, "once");
    const b = settleApprovalOutcome(t.store, "buddy", t.item, "deny");
    expect(t.calls).toHaveLength(1);
    t.answer();
    expect(await a).toEqual({ kind: "accepted", choice: "once" });
    expect(await b).toMatchObject({ kind: "elsewhere", choice: "once" });
    expect(t.calls).toHaveLength(1);
  });

  it("gives the next choice its turn when the first was refused with the ask still waiting", async () => {
    const t = standIn();
    const first = settleApprovalOutcome(t.store, "buddy", t.item, "once");
    const second = settleApprovalOutcome(t.store, "buddy", t.item, "deny");
    t.answer({ ok: false, code: "consent_required" });
    await flush();
    expect(t.calls).toHaveLength(2);
    t.answer();
    expect(await first).toMatchObject({ kind: "refused", why: "not_taken" });
    expect(await second).toEqual({ kind: "accepted", choice: "deny" });
  });

  it("tells a waiting choice that the first one's reply never came, and sends nothing for it", async () => {
    const t = standIn();
    const first = settleApprovalOutcome(t.store, "buddy", t.item, "once");
    const second = settleApprovalOutcome(t.store, "buddy", t.item, "deny");
    t.answer({ ok: false, code: "unknown" });
    expect(await first).toMatchObject({ kind: "unknown" });
    expect(await second).toMatchObject({ kind: "unknown" });
    expect(t.calls).toHaveLength(1);
  });

  it("keeps two stores apart, and two wrappers of one store together", async () => {
    const a = standIn();
    const b = standIn();
    const one = settleApprovalOutcome(a.store, "buddy", a.item, "once");
    const other = settleApprovalOutcome(b.store, "buddy", b.item, "once");
    expect([a.calls.length, b.calls.length]).toEqual([1, 1]);
    const wrapped = { getState: (a.store as { getState: () => unknown }).getState, actions: (a.store as { actions: unknown }).actions } as never;
    const dup = settleApprovalOutcome(wrapped, "buddy", a.item, "deny");
    expect(a.calls).toHaveLength(1);
    a.answer();
    b.answer();
    expect(await one).toMatchObject({ kind: "accepted" });
    expect(await other).toMatchObject({ kind: "accepted" });
    expect(await dup).toMatchObject({ kind: "elsewhere" });
  });
});

describe("what is judged before anything is sent", () => {
  it("reports an ask someone else already settled, with who and what, and sends nothing", async () => {
    const t = standIn({ resolved: "session", decidedBy: PHONE });
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once")).toMatchObject({ kind: "elsewhere", how: "decided", choice: "session", by: PHONE, words: "Approved for the rest of this chat" });
    expect(t.calls).toEqual([]);
  });

  it("reports an ask the runtime closed or the turn ended, in the words its card closes with", async () => {
    const answered = standIn({ expired: "resolved", expiredNote: "Already decided by Mint at 19:42" });
    expect(await settleApprovalOutcome(answered.store, "buddy", answered.item, "once")).toMatchObject({ kind: "elsewhere", how: "decided", words: "Already decided by Mint at 19:42" });
    const timed = standIn({ expired: "timeout" });
    expect(await settleApprovalOutcome(timed.store, "buddy", timed.item, "once")).toMatchObject({ kind: "elsewhere", how: "ended", words: "Timed out" });
    expect([answered.calls, timed.calls]).toEqual([[], []]);
  });

  it("reports a card that vanished, and an ask that is not in the chat it was named for", async () => {
    const t = standIn();
    t.state.chats.buddy.items = [];
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once")).toMatchObject({ kind: "elsewhere", how: "gone" });
    expect(await settleApprovalOutcome(t.store, "elsewhere-chat", t.item, "once")).toMatchObject({ kind: "elsewhere", how: "gone" });
    expect(t.calls).toEqual([]);
  });

  it("refuses a choice the ask does not offer, saying who may decide it when its card says that, and an ask this build cannot answer", async () => {
    const t = standIn({ choices: ["once", "deny"] });
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "session")).toMatchObject({ kind: "refused", why: "not_offered", words: "That answer is not offered here" });
    const owner = standIn({ choices: [], approvalKind: "money", shop: { id: "shop-a", name: "Northlight Studio", owner: "Noi", role: "helper" } });
    expect(await settleApprovalOutcome(owner.store, "buddy", owner.item, "once")).toMatchObject({ kind: "refused", why: "not_offered", words: "Only Noi can approve money" });
    const old = standIn({ choices: [], outdated: true });
    expect(await settleApprovalOutcome(old.store, "buddy", old.item, "once")).toMatchObject({ kind: "refused", why: "outdated", words: "Update the app to answer this" });
    expect([t.calls, owner.calls, old.calls]).toEqual([[], [], []]);
  });

  it("refuses a caller whose view was made under another shop, and one whose view of the ask is out of date", async () => {
    const t = standIn({}, "shop-b");
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, { shop: "shop-a" })).toMatchObject({ kind: "refused", why: "stale_shop" });
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, { shop: "shop-b", seen: () => "revised" })).toMatchObject({ kind: "refused", why: "stale_view" });
    expect(t.calls).toEqual([]);
    const seen = vi.fn(() => null);
    const sent = settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, { shop: "shop-b", seen });
    t.answer();
    expect(await sent).toMatchObject({ kind: "accepted" });
    // judged from the store's own item, never the caller's copy of it
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ id: "approval-r1", request_id: "r1" }));
    expect(t.calls).toHaveLength(1);
  });

  it("refuses an answer the person may not give at that moment, with why, and asks it again when a waiting answer's turn comes", async () => {
    const t = standIn();
    let why: string | null = "Outside your usual hours.";
    const barred = vi.fn(() => why);
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, { from: "card", barred })).toEqual({ kind: "refused", why: "not_allowed", words: "Outside your usual hours." });
    // judged from the store's own item, never the caller's copy of it
    expect(barred).toHaveBeenCalledWith(expect.objectContaining({ id: "approval-r1", request_id: "r1" }));
    expect(t.calls).toEqual([]);

    why = null;
    const first = settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, { from: "window" });
    const second = settleApprovalOutcome(t.store, "buddy", t.item, "deny", undefined, { from: "card", barred });
    why = "Outside your usual hours.";
    t.answer({ ok: false, code: "consent_required" });
    await first;
    expect(await second).toEqual({ kind: "refused", why: "not_allowed", words: "Outside your usual hours." });
    expect(t.calls).toHaveLength(1);

    why = null;
    const taken = settleApprovalOutcome(t.store, "buddy", t.item, "deny", undefined, { from: "card", barred });
    t.answer();
    expect(await taken).toEqual({ kind: "accepted", choice: "deny" });
  });

  it("says what the ask itself is before who may answer it: over, out of date, or not offered", async () => {
    const barred = () => "Outside your usual hours.";
    const timed = standIn({ expired: "timeout" });
    expect(await settleApprovalOutcome(timed.store, "buddy", timed.item, "once", undefined, { barred })).toMatchObject({ kind: "elsewhere", how: "ended" });
    const old = standIn({ choices: [], outdated: true });
    expect(await settleApprovalOutcome(old.store, "buddy", old.item, "once", undefined, { barred })).toMatchObject({ kind: "refused", why: "outdated" });
    const owner = standIn({ choices: [], approvalKind: "money", shop: { id: "shop-a", name: "Northlight Studio", owner: "Noi", role: "helper" } });
    expect(await settleApprovalOutcome(owner.store, "buddy", owner.item, "once", undefined, { barred })).toMatchObject({ kind: "refused", why: "not_offered" });
  });

  it("refuses the card, Home and a notification for a lane whose asks another window holds, and still takes the phone, Kit's dial and the window", async () => {
    const t = standIn();
    const release = holdAsks("buddy");
    expect(askDisplay("buddy")).toBe("elsewhere");
    for (const from of ["card", "home", "notification"] as const)
      expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, { from }), from).toMatchObject({ kind: "refused", why: "held_elsewhere", words: "Answer this in the other window" });
    expect(t.calls).toEqual([]);
    const phone = settleApprovalOutcome(t.store, "buddy", t.item, "once", PHONE, { from: "phone" });
    t.answer();
    expect(await phone).toMatchObject({ kind: "accepted" });
    release();
    expect(askDisplay("buddy")).toBe("main");
    const fresh = standIn();
    const win = settleApprovalOutcome(fresh.store, "buddy", fresh.item, "deny", undefined, { from: "window" });
    fresh.answer();
    expect(await win).toMatchObject({ kind: "accepted" });
    const dial = standIn();
    holdAsks("buddy");
    const kit = settleApprovalOutcome(dial.store, "buddy", dial.item, "once");
    dial.answer();
    expect(await kit).toMatchObject({ kind: "accepted" });
  });

  it("judges again after the hook that runs before the send, so an ask changed meanwhile sends nothing", async () => {
    const t = standIn();
    const ran: string[] = [];
    const out = await settleApprovalOutcome(t.store, "buddy", t.item, "once", undefined, {
      beforeSend: async () => {
        ran.push("hook");
        t.edit({ expired: "cancelled" });
      },
    });
    expect(ran).toEqual(["hook"]);
    expect(out).toMatchObject({ kind: "elsewhere", how: "ended" });
    expect(t.calls).toEqual([]);
    const failing = standIn();
    expect(await settleApprovalOutcome(failing.store, "buddy", failing.item, "once", undefined, { beforeSend: () => Promise.reject(new Error("no")) })).toMatchObject({ kind: "refused", why: "not_taken" });
    expect(failing.calls).toEqual([]);
  });
});

describe("what an answer came to", () => {
  const run = async (answer: AnswerRun, patch?: Partial<ApprovalItem>): Promise<{ out: Settlement; calls: number }> => {
    const t = standIn();
    const sent = settleApprovalOutcome(t.store, "buddy", t.item, "once");
    if (patch) t.edit(patch);
    t.answer(answer);
    return { out: await sent, calls: t.calls.length };
  };

  it("says accepted only when the runtime took it", async () => {
    expect(await run({ ok: true })).toEqual({ out: { kind: "accepted", choice: "once" }, calls: 1 });
  });

  it("says someone else settled it when the runtime says it was decided first, and that it ended when it says it is over", async () => {
    expect((await run({ ok: false, code: "already_decided" })).out).toMatchObject({ kind: "elsewhere", how: "decided" });
    for (const code of ["changed", "superseded", "expired", "not_found"]) expect((await run({ ok: false, code })).out, code).toMatchObject({ kind: "elsewhere", how: "ended" });
  });

  it("says someone else settled it when the store learned so while the answer was on its way", async () => {
    expect((await run({ ok: false, code: "offline" }, { resolved: "deny", decidedBy: PHONE })).out).toMatchObject({ kind: "elsewhere", how: "decided", choice: "deny", by: PHONE });
    expect((await run({ ok: false }, { expired: "resolved" })).out).toMatchObject({ kind: "elsewhere", how: "decided" });
  });

  it("says refused, with the runtime's own words, when it left the ask waiting", async () => {
    const t = standIn();
    const sent = settleApprovalOutcome(t.store, "buddy", t.item, "once");
    t.answer({ ok: false, code: "consent_required" });
    t.state.lastError = "The shop has not agreed yet to let Manut AI send for it";
    expect(await sent).toEqual({ kind: "refused", why: "not_taken", words: "The shop has not agreed yet to let Manut AI send for it" });
  });

  it("says unknown when no reply came, and when the call itself failed after it began, and never as taken or lost", async () => {
    expect((await run({ ok: false, code: "unknown" })).out).toMatchObject({ kind: "unknown" });
    const t = standIn();
    (t.store as { actions: { respondApproval: () => Promise<never> } }).actions.respondApproval = () => Promise.reject(new Error("the call broke"));
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once")).toEqual({ kind: "unknown", words: "the call broke" });
  });

  it("then reports the real outcome once the store reads the request again", async () => {
    const t = standIn();
    const sent = settleApprovalOutcome(t.store, "buddy", t.item, "once");
    t.answer({ ok: false, code: "unknown" });
    expect(await sent).toMatchObject({ kind: "unknown" });
    // the shop was read again and the request is decided: the store marks the card, and the next press hears who settled it
    t.edit({ expired: "resolved", expiredNote: "Already decided by you at 19:42" });
    expect(await settleApprovalOutcome(t.store, "buddy", t.item, "once")).toMatchObject({ kind: "elsewhere", how: "decided", words: "Already decided by you at 19:42" });
    expect(t.calls).toHaveLength(1);
  });

  it("reads as the one line every caller read before: null for this caller's answer, words for everything else", async () => {
    const t = standIn();
    const ok = settleApproval(t.store, "buddy", t.item, "once");
    t.answer();
    expect(await ok).toBeNull();
    expect(await settleApproval(t.store, "buddy", t.item, "once")).toBe("Approved");
  });

  it("takes a stand-in store that answers nothing as before: taken when the card shows this choice, otherwise not taken", async () => {
    const quiet = standIn();
    (quiet.store as { actions: { respondApproval: () => Promise<undefined> } }).actions.respondApproval = async () => undefined;
    expect(await settleApproval(quiet.store, "buddy", quiet.item, "once")).toBe("it was not taken");
    const marked = standIn();
    (marked.store as { actions: { respondApproval: () => Promise<undefined> } }).actions.respondApproval = async () => {
      marked.edit({ resolved: "once" });
      return undefined;
    };
    expect(await settleApproval(marked.store, "buddy", marked.item, "once")).toBeNull();
  });
});

describe("no second way round", () => {
  const root = new URL("../../", import.meta.url).pathname;
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = dir + name;
      if (statSync(path).isDirectory()) return name === "node_modules" || name === "__fixtures__" ? [] : sources(path + "/");
      // a test, a test kit or a type declaration is not one of the app's sources
      const notSource = name.includes(".test.") || name.includes("testkit") || name.endsWith(".d.ts");
      return /\.(ts|tsx)$/.test(name) && !notSource ? [path] : [];
    });
  const files = sources(root);
  const holding = (needle: RegExp) => files.filter((f) => needle.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length));

  it("sends an answer to the runtime from one place: the store's respondApproval, reached only by the settlement entry", () => {
    expect(holding(/\.respondApproval\(/)).toEqual(["chat/cards/respond.ts"]);
    expect(holding(/"approval\.respond"/).sort()).toEqual(["lib/protocol.ts", "runtime/http/host.ts", "runtime/mock/host.ts", "state/createStore.ts"]);
  });

  it("gives the second window no ledger, no approval store and no chat input of its own", () => {
    for (const f of files.filter((f) => f.startsWith(root + "windows/"))) {
      const text = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "");
      expect(text, f).not.toMatch(/InMemoryApprovalStore|approval-core|chat_input|core_answer|coreAnswer|core_outbox|outboxTake|outboxDone|outboxPost|outboxSettle|core_queue_|queueHold|queuePick|queueList|queueClear|core_session_command|approval\.respond|respondApproval|respondClarify/);
    }
  });

  // Item 219: a turn's end work is taken from the core's outbox by main's page alone (the core refuses any other window), reached
  // from the shell's host and taken in one place, so no surface runs an end's work a second time.
  it("takes a turn's end work from the core's outbox in one place", () => {
    expect(holding(/"core_outbox_(take|done|post|settle)"/)).toEqual(["sessions/host.tauri.ts"]);
    expect(holding(/\.outbox(Take|Done|Post|Settle)\(/)).toEqual(["sessions/sessions.ts"]);
  });

  // Item 219b: the core's steer queue is reached from the shell's host alone and driven from sessions.ts alone.
  it("drives the core's steer queue and session commands from one place", () => {
    expect(holding(/"core_queue_(hold|pick|list|clear)"/)).toEqual(["sessions/host.tauri.ts"]);
    expect(holding(/\bhost\.queue(Hold|Pick|List|Clear)\(/)).toEqual(["sessions/sessions.ts"]);
    expect(holding(/"core_session_command"/)).toEqual(["app/coreSessions.ts"]);
  });

  // Item 216: an agent's ask is decided in the core (`core_answer`), reached from the shell's host alone and called from the one
  // place the session's answers go, under the store's respondApproval, so every surface still comes through respond.ts.
  it("reaches the core's answer from one place, under the store's respondApproval", () => {
    expect(holding(/"core_answer"/)).toEqual(["sessions/host.tauri.ts"]);
    expect(holding(/\.coreAnswer\(/)).toEqual(["sessions/coreAnswer.ts"]);
    expect(holding(/\banswerInCore\(/).sort()).toEqual(["sessions/coreAnswer.ts", "sessions/sessions.ts"]);
  });
});

// CodeRabbit, PR 428 (coderabbit-standard, "key by every part of an identity"): a reopened ask has a new generation, so a press on it
// never waits on the reservation of the generation it replaced.
describe("a reopened ask's generations", () => {
  it("sends the new generation's choice while the old generation's answer is still pending", async () => {
    const { store, state, calls, edit, item, answer } = standIn({ ask_gen: 1 });
    const one = settleApprovalOutcome(store, "buddy", item, "once");
    edit({ ask_gen: 2 });
    const two = settleApprovalOutcome(store, "buddy", { ...item, ask_gen: 2 }, "deny");
    await flush();
    expect(calls.map((c) => [c[1], c[4]])).toEqual([["once", 1], ["deny", 2]]);
    // the old generation's answer is the runtime's to refuse, and the new one still settles on its own
    answer({ ok: false, code: "stale_gen" });
    answer({ ok: true });
    expect((await one).kind).not.toBe("accepted");
    expect(await two).toEqual({ kind: "accepted", choice: "deny" });
    expect((state.chats.buddy.items[0] as ApprovalItem).resolved).toBe("deny");
  });

  it("still shares one reservation between presses on the same generation", async () => {
    const { store, calls, item, answer } = standIn({ ask_gen: 2 });
    const a = settleApprovalOutcome(store, "buddy", item, "once");
    const b = settleApprovalOutcome(store, "buddy", item, "deny");
    await flush();
    expect(calls).toHaveLength(1);
    answer({ ok: true });
    expect(await a).toEqual({ kind: "accepted", choice: "once" });
    expect(await b).toMatchObject({ kind: "elsewhere", how: "decided" });
  });
});
