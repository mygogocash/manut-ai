// Switching chats from kept ones (item 278c, docs/multi-machine.md part 13) in the shared client (src/remote.ts), against a
// machine a test answers by hand: up to eight chats kept in memory with their cursors, shown at once "As of" a time with their
// asks waiting for the machine, caught up on opening, `compact` sent only to a machine that says it takes it, each answer
// applied to the chat it names and never backwards, and everything let go with the greyed view, on Forget and on Revoke.
// Each test names the guard it holds; each was checked by taking its guard out and seeing the test fail.
import { DEFAULT_GRANT, importSharedSecret, type Grant } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import type { PairResult } from "../src/pair";
import { CLEAR_MS, KEPT_CHATS, MacRemote, type MacBackend, type MacView } from "../src/remote";
import type { MacLink, Message, SessionEnd } from "../src/session";
import { memoryVault, type PairedMac } from "../src/vault";
import { type AskView, type ChatEvent, type ChatView, type Cursor, type MessageView, applyEvent } from "../src/wire";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const DEVICE = "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D";

const APPROVAL: AskView = { kind: "approval", id: "req-1", revision: 1, open: true, ts: 2, title: "Send a LINE broadcast", command: "line broadcast --to all", offers: ["once", "deny"] };
const QUESTION: AskView = { kind: "question", id: "q-1", revision: 1, open: true, ts: 3, question: "Which day should the sale start", choices: ["Friday", "Saturday"] };

const BUDDY: ChatView = {
  chat: "buddy",
  title: "Shop launch plan",
  state: "needs_you",
  step: null,
  messages: [{ id: "m1", role: "user", text: "Send the sale to everyone", ts: 1 }],
  asks: [APPROVAL, QUESTION],
};
const KIT: ChatView = { chat: "kit", title: "Kit", state: "done", step: null, messages: [{ id: "k1", role: "assistant", text: "All done", ts: 1 }], asks: [] };
/// A coding chat, the only kind whose lane has files to list (item 278h).
const LANE: ChatView = { chat: "agent:fix-cart", title: "Fix the cart", state: "working", step: null, messages: [{ id: "l1", role: "assistant", text: "Looking at the cart", ts: 1 }], asks: [] };
const WORK: Grant = { level: "work", terminal: false, manage: false };

const message = (id: string, text: string): MessageView => ({ id, role: "assistant", text, ts: 5 });
const said = (id: string, text: string): ChatEvent => ({ k: "message", message: message(id, text) });

/// What `chatChanges` (apps/desktop/src/remote/project.ts) makes of a chat and the events since a cursor.
function changesOf(view: ChatView, events: readonly ChatEvent[]) {
  const messages = new Set(events.flatMap((e) => (e.k === "message" ? [e.message.id] : [])));
  const asks = new Set(events.flatMap((e) => (e.k === "ask" ? [e.ask.id] : [])));
  return {
    chat: view.chat,
    title: view.title,
    state: view.state,
    step: view.step,
    order: { messages: view.messages.map((m) => m.id), asks: view.asks.map((a) => a.id) },
    messages: view.messages.filter((m) => messages.has(m.id)),
    asks: view.asks.filter((a) => asks.has(a.id)),
  };
}

/// The machine, as a test plays it: its chats, each with a journal that numbers every change, and the answers it gives to
/// `open` and `catchup` from them. A change it makes is numbered at once and reaches the client only when the test pushes it,
/// which is how a test holds a message back from a chat out of front.
class StandInMac {
  /// Says `compact: true` in its status, and answers a `catchup` that asks for it with the chat's changes.
  compact = false;
  /// Offers the lane's files: Work, and a list of one path.
  files = false;
  readonly journal = "j1";
  readonly views = new Map<string, ChatView>();
  /// Chats the machine no longer has.
  readonly gone = new Set<string>();
  readonly #log = new Map<string, { event: ChatEvent; seq: number }[]>();
  readonly #held = new Map<string, { gate: Promise<void>; when: "asked" | "released" }>();
  readonly #next = new Map<string, Message>();
  readonly #gates = new Map<string, Promise<void>>();

