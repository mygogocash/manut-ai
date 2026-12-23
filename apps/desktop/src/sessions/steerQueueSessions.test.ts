// steer queue sessions: a message sent while an agent chat's turn runs waits in manut with the ↵ menu. Which menu
// items an agent offers (pure), and the hold / Send now / Steer / Edit / Delete flow against a fake shell.
import { expect, test } from "vitest";
import { queueOff, STEERS, steersOf } from "./controls";
import { createSessions } from "./sessions";
import { createStore, type Action, type BridgeLike, type OutFile } from "../state/store";
import { learnPrompt, promptLog, reloadPromptLog } from "../chat/box/promptLog";
import type { ChatEvent, ChatInput, SessionHost } from "./host";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { promptTitle } from "./titles";
import { createSteerQueue } from "./steerQueue";
import { initialState, reduce } from "../state/store";
import { emptyChat } from "../state/helpers";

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

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) };

/** `learn`: the store has the prompt history's tap in its way, as the app's own store has (state/store.ts, item 248). `more`: more of the
 *  shell, for a test that needs it; its `sending` holds a send the shell has taken until the promise it gives for the words settles. `first`:
 *  the message the session starts with, or none. */
async function setup(agent = "codex", failSends: string[] = [], interruptEnds = true, learn = false, more: Record<string, unknown> = {}, first: string | null = "first") {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  let sink: (e: ChatEvent) => void = () => {};
  const inputs: ChatInput[] = [];
  const sending = more.sending as ((text: string) => Promise<void>) | undefined;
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
      if (i.kind === "send" && sending) await sending(i.text);
      if (i.kind === "send" && failSends.includes(i.text)) throw new Error("agent gone");
      if (i.kind === "send") sink({ event: "turn.start" });
      if (i.kind === "interrupt" && interruptEnds) sink({ event: "turn.end", outcome: "interrupted" });
    },
    chatClose: async () => {},
    ...more,
  } as unknown as SessionHost;
  // Each action the store applies is told to whatever waits for one (`acted`): the signal a drain gives as it ends, in place of a sleep.
  const waiting: { match: (a: Action) => boolean; done: () => void }[] = [];
  const store = createStore(bridge, {
    onAction: (a, s, prev) => {
      if (learn) learnPrompt(a, s, prev);
      for (const w of waiting.filter((w) => w.match(a))) {
        waiting.splice(waiting.indexOf(w), 1);
        w.done();
      }
    },
  });
  const acted = (match: (a: Action) => boolean) => new Promise<void>((done) => waiting.push({ match, done }));
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  const id = ss.draft(agent);
  ss.setDraft(id, { cwd: "/w/proj" });
  await ss.start(id, first ?? undefined);
  const key = ss.chatKey(id)!;
  const chat = () => store.getState().chats[key];
  const row = (text: string) =>
    chat().items.find((i) => i.kind === "user" && i.text === text) as { id: string; held?: boolean; wait?: string; posted?: boolean; error?: string; leaving?: boolean } | undefined;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  /** The title the session's first words gave it, if any. */
  const promptTitle = () => ss.getState().list.find((r) => r.id === id)?.promptTitle;
  return { ss, id, key, chat, row, inputs, end: (outcome = "done") => sink({ event: "turn.end", outcome }), emit: (e: ChatEvent) => sink(e), tick, acted, promptTitle, store };
}

/** Resolves once the store takes row `id` out of the chat's wait for its turn, as a drain does when it ends: sent and failed, or not sent. */
const drained = (t: { acted: (match: (a: Action) => boolean) => Promise<void> }, id: string) =>
  t.acted((a) => (a.type === "queue.unsent" || a.type === "send.failed") && a.id === id);
/** Resolves once a turn starts in the chat, which the shell here starts as it takes a send. */
const turnStarted = (t: { acted: (match: (a: Action) => boolean) => Promise<void> }) =>
  t.acted((a) => a.type === "event" && a.ev.event === "turn.start");
