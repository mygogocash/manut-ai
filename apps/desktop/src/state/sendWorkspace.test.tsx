// @vitest-environment jsdom
// Item 375: a send during a workspace switch. `chat.attach` and `chat.send` name no workspace, and the runtime takes each for the one it shows
// when it arrives (the HTTP runtime moves the moment it takes `shops.switch`, runtime/http/host.ts `switchTo`). A message with files goes out
// after its files are checked, read and attached, which is later than Send was pressed. These drive the real store on a runtime with two
// workspaces that records, for each write, the workspace it showed when the write arrived, so a message made in one is seen to reach that one
// and never the other, however late its files are; the last drives the real box as a member's chat wires it (Chat.tsx).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../app/drafts";
import { sendWords } from "../chat/box/sendWords";
import { Composer } from "../chat/parts/Composer";
import { setLang, t } from "../i18n";
import type { BridgeStatus } from "../lib/bridge";
import type { Bot, BridgeEvent } from "../lib/protocol";
import { clearErrors, recentErrors } from "../report/errors";
import { threadKey } from "../threads/types";
import { createStore, type BridgeLike, type OutFile, type Store } from "./store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = 1_800_000_000_000;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A gate the test opens: `wait` resolves once `open` is called. */
const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
};
/** A signal the runtime gives once: `seen` resolves when `tell` is called. */
const signal = () => {
  let tell!: () => void;
  const seen = new Promise<void>((r) => (tell = r));
  return { seen, tell };
};

/** A runtime with two workspaces, `a` shown first, two members (`kami`, and `friren`, whose chat is not read at the start) and kami's thread
 *  `t1`. Every write (`chat.attach`, `chat.send`, `thread.create`, `agent.set`) is recorded with the workspace shown when it arrived
 *  (`writes`), which is the one the runtime takes it for. A switch moves the runtime as `shops.switch` arrives, and lets go of the files held
 *  for the next message, as the HTTP runtime does (runtime/http/host.ts `switchTo`): a message that names one of them is refused
 *  (`file_gone`). `holdSwitch` holds a switch's answer until the gate opens, so the app's switch is on its way meanwhile, and with `refuse` it
 *  is refused and the runtime stays. `hold` holds the next answer to one op the same way (`chat.open:<member>` for a member's chat), and with
 *  `fail` that answer is a refusal. `failLists` makes the next lists of workspaces fail. */
