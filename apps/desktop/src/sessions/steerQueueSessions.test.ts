// steer queue sessions: a message sent while an agent chat's turn runs waits in manut with the ↵ menu. Which menu
// items an agent offers (pure), and the hold / Send now / Steer / Edit / Delete flow against a fake shell.
import { expect, test } from "vitest";
import { queueOff, STEERS, steersOf } from "./controls";
import { createSessions } from "./sessions";
import { createStore, type BridgeLike, type OutFile } from "../state/store";
import { learnPrompt, promptLog, reloadPromptLog } from "../chat/box/promptLog";
import type { ChatEvent, ChatInput, SessionHost } from "./host";
import { raiseDraftGen } from "../app/draftScope";

test("Steer is offered only to the agents with their own mid-turn input; the others say why", () => {
  expect([...STEERS]).toEqual(["claude", "codex", "pi", "omp", "omo"]);
  for (const a of ["dsh", "opencode", "gemini", "omh"]) expect(steersOf(a)).toBe(false);
  expect(queueOff("codex", "Codex", true, true)).toEqual({});
  expect(queueOff("dsh", "DSH", true, true)).toEqual({ steer: "DSH has no way to take a message mid-answer" });
  // handed to the agent: nothing can change it any more, each item says so
  const off = queueOff("claude", "Claude Code", false, true)!;
  expect(Object.keys(off).sort()).toEqual(["delete", "edit", "now", "steer"]);
  expect(off.edit).toBe("Already with Claude Code · it takes it next");
  // not waiting: no menu
  expect(queueOff("claude", "Claude Code", false, false)).toBeNull();
});

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };

/** `learn`: the store has the prompt history's tap in its way, as the app's own store has (state/store.ts, item 248). `more`: more of the
 *  shell, for a test that needs it. */
async function setup(agent = "codex", failSends: string[] = [], interruptEnds = true, learn = false, more: Record<string, unknown> = {}) {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  let sink: (e: ChatEvent) => void = () => {};
  const inputs: ChatInput[] = [];
  const host = {
    kind: "mock",
    reset: async () => {},
    agents: async () => [{ id: agent, label: agent, mode: "chat", path: `/bin/${agent}` }],
    home: async () => "/w",
    pickFolder: async () => null,
    chatStart: async (_a: string, _c: string, on: (e: ChatEvent) => void) => {
      sink = on;
      return 1;
    },
    chatInput: async (_id: number, i: ChatInput) => {
      inputs.push(i);
      if (i.kind === "send" && failSends.includes(i.text)) throw new Error("agent gone");
      if (i.kind === "send") sink({ event: "turn.start" });
      if (i.kind === "interrupt" && interruptEnds) sink({ event: "turn.end", outcome: "interrupted" });
    },
    chatClose: async () => {},
    ...more,
  } as unknown as SessionHost;
  const store = createStore(bridge, learn ? { onAction: (a, s, prev) => learnPrompt(a, s, prev) } : {});
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  const id = ss.draft(agent as never);
  ss.setDraft(id, { cwd: "/w/proj" });
  await ss.start(id, "first");
  const key = ss.chatKey(id)!;
  const chat = () => store.getState().chats[key]!;
  const row = (text: string) => chat().items.find((i) => i.kind === "user" && i.text === text) as { id: string; held?: boolean; wait?: string; posted?: boolean } | undefined;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  return { ss, id, key, chat, row, inputs, end: (outcome = "done") => sink({ event: "turn.end", outcome }), emit: (e: ChatEvent) => sink(e), tick, store };
}

const sends = (inputs: ChatInput[]) => inputs.filter((i) => i.kind === "send").map((i) => (i as { text: string }).text);

/** The shell's copies of a session's files, whose `take` (the one a coding session's send waits for before its hand-over, sessions.ts
 *  `input`) waits while it is shut. */
function gatedFiles() {
  let gate: Promise<void> = Promise.resolve();
  let open = () => {};
  let entered = () => {};
  let taking: Promise<void> = Promise.resolve();
  const files = new Proxy(
    {},
    {
      get: (_t, name) => {
        if (name === "then") return undefined;
        if (name !== "take") return async () => ({});
        return async () => {
          entered();
          await gate;
          return { n: 1 };
        };
      },
    },
  );
  return {
    files,
    shut() {
      gate = new Promise<void>((r) => (open = r));
      taking = new Promise<void>((r) => (entered = r));
    },
    open: () => open(),
    /** Resolves once a send waits on the shut copy. */
    taking: () => taking,
  };
}