/** A hold on the send of `words` once the shell has taken it: `entered` resolves once it holds it, and `open` lets it answer. */
function held(words: string) {
  let open = () => {};
  let entered = () => {};
  const gate = new Promise<void>((r) => (open = r));
  const taken = new Promise<void>((r) => (entered = r));
  return {
    sending: async (text: string) => {
      if (text !== words) return;
      entered();
      await gate;
    },
    entered: () => taken,
    open: () => open(),
  };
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
  const lid = t.row("my private words")!.id;
  g.shut();
  t.end();
  await g.taking();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  const ended = drained(t, lid);
  g.open();
  await ended;
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(t.row("my private words")).toBeUndefined();
  expect(t.chat().pendingTurn ?? null).toBeNull();
  // the chat does not wait on it: the next message goes at once, handed over before its send returns
  await t.ss.send(t.id, "next");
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
  const lid = t.row("my private words")!.id;
  expect(t.chat().pendingTurn).toBe(lid);
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  expect(t.row("my private words")).toBeUndefined();
  expect(t.chat().pendingTurn ?? null).toBeNull();
  const ended = drained(t, lid);
  g.open();
  await ended;
  expect(sends(t.inputs)).toEqual(["first"]);
});

// CodeRabbit on #1180, its third and fourth rounds: a held message with files keeps their record for a restart as it is handed over (`sent`),
// and not before the wait for the session's files, so a sign-out and a quit during that wait leave no record that would show it as sent
// after a restart. One that a deliberate sign-out refuses never reached the agent and keeps none; one that reached it keeps its record.
test("a held message with files keeps no record of them as sent until its hand-over, none when a sign-out refuses it, and one sent keeps it", async () => {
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
  // held behind the running turn, it goes when that turn ends and reaches the agent, which starts a turn with it
  await t.ss.sendFiles(t.id, "kept notes", [file("kept.txt")]);
  const went = turnStarted(t);
  t.end();
  await went;
  expect(sends(t.inputs)).toEqual(["first", expect.stringContaining("kept notes")]);
  expect(kept()).toEqual(["kept notes"]);
  // held again; while the session's files are kept before its hand-over, nothing of it is kept for a restart yet
  await t.ss.sendFiles(t.id, "private notes", [file("private.txt")]);
  const lid = t.row("private notes")!.id;
  g.shut();
  t.end();
  await g.taking();
  expect(kept()).toEqual(["kept notes"]);
  // the person signs out (and could quit now): still no record of it
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  expect(kept()).toEqual(["kept notes"]);
  const ended = drained(t, lid);
  g.open();
  await ended;
  expect(sends(t.inputs)).toHaveLength(2);
  expect(kept()).toEqual(["kept notes"]);
});

// CodeRabbit on #1180, its third and fourth rounds: a held message refused once its hand-over began never reached the agent either, and takes
// back the record its hand-over kept of its files. Here its chat closes while the session's files are kept, which forgets the session's
// records; the hand-over then writes one, and the refusal that follows (sessions.ts `input`, `not_taken`) takes it back, so none is left.
test("a held message with files whose chat closes while the session's files are kept leaves no record of them as sent", async () => {
  const g = gatedFiles();
  // the close also lets the session's saved files go once its agent stops (sessions.ts `close`)
  let gone: () => void = () => {};
  const filesGone = new Promise<void>((r) => (gone = r));
  const t = await setup("codex", [], true, false, {
    turnFiles: g.files,
    saveFile: async (session: string, name: string) => `/w/proj/.manut/session-files/${session}/${name}`,
    removeFiles: async () => gone(),
  });
  const storage = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  };
  const kept = () => Object.values((JSON.parse(storage.get("manut.sessions.files") ?? "{}") as Record<string, Record<string, { text: string }>>)[t.id] ?? {}).map((m) => m.text);
  const file: OutFile = { name: "private.txt", size: 5, kind: "file", url: null, attach: "file", read: async () => btoa("notes") };
  await t.ss.sendFiles(t.id, "private notes", [file]);
  const lid = t.row("private notes")!.id;
  g.shut();
  t.end();
  await g.taking();
  t.ss.close(t.id);
  const ended = drained(t, lid);
  g.open();
  await Promise.all([ended, filesGone]);
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(kept()).toEqual([]);
});

