// What main lends a second window of one lane (item 163d), over the real store and sessions store with a fake shell: the lane is
// always the one named, never the chat in view, and every action goes through the path the main window's own composer uses.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, getDraft, MAX_DRAFT, setDraft } from "../app/drafts";
import { draftGen, raiseDraftGen } from "../app/draftScope";
import { forgetBuffers, heldBuffer } from "../code/editBuffers";
import { filesState } from "../code/fileStore";
import { resetLanes } from "../code/laneStore";
import { forgetPane, paneState, paneView, setPaneView, togglePane } from "../code/paneState";
import type { ChatEvent, ChatInput, SessionHost } from "../sessions/host";
import { createSessions, type SessionsStore } from "../sessions/sessions";
import { t as tr } from "../i18n";
import { settleApproval, settleQuestion } from "../chat/cards/respond";
import { kitProjects, projectOf, resetKitProjects, setLevel, updateKitProjects } from "../code/project";
import { createStore, type ApprovalItem, type BridgeLike, type ClarifyItem, type Store } from "../state/store";
import { askDisplay, resetAskDisplay } from "./askDisplay";
import { ownerLaneAccess, ownerPanePort } from "./owner";
import { bindLaneOwner } from "./laneOwner";
import { createPaneOwner } from "./paneOwner";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient } from "./viewClient";
import type { Intent, ViewItem } from "./protocol";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const DEV = "/w/northlight-portal";

async function setup(during?: () => void) {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  // each chat the shell started, by the id it answered with, and everything the page told it
  const inputs: { chat: number; input: ChatInput }[] = [];
  // each Stop that named a turn (item 221f), and what the core answers it with
  const stops: { chat: number; turn: number }[] = [];
  const running = { turn: 0 };
  const sinks = new Map<string, (e: ChatEvent) => void>();
  const host = {
    kind: "mock",
    reset: async () => {},
    agents: async () => [{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" }],
    home: async () => "/w",
    pickFolder: async () => null,
    // outside a repository, so no lane folder is made and the chat is the whole of the lane
    branch: async () => "",
    chatStart: async (_a: string, _cwd: string, on: (e: ChatEvent) => void, _r?: string, _acc?: string, session?: string) => {
      sinks.set(session ?? "", on);
      return sinks.size;
    },
    chatInput: async (chat: number, input: ChatInput) => {
      inputs.push({ chat, input });
      // a test's own move made while the runtime is being awaited
      if (input.kind === "approve") during?.();
    },
    chatStopTurn: async (chat: number, turn: number) => {
      stops.push({ chat, turn });
      return running.turn === 0 ? "not_running" : running.turn === turn ? "stopped" : "ended";
    },
    chatClose: async () => {},
    removeFiles: async () => {},
    pruneFiles: async () => {},
    historyPrune: async () => {},
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  await sessions.loadAgents();
  const start = async (text: string) => {
    const id = sessions.draft("claude" as never);
    sessions.setDraft(id, { cwd: DEV });
    await sessions.start(id, text);
    return id;
  };
  const sent = (chat: number) => inputs.filter((i) => i.chat === chat).map((i) => i.input);
  return { store, sessions, start, inputs, sent, sinks, stops, running, access: ownerLaneAccess(store, sessions) };
}

beforeEach(() => {
  resetLanes();
  clearDrafts();
});
afterEach(() => {
  vi.useRealTimers();
  resetAskDisplay();
});

describe("reading a lane by its id", () => {
  it("is that lane's title, unsent draft, shop and rows, with the row it was started with", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const read = t.access.read({ kind: "lane", laneId: a })!;
    expect(read.title).toContain("Fix A");
    expect(read.draft).toBe("");
    expect(read.shop).toBe(t.store.getState().shops.current);
    expect(read.items.some((i) => i.kind === "user" && i.text === "Fix A")).toBe(true);
  });

  it("reads each lane's own rows, whichever chat is in view in the main window", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const b = await t.start("Fix B");
    t.store.actions.openSession(b);
    const rows = (id: string) => t.access.read({ kind: "lane", laneId: id })!.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
    expect(rows(a)).toEqual(["Fix A"]);
    expect(rows(b)).toEqual(["Fix B"]);
  });

  it("is nothing for an id that is not a lane: unknown, a draft that has not started, a lane that was closed", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const draft = t.sessions.draft("claude" as never);
    for (const id of ["nope", "", draft]) expect(t.access.read({ kind: "lane", laneId: id }), id).toBeNull();
    t.sessions.close(a);
    expect(t.access.read({ kind: "lane", laneId: a })).toBeNull();
  });

  it("names the runtime and the shop it is read under, and the deliberate sign-outs so far", async () => {
    const t = await setup();
    expect(JSON.parse(t.access.scope())).toEqual(["mock", t.store.getState().shops.current, draftGen()]);
  });

  // Item 377: a sign-out the person chose clears the window's unsent words with every other draft. The scope moves the moment the cleanup
  // starts, so the window's draft, send and asks are refused as out of scope from then on (laneOwner.ts) and the watch gives the lane back,
  // closing the window (display.ts), before the shop reads none.
  it("moves with a deliberate sign-out, and with nothing else that leaves the shop as it is", async () => {
    const t = await setup();
    const before = t.access.scope();
    expect(t.access.scope()).toBe(before);
    raiseDraftGen();
    expect(t.access.scope()).not.toBe(before);
    expect(JSON.parse(t.access.scope())).toEqual(["mock", t.store.getState().shops.current, draftGen()]);
  });
});

