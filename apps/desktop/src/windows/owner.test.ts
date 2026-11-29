// What main lends a second window of one lane (item 163d), over the real store and sessions store with a fake shell: the lane is
// always the one named, never the chat in view, and every action goes through the path the main window's own composer uses.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, getDraft } from "../app/drafts";
import { resetLanes } from "../code/laneStore";
import type { ChatEvent, ChatInput, SessionHost } from "../sessions/host";
import { createSessions } from "../sessions/sessions";
import { createStore, type BridgeLike } from "../state/store";
import { ownerLaneAccess } from "./owner";
import { bindLaneOwner } from "./laneOwner";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient } from "./viewClient";
import type { Intent } from "./protocol";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const DEV = "/w/baanmali-preorder";

async function setup() {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  // each chat the shell started, by the id it answered with, and everything the page told it
  const inputs: { chat: number; input: ChatInput }[] = [];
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
    chatInput: async (chat: number, input: ChatInput) => void inputs.push({ chat, input }),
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
  return { store, sessions, start, inputs, sent, access: ownerLaneAccess(store, sessions) };
}

beforeEach(() => {
  resetLanes();
  clearDrafts();
});
afterEach(() => {
  vi.useRealTimers();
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
    await t.sessions.close(a);
    expect(t.access.read({ kind: "lane", laneId: a })).toBeNull();
  });

  it("names the runtime and the shop it is read under", async () => {
    const t = await setup();
    expect(JSON.parse(t.access.scope())).toEqual(["mock", t.store.getState().shops.current]);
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
