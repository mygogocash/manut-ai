// Words a person typed for Manut that may be a request for the team (item 383c3c), as the store sends them: which sends say so to the runtime
// (`may_give`), and on which runtime. And what follows when a member has the work: the messages held behind it go, the chat takes its place in
// the list, and an update of this computer waits for no turn that never comes. The line itself is chatGiven.test.ts's.
import { describe, expect, it, vi } from "vitest";
import type { BridgeEvent, OpMap, SentGiven } from "../lib/protocol";
import type { BridgeStatus } from "../lib/bridge";
import { pendingMachineInputs } from "../remote/updateGate";
import { NO_CAPABILITIES } from "../runtime/adapter";
import { createStore, type BridgeLike, type OutFile, type Store } from "./store";

const T0 = 1_800_000_000_000;
const ASK = "Write to Khun Nok about the delay";
type Send = OpMap["chat.send"];

const given = (n: number): SentGiven => ({
  line: { id: `cht-1/m${n}`, role: "assistant", text: "", ts: T0 / 1000 + n, job: { id: `worker-task-${n}`, draft: false }, given: { kind: "reply", member: "nam" } },
});

/** A runtime with one member, Manut, whose answers to a message a test gives. `chatJobs` undefined is one that says nothing of what it can do. */
function fake(chatJobs?: boolean) {
  let anyH: ((ev: BridgeEvent) => void) | null = null;
  let statusH: ((s: BridgeStatus) => void) | null = null;
  const sends: Send["params"][] = [];
  const answers: Send["result"][] = [];
  let made = 0;
  const bridge: BridgeLike = {
    ...(chatJobs === undefined ? {} : { capabilities: { ...NO_CAPABILITIES, chatJobs } }),
    connect: async () => statusH?.("open"),
    onAny: (h) => ((anyH = h), () => {}),
    onStatus: (h) => ((statusH = h), () => {}),
    request: (async (op: string, params: Record<string, unknown> = {}) => {
      if (op === "hello") return { bridge: "mock", version: "0", hermes: { home: "/w" } };
      if (op === "bots.list") return { bots: [{ name: "buddy", display_name: "Manut", is_default: true, model: "", provider: "", description: "", status: "online", running: false }] };
      if (op === "chat.open") return { session_id: "main", messages: [], running: false, model: "", provider: "", reasoning: "" };
      if (op === "thread.list") return { threads: [{ thread: "cht-1", title: "Prices", cwd: "", started_at: T0 / 1000, running: false, needs: false, message_count: 2, last: T0 / 1000 - 60 }] };
      if (op === "thread.open") return { thread: "cht-1", session_id: "cht-1", title: "Prices", cwd: "", messages: [], running: false, model: "", provider: "", reasoning: "" };
      if (op === "thread.create") return { thread: `new-${(made += 1)}`, title: "", cwd: "", started_at: T0 / 1000, running: false, needs: false, message_count: 0, model: "", provider: "", reasoning: "" };
      if (op === "chat.attach") return { name: "notes.txt", id: "file-1" };
      if (op === "elsewhere.list") return { sessions: [] };
      if (op === "routines.list") return { routines: [] };
      if (op === "chat.send") {
        sends.push(params as Send["params"]);
        return answers.shift() ?? { input_id: "i" };
      }
      return {};
    }) as BridgeLike["request"],
  };
  const start = async () => {
    const store = createStore(bridge, { now: () => T0, firstRoster: "all", watchSeen: { get: () => null, set: () => {} }, followUp: () => "queue" });
    await store.actions.init();
    await store.actions.openThread("buddy", "cht-1");
    await store.actions.selectBot("buddy");
    return store;
  };
  return { sends, answers, start, event: (ev: BridgeEvent) => anyH!(ev) };
}
const file = (): OutFile => ({ name: "notes.txt", size: 3, kind: "file", attach: "file", read: async () => "YWJj" }) as unknown as OutFile;
/** The rows of a chat, without the line that says what an answer took. */
const rows = (s: Store, key = "buddy") => s.getState().chats[key].items.flatMap((i) => (i.kind === "activity" ? [] : [i.id]));

/** Every action a box sends words by, with the mark that a person typed them there. */
const BOXES: [string, (s: Store, mayGive?: boolean) => Promise<unknown>][] = [
  ["the open chat", (s, m) => s.actions.send(ASK, undefined, m)],
  ["a chat of its own", (s, m) => s.actions.threadSend("buddy", "cht-1", ASK, undefined, m)],
  ["Home, which opens the chat", (s, m) => s.actions.sendTo("buddy", ASK, undefined, undefined, m)],
  ["Home, which stays", (s, m) => s.actions.sendAway("buddy", ASK, undefined, undefined, m)],
  ["a new chat's first words", (s, m) => s.actions.newThreadWith("buddy", ASK, false, m === undefined ? undefined : { mayGive: m })],
];