// Item 377 (CodeRabbit on #1180): a message manut holds and sends on the person's behalf waits for the session's files to be kept before it
// is handed over. A deliberate sign-out meanwhile ends it: its words are the signed-out person's, so they never reach the agent, and its row
// goes, with nothing offered to send again.
test("a held message waiting for the session's files when the person signs out on purpose is not handed over, and its row goes", async () => {
  const g = gatedFiles();
  const t = await setup("codex", [], true, false, { turnFiles: g.files });
  await t.ss.send(t.id, "my private words");
  expect(t.row("my private words")?.held).toBe(true);
  g.shut();
  t.end();
  await g.taking();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  g.open();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(t.row("my private words")).toBeUndefined();
  expect(t.chat().pendingTurn ?? null).toBeNull();
  // the chat does not wait on it: the next message goes at once
  await t.ss.send(t.id, "next");
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", "next"]);
});

// CodeRabbit on #1180, its third round: the row of a message on its way to the agent, not handed over yet, goes the moment the person signs
// out, with the chat's wait for its turn, and not only once the session's files are kept, which may take long.
test("a deliberate sign-out takes at once the row of a held message still waiting for the session's files, and the chat's wait for it", async () => {
  const g = gatedFiles();
  const t = await setup("codex", [], true, false, { turnFiles: g.files });
  await t.ss.send(t.id, "my private words");
  g.shut();
  t.end();
  await g.taking();
  expect(t.row("my private words")?.held).toBeUndefined();
  expect(t.chat().pendingTurn).toBe(t.row("my private words")?.id);
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  expect(t.row("my private words")).toBeUndefined();
  expect(t.chat().pendingTurn ?? null).toBeNull();
  g.open();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first"]);
});

// CodeRabbit on #1180, its third round: a held message with files keeps their record for a restart as it goes out (`sent`). One that a
// deliberate sign-out refuses before the hand-over never reached the agent, so its record goes too; one that reached it keeps its record.
test("a held message with files refused at its hand-over by a deliberate sign-out leaves no record of them as sent, and one sent keeps it", async () => {
  const g = gatedFiles();
  const t = await setup("codex", [], true, false, {
    turnFiles: g.files,
    saveFile: async (session: string, name: string) => `/w/proj/.manut/session-files/${session}/${name}`,
  });
  const storage = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  };
  const kept = () => Object.values((JSON.parse(storage.get("manut.sessions.files") ?? "{}") as Record<string, Record<string, { text: string }>>)[t.id] ?? {}).map((m) => m.text);
  const file = (name: string): OutFile => ({ name, size: 5, kind: "file", url: null, attach: "file", read: async () => btoa("notes") });
  // held behind the running turn, it goes when that turn ends and reaches the agent
  await t.ss.sendFiles(t.id, "kept notes", [file("kept.txt")]);
  t.end();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", expect.stringContaining("kept notes")]);
  expect(kept()).toEqual(["kept notes"]);
  // held again; the person signs out while the session's files are kept before its hand-over
  await t.ss.sendFiles(t.id, "private notes", [file("private.txt")]);
  g.shut();
  t.end();
  await g.taking();
  expect(kept()).toEqual(["kept notes", "private notes"]);
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  g.open();
  await t.tick();
  expect(sends(t.inputs)).toHaveLength(2);
  expect(kept()).toEqual(["kept notes"]);
});