  add(view: ChatView): void {
    this.views.set(view.chat, view);
    this.#log.set(view.chat, []);
  }

  seq(chat: string): number {
    return this.#log.get(chat)?.at(-1)?.seq ?? 0;
  }

  /// The chat changes: numbered in its journal. Returns the number, for the test to push the event with or to hold it back.
  change(chat: string, event: ChatEvent): number {
    const seq = this.seq(chat) + 1;
    this.#log.get(chat)!.push({ event, seq });
    this.views.set(chat, applyEvent(this.views.get(chat)!, event));
    return seq;
  }

  /// The next `open` or `catchup` of the chat waits until the returned function is called. By default it is answered as the chat
  /// stands when it is asked and delivered late (a slow link); with `released` the machine takes it up only then (a slow machine),
  /// so what it numbered in between is in the answer.
  hold(chat: string, when: "asked" | "released" = "asked"): () => void {
    let release!: () => void;
    this.#held.set(chat, { gate: new Promise<void>((resolve) => (release = resolve)), when });
    return release;
  }

  /// The next `open` or `catchup` of the chat is answered with this, whatever the journal says.
  answerNext(chat: string, answer: Message): void {
    this.#next.set(chat, answer);
  }

  /// The next request of this kind (a `stop`, say) waits until the returned function is called.
  holdRequest(kind: string): () => void {
    let release!: () => void;
    this.#gates.set(kind, new Promise<void>((resolve) => (release = resolve)));
    return release;
  }

  readonly answer = (request: Message): Message | Promise<Message> => {
    const chat = typeof request.chat === "string" ? request.chat : "";
    const gate = this.#gates.get(String(request.t));
    if (gate) {
      this.#gates.delete(String(request.t));
      return gate.then(() => this.answer(request));
    }
    if (request.t === "status") return this.#status();
    if (request.t === "list") {
      return { t: "chats", chats: [...this.views.values()].map((v, i) => ({ chat: v.chat, title: v.title, state: v.state, updatedAt: i + 1 })) };
    }
    if (request.t === "files_list") return { t: "files_list", files: { paths: ["src/cart.ts"], cut: false } };
    if (request.t !== "open" && request.t !== "catchup") return { t: "done" };
    const answerNow = (): Message => {
      const reply = this.#next.get(chat) ?? this.#reply(request, chat);
      this.#next.delete(chat);
      return reply;
    };
    const held = this.#held.get(chat);
    this.#held.delete(chat);
    if (!held) return answerNow();
    if (held.when === "released") return held.gate.then(answerNow);
    const reply = answerNow();
    return held.gate.then(() => reply);
  };

  #status(): Message {
    return {
      t: "status",
      status: { name: "Practice Mac", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 1_000_000_000 }, agents: [] },
      grant: this.files ? WORK : DEFAULT_GRANT,
      requests: ["list", "open", "catchup", "allow", "reply", "stop", "status", "notify", ...(this.files ? ["files_list"] : [])],
      binding: "binding",
      ...(this.compact ? { compact: true } : {}),
    };
  }

  #reply(request: Message, chat: string): Message {
    const view = this.views.get(chat);
    if (!view || this.gone.has(chat)) return { t: "refused", request: request.t, reason: "no_chat" };
    const cursor: Cursor = { journal: this.journal, seq: this.seq(chat) };
    const whole = { t: "chat", view, cursor };
    const since = request.cursor as Cursor | null;
    if (request.t === "open" || !since || since.journal !== this.journal) return whole;
    const events = (this.#log.get(chat) ?? []).filter((l) => l.seq > since.seq);
    if (request.compact === true && this.compact) return { t: "changes", chat, changes: changesOf(view, events.map((l) => l.event)), cursor };
    return { t: "events", chat, events: events.map((l) => ({ event: l.event, cursor: { journal: this.journal, seq: l.seq } })), cursor };
  }
}