describe("which words may be given to the team", () => {
  it.each(BOXES)("those a person typed in %s, on a runtime where Manut can, and no others", async (_where, send) => {
    const can = fake(true);
    const store = await can.start();
    await send(store, true);
    await send(store);
    await send(store, false);
    expect(can.sends.map((p) => [p.text, p.may_give, "may_give" in p])).toEqual([[ASK, true, true], [ASK, undefined, false], [ASK, undefined, false]]);
    for (const chatJobs of [false, undefined]) {
      const cannot = fake(chatJobs);
      await send(await cannot.start(), true);
      expect(cannot.sends.map((p) => [p.text, "may_give" in p]), `${chatJobs}`).toEqual([[ASK, false]]);
    }
  });

  it("never with a file, whose words are about the file", async () => {
    const can = fake(true);
    const store = await can.start();
    await store.actions.sendTo("buddy", ASK, [file()], undefined, true);
    await store.actions.sendAway("buddy", ASK, [file()], undefined, true);
    await store.actions.newThreadWith("buddy", ASK, false, { files: [file()], mayGive: true });
    expect(can.sends).toHaveLength(3);
    expect(can.sends.filter((p) => "may_give" in p)).toEqual([]);
  });

  it("also when they had to wait for an answer that was running, however they were typed", async () => {
    const can = fake(true);
    const store = await can.start();
    for (const [bot, session, send] of [["buddy", undefined, () => store.actions.send(ASK, undefined, true)], ["buddy", "cht-1", () => store.actions.threadSend("buddy", "cht-1", ASK, undefined, true)]] as const) {
      const at = { bot, ...(session ? { session } : {}) };
      can.sends.length = 0;
      can.event({ event: "turn.start", ...at });
      await send();
      expect(can.sends).toEqual([]);
      can.event({ event: "turn.end", ...at, outcome: "done" });
      await vi.waitFor(() => expect(can.sends).toEqual([{ ...at, text: ASK, queued: true, may_give: true }]));
    }
  });

  it("and none that waited without the mark", async () => {
    const can = fake(true);
    const store = await can.start();
    can.event({ event: "turn.start", bot: "buddy" });
    await store.actions.send(ASK);
    can.event({ event: "turn.end", bot: "buddy", outcome: "done" });
    await vi.waitFor(() => expect(can.sends).toEqual([{ bot: "buddy", text: ASK, queued: true }]));
  });
});

describe("once a member has the work", () => {
  it("the line is under the message in the chat it was sent in, and in no other", async () => {
    const can = fake(true);
    const store = await can.start();
    can.answers.push({ input_id: "i", given: { ...given(2), note: "My team shows the work." } }, { input_id: "i", given: given(4) });
    await store.actions.send(ASK, undefined, true);
    await store.actions.threadSend("buddy", "cht-1", ASK, undefined, true);
    expect(rows(store)).toEqual(["local-1", "cht-1/m2", "cht-1/m2-note"]);
    expect(rows(store, "fold:buddy:cht-1")).toEqual(["local-2", "cht-1/m4"]);
  });

  it("what waits behind it goes at once, each under its own line, since no turn is to come", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const can = fake(true);
      const store = await can.start();
      can.event({ event: "turn.start", bot: "buddy" });
      await store.actions.send("One", undefined, true);
      await store.actions.send("Two", undefined, true);
      can.answers.push({ input_id: "i", given: given(2) }, { input_id: "i", given: given(4) });
      can.event({ event: "turn.end", bot: "buddy", outcome: "done" });
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      expect(can.sends.map((p) => p.text)).toEqual(["One", "Two"]);
      expect(rows(store)).toEqual(["local-1", "cht-1/m2", "local-2", "cht-1/m4"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a chat of its own takes its place in the list, as after an answer, and the main chat's list is left alone", async () => {
    const can = fake(true);
    const store = await can.start();
    const last = () => store.getState().threads.buddy.find((r) => r.thread === "cht-1");
    const before = last();
    can.answers.push({ input_id: "i", given: given(2) }, { input_id: "i", given: given(4) });
    await store.actions.send(ASK, undefined, true);
    expect(last()).toEqual(before);
    await store.actions.threadSend("buddy", "cht-1", ASK, undefined, true);
    expect(last()).toEqual({ ...before, last: T0 / 1000 });
  });

  it("an update of this computer waits for it only while it is on its way", async () => {
    const can = fake(true);
    const store = await can.start();
    can.answers.push({ input_id: "i", given: given(2) });
    const sent = store.actions.send(ASK, undefined, true);
    expect(pendingMachineInputs(store.actions)).toEqual(["buddy"]);
    await sent;
    expect(pendingMachineInputs(store.actions)).toEqual([]);
    // a message that is answered in words is waited for until its turn begins, as ever
    await store.actions.send("Thank you");
    expect(pendingMachineInputs(store.actions)).toEqual(["buddy"]);
  });
});