test("a lane window's message main took before a deliberate sign-out is not handed over after it, and none is settled sent", async () => {
  const g = gatedFiles();
  let heard: (session: string) => void = () => {};
  const settled: Array<[string, boolean]> = [];
  const held = [
    { command_id: "w-1", text: "window words" },
    { command_id: "w-2", text: "more window words" },
  ];
  const t = await setup("codex", [], true, false, {
    turnFiles: g.files,
    laneTake: async (session: string) => held.splice(0).map((m) => ({ session, ...m })),
    laneSettle: async (_session: string, commandId: string, _page: string, sent: boolean) => void settled.push([commandId, sent]),
    onLaneHeld: (fn: (session: string) => void) => {
      heard = fn;
      return () => {};
    },
  });
  // no turn runs, so main's send hands the first over at once, after the session's files are kept
  t.end();
  await t.tick();
  g.shut();
  heard(t.id);
  await g.taking();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  g.open();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(settled).toEqual([
    ["w-1", false],
    ["w-2", false],
  ]);
  expect(t.row("window words")).toBeUndefined();
});

test("a message sent mid-turn is held in manut, then goes out when the turn ends, one per turn", async () => {
  const t = await setup();
  await t.ss.send(t.id, "B");
  await t.ss.send(t.id, "C");
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(t.row("B")).toMatchObject({ held: true, wait: "queued" });
  t.end();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", "B"]);
  expect(t.row("B")?.held).toBeUndefined();
  expect(t.row("B")?.wait).toBeUndefined();
  expect(t.row("C")?.held).toBe(true);
  t.end();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", "B", "C"]);
});

test("Send now: one Stop, then this message goes first and the rest still wait", async () => {
  const t = await setup();
  await t.ss.send(t.id, "B");
  await t.ss.send(t.id, "C");
  const c = t.row("C")!.id;
  await Promise.all([t.ss.queuePick(t.id, c, "now"), t.ss.queuePick(t.id, c, "now")]);
  await t.tick();
  expect(t.inputs.filter((i) => i.kind === "interrupt")).toHaveLength(1);
  expect(sends(t.inputs)).toEqual(["first", "C"]);
  expect(t.row("B")?.held).toBe(true);
});

test("Stop throws away what waited, as the agents do", async () => {
  const t = await setup();
  await t.ss.send(t.id, "B");
  await t.ss.interrupt(t.id);
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(t.row("B")).toMatchObject({ wait: "dropped" });
  expect(t.chat().queue ?? []).toEqual([]);
});

test("Stop leaves what waited out of the prompt history: the queue lets each row go first, and the chat says it was dropped after (item 248)", async () => {
  reloadPromptLog();
  const t = await setup("codex", [], true, true);
  const kept = () => promptLog().map((l) => l.text);
  await t.ss.send(t.id, "B");
  await t.ss.send(t.id, "C");
  // typed while the turn runs: waiting in manut, not sent, so not history yet
  expect(kept()).toEqual(["first"]);
  await t.ss.interrupt(t.id);
  await t.tick();
  expect(t.row("B")).toMatchObject({ wait: "dropped" });
  expect(t.row("C")).toMatchObject({ wait: "dropped" });
  // thrown away unread: its own chat no longer walks them, and neither does any other
  expect(kept()).toEqual(["first"]);
  // sent once the agent is free again, it is history as any other
  await t.ss.send(t.id, "D");
  expect(kept()).toEqual(["first", "D"]);
  reloadPromptLog();
});

test("a message a card put in a busy chat waits as a posted row, and is not history when it goes out (item 248)", async () => {
  reloadPromptLog();
  const t = await setup("codex", [], true, true);
  const kept = () => promptLog().map((l) => l.text);
  // `posted` (the fourth word of send) is what the reach cards say: these are not the person's own words
  await t.ss.send(t.id, "from a card", "queue", true);
  await t.ss.send(t.id, "typed");
  expect(t.row("from a card")).toMatchObject({ held: true, posted: true });
  expect(t.row("typed")?.posted).toBeUndefined();
  t.end();
  await t.tick();
  expect(t.row("from a card")?.held).toBeUndefined();
  expect(kept()).toEqual(["first"]);
  t.end();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", "from a card", "typed"]);
  expect(kept()).toEqual(["first", "typed"]);
  reloadPromptLog();
});