function twoWorkspaces() {
  let anyH: ((ev: BridgeEvent) => void) | null = null;
  let statusH: ((s: BridgeStatus) => void) | null = null;
  const writes: [string, string][] = [];
  let shown = "a";
  let staged = new Set<string>();
  let lists = 0;
  let listFails = 0;
  let switchHold: { wait: Promise<void>; refuse: boolean; arrived: () => void } | null = null;
  const holds = new Map<string, { wait: Promise<void>; arrived: () => void; fail: boolean }>();
  /** The hold of `key`, once: told it arrived, then waits for its gate, then refuses when it is to fail. */
  const pass = async (key: string) => {
    const h = holds.get(key);
    if (!h) return;
    holds.delete(key);
    h.arrived();
    await h.wait;
    if (h.fail) throw { code: "unavailable", message: `${key} was refused` };
  };
  const member = (name: string) => ({ name, display_name: name, is_default: false, model: "m", provider: "p", description: "", status: "online", running: false });
  const bridge: BridgeLike = {
    connect: async () => statusH?.("open"),
    onAny: (h) => ((anyH = h), () => {}),
    onStatus: (h) => ((statusH = h), () => {}),
    request: (async (op: string, params: Record<string, unknown>) => {
      switch (op) {
        case "hello":
          return { bridge: "mock", version: "0", hermes: { home: "/h" } };
        case "bots.list":
          return { bots: [member("kami"), member("friren")] };
        case "chat.open":
          // a peek at a chat (`existing_only`) is never held: only the read that opens it
          if (!params.existing_only) await pass(`chat.open:${String(params.bot)}`);
          return { session_id: `s-${params.bot}`, messages: [], running: false, model: "m", provider: "p", reasoning: "high" };
        case "shops.list":
          lists += 1;
          if (listFails > 0) {
            listFails -= 1;
            throw { code: "unavailable", message: "the list could not be read" };
          }
          return { shops: [{ id: "a", name: "A", owner: "Fon", role: "owner" }, { id: "b", name: "B", owner: "Fon", role: "owner" }], current: shown, left: [] };
        case "shops.switch": {
          const hold = switchHold;
          if (!hold?.refuse && shown !== String(params.shop)) {
            shown = String(params.shop);
            staged = new Set();
          }
          hold?.arrived();
          if (hold) await hold.wait;
          if (hold?.refuse) throw { code: "not_found", message: "no such shop" };
          return {};
        }
        case "chat.attach": {
          writes.push([op, shown]);
          const id = `f-${String(params.name)}`;
          staged.add(id);
          try {
            await pass(op);
          } catch (e) {
            staged.delete(id);
            throw e;
          }
          return { kind: "file", name: params.name, text: "", ref_text: `@file:${String(params.name)}`, id };
        }
        case "chat.send": {
          writes.push([op, shown]);
          const named = (params.files as string[] | undefined) ?? [];
          if (named.some((id) => !staged.has(id))) throw { code: "file_gone", message: "a file it names is no longer held" };
          staged = new Set();
          await pass(op);
          return { input_id: `i-${writes.length}` };
        }
        case "thread.create":
          writes.push([op, shown]);
          await pass(op);
          return { thread: "t1", title: "", cwd: "", started_at: 0, running: false, needs: false, message_count: 0, model: "m", provider: "p", reasoning: "high" };
        case "agent.set":
          writes.push([op, shown]);
          await pass(op);
          return { box: { agent: "claude", label: "Claude Code", models: [], model: String(params.model ?? ""), running: "", efforts: [], effort: "", approvals: [], approval: "" } };
        case "elsewhere.list":
          return { sessions: [] };
        case "routines.list":
          return { routines: [] };
        default:
          return {};
      }
    }) as BridgeLike["request"],
  };
  const hold = (key: string, fail = false) => {
    const g = gate();
    const s = signal();
    holds.set(key, { wait: g.wait, arrived: s.tell, fail });
    return { arrived: s.seen, open: g.open };
  };
  return {
    bridge,
    writes,
    emit: (ev: BridgeEvent) => anyH!(ev),
    /** How many lists of workspaces were asked for. */
    lists: () => lists,
    failLists(n: number) {
      listFails = n;
    },
    /** Holds the next `shops.switch`'s answer: `arrived` resolves once it has reached the runtime, `open` lets it answer. */
    holdSwitch(refuse = false) {
      const g = gate();
      const s = signal();
      switchHold = { wait: g.wait, refuse, arrived: s.tell };
      return { arrived: s.seen, open: g.open };
    },
    hold,
    holdAttach: (fail = false) => hold("chat.attach", fail),
  };
}

/** A file whose read waits for the test: `started` resolves once it is being read, `release` ends the read. */
const slowFile = (name = "notes.txt") => {
  const g = gate();
  const s = signal();
  const file: OutFile = {
    name,
    size: 5,
    kind: "file",
    url: null,
    attach: "file",
    read: async () => {
      s.tell();
      await g.wait;
      return btoa("hello");
    },
  };
  return { file, started: s.seen, release: g.open };
};
const quickFile = (name = "notes.txt"): OutFile => ({ name, size: 5, kind: "file", url: null, attach: "file", read: async () => btoa("hello") });

/** The store on the runtime above, started, with workspace `a` shown. */
async function shownA() {
  const w = twoWorkspaces();
  const store = createStore(w.bridge, { now: () => T0 });
  await store.actions.init();
  expect(store.getState().shops.current).toBe("a");
  return { w, store, a: store.actions };
}
/** The person's messages the chat `key` shows now. */
const userRows = (store: Store, key = "kami") => (store.getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "user" ? [i.text] : []));
/** Resolves once `cond` holds in `store`: the store's own change is the signal, never a sleep. */
const until = (store: Store, cond: () => boolean) =>
  new Promise<void>((done) => {
    if (cond()) return done();
    const off = store.subscribe(() => {
      if (!cond()) return;
      off();
      done();
    });
  });