/// A session with the machine: every request it was sent, and the machine's answer to each.
class FakeLink implements MacLink {
  readonly sent: Message[] = [];
  onEvent: ((message: Message) => void) | null = null;
  onEnd: ((end: SessionEnd) => void) | null = null;
  onRoad: ((road: { name: string; port: number } | null) => void) | null = null;
  closed = false;
  readonly #mac: StandInMac;

  constructor(mac: StandInMac) {
    this.#mac = mac;
  }

  async request(request: Message): Promise<Message | null> {
    if (this.closed) return null;
    this.sent.push(request);
    return this.#mac.answer(request);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why: "closed" });
  }

  drop(why: SessionEnd["why"]): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why } as SessionEnd);
  }

  /// The machine sends one event of a chat, with the journal's number for it.
  push(chat: string, event: ChatEvent, seq: number): void {
    this.onEvent?.({ t: "event", chat, event, cursor: { journal: "j1", seq } });
  }
}

async function setup(options: { compact?: boolean; files?: boolean; chats?: readonly ChatView[] } = {}) {
  const clock = new ManualClock();
  const vault = memoryVault();
  const passkeys = new StandInPasskeys();
  const mac = new StandInMac();
  mac.compact = options.compact ?? false;
  mac.files = options.files ?? false;
  for (const view of options.chats ?? [BUDDY, KIT]) mac.add(view);
  const links: FakeLink[] = [];
  let refused: SessionEnd | null = null;
  const paired: PairedMac = {
    hostId: "H".repeat(43),
    deviceId: DEVICE,
    doorToken: new Uint8Array(32),
    k: await importSharedSecret(new Uint8Array(32).fill(7)),
    credentialId: passkeys.credentialId,
    rpId: "phone.manut.test",
    pairedAt: 0,
  };
  await vault.save(paired);
  const backend: MacBackend = {
    relay: async () => "on",
    vault,
    passkeys,
    now: () => clock.now,
    timers: clock,
    pair: async (): Promise<PairResult> => ({ ok: true, mac: paired }),
    connect: async () => {
      if (refused) return { ok: false, end: refused };
      const link = new FakeLink(mac);
      links.push(link);
      return { ok: true, link };
    },
  };
  const remote = new MacRemote(backend);
  await remote.start();
  await settle();
  return { remote, clock, mac, links, link: () => links.at(-1)!, refuse: (end: SessionEnd | null) => (refused = end) };
}

const paired = (view: MacView) => {
  if (view.phase !== "paired") throw new Error(`not paired: ${view.phase}`);
  return view;
};

/// The requests of these kinds a link was sent, in order.
const asked = (link: FakeLink, ...kinds: string[]) => link.sent.filter((m) => kinds.includes(String(m.t)));
const answers = (link: FakeLink) => asked(link, "allow", "reply");
const texts = (view: MacView) => paired(view).open!.view.messages.map((m) => m.text);