// CodeRabbit on #1180, its fifth round: the cleanup drops every waiting row of a coding chat (`drafts.cleared`), and the words the steer
// queue kept for them, the signed-out person's, go with them once it is done (`announceDraftGen`); a message held after it is kept.
test("a deliberate sign-out lets go of the words the coding queue kept for its waiting messages, and keeps the next person's", () => {
  let state = { ...initialState(), chats: { "agent:s1": emptyChat() } } as ReturnType<typeof initialState>;
  const store = { getState: () => state, dispatch: (a: Action) => void (state = reduce(state, a)) };
  const queue = createSteerQueue({
    store: () => store,
    keyOf: () => "agent:s1",
    isAgent: () => true,
    input: async () => {},
    dispatchChat: () => {},
    note: () => {},
    steers: () => false,
    draftOf: () => "",
  });
  const hold = (lid: string, text: string) =>
    queue.hold("s1", "agent:s1", lid, { kind: "send", text, id: lid }, () => store.dispatch({ type: "local.user", bot: "agent:s1", id: lid, text, now: 1, held: true }));
  hold("l1", "my private words");
  hold("l2", "and more of them");
  expect(queue.heldTextsForTests()).toEqual(["my private words", "and more of them"]);
  raiseDraftGen();
  store.dispatch({ type: "drafts.cleared" });
  announceDraftGen();
  expect(state.chats["agent:s1"]?.queue ?? []).toEqual([]);
  expect(queue.heldTextsForTests()).toEqual([]);
  hold("l3", "the next words");
  announceDraftGen();
  expect(queue.heldTextsForTests()).toEqual(["the next words"]);
});

// CodeRabbit on #1180, its sixth round: Send now stops the running turn, and its end sends the chosen message first. A deliberate sign-out
// before that end lets go of the signed-out person's Send now as well, so the turn it stopped ends as a Stop does: what the next person
// queued meanwhile is not sent by the signed-out person's press.
test("a deliberate sign-out lets go of the signed-out person's Send now, so the turn it stopped does not send the next person's message", async () => {
  const turn = { id: "t1", startedAt: 1, endedAt: null, steps: [], streaming: "" } as unknown as NonNullable<ReturnType<typeof emptyChat>["turn"]>;
  let state = { ...initialState(), chats: { "agent:s1": { ...emptyChat(), turn } } } as ReturnType<typeof initialState>;
  const store = { getState: () => state, dispatch: (a: Action) => void (state = reduce(state, a)) };
  const inputs: string[] = [];
  const dropped: string[] = [];
  const queue = createSteerQueue({
    store: () => store,
    keyOf: () => "agent:s1",
    isAgent: () => true,
    input: async (_id, i) => void inputs.push(i.kind === "interrupt" ? "interrupt" : `${i.kind}: ${"text" in i ? i.text : ""}`),
    dispatchChat: (_id, ev) => {
      if (ev.event === "message.dropped") dropped.push(String(ev.id));
    },
    note: () => {},
    steers: () => false,
    draftOf: () => "",
    later: (fn) => fn(),
  });
  const hold = (lid: string, text: string) =>
    queue.hold("s1", "agent:s1", lid, { kind: "send", text, id: lid }, () => store.dispatch({ type: "local.user", bot: "agent:s1", id: lid, text, now: 1, held: true }));
  hold("l1", "my private words");
  await queue.pick("s1", "l1", "now");
  expect(inputs).toEqual(["interrupt"]);
  raiseDraftGen();
  store.dispatch({ type: "drafts.cleared" });
  announceDraftGen();
  hold("l2", "the next words");
  // the turn Send now stopped ends now
  state = { ...state, chats: { "agent:s1": { ...state.chats["agent:s1"], turn: null } } };
  queue.afterTurn("s1", true);
  expect(inputs).toEqual(["interrupt"]);
  expect(dropped).toEqual(["l2"]);
  expect(state.chats["agent:s1"]?.queue ?? []).toEqual([]);
  expect(queue.heldTextsForTests()).toEqual([]);
});

