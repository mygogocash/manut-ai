// Answering an ask from a lane's own window (item 163e): the render receipt main publishes with it, the display that holds its buttons,
// and the one settlement entry an answer goes through. Run against the shell stand-in with the real view client on the other end, and
// the real settlement entry over a stand-in store, so a race, a revised ask, a lost answer and a stale shop are the shell's and the
// entry's own answers. The effect every case counts is the store's respondApproval: the one call that goes on to the runtime.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleApproval, settleApprovalOutcome, settleQuestion, settleQuestionOutcome } from "../chat/cards/respond";
import { setLang, t } from "../i18n";
import { askOpen } from "../state/selectors";
import type { AnswerRun } from "../state/createStore";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import { askDisplay, resetAskDisplay, holdAsks } from "./askDisplay";
import { AskReceipts, SETTLED } from "./askReceipts";
import { bindLaneOwner, KEEP_RECEIPTS, POLL_MS, PUBLISH_MS, RECONCILE_MS, type LaneAccess } from "./laneOwner";
import { askParts, askPrint, projectLane, type AskStamper, type CardReading } from "./laneProjection";
import { decodeIntent, LIMITS, PROTOCOL_VERSION, type Action, type ClarificationPayload, type Intent, type Receipt, type Result, type Snapshot, type SnapshotIdentity, type ViewItem } from "./protocol";
import { questionParts } from "./questionParts";
import type { AskQuestion } from "./types";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient } from "./viewClient";

const PHONE = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
type Ask = Extract<ViewItem, { kind: "ask" }>;

// ---- the receipts alone ---------------------------------------------------------------------

describe("render receipts", () => {
  // a snapshot's receipts are issued in one round: an ask it does not stamp is no longer to be answered
  const round = (r: AskReceipts, asks: [string, string, (string | null)?][]) => {
    r.begin();
    const stamps = asks.map(([key, print, shop = "s"]) => r.stamp(key, print, shop));
    r.commit();
    return stamps;
  };
  const issue = (r: AskReceipts, key: string, print: string, shop: string | null = "s") => round(r, [[key, print, shop]])[0];

  it("gives one ask the same receipt and version while it shows the same, and the next version when what it shows changes", () => {
    const r = new AskReceipts();
    const a = issue(r, "ask", "print-1");
    expect(a.presentationVersion).toBe(1);
    expect(issue(r, "ask", "print-1")).toEqual(a);
    const b = issue(r, "ask", "print-2");
    expect(b.presentationVersion).toBe(2);
    expect(b.renderReceipt).not.toBe(a.renderReceipt);
    // a change of the shop is a change too
    expect(issue(r, "ask", "print-2", "other").presentationVersion).toBe(3);
  });

  it("opens an answer only for the receipt and version published last for that ask, and for no other ask", () => {
    const r = new AskReceipts();
    const [a, other] = round(r, [["one", "p"], ["two", "p"]]);
    expect(r.verify("one", a)).toEqual({ print: "p", shop: "s" });
    expect(r.verify("one", other)).toBeNull();
    expect(r.verify("one", { ...a, presentationVersion: a.presentationVersion + 1 })).toBeNull();
    expect(r.verify("one", { ...a, renderReceipt: "guessed" })).toBeNull();
    expect(r.verify("nope", a)).toBeNull();
  });

  it("refuses the old receipt once a revision is published, an ask left out or settled, and after clear", () => {
    const r = new AskReceipts();
    const old = issue(r, "ask", "p1");
    const fresh = issue(r, "ask", "p2");
    expect(r.verify("ask", old)).toBeNull();
    expect(r.verify("ask", fresh)).not.toBeNull();
    // a snapshot that does not carry the ask live: removed, replaced or settled
    r.begin();
    expect(r.settled("ask")).toEqual({ renderReceipt: SETTLED, presentationVersion: 2 });
    r.commit();
    expect(r.verify("ask", fresh)).toBeNull();
    expect(r.verify("ask", r.settled("ask"))).toBeNull();
    const again = issue(r, "ask", "p2");
    expect(again.presentationVersion).toBe(3);
    r.clear();
    expect(r.verify("ask", again)).toBeNull();
  });

  it("keeps the receipts of the snapshot the shell holds when it did not take the next one", () => {
    const r = new AskReceipts();
    const a = issue(r, "ask", "p1");
    r.begin();
    r.stamp("ask", "p2", "s");
    r.rollback();
    expect(r.verify("ask", a)).not.toBeNull();
    // and the version the lost round used is not given twice
    expect(issue(r, "ask", "p2").presentationVersion).toBe(3);
  });
});

// ---- the projection with receipts -----------------------------------------------------------