describe("going back to a kept chat", () => {
  it("shows it at once while the link is down, as of when the machine last answered for it, with its asks and nothing to answer them with", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    const opened = t.clock.now;
    t.clock.advance(1_000);
    // The machine says one more thing of buddy while it is on screen: that is the last word it said of it.
    const drafted = said("m2", "I drafted it");
    t.link().push("buddy", drafted, t.mac.change("buddy", drafted));
    const left = t.clock.now;
    expect(left).not.toBe(opened);
    t.clock.advance(1_000);
    await t.remote.openChat("kit");
    // The machine said something after the person left buddy, which is not a word about buddy.
    expect(paired(t.remote.view).confirmedAt).not.toBe(left);
    t.refuse({ why: "lost" });
    t.link().drop("lost");
    await t.remote.openChat("buddy");
    const view = paired(t.remote.view);
    expect(view.link).toBe("down");
    expect(view.open).toMatchObject({ loaded: true, current: false, asOf: left, view: { chat: "buddy" } });
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    expect(view.open!.view.asks.map((a) => a.id)).toEqual(["req-1", "q-1"]);
    await t.remote.allowOnce("req-1");
    await t.remote.no("req-1");
    await t.remote.answer("q-1", "Friday");
    expect(answers(t.link())).toEqual([]);
  });

  it("sends a catchup with the kept cursor on a switch back while the link is up, and offers its asks only once the machine has answered for it", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    const first = said("m2", "I drafted it");
    t.link().push("buddy", first, t.mac.change("buddy", first));
    await t.remote.openChat("kit");
    // The machine holds this one back: buddy is out of front, and it is numbered and not sent.
    t.mac.change("buddy", said("m3", "It goes at noon"));
    const release = t.mac.hold("buddy");
    const back = t.remote.openChat("buddy");
    await settle();
    // Shown at once as it was left, and caught up from the cursor it was left at.
    expect(asked(t.link(), "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 1 } }]);
    expect(paired(t.remote.view).open).toMatchObject({ loaded: true, current: false });
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    // Its asks wait for the machine: an ask may have been settled there meanwhile.
    await t.remote.allowOnce("req-1");
    await t.remote.no("req-1");
    await t.remote.answer("q-1", "Friday");
    expect(answers(t.link())).toEqual([]);
    release();
    await back;
    expect(paired(t.remote.view).open).toMatchObject({ current: true });
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it", "It goes at noon"]);
    await t.remote.no("req-1");
    expect(answers(t.link())).toEqual([{ t: "reply", chat: "buddy", ask: "req-1", revision: 1, no: true }]);
  });

  it("keeps a chat that was left for the list, and catches it up from its cursor when it is opened again", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    t.remote.closeChat();
    expect(paired(t.remote.view).open).toBeNull();
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "open", "catchup")).toEqual([{ t: "open", chat: "buddy" }, { t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 } }]);
  });
});

describe("a chat out of front", () => {
  it("keeps its cursor where it was when the machine holds a message back and sends a state event of it, and going back brings the message", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    // As the machine behaved before it sent only state events of a chat out of front, a message is sent in order...
    const early = said("m2", "I drafted it");
    t.link().push("buddy", early, t.mac.change("buddy", early));
    // ...and then, as it does now, a message is held back (numbered, not sent) and a state event of the chat is sent after it.
    t.mac.change("buddy", said("m3", "It goes at noon"));
    const state: ChatEvent = { k: "state", state: "working", step: "Sending", title: BUDDY.title };
    t.link().push("buddy", state, t.mac.change("buddy", state));
    // The chat's row follows its state event, and nothing else of the chat on screen changes.
    expect(paired(t.remote.view).chats!.find((r) => r.chat === "buddy")!.state).toBe("working");
    expect(paired(t.remote.view).open!.view.chat).toBe("kit");
    await t.remote.openChat("buddy");
    // The kept cursor was not moved by any of them: the catch-up is from the number the chat was left at.
    expect(asked(t.link(), "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 } }]);
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it", "It goes at noon"]);
    expect(paired(t.remote.view).open!.view).toMatchObject({ state: "working", step: "Sending" });
  });

  it("applies the events of the chat on screen in order, and asks again after a gap", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    const events = ["a", "b", "c"].map((id) => said(id, `Words ${id}`));
    const [seqA, seqB, seqC] = events.map((e) => t.mac.change("buddy", e));
    t.link().push("buddy", events[0]!, seqA!);
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "Words a"]);
    // A number is missing: the event is not applied, and the machine is asked for what came after the cursor held.
    t.link().push("buddy", events[2]!, seqC!);
    await settle();
    expect(asked(t.link(), "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: seqA! } }]);
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "Words a", "Words b", "Words c"]);
    expect(seqB).toBe(2);
  });
});