test("the signed-out person's Send now failing late leaves the next person's Send now in place", async () => {
  const turn = { id: "t1", startedAt: 1, endedAt: null, steps: [], streaming: "" } as unknown as NonNullable<ReturnType<typeof emptyChat>["turn"]>;
  let state = { ...initialState(), chats: { "agent:s1": { ...emptyChat(), turn } } } as ReturnType<typeof initialState>;
  const store = { getState: () => state, dispatch: (a: Action) => void (state = reduce(state, a)) };
  const inputs: string[] = [];
  const dropped: string[] = [];
  let refuse: (e: Error) => void = () => {};
  const queue = createSteerQueue({
    store: () => store,
    keyOf: () => "agent:s1",
    isAgent: () => true,
    input: (_id, i) => {
      inputs.push(i.kind === "interrupt" ? "interrupt" : `${i.kind}: ${"text" in i ? i.text : ""}`);
      // the signed-out person's Stop is answered only after the sign-out, with a failure
      return inputs.length === 1 ? new Promise<void>((_, reject) => (refuse = reject)) : Promise.resolve();
    },
    dispatchChat: (_id, ev) => {
      if (ev.event === "message.dropped") dropped.push(String(ev.id));
    },
    note: () => {},
    steers: () => false,
    draftOf: () => "",
    later: (fn) => fn(),
  });
  const hold = (lid: string, text: string) =>
    queue.hold("s1", "agent:s1", lid, { kind: "send", text, id: lid }, () => store.dispatch({ type: "local.user", bot: "agent:s1", id: lid, text, now: 1, held: true }));
  hold("l1", "my private words");
  const first = queue.pick("s1", "l1", "now");
  raiseDraftGen();
  store.dispatch({ type: "drafts.cleared" });
  announceDraftGen();
  hold("l2", "the next words");
  await queue.pick("s1", "l2", "now");
  expect(inputs).toEqual(["interrupt", "interrupt"]);
  refuse(new Error("no answer"));
  await first;
  state = { ...state, chats: { "agent:s1": { ...state.chats["agent:s1"], turn: null } } };
  queue.afterTurn("s1", true);
  expect(inputs).toEqual(["interrupt", "interrupt", "send: the next words"]);
  expect(dropped).toEqual([]);
});

// UX E08 (#1122): if the running turn ends mid-click before Send now or Steer takes effect, never silently auto-send or
// interrupt; preserve the text back in the composer draft and require a deliberate decision before resending.
test("turn ending mid-click during Send now or Steer preserves the text in the box without silent auto-send (#1122)", async () => {
  for (const choice of ["now", "steer"] as const) {
    let state = { ...initialState(), chats: { "agent:s1": { ...emptyChat(), turn: null } } } as ReturnType<typeof initialState>;
    const store = { getState: () => state, dispatch: (a: Action) => void (state = reduce(state, a)) };
    const inputs: ChatInput[] = [];
    const notes: string[] = [];
    const queue = createSteerQueue({
      store: () => store,
      keyOf: () => "agent:s1",
      isAgent: () => true,
      input: async (_id, i) => void inputs.push(i),
      dispatchChat: () => {},
      note: (_id, text) => void notes.push(text),
      steers: () => true,
      draftOf: () => "existing draft",
      later: (fn) => fn(),
    });
    queue.hold("s1", "agent:s1", "l1", { kind: "send", text: "follow up note", id: "l1" }, () =>
      store.dispatch({ type: "local.user", bot: "agent:s1", id: "l1", text: "follow up note", now: 1, held: true }),
    );

    // Turn already ended before click: must NOT call sendHead or interrupt; restores text into composer draft
    await queue.pick("s1", "l1", choice);
    expect(inputs, choice).toEqual([]);
    expect(state.chats["agent:s1"]?.queue ?? [], choice).toEqual([]);
    expect(state.ui.draft, choice).toMatchObject({ bot: "agent:s1", text: "follow up note\nexisting draft" });
    expect(notes.length, choice).toBe(1);
    expect(queue.heldTextsForTests(), choice).toEqual([]);
  }
});