describe("an ask in a lane's view", () => {
  const identity = (): SnapshotIdentity => ({ version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: lane(), sequence: 1 });
  let n = 0;
  const ask = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({ kind: "approval", id: `approval-r${++n}`, ts: 1, request_id: `r${n}`, title: "Run the tests", command: "pnpm test", choices: ["once", "session", "deny"], ...over });
  const stamper = (over: Partial<AskStamper> = {}): AskStamper => ({
    live: (item) => ({ renderReceipt: `receipt-${item.request_id}`, presentationVersion: 1 }),
    settled: () => ({ renderReceipt: SETTLED, presentationVersion: 1 }),
    pending: () => false,
    ...over,
  });
  const rows = (items: ChatItem[], asks?: AskStamper, shop: string | null = null): ViewItem[] => {
    const r = projectLane(identity(), { title: "t", draft: "", shop, items }, asks);
    if (!r.ok) throw new Error(r.reason);
    return r.value.view.kind === "lane" ? [...r.value.view.items] : [];
  };

  beforeEach(() => setLang("en"));

  it("is words only with no stamper, as it was in 163d", () => {
    expect(rows([ask()]).map((r) => r.kind)).toEqual(["text"]);
  });

  it("is a card with the card's title, the whole of what it asks, every button the card shows, and its receipt, while it is open", () => {
    const [row] = rows([ask({ cwd: "/shop/site" })], stamper()) as Ask[];
    expect(row).toMatchObject({
      kind: "ask",
      askKind: "approval",
      state: "open",
      title: "Run the tests",
      renderReceipt: expect.stringContaining("receipt-"),
      presentationVersion: 1,
      options: [
        { id: "deny", label: t("card.deny") },
        { id: "once", label: t("card.allowOnce") },
        // item 265: Allow for the session is answered from the window too, as the card offers it
        { id: "session", label: t("card.allowSession") },
      ],
    });
    expect(row.exactAction).toContain("pnpm test");
    expect(row.exactAction).toContain(t("card.inCwd", { cwd: "/shop/site" }));
  });

  it("offers a coding session's Always allow in this project and carries Kit's words, when main's card reads it so", () => {
    const card: CardReading = {
      buttons: [
        { choice: "deny", label: "kit.ask.no", key: "1" },
        { choice: "once", label: "card.allowOnce", key: "2" },
        { choice: "once", label: "kit.ask.always", key: "3", keep: true },
      ],
      says: ["Kit adds a package"],
      rule: JSON.stringify({ words: ["pnpm", "add"] }),
    };
    const [row] = rows([ask({ choices: ["once", "deny"] })], stamper({ card: () => card })) as Ask[];
    expect(row.options).toEqual([
      { id: "deny", label: t("kit.ask.no") },
      { id: "once", label: t("card.allowOnce") },
      { id: "always", label: t("kit.ask.always") },
    ]);
    expect(row.exactAction.split("\n")).toEqual(["pnpm test", "Kit adds a package"]);
    // the rule Always allow would keep is part of what is answered: a changed rule is a new presentation
    const parts = askParts(ask(), card)!;
    expect(askPrint(ask({ id: "x", request_id: "y" }), parts, null)).not.toBe(askPrint(ask({ id: "x", request_id: "y" }), { ...parts, rule: "{}" }, null));
  });

  it("counts whether a question takes several picks, and an interview's questions, as part of what it shows (item 265b)", () => {
    // Flipping a real question's picks also changes its own-words label, which would hide a print that left `multi` out; here only the one
    // field differs, so the print alone has to tell the two apart.
    const q: ClarifyItem = { kind: "clarify", id: "clarify-q1", ts: 1, request_id: "q1", question: "Which checks?", choices: ["Lint", "Tests"] };
    const parts = questionParts(q)!;
    expect(askPrint(q, { ...parts, multi: true }, null)).not.toBe(askPrint(q, parts, null));
    const sub: AskQuestion = { id: "q0", question: "Where should it go?", multi: false, options: [{ id: "c0", label: "Staging" }, { id: "other", label: "Something else" }] };
    const print = (questions: AskQuestion[]) => askPrint(q, { ...parts, questions }, null);
    expect(print([sub])).not.toBe(print([{ ...sub, options: [{ id: "c0", label: "Prod" }, sub.options[1]!] }]));
    expect(print([sub])).not.toBe(print([{ ...sub, multi: true }]));
    expect(print([sub])).toBe(print([{ ...sub }]));
  });

  it("counts what an answer settles though the card does not draw it: the core's generation, an approval's revision and an interview's own question ids (item 265b)", () => {
    // Each pair shows the person the same words, so only the field the print carries tells them apart. Without it main gives the second
    // ask the first one's receipt (`AskReceipts.stamp`), and a press on the first, or a retry of one, settles the second.
    const approval = ask({ ask_gen: 1, words: "pnpm test", revision: 1 });
    const parts = askParts(approval)!;
    const approvalPrint = (item: ApprovalItem) => askPrint(item, parts, null);
    expect(approvalPrint({ ...approval, ask_gen: 2 })).not.toBe(approvalPrint(approval));
    expect(approvalPrint({ ...approval, revision: 2 })).not.toBe(approvalPrint(approval));
    expect(approvalPrint({ ...approval })).toBe(approvalPrint(approval));
    const iv: ClarifyItem = {
      kind: "clarify",
      id: "clarify-iv",
      ts: 1,
      request_id: "iv",
      question: "",
      ask_gen: 3,
      questions: [
        { qid: "env", question: "Target?", choices: ["Staging", "Prod"] },
        { qid: "note", question: "Notes?" },
      ],
    };
    const ivParts = questionParts(iv)!;
    const ivPrint = (item: ClarifyItem) => askPrint(item, ivParts, null);
    expect(ivPrint({ ...iv, ask_gen: 4 })).not.toBe(ivPrint(iv));
    // the same questions in the same words, answered under other ids: the window's `q0` would now stand for `target`, not `env`
    expect(ivPrint({ ...iv, questions: [{ ...iv.questions![0]!, qid: "target" }, iv.questions![1]!] })).not.toBe(ivPrint(iv));
    expect(ivPrint({ ...iv, questions: iv.questions!.map((q) => ({ ...q })) })).toBe(ivPrint(iv));
  });

  it("leaves out a row whose id the protocol cannot carry, draws as words an ask whose request id it cannot carry, and publishes the rest (item 265b)", () => {
    // A question opened under a request id that holds a lone surrogate: its card and the context row above it are keyed by that id
    // (reducer.ts), and either would have refused the whole view. An approval with no request id cannot be answered by name. A question
    // whose words hold a lone surrogate is a card still, with the replacement mark in its place and an emoji kept whole.
    const lone = "r\uD83D";
    const items: ChatItem[] = [
      { kind: "assistant", id: "a1", ts: 1, text: "Before the asks" },
      { kind: "assistant", id: `clarify-note-${lone}`, ts: 2, text: "Some context" },
      { kind: "clarify", id: `clarify-${lone}`, ts: 2, request_id: lone, question: "Which one?", choices: ["A", "B"] },
      ask({ id: "approval-", request_id: "" }),
      { kind: "clarify", id: "clarify-w", ts: 3, request_id: "w", question: "Which \uDE00one?", choices: ["A\uD83D", "B \uD83D\uDE00"] },
    ];
    const drawn = rows(items, stamper({ questions: true }));
    expect(drawn.map((r) => `${r.kind}:${r.itemId}`)).toEqual(["text:a1", "text:approval-", "ask:clarify-w"]);
    const card = drawn[2] as Ask;
    expect(card.title).toBe("Which \uFFFDone?");
    expect(card.options.map((o) => o.label).slice(0, 2)).toEqual(["A\uFFFD", "B \uD83D\uDE00"]);
  });

  it("draws an approval whose words hold a lone surrogate as a card, with the replacement mark in its place and an emoji whole (item 265b)", () => {
    // The card's title and the whole of what it asks are the agent's text, which can carry a lone surrogate the protocol refuses: one would
    // have refused the lane's whole view, while main hides the card's buttons from itself for as long as the window holds the lane.
    const [row] = rows([ask({ title: "Run \uD83Dthe tests", command: "echo \uDE00 && echo \uD83D\uDE00", cwd: "/site\uD83D" })], stamper()) as Ask[];
    expect(row).toMatchObject({ kind: "ask", askKind: "approval", state: "open", title: "Run \uFFFDthe tests" });
    expect(row.exactAction.split("\n")).toEqual(["echo \uFFFD && echo \uD83D\uDE00", t("card.inCwd", { cwd: "/site\uFFFD" })]);
  });

  it("is pending while an answer to it is on its way, and settled, with the choice in the card's words, once it is", () => {
    const open = ask();
    expect((rows([open], stamper({ pending: () => true }))[0] as Ask).state).toBe("pending");
    const [settled] = rows([{ ...open, resolved: "deny" }], stamper()) as Ask[];
    expect(settled).toMatchObject({ state: "settled", renderReceipt: SETTLED, options: [{ id: "deny", label: t("card.denied") }] });
  });

  it("stays words only when it cannot be answered from a window, or has ended with no answer", () => {
    const items = [
      ask({ outdated: true, choices: [] }),
      ask({ passOn: true }),
      ask({ shop: { id: "s", name: "Northlight Studio", owner: "Noi", role: "helper" } }),
      ask({ choices: [] }),
      ask({ expired: "timeout" }),
    ];
    // the lane shows the shop the app shows, so the shop's ask is in its view, and as words
    expect(rows(items, stamper(), "s").map((r) => r.kind)).toEqual(["text", "text", "text", "text", "text"]);
    expect(askParts(items[0] as ApprovalItem)).toBeNull();
  });

  it("is not cut: a title the protocol cannot carry as one goes whole into the action under the card's plain title", () => {
    const long = "T".repeat(LIMITS.labelBytes + 1);
    const [row] = rows([ask({ title: long })], stamper()) as Ask[];
    expect(row.title).toBe(t("card.approvalNeeded"));
    expect(row.exactAction.split("\n")[0]).toBe(long);
  });
});