describe("acting on a lane by its id", () => {
  it("sends through the lane's own send to that lane's agent alone, even with another chat in view", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const b = await t.start("Fix B");
    t.store.actions.openSession(b);
    const before = t.inputs.length;
    expect(await t.access.send({ kind: "lane", laneId: a }, "to A only")).toBe(true);
    const fresh = t.inputs.slice(before);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].input).toMatchObject({ kind: "send", text: "to A only" });
    // chat 1 is the first lane's agent, chat 2 the second's
    expect(fresh[0].chat).toBe(1);
    expect(t.sent(2).some((i) => i.kind === "send" && i.text === "to A only")).toBe(false);
    // and the words show in A's rows as they do after the composer's send
    expect(t.access.read({ kind: "lane", laneId: a })!.items.some((i) => i.kind === "user" && i.text === "to A only")).toBe(true);
  });

  it("sends nothing for a lane that is not there, or for words that are blank, and says so", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const before = t.inputs.length;
    expect(await t.access.send({ kind: "lane", laneId: "nope" }, "hello")).toBe(false);
    expect(await t.access.send({ kind: "lane", laneId: a }, "   ")).toBe(false);
    expect(t.inputs.length).toBe(before);
  });

  it("writes the draft of the lane's chat and no other, and refuses a lane that is not there", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const b = await t.start("Fix B");
    t.store.actions.openSession(b);
    t.access.draft({ kind: "lane", laneId: a }, "half a thought");
    expect(getDraft(t.sessions.chatKey(a)!)).toBe("half a thought");
    expect(getDraft(t.sessions.chatKey(b)!)).toBe("");
    expect(t.access.read({ kind: "lane", laneId: a })!.draft).toBe("half a thought");
    expect(() => t.access.draft({ kind: "lane", laneId: "nope" }, "x")).toThrow("lane_unavailable");
    expect(getDraft("nope")).toBe("");
  });

  it("stops the lane's own agent through its chat route, and attempts nothing for a lane that is not there", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const b = await t.start("Fix B");
    t.store.actions.openSession(b);
    const before = t.inputs.length;
    expect(await t.access.interrupt({ kind: "lane", laneId: a })).toBe(true);
    const fresh = t.inputs.slice(before);
    expect(fresh).toEqual([{ chat: 1, input: { kind: "interrupt" } }]);
    expect(await t.access.interrupt({ kind: "lane", laneId: "nope" })).toBe(false);
    expect(t.inputs.length).toBe(before + 1);
  });

  it("publishes the core's number of the running turn and stops that turn alone, through the core's turn-bound stop (item 221f)", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const lane = { kind: "lane" as const, laneId: a };
    t.sinks.get(a)!({ event: "turn.start", turn: 5 } as ChatEvent);
    t.running.turn = 5;
    expect(t.access.read(lane)!.turn).toBe(5);
    const before = t.inputs.length;
    expect(await t.access.interrupt(lane, 5)).toBe(true);
    // turn 5 ended and turn 6 began before the Stop for 5 arrived: the core stops nothing
    t.running.turn = 6;
    expect(await t.access.interrupt(lane, 5)).toBe(false);
    expect(t.stops).toEqual([
      { chat: 1, turn: 5 },
      { chat: 1, turn: 5 },
    ]);
    // a Stop that names no turn, while a numbered one runs, began before it and is not that turn's: nothing is asked
    expect(await t.access.interrupt(lane)).toBe(false);
    expect(t.inputs.length).toBe(before);
    expect(t.stops.length).toBe(2);
    // once the turn ends, the view names none
    t.sinks.get(a)!({ event: "turn.end", turn: 5 } as ChatEvent);
    expect(t.access.read(lane)!.turn).toBeUndefined();
    // a number the core could not have given is no number, so it never makes the whole view one the window refuses
    for (const turn of [0, -1, 1.5, "7"]) {
      t.sinks.get(a)!({ event: "turn.start", turn } as unknown as ChatEvent);
      expect(t.access.read(lane)!.turn, JSON.stringify(turn)).toBeUndefined();
      t.sinks.get(a)!({ event: "turn.end" } as ChatEvent);
    }
  });
});