test("deliberate sign-out mid-click blocks pick(now|steer) from sending or interrupting (#1122)", async () => {
  const turn = { id: "t1", startedAt: 1, endedAt: null, steps: [], streaming: "" } as unknown as NonNullable<ReturnType<typeof emptyChat>["turn"]>;
  let state = { ...initialState(), chats: { "agent:s1": { ...emptyChat(), turn } } } as ReturnType<typeof initialState>;
  const store = { getState: () => state, dispatch: (a: Action) => void (state = reduce(state, a)) };
  const inputs: ChatInput[] = [];
  const queue = createSteerQueue({
    store: () => store,
    keyOf: () => "agent:s1",
    isAgent: () => true,
    input: async (_id, i) => void inputs.push(i),
    dispatchChat: () => {},
    note: () => {},
    steers: () => true,
    draftOf: () => "",
  });
  queue.hold("s1", "agent:s1", "l1", { kind: "send", text: "account A note", id: "l1" }, () =>
    store.dispatch({ type: "local.user", bot: "agent:s1", id: "l1", text: "account A note", now: 1, held: true }),
  );
  // Sign out before pick runs (without waiting for announceDraftGen)
  raiseDraftGen();
  await queue.pick("s1", "l1", "steer");
  await queue.pick("s1", "l1", "now");
  expect(inputs).toEqual([]);
});

/** A lane's own window that holds `words` for main (sessions/windowHeld.ts), as the shell keeps them: `shell` is what the session host is
 *  given, `heard` tells main's page the window holds some, `hold` adds more, `settled` lists how main settled each, and `settledBy(n)`
 *  resolves once main has settled `n` in all. */
function laneWindow(...words: string[]) {
  let onHeld: (session: string) => void = () => {};
  let seq = 0;
  const holding: { command_id: string; text: string }[] = [];
  const hold = (...more: string[]) => {
    for (const text of more) holding.push({ command_id: `w-${++seq}`, text });
  };
  hold(...words);
  const settled: Array<[string, boolean]> = [];
  const waits: { n: number; done: () => void }[] = [];
  return {
    shell: {
      laneTake: async (session: string) => holding.splice(0).map((m) => ({ session, ...m })),
      laneSettle: async (_session: string, commandId: string, _page: string, sent: boolean) => {
        settled.push([commandId, sent]);
        for (const w of waits.filter((w) => settled.length >= w.n)) {
          waits.splice(waits.indexOf(w), 1);
          w.done();
        }
      },
      onLaneHeld: (fn: (session: string) => void) => {
        onHeld = fn;
        return () => {};
      },
    },
    heard: (session: string) => onHeld(session),
    hold,
    settled,
    settledBy: (n: number) => (settled.length >= n ? Promise.resolve() : new Promise<void>((done) => waits.push({ n, done }))),
  };
}

test("a lane window's message main took before a deliberate sign-out is not handed over after it, and none is settled sent", async () => {
  const g = gatedFiles();
  const w = laneWindow("window words", "more window words");
  const t = await setup("codex", [], true, false, { turnFiles: g.files, ...w.shell });
  // no turn runs, so main's send hands the first over at once, after the session's files are kept
  const over = t.acted((a) => a.type === "event" && a.ev.event === "turn.end");
  t.end();
  await over;
  g.shut();
  w.heard(t.id);
  await g.taking();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  g.open();
  await w.settledBy(2);
  expect(sends(t.inputs)).toEqual(["first"]);
  expect(w.settled).toEqual([
    ["w-1", false],
    ["w-2", false],
  ]);
  expect(t.row("window words")).toBeUndefined();
});

// CodeRabbit on #1180, its fourth round: in an idle coding chat main shows a lane window's message as it begins to send it, and then waits
// for the session's files to be kept. The row is on its way and not handed over, so a deliberate sign-out takes it at once, rather than
// when that wait ends.
test("a lane window's message main is sending leaves the chat the moment the person signs out, while the session's files are kept", async () => {
  const g = gatedFiles();
  const w = laneWindow("window words");
  const t = await setup("codex", [], true, false, { turnFiles: g.files, ...w.shell }, null);
  g.shut();
  w.heard(t.id);
  await g.taking();
  expect(t.row("window words")).toMatchObject({ leaving: true });
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  expect(t.row("window words")).toBeUndefined();
  g.open();
  await w.settledBy(1);
  expect(sends(t.inputs)).toEqual([]);
  expect(w.settled).toEqual([["w-1", false]]);
  expect(t.row("window words")).toBeUndefined();
});