// ---- the owner's binding --------------------------------------------------------------------

let n = 0;
const say = (text: string): ChatItem => ({ kind: "user", id: `row-${++n}`, ts: n, text });
const approval = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({ kind: "approval", id: "approval-r1", ts: 5, request_id: "r1", title: "Run the tests", command: "pnpm test", choices: ["once", "deny"], ...over });

type Mode = "take" | "lost" | "refuse" | "hold";
/** One lane, "buddy" its chat, in a stand-in store the real settlement entry runs over; `mode` is what the runtime does with a request. */
function world(opts: { first?: ChatItem; card?: CardReading } = {}) {
  const state = { chats: { buddy: { items: [say("hello"), opts.first ?? approval()] as ChatItem[] } }, lastError: null as string | null, shops: { current: "shop-a" } };
  const log: string[] = [];
  const requests: unknown[][] = [];
  // the answers that reached the store's respondClarify, the one call a question's answer goes on to the runtime by (item 265)
  const questions: unknown[][] = [];
  const rules: string[] = [];
  let cardNow = opts.card;
  let mode: Mode = "take";
  const held: ((run: AnswerRun) => void)[] = [];
  const items = () => state.chats.buddy.items;
  const edit = (patch: Partial<ApprovalItem> | null, id = "approval-r1") => (state.chats.buddy.items = items().flatMap((i) => (i.id !== id ? [i] : patch ? [{ ...(i as ApprovalItem), ...patch }] : [])));
  const settle = (args: unknown[], take = mode === "take"): AnswerRun => {
    if (take) {
      edit({ resolved: args[1] as ApprovalItem["resolved"], ...(args[3] ? { decidedBy: args[3] as string } : {}) });
      return { ok: true };
    }
    state.lastError = mode === "lost" ? "No reply from the API. Checking whether your answer arrived" : "The shop has not agreed yet";
    return { ok: false, code: mode === "lost" ? "unknown" : "consent_required" };
  };
  const store = {
    getState: () => state,
    actions: {
      respondApproval: (...args: unknown[]) => {
        requests.push(args);
        log.push("request");
        if (mode !== "hold") return Promise.resolve(settle(args));
        return new Promise<AnswerRun>((resolve) => held.push((run) => resolve(run.ok ? settle(args, true) : run)));
      },
      // as the real store does: the question is marked answered only once the runtime took it, and its words are the error otherwise
      respondClarify: async (...args: unknown[]) => {
        questions.push(args);
        log.push("question");
        const val = args[1];
        const summary =
          typeof val === "string"
            ? val
            : (() => {
                const entries = Object.values(val as Record<string, string | null>);
                const given = entries.filter((v) => v !== null).length;
                return `${given} of ${entries.length}`;
              })();
        const answerIt = () => (state.chats.buddy.items = items().map((i) => (i.kind === "clarify" && i.request_id === args[0] ? { ...i, answer: summary } : i)));
        if (mode === "hold") return new Promise<void>((resolve) => held.push(() => resolve(void answerIt())));
        if (mode === "take") answerIt();
        else state.lastError = "The agent did not take it";
      },
    },
  } as never;
  const wakers = new Set<() => void>();
  const access: LaneAccess = {
    scope: () => `mock|${state.shops.current}`,
    read: ({ laneId }) => (laneId === "lane-1" ? { title: "Fix the totals", draft: "", shop: state.shops.current, items: items() } : null),
    subscribe: (wake) => {
      wakers.add(wake);
      return () => wakers.delete(wake);
    },
    draft: () => log.push("draft"),
    send: async () => true,
    interrupt: async () => true,
    ask: (_t, itemId) => {
      const item = items().find((i): i is ApprovalItem => i.kind === "approval" && i.id === itemId);
      return item ? { item, shop: state.shops.current, open: askOpen(items(), item) } : null;
    },
    // as main's own access does (owner.ts): Always allow keeps the card's rule only once the runtime took Allow once
    settle: async (_t, item, choice, how, keep) => {
      if (keep && keep.rule !== cardNow?.rule) return { kind: "refused", why: "stale_view", words: "changed" };
      const settled = await settleApprovalOutcome(store, "buddy", item, choice, undefined, { from: "window", ...how });
      if (settled.kind === "accepted" && keep) rules.push(keep.rule);
      return settled;
    },
    ...(opts.card ? { card: () => cardNow! } : {}),
    question: (_t, itemId) => {
      const item = items().find((i): i is ClarifyItem => i.kind === "clarify" && i.id === itemId);
      return item ? { item, shop: state.shops.current, open: item.answer === undefined && askOpen(items(), item) } : null;
    },
    answer: (_t, item, text, how) => settleQuestionOutcome(store, "buddy", item, text, { from: "window", ...how }),
    hold: () => {
      log.push("hold");
      return holdAsks("buddy");
    },
  };
  return {
    state,
    store,
    access,
    log,
    requests,
    questions,
    rules,
    edit,
    setMode: (m: Mode) => (mode = m),
    setCard: (c: CardReading) => (cardNow = c),
    release: (run: AnswerRun = { ok: true }) => held.shift()!(run),
    emit: () => wakers.forEach((w) => w()),
    change: (next: ChatItem[]) => (state.chats.buddy.items = next),
  };
}