describe("answers that cross a switch", () => {
  it("updates the chat a late answer names, though another is on screen, and shows it at once on going back", async () => {
    const t = await setup();
    const release = t.mac.hold("buddy");
    const first = t.remote.openChat("buddy");
    await settle();
    await t.remote.openChat("kit");
    release();
    await first;
    await settle();
    // Kit stays on screen as it was; the answer was for buddy.
    expect(paired(t.remote.view).open).toMatchObject({ view: { chat: "kit" }, current: true });
    // Buddy's kept copy is the late answer's, with its cursor: shown before the machine answers again, and caught up from it.
    const hold = t.mac.hold("buddy");
    const back = t.remote.openChat("buddy");
    await settle();
    expect(paired(t.remote.view).open).toMatchObject({ view: { chat: "buddy" }, loaded: true, current: false });
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone"]);
    expect(asked(t.link(), "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 } }]);
    hold();
    await back;
  });

  it("never moves a chat backwards: an answer for an earlier cursor that comes after a later one is let go", async () => {
    const t = await setup();
    // The first asking is answered with the chat as it stands now (number 0), and delivered late.
    const release = t.mac.hold("buddy");
    const first = t.remote.openChat("buddy");
    await settle();
    // The chat moves on, and a second asking is answered at once with it as it then stands (number 1).
    t.mac.change("buddy", said("m2", "I drafted it"));
    await t.remote.openChat("kit");
    await t.remote.openChat("buddy");
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    release();
    await first;
    await settle();
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    // The cursor stayed at the later number too.
    await t.remote.openChat("kit");
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "catchup").at(-1)).toEqual({ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 1 } });
  });

  it("brings the chat on screen up to date by an answer that crossed a drop and a redial, and offers no ask until it has", async () => {
    const t = await setup({ compact: true });
    await t.remote.openChat("buddy");
    t.link().drop("lost");
    expect(paired(t.remote.view).open).toMatchObject({ loaded: true, current: false });
    const release = t.mac.hold("buddy");
    t.clock.advance(1_000);
    await settle();
    // The link is up again and the machine has not answered for the chat on it yet.
    expect(paired(t.remote.view)).toMatchObject({ link: "live" });
    expect(paired(t.remote.view).open).toMatchObject({ current: false });
    await t.remote.no("req-1");
    expect(answers(t.link())).toEqual([]);
    // Its own words come first, since they say whether it takes `compact`, which the catch-up after a redial then asks for.
    expect(t.link().sent.map((m) => m.t)).toEqual(["status", "catchup"]);
    expect(t.link().sent[1]).toEqual({ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 }, compact: true });
    release();
    await settle();
    expect(t.link().sent.map((m) => m.t)).toEqual(["status", "catchup", "list"]);
    expect(paired(t.remote.view).open).toMatchObject({ current: true });
    await t.remote.no("req-1");
    expect(answers(t.link())).toHaveLength(1);
  });
});

describe("what the screen holds of a chat", () => {
  it("is carried across the kept copy changing, and is not shown on another chat after a switch", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    const release = t.mac.holdRequest("stop");
    const stopping = t.remote.stop();
    await settle();
    expect(paired(t.remote.view).open).toMatchObject({ view: { chat: "buddy" }, stopping: true });
    // An event changes the kept copy meanwhile: the Stop still in flight is not lost with it.
    const drafted = said("m2", "I drafted it");
    t.link().push("buddy", drafted, t.mac.change("buddy", drafted));
    expect(paired(t.remote.view).open).toMatchObject({ stopping: true });
    // Another chat is not told it is stopping.
    await t.remote.openChat("kit");
    expect(paired(t.remote.view).open).toMatchObject({ view: { chat: "kit" }, stopping: false, stopNote: null });
    release();
    await stopping;
    expect(paired(t.remote.view).open).toMatchObject({ view: { chat: "kit" }, stopping: false, stopNote: null });
  });
});