// CodeRabbit on #1180, its fourth round: a session with no title yet is named by the first words that go to its agent. A lane window's
// message that a sign-out stops before its hand-over never went, so none of its words name the session; the next person's, handed over,
// does.
test("a lane window's first message stopped by a sign-out before its hand-over leaves none of its words in the session's title", async () => {
  const g = gatedFiles();
  const w = laneWindow("my private plan for the refactor");
  const t = await setup("codex", [], true, false, { turnFiles: g.files, ...w.shell }, null);
  expect(t.promptTitle()).toBeUndefined();
  g.shut();
  w.heard(t.id);
  await g.taking();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  g.open();
  await w.settledBy(1);
  expect(sends(t.inputs)).toEqual([]);
  expect(t.promptTitle()).toBeUndefined();
  w.hold("fix the login redirect");
  w.heard(t.id);
  await w.settledBy(2);
  expect(sends(t.inputs)).toEqual(["fix the login redirect"]);
  expect(w.settled).toEqual([
    ["w-1", false],
    ["w-2", true],
  ]);
  expect(t.promptTitle()).toBe(promptTitle("fix the login redirect"));
});

// CodeRabbit on #1180, its fourth round: a message handed to the agent before a sign-out may have reached it, whatever its send then
// answers. Its row stays, marked as any send that failed is, and nothing sends it again by itself; only one stopped before its hand-over
// goes without a trace.
test("a lane window's message main handed over before a sign-out keeps its row when its send then fails, and is settled not sent", async () => {
  const h = held("window words");
  const w = laneWindow("window words");
  const t = await setup("codex", ["window words"], true, false, { sending: h.sending, ...w.shell }, null);
  w.heard(t.id);
  await h.entered();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  expect(t.row("window words")).toBeDefined();
  h.open();
  await w.settledBy(1);
  expect(t.row("window words")).toMatchObject({ error: "agent gone" });
  expect(w.settled).toEqual([["w-1", false]]);
  expect(sends(t.inputs)).toEqual(["window words"]);
});