describe("a message with files sent from a workspace's box (item 375)", () => {
  beforeEach(() => setLang("en"));
  // the workspace the app shows is kept outside the store (app/draftScope.ts): each test starts with none known
  afterEach(() => clearDrafts());

  it("reaches the workspace it was made in when no switch comes", async () => {
    const { w, a, store } = await shownA();
    await a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a");
    expect(w.writes).toEqual([
      ["chat.attach", "a"],
      ["chat.send", "a"],
    ]);
    expect(userRows(store)).toEqual(["see attached"]);
  });

  it("sends nothing when its box was opened in a workspace that is no longer shown: the switch ended while its files were checked", async () => {
    const { w, a, store } = await shownA();
    await a.switchShop("b");
    await expect(a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a")).rejects.toThrow(t("chat.notSentMoved"));
    expect(w.writes).toEqual([]);
    // and nothing of it shows in the workspace shown now
    expect(userRows(store)).toEqual([]);
  });

  it("sends nothing when the switch comes while a file is read, and nothing of it shows in the other workspace", async () => {
    const { w, a, store } = await shownA();
    const f = slowFile();
    const sending = a.sendWithFiles("see attached", [f.file], undefined, "kami", "a");
    await f.started;
    await a.switchShop("b");
    f.release();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
    expect(w.writes).toEqual([]);
    expect(userRows(store)).toEqual([]);
  });

  it("sends nothing more when the switch comes while a file is attached: the message does not follow its file", async () => {
    const { w, a, store } = await shownA();
    const held = w.holdAttach();
    const sending = a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a");
    await held.arrived;
    await a.switchShop("b");
    held.open();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
    // the file reached the workspace the message was made in, and the message itself went nowhere
    expect(w.writes).toEqual([["chat.attach", "a"]]);
    expect(userRows(store)).toEqual([]);
  });

  it("sends nothing while a switch is on its way, as the runtime may show the other workspace already", async () => {
    const { w, a, store } = await shownA();
    const f = slowFile();
    const late = a.sendWithFiles("read before the switch", [f.file], undefined, "kami", "a");
    await f.started;
    const held = w.holdSwitch();
    const switching = a.switchShop("b");
    await held.arrived;
    expect(store.getState().shops).toMatchObject({ current: "a", switching: "b" });
    // pressed now, and one whose file was read before the switch and ends now
    await expect(a.sendWithFiles("pressed during the switch", [quickFile()], undefined, "kami", "a")).rejects.toThrow(t("chat.notSentSwitching"));
    f.release();
    await expect(late).rejects.toThrow(t("chat.notSentSwitching"));
    held.open();
    await switching;
    expect(w.writes).toEqual([]);
    expect(userRows(store)).toEqual([]);
  });

  it("goes to its own workspace after a switch there and back before its file was read: that workspace is the one shown again", async () => {
    const { w, a, store } = await shownA();
    const f = slowFile();
    const sending = a.sendWithFiles("see attached", [f.file], undefined, "kami", "a");
    await f.started;
    await a.switchShop("b");
    await a.switchShop("a");
    f.release();
    await sending;
    expect(w.writes).toEqual([
      ["chat.attach", "a"],
      ["chat.send", "a"],
    ]);
    expect(userRows(store)).toEqual(["see attached"]);
  });

  it("sends nothing to a thread when the switch comes while a file is read", async () => {
    const { w, a, store } = await shownA();
    const f = slowFile();
    const sending = a.threadSendWithFiles("kami", "t1", "see attached", [f.file], undefined, "a");
    await f.started;
    await a.switchShop("b");
    f.release();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
    expect(w.writes).toEqual([]);
    expect(userRows(store, "fold:kami:t1")).toEqual([]);
  });

  it("sends nothing after a switch there and back once a file was attached: the runtime let go of the file on the way", async () => {
    const { w, a, store } = await shownA();
    const held = w.holdAttach();
    const sending = a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a");
    await held.arrived;
    await a.switchShop("b");
    await a.switchShop("a");
    held.open();
    // its own workspace is shown again, but the message would name a file the runtime no longer holds
    await expect(sending).rejects.toThrow(t("chat.notSentSwitchBegan"));
    expect(w.writes).toEqual([["chat.attach", "a"]]);
    expect(userRows(store)).toEqual([]);
  });

  it("reads no further file once a switch came while one was attached", async () => {
    const { w, a } = await shownA();
    const held = w.holdAttach();
    const second = vi.fn(async () => btoa("world"));
    const sending = a.sendWithFiles("two files", [quickFile("one.txt"), { ...quickFile("two.txt"), read: second }], undefined, "kami", "a");
    await held.arrived;
    await a.switchShop("b");
    held.open();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
    expect(second).not.toHaveBeenCalled();
    expect(w.writes).toEqual([["chat.attach", "a"]]);
  });

  it("says the switch, and not the file, when an attach fails after a switch came", async () => {
    const { w, a } = await shownA();
    const failing = w.holdAttach(true);
    const sending = a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a");
    await failing.arrived;
    await a.switchShop("b");
    failing.open();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
  });

  it("says the switch, and not the file, when a read fails after a switch came", async () => {
    const { w, a } = await shownA();
    const g = gate();
    const reading = signal();
    const file: OutFile = {
      ...quickFile(),
      read: async () => {
        reading.tell();
        await g.wait;
        throw new Error("the disk went away");
      },
    };
    const sending = a.sendWithFiles("see attached", [file], undefined, "kami", "a");
    await reading.seen;
    await a.switchShop("b");
    g.open();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
    expect(w.writes).toEqual([]);
  });

  it("says the file when an attach fails with no switch", async () => {
    const { w, a } = await shownA();
    const failing = w.holdAttach(true);
    failing.open();
    await expect(a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a")).rejects.toThrow(/notes\.txt/);
    expect(w.writes).toEqual([["chat.attach", "a"]]);
  });

  it("reads no file when the switch came while the chat it goes to was read (Home's Enter to a chat not opened yet)", async () => {
    const { w, a, store } = await shownA();
    expect(store.getState().chats.friren?.loaded).toBeFalsy();
    const opening = w.hold("chat.open:friren");
    const read = vi.fn(async () => btoa("hello"));
    const sending = a.sendTo("friren", "see attached", [{ ...quickFile(), read }], "a");
    await opening.arrived;
    await a.switchShop("b");
    opening.open();
    await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
    expect(read).not.toHaveBeenCalled();
    expect(w.writes).toEqual([]);
  });

  it("sends no words alone to a thread from a box of the workspace a switch is leaving", async () => {
    const { w, a } = await shownA();
    const held = w.holdSwitch();
    const switching = a.switchShop("b");
    await held.arrived;
    await expect(a.threadSendWithFiles("kami", "t1", "hello", [], undefined, "a")).rejects.toThrow(t("chat.notSentSwitching"));
    held.open();
    await switching;
    expect(w.writes).toEqual([]);
  });

  it("asks for the list of workspaces again when it is refused after a switch was answered and that list failed", async () => {
    const { w, a, store } = await shownA();
    w.failLists(1);
    await a.switchShop("b");
    // the runtime answered the switch, and the list that was to say where it is failed: the switch's end is unseen
    expect(store.getState().shops).toMatchObject({ current: "a", switching: "b" });
    const asked = w.lists();
    await expect(a.sendWithFiles("see attached", [quickFile()], undefined, "kami", "a")).rejects.toThrow(t("chat.notSentSwitching"));
    expect(w.lists()).toBe(asked + 1);
    // that list ends the switch, so a later press can go through
    await until(store, () => store.getState().shops.switching === null);
    expect(store.getState().shops.current).toBe("b");
    expect(w.writes).toEqual([]);
  });

  // Home's box sends through the store's own actions (pages/home.ts `sendAsk`), naming the workspace it was opened in.
  const fromHome: [string, (s: Store, files: OutFile[]) => Promise<unknown>][] = [
    ["opens the chat and sends (Enter)", (s, files) => s.actions.sendTo("kami", "see attached", files, "a")],
    ["sends and stays (Cmd+Enter)", (s, files) => s.actions.sendAway("kami", "see attached", files, "a")],
    ["starts a thread with it", (s, files) => s.actions.newThreadWith("kami", "see attached", false, { files, shop: "a" })],
  ];
  describe.each(fromHome)("Home's box that %s", (_way, go) => {
    it("sends nothing, makes no thread and opens nothing when the switch comes while a file is read", async () => {
      const { w, store } = await shownA();
      const f = slowFile();
      const sending = go(store, [f.file]);
      await f.started;
      await store.actions.switchShop("b");
      const view = store.getState().ui;
      f.release();
      await expect(sending).rejects.toThrow(t("chat.notSentMoved"));
      expect(w.writes).toEqual([]);
      expect(userRows(store)).toEqual([]);
      // the page the person is on in the other workspace stays as it was
      expect(store.getState().ui).toBe(view);
    });

    it("reaches the workspace it was made in when no switch comes", async () => {
      const { w, store } = await shownA();
      await go(store, [quickFile()]);
      expect(w.writes.filter(([, at]) => at !== "a")).toEqual([]);
      expect(w.writes.map(([op]) => op)).toContain("chat.send");
    });
  });
});

// A message typed while an answer runs is held and goes out when the answer ends (`sendHeld`). It is the workspace's it was held in.
describe("a held message with files and a workspace switch (item 375)", () => {
  beforeEach(() => setLang("en"));
  afterEach(() => clearDrafts());

  /** The store with an answer running in kami's chat, and a message with `file` held there. */
  async function heldInA(file: OutFile) {
    const s = await shownA();
    s.w.emit({ event: "turn.start", bot: "kami" });
    await tick();
    await s.a.sendWithFiles("see attached", [file], undefined, "kami", "a");
    expect(s.store.getState().chats.kami?.queue).toHaveLength(1);
    return s;
  }

  it("is not attached or sent when the switch comes while its file is read on its way out", async () => {
    const f = slowFile();
    const { w, a, store } = await heldInA(f.file);
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await f.started;
    await a.switchShop("b");
    f.release();
    await tick();
    await tick();
    expect(w.writes).toEqual([]);
    expect(userRows(store)).toEqual([]);
  });

  it("does not go while a switch is on its way, and goes in its own workspace once the switch is refused", async () => {
    const { w, a, store } = await heldInA(quickFile());
    const held = w.holdSwitch(true);
    const switching = a.switchShop("b");
    await held.arrived;
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await tick();
    await tick();
    expect(w.writes).toEqual([]);
    expect(store.getState().chats.kami?.queue).toHaveLength(1);
    held.open();
    await switching;
    await until(store, () => w.writes.length === 2);
    expect(w.writes).toEqual([
      ["chat.attach", "a"],
      ["chat.send", "a"],
    ]);
  });

  it("does not go to the other workspace once the switch ends: the switch takes the rows held in the one it left", async () => {
    const { w, a, store } = await heldInA(quickFile());
    const held = w.holdSwitch();
    const switching = a.switchShop("b");
    await held.arrived;
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await tick();
    held.open();
    await switching;
    await tick();
    await tick();
    expect(w.writes).toEqual([]);
    expect(store.getState().chats.kami?.queue ?? []).toEqual([]);
    expect(userRows(store)).toEqual([]);
  });

  it("is not attached or sent after a switch there and back while its file is read: its row went with the switch", async () => {
    const f = slowFile();
    const { w, a, store } = await heldInA(f.file);
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await f.started;
    await a.switchShop("b");
    await a.switchShop("a");
    f.release();
    await tick();
    await tick();
    expect(w.writes).toEqual([]);
    expect(userRows(store)).toEqual([]);
  });

  it("does not hold up the same member's held message in the workspace shown now while a read in the one left never ends", async () => {
    const f = slowFile();
    const { w, a, store } = await heldInA(f.file);
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await f.started;
    await a.switchShop("b");
    // in b, kami answers, and a message with a file is held there
    w.emit({ event: "turn.start", bot: "kami" });
    await tick();
    await a.sendWithFiles("for b", [quickFile("b.txt")], undefined, "kami", "b");
    expect(store.getState().chats.kami?.queue).toHaveLength(1);
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await until(store, () => w.writes.length === 2 && !store.getState().chats.kami?.queue?.length);
    expect(w.writes).toEqual([
      ["chat.attach", "b"],
      ["chat.send", "b"],
    ]);
    // the read in the workspace left ends at last, and nothing of it goes
    f.release();
    await tick();
    await tick();
    expect(w.writes).toHaveLength(2);
    expect(userRows(store)).toEqual(["for b"]);
  });

  it("says no failure of a read that failed after the switch: the workspace shown now never had its row", async () => {
    clearErrors();
    const g = gate();
    const reading = signal();
    const file: OutFile = {
      ...quickFile(),
      read: async () => {
        reading.tell();
        await g.wait;
        throw new Error("the disk went away");
      },
    };
    const { w, a } = await heldInA(file);
    w.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await reading.seen;
    await a.switchShop("b");
    g.open();
    await tick();
    await tick();
    expect(w.writes).toEqual([]);
    // Settings > Report a problem lists no failed send for it
    expect(recentErrors().filter((e) => e.text.includes("the disk went away"))).toEqual([]);
  });
});

// A new thread from Home's box (`newThreadWith`): the thread is made, its picks are set and its first message goes, each a request the runtime
// takes for the workspace it shows when it arrives.
describe("a new thread made across a workspace switch (item 375)", () => {
  beforeEach(() => setLang("en"));
  afterEach(() => clearDrafts());

  it("lists, opens and sets nothing of a thread made while the switch came, and sends nothing to it", async () => {
    const { w, store } = await shownA();
    const held = w.hold("thread.create");
    const making = store.actions.newThreadWith("kami", "hello", false, { shop: "a", choice: { model: "m2" } });
    await held.arrived;
    await store.actions.switchShop("b");
    const view = store.getState().ui;
    held.open();
    await expect(making).rejects.toThrow(t("chat.notSentMoved"));
    // made in the workspace it was asked in, and nothing more reached either workspace: no pick, no message
    expect(w.writes).toEqual([["thread.create", "a"]]);
    expect((store.getState().threads.kami ?? []).map((r) => r.thread)).toEqual([]);
    expect(store.getState().chats[threadKey("kami", "t1")]).toBeUndefined();
    expect(store.getState().ui).toBe(view);
  });

  it("sends no first message when the switch came while its picks were set", async () => {
    const { w, store } = await shownA();
    const held = w.hold("agent.set");
    const making = store.actions.newThreadWith("kami", "hello", false, { shop: "a", choice: { model: "m2" } });
    await held.arrived;
    await store.actions.switchShop("b");
    held.open();
    await expect(making).rejects.toThrow(t("chat.notSentMoved"));
    expect(w.writes).toEqual([
      ["thread.create", "a"],
      ["agent.set", "a"],
    ]);
    // the box the runtime answered with is the other workspace's chat's now, and is put on no box shown
    expect(store.getState().agentBox[threadKey("kami", "t1")]).toBeUndefined();
  });

  it("puts the picks the runtime set on the new thread's box when no switch comes", async () => {
    const { store } = await shownA();
    await expect(store.actions.newThreadWith("kami", "hello", false, { shop: "a", choice: { model: "m2" } })).resolves.toEqual({ thread: "t1", refused: null });
    expect(store.getState().agentBox[threadKey("kami", "t1")]).toMatchObject({ model: "m2" });
  });

  // The thread is made by the store's own `actions.newThread`, as the store calls itself, which is the seam the browser tests hold open or make
  // fail (e2e/home-box.spec.ts): whatever stands there, a switch while it waits stops the send.
  const standIn = (store: Awaited<ReturnType<typeof shownA>>["store"], answer?: string | null) => {
    const real = store.actions.newThread;
    const calls: unknown[][] = [];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    store.actions.newThread = async (...a: Parameters<typeof real>) => {
      calls.push(a);
      await gate;
      return answer === undefined ? real.apply(store.actions, a) : answer;
    };
    return { calls, open };
  };

  it("makes no thread when the switch came while the store's own newThread was held", async () => {
    const { w, store } = await shownA();
    const held = standIn(store);
    const making = store.actions.newThreadWith("kami", "hello", false, { shop: "a" });
    await tick();
    expect(held.calls).toHaveLength(1);
    await store.actions.switchShop("b");
    held.open();
    await expect(making).rejects.toThrow(t("chat.notSentMoved"));
    // nothing reached either workspace: the thread was not asked for in the one shown by then
    expect(w.writes).toEqual([]);
    expect((store.getState().threads.kami ?? []).map((r) => r.thread)).toEqual([]);
  });

  it("says the switch, and not that no thread was made, when a stand-in for newThread fails after a switch came", async () => {
    const { w, store } = await shownA();
    const held = standIn(store, null);
    const making = store.actions.newThreadWith("kami", "hello", false, { shop: "a" });
    await tick();
    await store.actions.switchShop("b");
    held.open();
    await expect(making).rejects.toThrow(t("chat.notSentMoved"));
    expect(w.writes).toEqual([]);
  });

  it("goes on through the store's own newThread when no switch comes", async () => {
    const { w, store } = await shownA();
    const held = standIn(store);
    const making = store.actions.newThreadWith("kami", "hello", false, { shop: "a" });
    await tick();
    held.open();
    await expect(making).resolves.toEqual({ thread: "t1", refused: null });
    expect(held.calls).toHaveLength(1);
    expect(w.writes).toEqual([
      ["thread.create", "a"],
      ["chat.send", "a"],
    ]);
  });

  it("sends nothing to a thread made before a switch there and back, once its file was attached", async () => {
    const { w, store } = await shownA();
    const held = w.hold("thread.create");
    const making = store.actions.newThreadWith("kami", "see attached", false, { files: [quickFile()], shop: "a" });
    await held.arrived;
    await store.actions.switchShop("b");
    await store.actions.switchShop("a");
    held.open();
    await expect(making).rejects.toThrow(t("chat.notSentSwitchBegan"));
    expect(w.writes).toEqual([
      ["chat.attach", "a"],
      ["thread.create", "a"],
    ]);
  });

  it("resolves to the thread once its first message went, and says a refused pick in no chat of the workspace shown since", async () => {
    const { w, store } = await shownA();
    // the agent refuses the pick at once, and the first message is answered only after the switch
    w.hold("agent.set", true).open();
    const sent = w.hold("chat.send");
    const making = store.actions.newThreadWith("kami", "hello", false, { shop: "a", choice: { model: "m2" } });
    await sent.arrived;
    await store.actions.switchShop("b");
    sent.open();
    await expect(making).resolves.toEqual({ thread: "t1", refused: null });
    expect(w.writes).toEqual([
      ["thread.create", "a"],
      ["agent.set", "a"],
      ["chat.send", "a"],
    ]);
    expect((store.getState().chats[threadKey("kami", "t1")]?.items ?? []).filter((i) => i.kind === "system")).toEqual([]);
  });

  it("says a refused pick in the thread when no switch comes", async () => {
    const { w, store } = await shownA();
    w.hold("agent.set", true).open();
    await expect(store.actions.newThreadWith("kami", "hello", false, { shop: "a", choice: { model: "m2" } })).resolves.toEqual({ thread: "t1", refused: null });
    expect((store.getState().chats[threadKey("kami", "t1")]?.items ?? []).filter((i) => i.kind === "system")).toHaveLength(1);
  });
});

// The whole way, as a member's chat wires its box (Chat.tsx): the box checks each file's first byte after Send, and the person switches
// meanwhile. The message must reach neither workspace's team, and what it held comes back to the box of the workspace it was written in.
describe("a member's chat box whose files are checked across a switch (item 375)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let slice: { mockRestore(): void } | null = null;
  const kami: Bot = { name: "kami", display_name: "kami", is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const chips = () => [...host.querySelectorAll('[data-testid="attach-chip"]')].map((c) => c.getAttribute("data-name"));
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const enter = () =>
    act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
  const paste = (...files: File[]) =>
    act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { files } });
      box().dispatchEvent(event);
    });

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    slice?.mockRestore();
    slice = null;
    clearDrafts();
  });

  it("sends to neither workspace, leaves the other's box empty, and is back in its own box with its file on the way back", async () => {
    const { w, store } = await shownA();
    // each file is asked for one byte first, which jsdom cannot answer: held here until the person has switched
    const probe = gate();
    const asked = signal();
    slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(
      () =>
        ({
          arrayBuffer: async () => {
            asked.tell();
            await probe.wait;
            return new ArrayBuffer(1);
          },
        }) as unknown as Blob,
    );
    await act(async () => {
      root.render(
        <Composer
          key="kami"
          bot={kami}
          running={false}
          offline={false}
          onSend={() => undefined}
          onStop={() => undefined}
          onSendFiles={(text, files, how, _key, _taken, shop) => store.actions.sendWithFiles(text, files, how, "kami", shop)}
        />,
      );
    });
    await paste(new File(["hello"], "notes.txt"));
    await type("see attached");
    await enter();
    await asked.seen;
    await act(async () => store.actions.switchShop("b"));
    expect(box().value).toBe("");
    expect(chips()).toEqual([]);
    await act(async () => probe.open());
    await act(async () => tick());
    expect(w.writes).toEqual([]);
    expect(userRows(store)).toEqual([]);
    // nothing of it came to the box shown now
    expect(box().value).toBe("");
    expect(chips()).toEqual([]);
    await act(async () => store.actions.switchShop("a"));
    expect(box().value).toBe("see attached");
    expect(chips()).toEqual(["notes.txt"]);
  });

  it("gives its words and file back, and sends nothing, after a switch there and back while its file was attached", async () => {
    const { w, store } = await shownA();
    slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(() => ({ arrayBuffer: async () => new ArrayBuffer(1) }) as unknown as Blob);
    const held = w.holdAttach();
    await act(async () => {
      root.render(
        <Composer
          key="kami"
          bot={kami}
          running={false}
          offline={false}
          onSend={() => undefined}
          onStop={() => undefined}
          onSendFiles={(text, files, how, _key, _taken, shop) => store.actions.sendWithFiles(text, files, how, "kami", shop)}
        />,
      );
    });
    await paste(new File(["hello"], "notes.txt"));
    await type("see attached");
    await enter();
    await held.arrived;
    await act(async () => store.actions.switchShop("b"));
    await act(async () => store.actions.switchShop("a"));
    await act(async () => held.open());
    await act(async () => tick());
    expect(w.writes).toEqual([["chat.attach", "a"]]);
    expect(userRows(store)).toEqual([]);
    // what the send took is the box's again, as after any send that did not go
    expect(box().value).toBe("see attached");
    expect(chips()).toEqual(["notes.txt"]);
  });

  it("keeps its words and file and says a switch began, when a switch the runtime refused came while its file was attached", async () => {
    const { w, store } = await shownA();
    slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(() => ({ arrayBuffer: async () => new ArrayBuffer(1) }) as unknown as Blob);
    const held = w.holdAttach();
    await act(async () => {
      root.render(
        <Composer
          key="kami"
          bot={kami}
          running={false}
          offline={false}
          onSend={() => undefined}
          onStop={() => undefined}
          onSendFiles={(text, files, how, _key, _taken, shop) => store.actions.sendWithFiles(text, files, how, "kami", shop)}
        />,
      );
    });
    await paste(new File(["hello"], "notes.txt"));
    await type("see attached");
    await enter();
    await held.arrived;
    const refused = w.holdSwitch(true);
    let switching!: Promise<void>;
    await act(async () => {
      switching = store.actions.switchShop("b");
      await refused.arrived;
    });
    await act(async () => {
      refused.open();
      await switching;
    });
    // the same workspace is shown, so the box was not made again, and it says why the message did not go
    expect(store.getState().shops).toMatchObject({ current: "a", switching: null });
    await act(async () => held.open());
    await act(async () => tick());
    expect(w.writes).toEqual([["chat.attach", "a"]]);
    expect(userRows(store)).toEqual([]);
    expect(box().value).toBe("see attached");
    expect(chips()).toEqual(["notes.txt"]);
    expect(host.querySelector('[data-testid="attach-error"]')?.textContent).toBe(t("chat.notSentSwitchBegan"));
  });

  // Words alone, as a member's chat and a thread's wire their box (Chat.tsx, ThreadChat.tsx).
  const wordsBox = (store: Store) => (
    <Composer
      key="kami"
      bot={kami}
      running={false}
      offline={false}
      onSend={(text, how, _key, shop) => sendWords(store.actions, shop, () => void store.actions.send(text, how, true))}
      onStop={() => undefined}
    />
  );

  it("keeps words alone typed while a switch is on its way, says why, and sends them nowhere", async () => {
    const { w, store } = await shownA();
    await act(async () => root.render(wordsBox(store)));
    const held = w.holdSwitch();
    let switching!: Promise<void>;
    await act(async () => {
      switching = store.actions.switchShop("b");
      await held.arrived;
    });
    await type("hello there");
    await enter();
    expect(box().value).toBe("hello there");
    expect(host.querySelector('[data-testid="attach-error"]')?.textContent).toBe(t("chat.notSentSwitching"));
    expect(w.writes).toEqual([]);
    await act(async () => {
      held.open();
      await switching;
    });
    expect(w.writes).toEqual([]);
  });

  it("sends words alone at once in its own workspace, and the box clears", async () => {
    const { w, store } = await shownA();
    await act(async () => root.render(wordsBox(store)));
    await type("hello there");
    await enter();
    await act(async () => tick());
    expect(box().value).toBe("");
    expect(w.writes).toEqual([["chat.send", "a"]]);
    expect(userRows(store)).toEqual(["hello there"]);
  });
});