describe("an answer with a gap", () => {
  it("is not asked for again when its chat is out of front, which would take the place in front from the chat being read", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.mac.change("buddy", said("m2", "I drafted it"));
    // The machine answers with events that do not follow the kept cursor (number 0): the first it names is number 5.
    t.mac.answerNext("buddy", { t: "events", chat: "buddy", events: [{ event: said("m9", "Later"), cursor: { journal: "j1", seq: 5 } }], cursor: { journal: "j1", seq: 5 } });
    const release = t.mac.hold("buddy");
    const back = t.remote.openChat("buddy");
    await settle();
    await t.remote.openChat("kit");
    release();
    await back;
    await settle();
    expect(asked(t.link(), "open", "catchup").filter((m) => m.chat === "buddy").map((m) => m.t)).toEqual(["open", "catchup"]);
    // Nothing was applied and the chat is not said to be as of now: going back catches it up from the cursor it was left at.
    expect(paired(t.remote.view).open!.view.chat).toBe("kit");
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "catchup").at(-1)).toEqual({ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 } });
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
  });

  it("is asked for again when its chat is on screen", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    t.mac.change("buddy", said("m2", "I drafted it"));
    t.mac.answerNext("buddy", { t: "events", chat: "buddy", events: [{ event: said("m9", "Later"), cursor: { journal: "j1", seq: 5 } }], cursor: { journal: "j1", seq: 5 } });
    await t.remote.openChat("buddy");
    await settle();
    expect(asked(t.link(), "catchup").map((m) => m.cursor)).toEqual([{ journal: "j1", seq: 0 }, { journal: "j1", seq: 0 }]);
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    expect(paired(t.remote.view).open).toMatchObject({ current: true });
  });
});

describe("compact", () => {
  it("is asked only of a machine that says it takes it, and the chat is built from its changes", async () => {
    const t = await setup({ compact: true });
    expect(paired(t.remote.view).machine?.compact).toBe(true);
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.mac.change("buddy", said("m2", "I drafted it"));
    // The approval was allowed at the machine meanwhile: the changes carry it, as it is now.
    t.mac.change("buddy", { k: "ask", ask: { ...APPROVAL, revision: 2, open: false, outcome: "allowed" } });
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 }, compact: true }]);
    expect(paired(t.remote.view).open).toMatchObject({ current: true });
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    expect(paired(t.remote.view).open!.view.asks.map((a) => [a.id, a.open])).toEqual([["req-1", false], ["q-1", true]]);
  });

  it("is never sent to a machine that did not say it takes it, even if the machine would answer it", async () => {
    const t = await setup();
    expect(paired(t.remote.view).machine?.compact).toBeUndefined();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    // A machine that said nothing of it is given the plain catchup, and answers with the events since the cursor.
    t.mac.compact = true;
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "catchup")).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 } }]);
  });

  it("asks for the whole chat when the changes do not fit the kept copy, if the chat is on screen", async () => {
    const t = await setup({ compact: true });
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.mac.change("buddy", said("m2", "I drafted it"));
    // The machine's order names a message that is in neither the changes nor the kept copy: the copy was not what its cursor said.
    t.mac.answerNext("buddy", { t: "changes", chat: "buddy", changes: { ...changesOf(t.mac.views.get("buddy")!, []), order: { messages: ["m1", "zz"], asks: ["req-1", "q-1"] } }, cursor: { journal: "j1", seq: 1 } });
    await t.remote.openChat("buddy");
    await settle();
    expect(asked(t.link(), "open", "catchup").filter((m) => m.chat === "buddy").map((m) => m.t)).toEqual(["open", "catchup", "open"]);
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
    expect(paired(t.remote.view).open).toMatchObject({ current: true });
  });

  it("lets go of a chat out of front whose changes do not fit, and asks nothing for it, which would take the place in front from the chat being read", async () => {
    const t = await setup({ compact: true });
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.mac.change("buddy", said("m2", "I drafted it"));
    t.mac.answerNext("buddy", { t: "changes", chat: "buddy", changes: { ...changesOf(t.mac.views.get("buddy")!, []), order: { messages: ["m1", "zz"], asks: ["req-1", "q-1"] } }, cursor: { journal: "j1", seq: 1 } });
    const release = t.mac.hold("buddy");
    const back = t.remote.openChat("buddy");
    await settle();
    await t.remote.openChat("kit");
    release();
    await back;
    await settle();
    // Nothing was asked for buddy after the catchup, and kit stays what is on screen.
    expect(asked(t.link(), "open", "catchup").filter((m) => m.chat === "buddy").map((m) => m.t)).toEqual(["open", "catchup"]);
    expect(paired(t.remote.view).open!.view.chat).toBe("kit");
    // Going back asks for the whole chat, since none of it is kept.
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "open", "catchup").filter((m) => m.chat === "buddy").map((m) => m.t)).toEqual(["open", "catchup", "open"]);
    expect(texts(t.remote.view)).toEqual(["Send the sale to everyone", "I drafted it"]);
  });
});