test("a held message handed to the agent before a sign-out keeps its row when its send then fails, marked as any failed send", async () => {
  const h = held("on its way");
  const t = await setup("codex", ["on its way"], true, false, { sending: h.sending });
  await t.ss.send(t.id, "on its way");
  const lid = t.row("on its way")!.id;
  t.end();
  await h.entered();
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  expect(t.row("on its way")).toBeDefined();
  const ended = drained(t, lid);
  h.open();
  await ended;
  expect(t.row("on its way")).toMatchObject({ error: "agent gone" });
  expect(sends(t.inputs)).toEqual(["first", "on its way"]);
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

test("core-backed steer queue delegates hold/pick/clear to host, enforces #1122 turn_ended atomically, and restores waiting items across adoption (item 219b)", async () => {
  const heldCalls: Array<{ session: string; id: string; text: string }> = [];
  const pickCalls: Array<{ chatId: number; session: string; id: string; choice: string }> = [];
  let clearCount = 0;
  let nextPickOutcome: import("./host").QueuePickOutcome = { status: "interrupt" };
  const t = await setup("claude", [], false, false, {
    queueHold: async (session: string, id: string, text: string) => {
      heldCalls.push({ session, id, text });
      return { status: "held" as const, id };
    },
    queuePick: async (chatId: number, session: string, id: string, choice: string) => {
      pickCalls.push({ chatId, session, id, choice });
      return nextPickOutcome;
    },
    queueList: async () => [],
    queueClear: async () => {
      clearCount += 1;
    },
  });

  // Hold while turn 1 runs -> delegates to host.queueHold, and turn.end does NOT invoke JS sendHead
  await t.ss.send(t.id, "queued in core");
  const lid = t.row("queued in core")!.id;
  expect(heldCalls).toEqual([{ session: t.id, id: lid, text: "queued in core" }]);

  // Core-backed #1122 atomic turn_ended returned from host.queuePick puts text back into composer draft without sending
  nextPickOutcome = { status: "turn_ended", text: "queued in core" };
  await t.ss.queuePick(t.id, lid, "now");
  expect(pickCalls).toEqual([{ chatId: 1, session: t.id, id: lid, choice: "now" }]);
  expect(t.row("queued in core")).toBeUndefined();
  expect(t.store.getState().ui.draft).toMatchObject({ bot: t.key, text: "queued in core" });
  expect(sends(t.inputs)).toEqual(["first"]);

  // Hold another item, then simulate core emitting message.taken (handover) and message.send_failed
  await t.ss.send(t.id, "core drained");
  const lid2 = t.row("core drained")!.id;
  t.end("done");
  await t.tick();
  // Local JS sendHead did NOT fire for core-backed session
  expect(sends(t.inputs)).toEqual(["first"]);
  // Core emits message.taken { handover: true } -> row leaves queue cleanly
  t.emit({ event: "message.taken", id: lid2, handover: true });
  expect(t.chat().queue ?? []).toEqual([]);
  expect(t.row("core drained")?.held).toBeUndefined();

  // Hold a third item and simulate core emitting message.send_failed -> row marked failed
  t.emit({ event: "turn.start" });
  await t.ss.send(t.id, "will fail");
  const lid3 = t.row("will fail")!.id;
  t.emit({ event: "message.send_failed", id: lid3, error: "agent exited" });
  expect(t.row("will fail")).toMatchObject({ error: "agent exited" });
  expect(t.chat().queue ?? []).toEqual([]);

  // #1180 deliberate sign-out calls host.queueClear
  raiseDraftGen();
  t.store.dispatch({ type: "drafts.cleared" });
  announceDraftGen();
  expect(clearCount).toBe(1);
});

test("adopting a live local chat restores core-held waiting items and strips duplicated draft prefix without touching user typing (item 219b)", async () => {
  const { getDraft, setDraft } = await import("../app/drafts");
  let onEvent: (ev: ChatEvent) => void = () => {};
  const host = {
    kind: "mock",
    reset: async () => {},
    agents: async () => [{ id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" }],
    home: async () => "/w",
    pickFolder: async () => null,
    chatStart: async () => 1,
    chatInput: async () => {},
    chatClose: async () => {},
    pruneFiles: async () => {},
    historyPrune: async () => {},
    chatList: async () => [{ id: 7, session: "s1", agent: "claude", exited: false }],
    chatAdopt: async (id: number, _session: string, sink: (ev: ChatEvent) => void) => {
      onEvent = sink;
      sink({ event: "session.kept", history_missing: false, idle: false, adopted: true, local: true });
      sink({ event: "turn.start", replay: true, daemon_event: "chat-7:1" });
      sink({ event: "user.message", id: "local-s2", text: "drained away", replay: true, daemon_event: "chat-7:2" });
      sink({ event: "session.live" });
      return id;
    },
    queueHold: async (_s: string, id: string) => ({ status: "held" as const, id }),
    queuePick: async () => ({ status: "front" as const }),
    queueList: async () => [{ id: "local-s3", text: "still waiting", images: [] }],
    queueClear: async () => {},
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  // Pre-seed composer draft as beforeunload's heldDrafts would have saved it before reload
  setDraft("agent:s1", "drained away\nstill waiting\nuser still typing");
  ss.restore([
    { id: "s1", agent: "claude", cwd: "/w/proj", startedAt: 1, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555", messages: [{ id: "local-s1", role: "user", text: "first", ts: 1 }] },
  ]);
  await new Promise((r) => setTimeout(r, 20));

  const chat = store.getState().chats["agent:s1"];
  // Away-drained user.message drawn once, still-waiting item restored as held bubble
  expect(chat.items.filter((i) => i.kind === "user" && i.id === "local-s2")).toHaveLength(1);
  expect(chat.queue).toEqual(["local-s3"]);
  expect(chat.items.find((i) => i.kind === "user" && i.id === "local-s3")).toMatchObject({ text: "still waiting", held: true, wait: "queued" });
  // Composer draft had restored/drained prefixes stripped cleanly, keeping user's own typing intact
  expect(getDraft("agent:s1")).toBe("user still typing");
  // Core-emitted message.dropped removes it cleanly
  onEvent({ event: "message.dropped", id: "local-s3" });
  expect(store.getState().chats["agent:s1"].queue ?? []).toEqual([]);
  setDraft("agent:s1", "");
});