test("Steer hands it to the running turn with the agent's own steer; Edit and Delete only while manut holds it", async () => {
  const t = await setup();
  await t.ss.send(t.id, "B");
  await t.ss.send(t.id, "C");
  await t.ss.send(t.id, "D");
  await t.ss.queuePick(t.id, t.row("B")!.id, "steer");
  expect(t.inputs.filter((i) => i.kind === "steer")).toEqual([{ kind: "steer", id: t.row("B")!.id, text: "B" }]);
  // with the agent now: still Waiting, no longer held; Delete does nothing
  expect(t.row("B")).toMatchObject({ wait: "queued" });
  expect(t.row("B")?.held).toBeUndefined();
  await t.ss.queuePick(t.id, t.row("B")!.id, "delete");
  expect(t.row("B")).toBeDefined();
  // delete before taken: gone, never sent
  await t.ss.queuePick(t.id, t.row("C")!.id, "delete");
  expect(t.row("C")).toBeUndefined();
  // edit: back in the box
  await t.ss.queuePick(t.id, t.row("D")!.id, "edit");
  expect(t.row("D")).toBeUndefined();
  expect(t.store.getState().ui.draft).toMatchObject({ bot: t.key, text: "D" });
  t.end();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first"]);
});

test("an agent without steer sends nothing for Steer", async () => {
  const t = await setup("dsh");
  await t.ss.send(t.id, "B");
  await t.ss.queuePick(t.id, t.row("B")!.id, "steer");
  expect(t.inputs.filter((i) => i.kind === "steer")).toEqual([]);
  expect(t.row("B")?.held).toBe(true);
});

test("M4: a held message whose send fails is marked, and the next one still goes out", async () => {
  const t = await setup("codex", ["B"]);
  await t.ss.send(t.id, "B");
  await t.ss.send(t.id, "C");
  t.end();
  await t.tick();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", "B", "C"]);
  expect(t.row("B")).toMatchObject({ error: "agent gone" });
  expect(t.row("C")?.held).toBeUndefined();
  expect(t.chat().queue ?? []).toEqual([]);
});

test("a Send now mark is used up by the turn's end: a later Stop still throws away what waits", async () => {
  const t = await setup("codex", [], false);
  await t.ss.send(t.id, "B");
  // Send now, then Delete before the stopped turn ends: that end finds nothing waiting
  await t.ss.queuePick(t.id, t.row("B")!.id, "now");
  await t.ss.queuePick(t.id, t.row("B")!.id, "delete");
  t.end("interrupted");
  await t.tick();
  // a new turn, a message waiting behind it, then a real Stop: it is thrown away, not sent as a Send now
  await t.ss.send(t.id, "C");
  await t.ss.send(t.id, "D");
  t.end("interrupted");
  await t.tick();
  expect(t.row("D")).toMatchObject({ wait: "dropped" });
  expect(sends(t.inputs)).toEqual(["first", "C"]);
});

// item 95: the chat box's Cmd+Enter (or Settings' Add it now) passes `how: "steer"`; Enter, on the default, waits.
test("Cmd+Enter (`how: \"steer\"`) hands the message to the running turn at once; Enter waits as before", async () => {
  const t = await setup();
  await t.ss.send(t.id, "B", "steer");
  expect(t.inputs.filter((i) => i.kind === "steer")).toEqual([{ kind: "steer", id: t.row("B")!.id, text: "B" }]);
  expect(t.row("B")?.held).toBeUndefined();
  await t.ss.send(t.id, "C");
  expect(t.row("C")).toMatchObject({ held: true, wait: "queued" });
  expect(t.inputs.filter((i) => i.kind === "steer")).toHaveLength(1);
});

test("a message asked in with Cmd+Enter behind one that waits is never put ahead of it", async () => {
  const t = await setup();
  await t.ss.send(t.id, "B");
  await t.ss.send(t.id, "C", "steer");
  expect(t.inputs.filter((i) => i.kind === "steer")).toEqual([]);
  expect(t.chat().queue).toEqual([t.row("B")!.id, t.row("C")!.id]);
});

test("an agent with no steer of its own waits with Cmd+Enter too: nothing goes to it mid-answer", async () => {
  const t = await setup("dsh");
  await t.ss.send(t.id, "B", "steer");
  expect(t.inputs.filter((i) => i.kind === "steer")).toEqual([]);
  expect(t.row("B")).toMatchObject({ held: true });
  t.end();
  await t.tick();
  expect(sends(t.inputs)).toEqual(["first", "B"]);
});