describe("what is kept", () => {
  it("is eight chats a machine, and a ninth pushes out the one longest unseen", async () => {
    expect(KEPT_CHATS).toBe(8);
    const chats = Array.from({ length: 9 }, (_, i): ChatView => ({ ...KIT, chat: `c${i + 1}`, title: `Chat ${i + 1}` }));
    const t = await setup({ chats });
    for (const view of chats) await t.remote.openChat(view.chat);
    // c1 was the longest unseen when the ninth came, so it is asked for whole; the second, still kept, is caught up.
    await t.remote.openChat("c1");
    expect(asked(t.link(), "open").filter((m) => m.chat === "c1")).toHaveLength(2);
    await t.remote.openChat("c3");
    expect(asked(t.link(), "catchup").map((m) => m.chat)).toEqual(["c3"]);
    // Opening c1 again made a ninth: c2 was then the longest unseen.
    await t.remote.openChat("c2");
    expect(asked(t.link(), "open").filter((m) => m.chat === "c2")).toHaveLength(2);
  });

  it("goes with the greyed view, 15 minutes after the machine last answered, and not before", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.refuse({ why: "lost" });
    t.link().drop("lost");
    const confirmed = paired(t.remote.view).confirmedAt!;
    t.clock.advance(CLEAR_MS - (t.clock.now - confirmed) - 1);
    await settle();
    expect(paired(t.remote.view)).toMatchObject({ cleared: false });
    await t.remote.openChat("buddy");
    expect(paired(t.remote.view).open).toMatchObject({ loaded: true, view: { chat: "buddy" } });
    t.clock.advance(1);
    await settle();
    expect(paired(t.remote.view)).toMatchObject({ cleared: true, chats: null, open: null });
    // Back after that, a chat that was kept is asked for whole: nothing of it is held.
    t.refuse(null);
    t.remote.setVisible(true);
    await settle();
    await t.remote.openChat("kit");
    expect(asked(t.link(), "open", "catchup")).toEqual([{ t: "open", chat: "kit" }]);
  });

  it("goes on Forget this machine", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    expect(await t.remote.forget()).toBe(true);
    expect(t.remote.view).toEqual({ phase: "unpaired", failed: null });
    await t.remote.pair("a pairing code");
    await settle();
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "open", "catchup")).toEqual([{ t: "open", chat: "buddy" }]);
  });

  it("goes when the machine no longer knows this phone (Revoke), at once and not at the end of 15 minutes", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.link().drop("revoked");
    expect(paired(t.remote.view)).toMatchObject({ forgotten: true, open: null, cleared: false });
    t.clock.advance(60_000);
    await settle();
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "open", "catchup")).toEqual([{ t: "open", chat: "buddy" }]);
  });

  it("is dropped, with the person back at the list and told so, when the chat is gone at the machine", async () => {
    const t = await setup();
    await t.remote.openChat("buddy");
    await t.remote.openChat("kit");
    t.mac.gone.add("buddy");
    await t.remote.openChat("buddy");
    await settle();
    expect(paired(t.remote.view)).toMatchObject({ open: null, chatGone: true });
    // Nothing of it was kept: asking again asks for the whole chat, and opening another chat takes the notice away.
    await t.remote.openChat("buddy");
    expect(asked(t.link(), "open", "catchup").filter((m) => m.chat === "buddy").map((m) => m.t)).toEqual(["open", "catchup", "open"]);
    await t.remote.openChat("kit");
    expect(paired(t.remote.view)).toMatchObject({ chatGone: false, open: { view: { chat: "kit" } } });
  });
});