let shell: FakeShell;
beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
  (globalThis as { window?: unknown }).window = { addEventListener: () => {}, removeEventListener: () => {} };
  shell = new FakeShell(assignedTo(lane("lane-1")));
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
  resetAskDisplay();
});

const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function bind(w: ReturnType<typeof world>, assigned = shell.assigned) {
  const binding = await bindLaneOwner(assigned, shell.bridgeFor("main"), w.access);
  await flush();
  return binding;
}
async function view() {
  const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
  await client.connect();
  await flush();
  return client;
}
type Client = Awaited<ReturnType<typeof view>>;
const askOf = (client: Client): Ask => {
  const v = client.getSnapshot().snapshot!.view;
  const row = v.kind === "lane" ? v.items.find((i): i is Ask => i.kind === "ask") : undefined;
  if (!row) throw new Error("no ask in the view");
  return row;
};
let op = 0;
beforeEach(() => (op = 0));
const answer = (row: Ask, choiceId: string, over: Partial<Pick<Ask, "renderReceipt" | "presentationVersion">> = {}): Action => ({
  kind: "approval-response",
  itemId: row.itemId,
  requestId: row.requestId,
  renderReceipt: over.renderReceipt ?? row.renderReceipt,
  presentationVersion: over.presentationVersion ?? row.presentationVersion,
  choiceId,
});
async function send(client: Client, action: Action, seen?: SnapshotIdentity): Promise<number> {
  const intent = { kind: "intent", operationId: ++op, startDeadline: Date.now() + 5000, seen: seen ?? client.getSnapshot().snapshot!.identity, action } as Intent;
  const queued = await client.send(intent);
  expect(queued.ok, JSON.stringify(queued)).toBe(true);
  await flush();
  return intent.operationId;
}
const finalOf = (id: number): Pick<Receipt, "state" | "reason"> | undefined => {
  const r = shell.receiptOf(id);
  return r && ({ state: r.state, reason: r.reason } as Pick<Receipt, "state" | "reason">);
};
const kinds = (s: Snapshot | null) => (s?.view.kind === "lane" ? s.view.items.map((i) => (i.kind === "ask" ? `ask:${i.state}` : i.kind)) : []);