describe("hearing that a lane changed", () => {
  it("wakes for a change of the store, of the sessions and of a draft, and for none after it let go", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const wake = vi.fn();
    const off = t.access.subscribe(wake);
    t.store.actions.openSession(a);
    const afterStore = wake.mock.calls.length;
    expect(afterStore).toBeGreaterThan(0);
    t.sessions.rename(a, "A new name");
    const afterSessions = wake.mock.calls.length;
    expect(afterSessions).toBeGreaterThan(afterStore);
    t.access.draft({ kind: "lane", laneId: a }, "typing");
    expect(wake.mock.calls.length).toBeGreaterThan(afterSessions);
    off();
    const settled = wake.mock.calls.length;
    t.access.draft({ kind: "lane", laneId: a }, "typing more");
    t.store.actions.openSession(a);
    await t.sessions.send(a, "after");
    expect(wake.mock.calls.length).toBe(settled);
  });
});

describe("a second window over the real lane", () => {
  it("shows the lane's words, and a send from it reaches that lane's agent exactly once", async () => {
    vi.useFakeTimers();
    const t = await setup();
    const a = await t.start("Fix A");
    const b = await t.start("Fix B");
    t.store.actions.openSession(b);
    const shell = new FakeShell(assignedTo(lane(a)));
    const binding = await bindLaneOwner(shell.assigned, shell.bridgeFor("main"), t.access);
    await vi.advanceTimersByTimeAsync(0);
    const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
    await client.connect();
    await vi.advanceTimersByTimeAsync(0);
    const snap = client.getSnapshot().snapshot!;
    expect(snap.view.kind === "lane" && snap.view.items.map((i) => (i.kind === "text" ? i.text : ""))).toEqual(["Fix A"]);
    expect(JSON.stringify(snap)).not.toContain("Fix B");
    const before = t.inputs.length;
    const intent = { kind: "intent", operationId: 1, startDeadline: Date.now() + 5000, seen: snap.identity, action: { kind: "send", text: "from the second window" } } as Intent;
    expect((await client.send(intent)).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    const fresh = t.inputs.slice(before);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ chat: 1, input: { kind: "send", text: "from the second window" } });
    expect(shell.receiptOf(1)).toMatchObject({ state: "accepted", reason: "completed" });
    // the lane's new row reaches the view
    const now = client.getSnapshot().snapshot!;
    expect(now.view.kind === "lane" && now.view.items.map((i) => (i.kind === "text" ? i.text : "")).includes("from the second window")).toBe(true);
    binding.stop();
    client.stop();
  });
});