describe("a chat with nothing kept", () => {
  it("follows the machine's state events and the list while its answer is awaited, never a word of its own", async () => {
    const t = await setup();
    const release = t.mac.hold("kit", "released");
    const opening = t.remote.openChat("kit");
    await settle();
    expect(paired(t.remote.view).open).toMatchObject({ loaded: false, current: false, view: { state: "done", messages: [] } });
    // A state event reaches the row and the placeholder drawn from it, and no kept cursor is made of it.
    const working: ChatEvent = { k: "state", state: "working", step: "Sorting", title: "Kit" };
    t.link().push("kit", working, t.mac.change("kit", working));
    expect(paired(t.remote.view).open).toMatchObject({ loaded: false, view: { state: "working", messages: [] } });
    release();
    await opening;
    // The answer is the whole chat, as the machine has it, with its own cursor.
    expect(paired(t.remote.view).open).toMatchObject({ loaded: true, current: true, view: { state: "working", step: "Sorting" } });
    expect(texts(t.remote.view)).toEqual(["All done"]);
  });

  it("shows its row and says it is not loaded, never an empty chat, and asks for it whole once the link is up", async () => {
    const t = await setup();
    t.refuse({ why: "lost" });
    t.link().drop("lost");
    await t.remote.openChat("kit");
    expect(paired(t.remote.view).open).toMatchObject({ loaded: false, current: false, asOf: null, view: { chat: "kit", title: "Kit", state: "done", messages: [], asks: [] } });
    t.refuse(null);
    t.clock.advance(1_000);
    await settle();
    expect(asked(t.link(), "open", "catchup")).toEqual([{ t: "open", chat: "kit" }]);
    expect(paired(t.remote.view).open).toMatchObject({ loaded: true, current: true });
    expect(texts(t.remote.view)).toEqual(["All done"]);
  });
});

describe("a coding chat's files and the kept chats (item 278h)", () => {
  const listed = (view: MacView) => paired(view).open?.files?.list?.paths;

  it("stay with the chat on screen through its own events, and go with a switch to another chat or opening it again", async () => {
    const t = await setup({ chats: [LANE, KIT], files: true });
    await t.remote.openChat(LANE.chat);
    await t.remote.listFiles();
    expect(listed(t.remote.view)).toEqual(["src/cart.ts"]);
    // The chat says one more thing while it is on screen: the screen's own state, the files, is carried to the chat as rebuilt.
    const more = said("l2", "The cart test passes");
    t.link().push(LANE.chat, more, t.mac.change(LANE.chat, more));
    expect(texts(t.remote.view)).toEqual(["Looking at the cart", "The cart test passes"]);
    expect(listed(t.remote.view)).toEqual(["src/cart.ts"]);
    // Opened again while on screen, it starts without them; the person asks again.
    await t.remote.openChat(LANE.chat);
    expect(paired(t.remote.view).open?.files).toBeUndefined();
    await t.remote.listFiles();
    expect(listed(t.remote.view)).toEqual(["src/cart.ts"]);
    // Another chat has none, and the lane's files are not among what was kept: coming back, the chat is as it was left, without
    // them, and nothing asks for the list on its own.
    await t.remote.openChat("kit");
    expect(paired(t.remote.view).open?.files).toBeUndefined();
    await t.remote.openChat(LANE.chat);
    expect(paired(t.remote.view).open).toMatchObject({ loaded: true, view: { chat: LANE.chat } });
    expect(paired(t.remote.view).open?.files).toBeUndefined();
    expect(asked(t.link(), "files_list")).toHaveLength(2);
  });
});