describe("a lane's ask in its own window", () => {
  it("takes the buttons from main before the first card is published, and gives them back only after the binding has stopped", async () => {
    const w = world();
    const binding = await bind(w);
    expect(w.log[0]).toBe("hold");
    expect(askDisplay("buddy")).toBe("elsewhere");
    expect(kinds(shell.published[0])).toEqual(["text", "ask:open"]);
    const client = await view();
    expect(askOf(client)).toMatchObject({ askKind: "approval", itemId: "approval-r1", requestId: "r1", state: "open", presentationVersion: 1 });
    binding.stop();
    expect(askDisplay("buddy")).toBe("main");
  });

  it("answers an ask once: pending is published before the request goes, then settled with what was chosen, and the receipt says accepted", async () => {
    const w = world();
    w.setMode("hold");
    await bind(w);
    const client = await view();
    const id = await send(client, answer(askOf(client), "once"));
    // the request is out and the runtime has not answered: every view shows the answer on its way, with no buttons
    expect(w.requests).toEqual([["r1", "once", "buddy"]]);
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:pending"]);
    expect(finalOf(id)).toBeUndefined();
    w.release();
    await flush(PUBLISH_MS);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:settled"]);
    const settled = askOf(client);
    expect(settled).toMatchObject({ renderReceipt: SETTLED, options: [{ id: "once", label: t("card.allowedOnce") }] });
    // the answer named no command and no one: the request is the store's own, for the lane's chat
    expect(w.requests).toHaveLength(1);
  });

  it("refuses an answer that brings no receipt main published, a guessed one, another version's, and a choice the card did not offer", async () => {
    const w = world();
    await bind(w);
    const client = await view();
    const row = askOf(client);
    const guessed = await send(client, answer(row, "once", { renderReceipt: "guessed" }));
    const older = await send(client, answer(row, "once", { presentationVersion: row.presentationVersion + 1 }));
    const session = await send(client, answer(row, "session"));
    const unknownAsk = await send(client, answer({ ...row, requestId: "r-other" } as Ask, "once"));
    expect([guessed, older, session, unknownAsk].map(finalOf)).toEqual([
      { state: "refused", reason: "stale_sequence" },
      { state: "refused", reason: "stale_sequence" },
      { state: "refused", reason: "not_available" },
      { state: "refused", reason: "not_available" },
    ]);
    expect(w.requests).toEqual([]);
  });

  it("refuses the old receipt of an ask that was revised, before and after the revision is published, with nothing sent", async () => {
    const w = world();
    await bind(w);
    const client = await view();
    const row = askOf(client);
    // revised in the store, and not yet published: the receipt is still the one main published last, and what the ask shows is not
    const published = shell.published.length;
    w.edit({ command: "pnpm test && rm -rf build/" });
    const before = await send(client, answer(row, "once"));
    expect(finalOf(before)).toEqual({ state: "refused", reason: "stale_sequence" });
    // refused on the receipt's own check, before anything was awaited: no pending card was shown for an answer that never went
    expect(shell.published.slice(published).flatMap((snap) => kinds(snap))).not.toContain("ask:pending");
    // published: the new presentation has the next version and receipt, and the old one opens nothing
    w.emit();
    await flush(PUBLISH_MS);
    const now = askOf(client);
    expect(now.presentationVersion).toBe(row.presentationVersion + 1);
    expect(now.renderReceipt).not.toBe(row.renderReceipt);
    const after = await send(client, answer(row, "once"));
    expect(finalOf(after)).toEqual({ state: "refused", reason: "stale_sequence" });
    expect(w.requests).toEqual([]);
    // and the one it was shown is answered
    await send(client, answer(now, "once"));
    expect(w.requests).toEqual([["r1", "once", "buddy"]]);
  });

  it("refuses the receipt of an ask that was replaced, removed or settled elsewhere, and says nothing was taken", async () => {
    const cases: [string, (w: ReturnType<typeof world>) => void][] = [
      ["replaced", (w) => w.change([say("hello"), approval({ id: "approval-r2", request_id: "r2" })])],
      ["removed", (w) => w.change([say("hello")])],
      ["settled", (w) => w.edit({ resolved: "deny", decidedBy: PHONE })],
      ["ended", (w) => w.edit({ expired: "cancelled" })],
    ];
    for (const [name, change] of cases) {
      const w = world();
      shell = new FakeShell(assignedTo(lane("lane-1")));
      await bind(w);
      const client = await view();
      const row = askOf(client);
      change(w);
      const id = await send(client, answer(row, "once"));
      expect(finalOf(id), name).toEqual({ state: "refused", reason: "not_available" });
      expect(w.requests, name).toEqual([]);
    }
  });

  it("tells the window who won when the phone answers first, and sends one request", async () => {
    const w = world();
    w.setMode("hold");
    await bind(w);
    const client = await view();
    const id = await send(client, answer(askOf(client), "once"));
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:pending"]);
    // the phone presses while the window's answer is on its way: it waits, and hears that this is not its answer
    const phone = settleApprovalOutcome(w.store, "buddy", w.access.ask!({ kind: "lane", laneId: "lane-1" }, "approval-r1")!.item, "deny", PHONE, { from: "phone" });
    expect(w.requests).toHaveLength(1);
    w.release();
    expect(await phone).toMatchObject({ kind: "elsewhere", how: "decided", choice: "once" });
    await flush(PUBLISH_MS);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.requests).toHaveLength(1);
  });

  it("tells the window it did not win when the phone's answer was taken first, and sends nothing for it", async () => {
    const w = world();
    await bind(w);
    const client = await view();
    const row = askOf(client);
    expect(await settleApprovalOutcome(w.store, "buddy", approval(), "deny", PHONE, { from: "phone" })).toMatchObject({ kind: "accepted", choice: "deny" });
    const id = await send(client, answer(row, "once"));
    expect(finalOf(id)).toEqual({ state: "refused", reason: "not_available" });
    expect(w.requests).toEqual([["r1", "deny", "buddy", PHONE]]);
  });

  it("leaves the card, Home and a notification no buttons for the lane while the window holds them, and the phone its own", async () => {
    const w = world();
    await bind(w);
    for (const from of ["card", "home", "notification"] as const)
      expect(await settleApprovalOutcome(w.store, "buddy", approval(), "once", undefined, { from }), from).toMatchObject({ kind: "refused", why: "held_elsewhere" });
    expect(w.requests).toEqual([]);
  });

  it("refuses an answer made under a shop the app no longer shows, and a display it no longer assigns, with nothing sent", async () => {
    const w = world();
    await bind(w);
    const client = await view();
    const row = askOf(client);
    const seen = client.getSnapshot().snapshot!.identity;
    w.state.shops.current = "shop-b";
    const stale = await send(client, answer(row, "once"));
    expect(finalOf(stale)).toEqual({ state: "refused", reason: "stale_scope" });
    // the shell refuses an intent made for another display generation before main hears of it
    const queued = await client.send({ kind: "intent", operationId: ++op, startDeadline: Date.now() + 5000, seen: { ...seen, displayGeneration: 2 }, action: answer(row, "once") } as Intent);
    expect(queued).toEqual({ ok: false, reason: "stale_display" });
    await flush(POLL_MS * 2);
    expect(w.requests).toEqual([]);
  });

  it("holds an answer whose reply never came as unknown, sends nothing again, and ends it once the store shows the ask settled", async () => {
    const w = world();
    w.setMode("lost");
    await bind(w);
    const client = await view();
    const id = await send(client, answer(askOf(client), "once"));
    expect(finalOf(id)).toEqual({ state: "unknown", reason: "outcome_unknown" });
    // the shell's one active slot is held: a later request waits, and the lost answer is not sent again however long it is held
    const draft = await send(client, { kind: "draft", text: "after" });
    await flush(POLL_MS * 3);
    expect(finalOf(draft)).toBeUndefined();
    expect(w.requests).toHaveLength(1);
    expect(finalOf(id)).toEqual({ state: "unknown", reason: "outcome_unknown" });
    // the request is read again, and it was decided: the operation ends as one that took no effect of its own, never as accepted
    w.edit({ expired: "resolved", expiredNote: "Already decided by you at 19:42" });
    w.emit();
    await flush(POLL_MS);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "not_available" });
    expect(finalOf(draft)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.requests).toHaveLength(1);
    expect(w.log).toContain("draft");
  });

  it("ends a lost answer on an ask still waiting after the bound, and the ask can be answered again by a new operation", async () => {
    const w = world();
    w.setMode("lost");
    await bind(w);
    const client = await view();
    const id = await send(client, answer(askOf(client), "once"));
    await flush(RECONCILE_MS - POLL_MS);
    expect(finalOf(id)).toEqual({ state: "unknown", reason: "outcome_unknown" });
    await flush(POLL_MS * 2);
    expect(finalOf(id)).toEqual({ state: "refused", reason: "not_available" });
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:open"]);
    w.setMode("take");
    await send(client, answer(askOf(client), "once"));
    expect(w.requests.map((r) => r[1])).toEqual(["once", "once"]);
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:settled"]);
  });

  it("does not run an answer twice when its operation is sent again, and an old id is refused as unknown", async () => {
    const w = world();
    await bind(w);
    const client = await view();
    const row = askOf(client);
    const bridge = shell.bridgeFor("secondary");
    const intent = { kind: "intent", operationId: ++op, startDeadline: Date.now() + 5000, seen: client.getSnapshot().snapshot!.identity, action: answer(row, "once") } as Intent;
    expect((await bridge.enqueue(intent)).ok).toBe(true);
    await flush();
    // the same operation sent again is answered with its own receipt and runs nothing
    expect(await bridge.enqueue(intent)).toMatchObject({ ok: true, value: { operationId: intent.operationId } });
    await flush(POLL_MS);
    expect(w.requests).toHaveLength(1);
    for (let i = 0; i < KEEP_RECEIPTS + 2; i++) await send(client, { kind: "draft", text: `d${i}` });
    await flush(POLL_MS);
    // an id the shell has let go of is refused as unknown, and never becomes a second answer
    const old = await bridge.enqueue({ ...intent, seen: client.getSnapshot().snapshot!.identity, startDeadline: Date.now() + 5000 } as Intent);
    expect(old).toMatchObject({ ok: true, value: { operationId: intent.operationId } });
    await flush(POLL_MS);
    expect(w.requests).toHaveLength(1);
  });

  it("carries a choice and a receipt and never a command or a who: the protocol refuses an answer with another field", () => {
    const seen = { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: lane(), sequence: 1 };
    const base = { kind: "intent", operationId: 1, startDeadline: 1, seen, action: { kind: "approval-response", itemId: "i", requestId: "r", renderReceipt: "t", presentationVersion: 1, choiceId: "once" } };
    expect(decodeIntent(base).ok).toBe(true);
    for (const extra of [{ by: PHONE }, { command: "rm -rf /" }, { choice: "once" }]) {
      const result: Result<Intent> = decodeIntent({ ...base, action: { ...base.action, ...extra } });
      expect(result, JSON.stringify(extra)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("answers nothing from a lane whose access offers no settlement, as before", async () => {
    const w = world();
    const { settle: _s, ask: _a, hold: _h, question: _q, answer: _n, ...bare } = w.access;
    const binding = await bindLaneOwner(shell.assigned, shell.bridgeFor("main"), bare);
    await flush();
    expect(kinds(shell.snapshot)).toEqual(["text", "text"]);
    expect(askDisplay("buddy")).toBe("main");
    binding.stop();
  });
});

// ---- item 265: everything main's card answers --------------------------------------------------

const question = (over: Partial<ClarifyItem> = {}): ClarifyItem => ({ kind: "clarify", id: "clarify-q1", ts: 5, request_id: "q1", question: "Which colour for the banner?", choices: ["Blue", "Green — calm"], ...over });
const reply = (row: Ask, choiceId: string, text = ""): Action => ({ ...(answer(row, choiceId) as Extract<Action, { kind: "approval-response" }>), kind: "clarification-response", text });
const KIT: CardReading = {
  buttons: [
    { choice: "deny", label: "kit.ask.no", key: "1" },
    { choice: "once", label: "card.allowOnce", key: "2" },
    { choice: "once", label: "kit.ask.always", key: "3", keep: true },
  ],
  says: ["Kit adds a package"],
  rule: JSON.stringify({ words: ["pnpm", "add"] }),
};

describe("the window answers everything main's card does (item 265)", () => {
  it("answers Allow for the session, as the card offers it, through the one settlement", async () => {
    const w = world({ first: approval({ choices: ["once", "session", "deny"] }) });
    await bind(w);
    const client = await view();
    expect(askOf(client).options.map((o) => o.id)).toEqual(["deny", "once", "session"]);
    const id = await send(client, answer(askOf(client), "session"));
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.requests).toEqual([["r1", "session", "buddy"]]);
  });

  it("answers Always allow in this project as Allow once, and keeps the card's rule only once the runtime took it", async () => {
    const w = world({ card: KIT });
    await bind(w);
    const client = await view();
    expect(askOf(client).options.map((o) => o.id)).toEqual(["deny", "once", "always"]);
    expect(askOf(client).exactAction).toContain("Kit adds a package");
    const id = await send(client, answer(askOf(client), "always"));
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.requests).toEqual([["r1", "once", "buddy"]]);
    expect(w.rules).toEqual([KIT.rule]);
  });

  it("keeps no rule when the runtime did not take the answer, and offers no Always allow the card does not show", async () => {
    const w = world({ card: KIT });
    w.setMode("refuse");
    await bind(w);
    const client = await view();
    const id = await send(client, answer(askOf(client), "always"));
    expect(finalOf(id)).toEqual({ state: "refused", reason: "not_available" });
    expect(w.rules).toEqual([]);
    // the plain card has no Always allow, so neither has the window, and a guessed one is refused with nothing sent
    const plain = world();
    shell = new FakeShell(assignedTo(lane("lane-1")));
    await bind(plain);
    const other = await view();
    const guessed = await send(other, answer(askOf(other), "always"));
    expect(finalOf(guessed)).toEqual({ state: "refused", reason: "not_available" });
    expect(plain.requests).toEqual([]);
  });

  it("shows a question as a card with its choices and the person's own words, and settles it with what was answered", async () => {
    const w = world({ first: question() });
    await bind(w);
    const client = await view();
    expect(askOf(client)).toMatchObject({
      askKind: "clarification",
      title: "Which colour for the banner?",
      state: "open",
      options: [
        { id: "c0", label: "Blue" },
        { id: "c1", label: "Green — calm" },
        { id: "other", label: t("card.otherOne") },
      ],
    });
    const id = await send(client, reply(askOf(client), "c1"));
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    // the choice goes as the agent's own words for it, never the window's copy
    expect(w.questions).toEqual([["q1", "Green — calm", "buddy"]]);
    await flush(PUBLISH_MS);
    expect(askOf(client)).toMatchObject({ state: "settled", options: [{ id: "answered", label: "Green — calm" }] });
  });

  it("sends the person's own words for the text option, and refuses words with a choice, empty words and an unoffered choice", async () => {
    const w = world({ first: question({ choices: [] }) });
    await bind(w);
    const client = await view();
    expect(askOf(client).options).toEqual([{ id: "other", label: t("card.yourAnswer") }]);
    for (const [choiceId, text] of [["other", "   "], ["c0", ""], ["other", ""]] as const) {
      const id = await send(client, reply(askOf(client), choiceId, text));
      expect(finalOf(id), `${choiceId} ${JSON.stringify(text)}`).toEqual({ state: "refused", reason: "not_available" });
    }
    expect(w.questions).toEqual([]);
    const id = await send(client, reply(askOf(client), "other", "  Make it red  "));
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.questions).toEqual([["q1", "Make it red", "buddy"]]);
  });

  it("refuses words sent with one of a question's choices, and a receipt main never published, with nothing sent", async () => {
    const w = world({ first: question() });
    await bind(w);
    const client = await view();
    const withWords = await send(client, reply(askOf(client), "c0", "rm -rf /"));
    expect(finalOf(withWords)).toEqual({ state: "refused", reason: "not_available" });
    const guessed = await send(client, { ...(reply(askOf(client), "c0") as object), renderReceipt: "guess" } as Action);
    expect(finalOf(guessed)).toEqual({ state: "refused", reason: "stale_sequence" });
    expect(w.questions).toEqual([]);
  });

  it("answers a multi-pick question with exact agent choice strings and optional other text, and settles once (item 265b)", async () => {
    const mq = question({ multi: true, choices: ["Blue", "Green — calm", "Amber"] });
    const w = world({ first: mq });
    w.setMode("hold");
    const binding = await bind(w);
    const client = await view();
    const row = askOf(client);
    expect(row).toMatchObject({
      askKind: "clarification",
      multi: true,
      state: "open",
      options: [
        { id: "c0", label: "Blue" },
        { id: "c1", label: "Green — calm" },
        { id: "c2", label: "Amber" },
        { id: "other", label: t("card.otherMulti") },
      ],
    });
    // single-pick wire shape is refused for a multi-pick ask
    const wrongShape = await send(client, reply(row, "c0"));
    expect(finalOf(wrongShape)).toEqual({ state: "refused", reason: "not_available" });
    expect(w.questions).toEqual([]);
    // valid multi-pick with two choices + custom "other"
    const id = await send(client, {
      kind: "clarification-response",
      itemId: row.itemId,
      requestId: row.requestId,
      renderReceipt: row.renderReceipt,
      presentationVersion: row.presentationVersion,
      choiceIds: ["c0", "c1", "other"],
      text: "  Teal  ",
    });
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:pending"]);
    // main's card racing while window's answer is in flight waits and does not send a second answer
    const race = settleQuestionOutcome(w.store, "buddy", mq, '["Amber"]', { from: "card" });
    w.release();
    expect(await race).toMatchObject({ kind: "elsewhere", how: "decided" });
    await flush(PUBLISH_MS);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.questions).toEqual([["q1", JSON.stringify(["Blue", "Green — calm", "Teal"]), "buddy"]]);
    expect(askOf(client)).toMatchObject({ state: "settled" });
    binding.stop();
  });

  it("answers a multi-question interview through main's single settlement, mapping q0..qN back to agent qids (item 265b)", async () => {
    const iv = question({
      questions: [
        { qid: "theme_color", question: "Which colour?", choices: ["Blue", "Green"] },
        { qid: "features", question: "Which features?", choices: ["Search", "Filter"], multi_select: true },
        { qid: "extra", question: "Anything else?" },
      ],
    });
    const w = world({ first: iv });
    const binding = await bind(w);
    const client = await view();
    const row = askOf(client);
    expect(row).toMatchObject({
      askKind: "clarification",
      state: "open",
      questions: [
        { id: "q0", question: "Which colour?", multi: false },
        { id: "q1", question: "Which features?", multi: true },
        { id: "q2", question: "Anything else?", multi: false },
      ],
    });
    // multi-choice on single-select sub-question is refused with nothing sent
    const badSingle = await send(client, {
      kind: "clarification-response",
      itemId: row.itemId,
      requestId: row.requestId,
      renderReceipt: row.renderReceipt,
      presentationVersion: row.presentationVersion,
      answers: [{ questionId: "q0", choiceIds: ["c0", "c1"], text: "" }],
    });
    expect(finalOf(badSingle)).toEqual({ state: "refused", reason: "not_available" });
    // unknown questionId is refused
    const badQ = await send(client, {
      kind: "clarification-response",
      itemId: row.itemId,
      requestId: row.requestId,
      renderReceipt: row.renderReceipt,
      presentationVersion: row.presentationVersion,
      answers: [{ questionId: "q9", choiceIds: [], text: "" }],
    });
    expect(finalOf(badQ)).toEqual({ state: "refused", reason: "not_available" });
    expect(w.questions).toEqual([]);
    // valid interview submission with single choice, multi-pick + other, and skipped question
    const id = await send(client, {
      kind: "clarification-response",
      itemId: row.itemId,
      requestId: row.requestId,
      renderReceipt: row.renderReceipt,
      presentationVersion: row.presentationVersion,
      answers: [
        { questionId: "q0", choiceIds: ["c1"], text: "" },
        { questionId: "q1", choiceIds: ["c0", "other"], text: "  Export  " },
        { questionId: "q2", choiceIds: [], text: "" },
      ],
    });
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.questions).toEqual([["q1", { theme_color: "Green", features: JSON.stringify(["Search", "Export"]), extra: null }, "buddy"]]);
    await flush(PUBLISH_MS);
    expect(askOf(client)).toMatchObject({ state: "settled", options: [{ id: "answered", label: "2 of 3" }] });
    binding.stop();
  });

  // Item 265b: what a question shows is all of it, an interview's questions and whether it takes several picks included. Once either
  // changes, main publishes the next version, and a receipt for the one before opens nothing: `c0` pressed on "Staging" is never sent as
  // the "Prod" that `c0` now names.
  const interviewOf = (target: string[]): ClarifyItem =>
    question({
      questions: [
        { qid: "where", question: "Where should it go?", choices: target },
        { qid: "checks", question: "Which checks?", choices: ["Lint", "Tests"], multi_select: true },
      ],
    });
  it.each([
    [
      "an interview whose question's choices changed, with as many questions as before",
      interviewOf(["Staging", "Prod"]),
      interviewOf(["Prod", "Staging"]),
      { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }] },
      { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }] },
      { where: "Prod", checks: null },
    ],
    [
      "a question that now takes several picks",
      question({ choices: ["Blue", "Green"] }),
      question({ choices: ["Blue", "Green"], multi: true }),
      { choiceId: "c0", text: "" },
      { choiceIds: ["c0"], text: "" },
      JSON.stringify(["Blue"]),
    ],
  ] as [string, ClarifyItem, ClarifyItem, ClarificationPayload, ClarificationPayload, unknown][])(
    "refuses the old receipt of %s, published as the next version, with nothing sent (item 265b)",
    async (_name, first, revised, old, fresh, said) => {
      const w = world({ first });
      const binding = await bind(w);
      const client = await view();
      const row = askOf(client);
      w.change(w.state.chats.buddy.items.map((i) => (i === first ? revised : i)));
      w.emit();
      await flush(PUBLISH_MS);
      const now = askOf(client);
      expect(now.presentationVersion).toBe(row.presentationVersion + 1);
      expect(now.renderReceipt).not.toBe(row.renderReceipt);
      const stamp = (r: Ask) => ({ itemId: r.itemId, requestId: r.requestId, renderReceipt: r.renderReceipt, presentationVersion: r.presentationVersion });
      const refused = await send(client, { kind: "clarification-response", ...stamp(row), ...old } as Action);
      expect(finalOf(refused)).toEqual({ state: "refused", reason: "stale_sequence" });
      expect(w.questions).toEqual([]);
      // the card drawn now is answered, with what its ids name now
      const taken = await send(client, { kind: "clarification-response", ...stamp(now), ...fresh } as Action);
      expect(finalOf(taken)).toEqual({ state: "accepted", reason: "completed" });
      expect(w.questions).toEqual([["q1", said, "buddy"]]);
      binding.stop();
    },
  );

  it("keeps over-limit multi-pick and interview questions as words, so nothing is cut", async () => {
    const tooManyChoices = question({ multi: true, choices: Array.from({ length: LIMITS.options }, (_, i) => `Opt ${i}`) });
    const tooManyQuestions = question({ questions: Array.from({ length: LIMITS.questions + 1 }, (_, i) => ({ qid: `q${i}`, question: `Q${i}?` })) });
    for (const first of [tooManyChoices, tooManyQuestions]) {
      shell = new FakeShell(assignedTo(lane("lane-1")));
      const w = world({ first });
      const binding = await bind(w);
      expect(kinds(shell.snapshot)).toEqual(["text", "text"]);
      binding.stop();
    }
  });

  it("settles a question once when the window and main's card answer it at the same time", async () => {
    const w = world({ first: question() });
    w.setMode("hold");
    const binding = await bind(w);
    const client = await view();
    const id = await send(client, reply(askOf(client), "c0"));
    expect(kinds(shell.snapshot)).toEqual(["text", "ask:pending"]);
    // main's card pressed while the window's answer is on its way waits for it, then hears who won, and sends nothing of its own
    const card = settleQuestion(w.store, "buddy", question(), "Green — calm", { from: "card" });
    w.release();
    expect(await card).toBe(t("card.answeredWith", { answer: "Blue" }));
    await flush(PUBLISH_MS);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    expect(w.questions).toEqual([["q1", "Blue", "buddy"]]);
    binding.stop();
    // once the lane is back in main, a late press of its card finds the question answered and sends nothing
    expect(await settleQuestion(w.store, "buddy", question(), "Green — calm", { from: "card" })).toBe(t("card.answeredWith", { answer: "Blue" }));
    expect(w.questions).toHaveLength(1);
  });

  it("settles a question once through the one book when two surfaces answer in the same turn", async () => {
    const w = world({ first: question() });
    w.setMode("hold");
    const fromWindow = settleQuestionOutcome(w.store, "buddy", question(), "Blue", { from: "window" });
    const fromCard = settleQuestionOutcome(w.store, "buddy", question(), "Green — calm", { from: "card" });
    await flush();
    w.release();
    expect(await fromWindow).toEqual({ kind: "accepted" });
    expect(await fromCard).toMatchObject({ kind: "elsewhere", how: "decided", words: t("card.answeredWith", { answer: "Blue" }) });
    expect(w.questions).toEqual([["q1", "Blue", "buddy"]]);
  });

  it("settles an approval once when the window and main's card answer it at the same time", async () => {
    const w = world({ first: approval({ choices: ["once", "session", "deny"] }) });
    w.setMode("hold");
    const binding = await bind(w);
    const client = await view();
    const id = await send(client, answer(askOf(client), "session"));
    const card = settleApproval(w.store, "buddy", approval(), "deny", undefined, { from: "card" });
    w.release();
    expect(await card).toBe(t("card.allowedSession"));
    await flush(PUBLISH_MS);
    expect(finalOf(id)).toEqual({ state: "accepted", reason: "completed" });
    binding.stop();
    expect(await settleApproval(w.store, "buddy", approval(), "deny", undefined, { from: "card" })).toBe(t("card.allowedSession"));
    expect(w.requests).toEqual([["r1", "session", "buddy"]]);
  });
});