describe("answering a lane's ask from its window", () => {
  // a change inside the project's own folder: at the lowest level Kit's dial leaves it to the person
  const ask = { event: "approval.request", request_id: "r1", title: `Allow Edit to change ${DEV}/src/a.ts?`, command: "", choices: ["deny", "once"], tool: { kind: "edit", name: "Edit", paths: [`${DEV}/src/a.ts`], cwd: DEV } } as never;
  const approves = (t: Awaited<ReturnType<typeof setup>>) => t.inputs.filter((i) => i.input.kind === "approve");

  async function windowOf(t: Awaited<ReturnType<typeof setup>>, id: string) {
    const shell = new FakeShell(assignedTo(lane(id)));
    const binding = await bindLaneOwner(shell.assigned, shell.bridgeFor("main"), t.access);
    await vi.advanceTimersByTimeAsync(0);
    const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
    await client.connect();
    await vi.advanceTimersByTimeAsync(0);
    const row = () => {
      const v = client.getSnapshot().snapshot!.view;
      return (v.kind === "lane" ? v.items.find((i): i is Extract<ViewItem, { kind: "ask" }> => i.kind === "ask") : undefined)!;
    };
    let op = 0;
    const answer = async (choiceId: string, over: Partial<ReturnType<typeof row>> = {}, text = "") => {
      const r = { ...row(), ...over };
      const ref = { itemId: r.itemId, requestId: r.requestId, renderReceipt: r.renderReceipt, presentationVersion: r.presentationVersion, choiceId };
      // a question carries the words of its text option (item 265)
      const action = r.askKind === "clarification" ? { kind: "clarification-response", ...ref, text } : { kind: "approval-response", ...ref };
      const intent = { kind: "intent", operationId: ++op, startDeadline: Date.now() + 5000, seen: client.getSnapshot().snapshot!.identity, action } as Intent;
      expect((await client.send(intent)).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(3000);
      return shell.receiptOf(intent.operationId);
    };
    return { shell, binding, client, row, answer };
  }

  it("is the card's own answer to the lane's agent, once, and the card in main then has no buttons to press", async () => {
    vi.useFakeTimers();
    const t = await setup();
    const a = await t.start("Fix A");
    [...t.sinks.values()][0](ask);
    const key = t.sessions.chatKey(a)!;
    const w = await windowOf(t, a);
    expect(w.row()).toMatchObject({ requestId: "r1", state: "open", title: tr("card.plain.change", { file: `${DEV}/src/a.ts` }), options: [{ id: "deny" }, { id: "once" }] });
    expect(askDisplay(key)).toBe("elsewhere");
    // main's card, Home and a notification may not settle it while the window holds it
    const item = t.store.getState().chats[key].items.find((i): i is ApprovalItem => i.kind === "approval")!;
    for (const from of ["card", "home", "notification"] as const) expect(await settleApproval(t.store, key, item, "once", undefined, { from }), from).toBe("Answer this in the other window");
    expect(approves(t)).toEqual([]);
    expect(await w.answer("once")).toMatchObject({ state: "accepted", reason: "completed" });
    expect(approves(t)).toHaveLength(1);
    expect(approves(t)[0]).toMatchObject({ chat: 1, input: { kind: "approve", request_id: "r1", choice: "once" } });
    expect((t.store.getState().chats[key].items.find((i) => i.kind === "approval") as ApprovalItem).resolved).toBe("once");
    expect(w.row()).toMatchObject({ state: "settled", options: [{ id: "once" }] });
    w.binding.stop();
    expect(askDisplay(key)).toBe("main");
  });

  it("lets one request through when the phone and the window answer the same ask, whoever is first", async () => {
    vi.useFakeTimers();
    const t = await setup();
    const a = await t.start("Fix A");
    [...t.sinks.values()][0](ask);
    const key = t.sessions.chatKey(a)!;
    const w = await windowOf(t, a);
    const item = t.store.getState().chats[key].items.find((i): i is ApprovalItem => i.kind === "approval")!;
    // the phone's answer is on its way when the window's arrives
    const phone = settleApproval(t.store, key, item, "deny", "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F", { from: "phone" });
    const receipt = await w.answer("once");
    expect(await phone).toBeNull();
    expect(approves(t)).toHaveLength(1);
    expect(approves(t)[0].input).toMatchObject({ choice: "deny" });
    expect(receipt?.state).toBe("refused");
    const settled = t.store.getState().chats[key].items.find((i) => i.kind === "approval") as ApprovalItem;
    expect(settled).toMatchObject({ resolved: "deny", decidedBy: "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F" });
    w.binding.stop();
  });

  it("answers Always allow in this project as the card does: Allow once to the agent, then the rule Kit offered is kept (item 265)", async () => {
    vi.useFakeTimers();
    resetKitProjects();
    const t = await setup();
    const a = await t.start("Add a package");
    [...t.sinks.values()][0]({ event: "approval.request", request_id: "r2", title: "Run this command?", command: "pnpm add qrcode", cwd: DEV, choices: ["deny", "once", "session"] } as never);
    const w = await windowOf(t, a);
    // the window offers what the card offers for a coding session's ask, in its words: Not now, Approve, Always allow in this project
    expect(w.row().options).toEqual([
      { id: "deny", label: "Not now" },
      { id: "once", label: "Approve" },
      { id: "always", label: expect.stringContaining("Always allow") },
    ]);
    expect(await w.answer("always")).toMatchObject({ state: "accepted", reason: "completed" });
    expect(approves(t)).toHaveLength(1);
    expect(approves(t)[0].input).toMatchObject({ request_id: "r2", choice: "once" });
    expect(projectOf(kitProjects(), DEV).rules).toEqual([expect.objectContaining({ words: ["pnpm", "add"] })]);
    w.binding.stop();
    resetKitProjects();
  });

  it("keeps no rule when Kit stopped offering it while the runtime was being awaited (CodeRabbit on #551)", async () => {
    vi.useFakeTimers();
    resetKitProjects();
    // the dial moves to where Kit does this alone, so the card no longer offers Always allow for it
    const t = await setup(() => updateKitProjects((p) => setLevel(p, DEV, "everything_in_project")));
    const a = await t.start("Add a package");
    [...t.sinks.values()][0]({ event: "approval.request", request_id: "r2", title: "Run this command?", command: "pnpm add qrcode", cwd: DEV, choices: ["deny", "once", "session"] } as never);
    const w = await windowOf(t, a);
    expect(await w.answer("always")).toMatchObject({ state: "accepted", reason: "completed" });
    expect(approves(t)).toHaveLength(1);
    expect(projectOf(kitProjects(), DEV).rules).toEqual([]);
    w.binding.stop();
    resetKitProjects();
  });

  it("answers the lane agent's question from the window through the store, once, and the card in main then has nothing to send (item 265)", async () => {
    vi.useFakeTimers();
    const t = await setup();
    const a = await t.start("Fix A");
    [...t.sinks.values()][0]({ event: "clarify.request", request_id: "q1", question: "Which file?", choices: ["src/a.ts", "src/b.ts"] } as never);
    const key = t.sessions.chatKey(a)!;
    const w = await windowOf(t, a);
    expect(w.row()).toMatchObject({ askKind: "clarification", title: "Which file?", options: [{ id: "c0" }, { id: "c1" }, { id: "other" }] });
    expect(await w.answer("c1")).toMatchObject({ state: "accepted", reason: "completed" });
    const said = t.inputs.filter((i) => i.input.kind !== "send");
    expect(said).toHaveLength(1);
    expect(JSON.stringify(said[0].input)).toContain("src/b.ts");
    const item = t.store.getState().chats[key].items.find((i): i is ClarifyItem => i.kind === "clarify")!;
    expect(item.answer).toBe("src/b.ts");
    expect(await settleQuestion(t.store, key, item, "src/a.ts", { from: "phone" })).toBe("Answered: src/b.ts");
    expect(t.inputs.filter((i) => i.input.kind !== "send")).toHaveLength(1);
    w.binding.stop();
  });


  it("sends nothing when the lane's ask was settled in main before the window's answer was read", async () => {
    vi.useFakeTimers();
    const t = await setup();
    const a = await t.start("Fix A");
    [...t.sinks.values()][0](ask);
    const key = t.sessions.chatKey(a)!;
    const w = await windowOf(t, a);
    // settled by the app's own code (Kit's dial) while the window still shows it open
    const item = t.store.getState().chats[key].items.find((i): i is ApprovalItem => i.kind === "approval")!;
    expect(await settleApproval(t.store, key, item, "deny")).toBeNull();
    const receipt = await w.answer("once");
    expect(receipt?.state).toBe("refused");
    expect(approves(t)).toHaveLength(1);
    expect(approves(t)[0].input).toMatchObject({ choice: "deny" });
    w.binding.stop();
  });
});

describe("the window's send uses the draft up, and the display's Return is lent only by the display (item 163g)", () => {
  it("clears the draft when it is the very text just sent, so a draft cannot come back to main as a message that already went", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const key = t.sessions.chatKey(a)!;
    setDraft(key, "going out");
    expect(await t.access.send({ kind: "lane", laneId: a }, "going out")).toBe(true);
    expect(getDraft(key)).toBe("");
  });

  it("keeps a draft that is not the text just sent, which is the person's newer words, and one that was not sent at all", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const key = t.sessions.chatKey(a)!;
    setDraft(key, "newer words");
    expect(await t.access.send({ kind: "lane", laneId: a }, "older words")).toBe(true);
    expect(getDraft(key)).toBe("newer words");
    // blank words send nothing, and the draft is as it was
    expect(await t.access.send({ kind: "lane", laneId: a }, "   ")).toBe(false);
    expect(getDraft(key)).toBe("newer words");
  });

  it("clears no other lane's draft", async () => {
    const t = await setup();
    const a = await t.start("Fix A");
    const b = await t.start("Fix B");
    setDraft(t.sessions.chatKey(b)!, "same words");
    setDraft(t.sessions.chatKey(a)!, "same words");
    await t.access.send({ kind: "lane", laneId: a }, "same words");
    expect(getDraft(t.sessions.chatKey(a)!)).toBe("");
    expect(getDraft(t.sessions.chatKey(b)!)).toBe("same words");
  });

  it("holds a draft to the length main's own box keeps, which the window's box allows too", () => {
    expect(MAX_DRAFT).toBe(20_000);
  });

  it("has no way to be given back unless the display lends one, and then asks it, and nothing else, for the lane", async () => {
    const t = await setup();
    expect(t.access.requestReturn).toBeUndefined();
    const asked: string[] = [];
    const lent = ownerLaneAccess(t.store, t.sessions, { requestReturn: () => void asked.push("return") });
    lent.requestReturn!({ kind: "lane", laneId: "any" });
    expect(asked).toEqual(["return"]);
    expect(t.inputs).toEqual([]);
  });
});

