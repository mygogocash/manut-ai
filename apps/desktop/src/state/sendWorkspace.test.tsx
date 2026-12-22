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
import { Composer } from "../chat/parts/Composer";
import { setLang, t } from "../i18n";
import type { BridgeStatus } from "../lib/bridge";
import type { Bot, BridgeEvent } from "../lib/protocol";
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

/** A runtime with two workspaces, `a` shown first, one member (`kami`) and its thread `t1`. Every write (`chat.attach`, `chat.send`,
 *  `thread.create`) is recorded with the workspace shown when it arrived (`writes`), which is the one the runtime takes it for. A switch moves
 *  the runtime as `shops.switch` arrives; `holdSwitch` holds its answer until the gate opens, so the app's switch is on its way meanwhile, and
 *  with `refuse` it is refused and the runtime stays. `holdAttach` holds `chat.attach`'s answer the same way. */
function twoWorkspaces() {
  let anyH: ((ev: BridgeEvent) => void) | null = null;
  let statusH: ((s: BridgeStatus) => void) | null = null;
  const writes: [string, string][] = [];
  let shown = "a";
  let switchHold: { wait: Promise<void>; refuse: boolean; arrived: () => void } | null = null;
  let attachHold: { wait: Promise<void>; arrived: () => void } | null = null;
  const bridge: BridgeLike = {
    connect: async () => statusH?.("open"),
    onAny: (h) => ((anyH = h), () => {}),
    onStatus: (h) => ((statusH = h), () => {}),
    request: (async (op: string, params: Record<string, unknown>) => {
      switch (op) {
        case "hello":
          return { bridge: "mock", version: "0", hermes: { home: "/h" } };
        case "bots.list":
          return { bots: [{ name: "kami", display_name: "kami", is_default: false, model: "m", provider: "p", description: "", status: "online", running: false }] };
        case "chat.open":
          return { session_id: `s-${params.bot}`, messages: [], running: false, model: "m", provider: "p", reasoning: "high" };
        case "shops.list":
          return { shops: [{ id: "a", name: "A", owner: "Fon", role: "owner" }, { id: "b", name: "B", owner: "Fon", role: "owner" }], current: shown, left: [] };
        case "shops.switch": {
          const hold = switchHold;
          if (!hold?.refuse) shown = String(params.shop);
          hold?.arrived();
          if (hold) await hold.wait;
          if (hold?.refuse) throw { code: "not_found", message: "no such shop" };
          return {};
        }
        case "chat.attach": {
          writes.push([op, shown]);
          const hold = attachHold;
          hold?.arrived();
          if (hold) await hold.wait;
          return { kind: "file", name: params.name, text: "", ref_text: `@file:${String(params.name)}` };
        }
        case "chat.send":
          writes.push([op, shown]);
          return { input_id: `i-${writes.length}` };
        case "thread.create":
          writes.push([op, shown]);
          return { thread: "t1", title: "", cwd: "", started_at: 0, running: false, needs: false, message_count: 0, model: "m", provider: "p", reasoning: "high" };
        case "elsewhere.list":
          return { sessions: [] };
        case "routines.list":
          return { routines: [] };
        default:
          return {};
      }
    }) as BridgeLike["request"],
  };
  return {
    bridge,
    writes,
    emit: (ev: BridgeEvent) => anyH!(ev),
    /** Holds the next `shops.switch`'s answer: `arrived` resolves once it has reached the runtime, `open` lets it answer. */
    holdSwitch(refuse = false) {
      const g = gate();
      const s = signal();
      switchHold = { wait: g.wait, refuse, arrived: s.tell };
      return { arrived: s.seen, open: g.open };
    },
    holdAttach() {
      const g = gate();
      const s = signal();
      attachHold = { wait: g.wait, arrived: s.tell };
      return { arrived: s.seen, open: g.open };
    },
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
});