describe("the window's buttons follow Kit's card (CodeRabbit on #551)", () => {
  it("publishes again when only the card's buttons change, with the lane, pending asks and pane the same", async () => {
    const w = world({ card: KIT });
    const binding = await bind(w);
    const client = await view();
    expect(askOf(client).options.map((o) => o.id)).toEqual(["deny", "once", "always"]);
    // Kit stops offering Always allow (its dial moved, or another chat took the rule): nothing else about the lane changed
    w.setCard({ ...KIT, buttons: KIT.buttons.filter((b) => !b.keep), rule: null });
    w.emit();
    await flush(PUBLISH_MS);
    expect(askOf(client).options.map((o) => o.id)).toEqual(["deny", "once"]);
    binding.stop();
  });
});

describe("a question held by the window vs an over-limit question (CodeRabbit on #551, item 265b)", () => {
  it("refuses main's card for multi-pick and bounded interview questions while held, restores on release, and keeps over-limit questions answerable in main", async () => {
    const mq = question({ multi: true });
    const iv = question({ questions: [{ qid: "a", question: "One?", choices: ["Yes"] }, { qid: "b", question: "Two?" }] });
    const overLimit = question({ questions: Array.from({ length: LIMITS.questions + 1 }, (_, i) => ({ qid: `q${i}`, question: `Q${i}?` })) });

    // Multi-pick and bounded interviews are now drawn interactively in the second window, so main's card is refused while held.
    for (const item of [question(), mq, iv]) {
      const w = world({ first: item });
      const release = holdAsks("buddy");
      expect(await settleQuestionOutcome(w.store, "buddy", item, "Blue", { from: "card" })).toMatchObject({ kind: "refused", why: "held_elsewhere" });
      expect(w.questions).toEqual([]);
      // Releasing the lane restores main's card cleanly.
      release();
      expect(await settleQuestionOutcome(w.store, "buddy", item, "Blue", { from: "card" })).toEqual({ kind: "accepted" });
      expect(w.questions).toHaveLength(1);
    }

    // An over-limit interview stays words-only in the second window, so main's card stays answerable even while held.
    const big = world({ first: overLimit });
    const release = holdAsks("buddy");
    expect(await settleQuestionOutcome(big.store, "buddy", overLimit, { q0: "Yes" }, { from: "card" })).toEqual({ kind: "accepted" });
    expect(big.questions).toHaveLength(1);
    release();
  });

  it("draws a question whose request id the protocol cannot carry as words in the window, and takes main's card for it while held (item 265b)", async () => {
    // 200 bytes, over `idBytes`: the window could not name it in an answer, so it is no card there, and main's card is the way to answer it
    const long = question({ multi: true, request_id: "r".repeat(200) });
    const w = world({ first: long });
    const binding = await bind(w);
    const client = await view();
    const v = client.getSnapshot().snapshot!.view;
    expect(v.kind === "lane" ? v.items.map((i) => i.kind) : []).toEqual(["text", "text"]);
    expect(askDisplay("buddy")).toBe("elsewhere");
    expect(await settleQuestionOutcome(w.store, "buddy", long, JSON.stringify(["Blue"]), { from: "card" })).toEqual({ kind: "accepted" });
    expect(w.questions).toEqual([["r".repeat(200), JSON.stringify(["Blue"]), "buddy"]]);
    binding.stop();
  });
});