describe("the pane beside a lane, by the lane's id (item 163h)", () => {
  // Two lanes with folders of their own and a chat each. The chat in view is B's, which is what the main window's pane would read; the port is
  // made for A, and every read and write it makes must be of A.
  function twoLanes() {
    const chats: Record<string, unknown> = { "agent:A": { items: [], turn: null }, "agent:B": { items: [], turn: { id: "t" } } };
    const sessions = {
      chatKey: (id: string | null) => ({ A: "agent:A", B: "agent:B", T: "term:T", D: "agent:D" })[id ?? ""] ?? null,
      getState: () => ({ list: [{ id: "A", lane: { dir: "/w/lane-a" } }, { id: "B", lane: { dir: "/w/lane-b" } }, { id: "T" }, { id: "D", lane: undefined }] }),
      subscribe: () => () => {},
    } as unknown as SessionsStore;
    const store = { getState: () => ({ chats, ui: { session: "B" } }), subscribe: () => () => {} } as unknown as Store;
    const calls = { diff: [] as string[], list: [] as string[], read: [] as string[][] };
    const host = {
      laneDiff: async (dir: string) => (calls.diff.push(dir), { files: [], moreFiles: 0 }),
      laneFiles: async (dir: string) => (calls.list.push(dir), { paths: ["a.ts"], cut: false }),
      laneFile: async (dir: string, path: string) => (calls.read.push([dir, path]), { path, kind: "text", content: "x", cut: false, hash: "a".repeat(64) }),
      laneFileSave: async () => ({ status: "saved", hash: "b".repeat(64) }),
    } as unknown as SessionHost;
    return { sessions, store, calls, host, port: (id: string) => ownerPanePort(store, sessions, id, () => host) };
  }
  beforeEach(() => forgetBuffers());
  afterEach(() => forgetPane());

  it("is the named lane's folder, chip and chat events, whichever chat is in view", () => {
    const t = twoLanes();
    setPaneView("agent:A", "files");
    setPaneView("agent:B", "tests");
    expect(t.port("A").folder()).toBe("/w/lane-a");
    expect(t.port("B").folder()).toBe("/w/lane-b");
    expect(t.port("A").chip()).toBe("files");
    expect(t.port("B").chip()).toBe("tests");
    // A's chat is idle and B's has a turn running, and each says so for itself
    expect(t.port("A").events().mark).toBe("idle");
    expect(t.port("B").events().mark).toBe("run");
  });

  it("reads the named lane's folder, its list and its files, and no other lane's", async () => {
    const t = twoLanes();
    const a = t.port("A");
    await a.readFolder();
    await a.loadFiles();
    await a.showFile("a.ts");
    expect(t.calls.diff).toEqual(["/w/lane-a"]);
    expect(t.calls.list).toEqual(["/w/lane-a"]);
    expect(t.calls.read).toEqual([["/w/lane-a", "a.ts"]]);
    expect(filesState("/w/lane-a").files?.paths).toEqual(["a.ts"]);
    expect(filesState("/w/lane-a").file?.path).toBe("a.ts");
    expect(filesState("/w/lane-b").files).toBeNull();
    expect(filesState("/w/lane-b").file).toBeNull();
  });

  it("keeps an edit buffer under the lane's own folder, so the same path in another lane is another buffer", async () => {
    const t = twoLanes();
    await t.port("A").loadFiles();
    await t.port("A").showFile("a.ts");
    const buffer = t.port("A").buffer(filesState("/w/lane-a").file!);
    expect(heldBuffer("/w/lane-a", "a.ts")).toBe(buffer);
    expect(heldBuffer("/w/lane-b", "a.ts")).toBeUndefined();
    expect(t.port("A").canSave()).toBe(true);
  });

  // item 163o: the chip of the lane is where main lands when the lane comes back, and the window's file was open under another one
  it("sets the lane's chip to Files when the window opens a file, as picking one in the main window's pane does, and no other lane's chip moves", async () => {
    const t = twoLanes();
    setPaneView("agent:A", "diff");
    setPaneView("agent:B", "tests");
    await t.port("A").loadFiles();
    expect(paneView("agent:A")).toBe("diff");
    await t.port("A").showFile("a.ts");
    expect(paneView("agent:A")).toBe("files");
    expect(t.port("A").chip()).toBe("files");
    expect(paneView("agent:B")).toBe("tests");
    // a lane that is no chat has no chip to move, and its file is not read
    const before = JSON.stringify(t.calls.read);
    await t.port("T").showFile("a.ts");
    expect(JSON.stringify(t.calls.read)).toBe(before);
    expect(paneView("term:T")).toBe("diff");
  });

  // Item 163p, the lead's review of 163o: setting the chip also showed main's pane when the person had hidden it, so a file opened in the window
  // opened a pane in main while the lane was away. The chip is set when the file is opened and the pane is shown when the lane comes back.
  it("leaves main's pane hidden while the window has the lane, and shows it on Files when the lane comes back", async () => {
    const t = twoLanes();
    // one port for the pane's whole life, as the lane's binding has it
    const port = t.port("A");
    const pane = createPaneOwner(port);
    setPaneView("agent:A", "diff");
    togglePane();
    expect(paneState().hidden).toBe(true);
    await port.loadFiles();
    await port.showFile("a.ts");
    // the lane's chip is where it lands, and nothing was opened in main for a window's pick
    expect(paneView("agent:A")).toBe("files");
    expect(paneState().hidden).toBe(true);
    // the lane comes back: the pane's owner ends, and main's pane shows the file the window had open
    pane.stop();
    expect(paneState().hidden).toBe(false);
    expect(paneView("agent:A")).toBe("files");
  });

  it("opens nothing in main when the lane comes back and the window opened no file, and shows no other lane's chip", async () => {
    const t = twoLanes();
    const pane = createPaneOwner(t.port("A"));
    setPaneView("agent:A", "diff");
    setPaneView("agent:B", "tests");
    togglePane();
    pane.stop();
    expect(paneState().hidden).toBe(true);
    expect(paneView("agent:A")).toBe("diff");
    expect(paneView("agent:B")).toBe("tests");
  });

  it("shows the pane for a file opened in the window once, and not again for a return that follows a pane the person hid since", async () => {
    const t = twoLanes();
    const port = t.port("A");
    const first = createPaneOwner(port);
    togglePane();
    expect(paneState().hidden).toBe(true);
    await port.loadFiles();
    await port.showFile("a.ts");
    first.stop();
    expect(paneState().hidden).toBe(false);
    togglePane();
    // the same pane ending again (a second stop) does not open what the person hid since
    first.stop();
    expect(paneState().hidden).toBe(true);
  });

  /** A pane over lane A, with its list read and `a.ts` open, as the window opens it. */
  async function opened() {
    const t = twoLanes();
    const pane = createPaneOwner(t.port("A"));
    expect(await pane.run({ kind: "pane-read", pane: "files", resourceId: "files", offset: 0 })).toEqual({ kind: "done" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const list = pane.side();
    if (list?.kind !== "pane") throw new Error("a list was expected");
    await pane.run({ kind: "pane-read", pane: "files", resourceId: list.entries.find((e) => e.label === "a.ts")!.id, offset: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const file = pane.side();
    if (file?.kind !== "file") throw new Error("a file was expected");
    return { t, pane, file, list };
  }

  it("lets a buffer go when the pane ends, unless it is being edited, which stays in main with its words (item 163o)", async () => {
    const clean = await opened();
    expect(heldBuffer("/w/lane-a", "a.ts")).toBeDefined();
    clean.pane.stop();
    expect(heldBuffer("/w/lane-a", "a.ts")).toBeUndefined();
    forgetBuffers();
    // one the person was editing is kept, with what is unsaved in it
    const edited = await opened();
    const edit = await edited.pane.run({ kind: "file-edit", bufferId: edited.file.bufferId, bufferVersion: edited.file.bufferVersion, offset: 0, totalBytes: 5, text: "mine!" });
    expect(edit).toEqual({ kind: "done" });
    edited.pane.stop();
    expect(heldBuffer("/w/lane-a", "a.ts")!.get()).toMatchObject({ text: "mine!", editing: true });
    forgetBuffers();
    // one that is open and has nothing changed (a saved edit, or one typed back to what it was) is closed, and then let go
    const same = await opened();
    await same.pane.run({ kind: "file-edit", bufferId: same.file.bufferId, bufferVersion: same.file.bufferVersion, offset: 0, totalBytes: 1, text: "x" });
    expect(heldBuffer("/w/lane-a", "a.ts")!.get()).toMatchObject({ text: "x", baseline: "x", editing: true });
    same.pane.stop();
    expect(heldBuffer("/w/lane-a", "a.ts")).toBeUndefined();
  });

  it("refuses the id of a list main has since replaced as an older view, which is read again, and any other id it never issued as unavailable (item 163o)", async () => {
    const { pane, list } = await opened();
    const read = (resourceId: string) => pane.run({ kind: "pane-read", pane: "files", resourceId, offset: 0 });
    expect(await read("files:00000000")).toEqual({ kind: "refused", reason: "stale_sequence" });
    expect(await read("files:abcdef01")).toEqual({ kind: "refused", reason: "stale_sequence" });
    // an entry of an older list was always that, and the current list's own id and the bare name are read
    expect(await read("e:00000000.0")).toEqual({ kind: "refused", reason: "stale_sequence" });
    expect(await read("files")).toEqual({ kind: "done" });
    expect(await read(`files:${list.resourceId.slice(6)}`)).toEqual({ kind: "done" });
    // an id that is no list's, a path, and a text pane's id on the file pane are not stale: nothing like them was ever issued
    for (const id of ["nope", "../../etc/passwd", "diff:00000000", "files:XYZ", "files:0000000"]) expect(await read(id), id).toEqual({ kind: "refused", reason: "not_available" });
  });

  it("is nothing for a session that is not a lane that runs as a chat, or one that is gone, and a lane with no folder of its own has none", () => {
    const t = twoLanes();
    expect(t.port("T").folder()).toBeUndefined();
    expect(t.port("nope").folder()).toBeUndefined();
    expect(t.port("").folder()).toBeUndefined();
    // a lane in the developer's own folder: a chat, and no folder to read, edit or preview
    expect(t.port("D").folder()).toBeNull();
    expect(() => t.port("D").buffer({ path: "a.ts", kind: "text", content: "x", cut: false, hash: "a".repeat(64) })).toThrow("lane_unavailable");
  });

  it("makes a pane for a lane and for nothing else, and the pane ends cleanly", async () => {
    const t = twoLanes();
    const access = ownerLaneAccess(t.store, t.sessions);
    for (const id of ["T", "nope", ""]) expect(access.pane!({ kind: "lane", laneId: id }), id).toBeNull();
    const pane = access.pane!({ kind: "lane", laneId: "A" });
    expect(pane).not.toBeNull();
    expect(pane!.side()).toBeDefined();
    pane!.stop();
    expect(pane!.side()).toBeUndefined();
  });
});
