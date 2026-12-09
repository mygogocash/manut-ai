// The Your Mac tab's state (packages/machine-client/src/remote.ts) against a Mac a test answers by hand: what each of the four
// answers sends and needs, the challenge checked against the screen before any prompt, catch-up by the journal's
// cursors, the greyed view and its 15 minutes, and Forget this Mac. The desktop's real Mac answers this same code through
// the real relay in apps/api/test/remote-phone.test.ts.
import { answerOption, decisionChallenge, fromBase64Url, importSharedSecret, toBase64Url } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import type { PairResult } from "../src/pair";
import { PasskeyCancelled } from "../src/passkeys";
import { CLEAR_MS, LIST_MS, MacRemote, SLOW_MS, type MacBackend, type MacView, noteFor } from "../src/remote";
import type { MacLink, Message, SessionEnd } from "../src/session";
import { memoryVault, type PairedMac } from "../src/vault";
import type { ChatView } from "../src/wire";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const DEVICE = "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D";

/// A Mac's session a test answers: every request it was sent, and an answer chosen by `answer`.
class FakeLink implements MacLink {
  readonly sent: Message[] = [];
  onEvent: ((message: Message) => void) | null = null;
  onEnd: ((end: SessionEnd) => void) | null = null;
  onRoad: ((road: { name: string; port: number } | null) => void) | null = null;
  closed = false;
  answer: (message: Message) => Message | null | Promise<Message | null>;

  constructor(answer: (message: Message) => Message | null | Promise<Message | null>) {
    this.answer = answer;
  }

  async request(message: Message): Promise<Message | null> {
    if (this.closed) return null;
    this.sent.push(message);
    return this.answer(message);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why: "closed" });
  }

  /// The relay or the Mac ends the session.
  drop(why: SessionEnd["why"]): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why } as SessionEnd);
  }

  push(chat: string, event: unknown, seq: number, journal = "j1"): void {
    this.onEvent?.({ t: "event", chat, event, cursor: { journal, seq } });
  }
}

const BUDDY: ChatView = {
  chat: "buddy",
  title: "Shop launch plan",
  state: "needs_you",
  step: "Reading the price list",
  messages: [{ id: "m1", role: "user", text: "Send the sale to everyone", ts: 1 }],
  asks: [
    { kind: "approval", id: "req-1", revision: 2, open: true, ts: 2, title: "Send a LINE broadcast", command: "line broadcast --to all", cwd: "/Users/owner/shop", offers: ["once", "deny"] },
    { kind: "question", id: "q-1", revision: 1, open: true, ts: 3, question: "Which day should the sale start", choices: ["Friday", "Saturday"] },
    { kind: "question", id: "q-2", revision: 1, open: true, ts: 4, question: "Two things", questions: [{ id: "a", question: "Which day" }, { id: "b", question: "Which time" }] },
  ],
};

/// The Mac as a test plays it: the list, one chat, and whatever else `more` answers.
function macAnswers(more: (message: Message) => Message | null = () => null) {
  return (message: Message): Message | null => {
    if (message.t === "list") return { t: "chats", chats: [{ chat: "buddy", title: BUDDY.title, state: "needs_you", updatedAt: 5 }, { chat: "kit", title: "Kit", state: "done", updatedAt: 1 }] };
    if (message.t === "open" || message.t === "catchup") return more(message) ?? { t: "chat", view: BUDDY, cursor: { journal: "j1", seq: 0 } };
    return more(message);
  };
}

async function setup(options: { relay?: "on" | "off" | "unknown"; paired?: boolean; answer?: (message: Message) => Message | null | Promise<Message | null> } = {}) {
  const clock = new ManualClock();
  const vault = memoryVault();
  const passkeys = new StandInPasskeys();
  const links: FakeLink[] = [];
  let refuseConnect: SessionEnd | null = null;
  const mac: PairedMac = {
    hostId: "H".repeat(43),
    deviceId: DEVICE,
    doorToken: new Uint8Array(32),
    k: await importSharedSecret(new Uint8Array(32).fill(7)),
    credentialId: passkeys.credentialId,
    rpId: "phone.manut.test",
    pairedAt: 0,
  };
  if (options.paired !== false) await vault.save(mac);
  const backend: MacBackend = {
    relay: async () => options.relay ?? "on",
    vault,
    passkeys,
    now: () => clock.now,
    timers: clock,
    pair: async (): Promise<PairResult> => ({ ok: true, mac }),
    connect: async () => {
      if (refuseConnect) return { ok: false, end: refuseConnect };
      const link = new FakeLink(options.answer ?? macAnswers());
      links.push(link);
      return { ok: true, link };
    },
  };
  const remote = new MacRemote(backend);
  return {
    remote,
    clock,
    vault,
    passkeys,
    links,
    mac,
    refuse: (end: SessionEnd | null) => (refuseConnect = end),
    link: () => links.at(-1)!,
  };
}

const paired = (view: MacView) => {
  if (view.phase !== "paired") throw new Error(`not paired: ${view.phase}`);
  return view;
};

async function openBuddy(remote: MacRemote): Promise<void> {
  await remote.start();
  await settle();
  await remote.openChat("buddy");
}

describe("opening the tab", () => {
  it("says not available while the relay is off or cannot be read, and asks for a code before pairing", async () => {
    for (const relay of ["off", "unknown"] as const) {
      const { remote, links } = await setup({ relay });
      await remote.start();
      expect(remote.view).toEqual({ phase: "unavailable" });
      expect(links).toEqual([]);
    }
    const { remote } = await setup({ paired: false });
    await remote.start();
    expect(remote.view).toEqual({ phase: "unpaired", failed: null });
    // item 78f-2d: with the relay off, a phone not yet paired is offered the code (one naming the Mac's tailnet pairs over it),
    // and a phone that knows its Mac's tailnet door connects; only a paired phone with no tailnet door has no way to its Mac
    const off = await setup({ relay: "off", paired: false });
    await off.remote.start();
    expect(off.remote.view).toEqual({ phase: "unpaired", failed: null });
    const viaTailnet = await setup({ relay: "off" });
    await viaTailnet.vault.save({ ...viaTailnet.mac, tailnet: { name: "mac.tail1234.ts.net", port: 47100 } });
    await viaTailnet.remote.start();
    await settle();
    expect(viaTailnet.remote.view.phase).toBe("paired");
    expect(viaTailnet.links).toHaveLength(1);
  });

  it("opens a session for a paired phone and lists the chats as Working, Needs you or Done", async () => {
    const { remote, links } = await setup();
    await remote.start();
    await settle();
    expect(paired(remote.view)).toMatchObject({ link: "live", chats: [{ chat: "buddy", state: "needs_you" }, { chat: "kit", state: "done" }] });
    expect(links[0]!.sent).toEqual([{ t: "status" }, { t: "list" }]);
    expect(paired(remote.view).partial).toBe(false);
  });

  it("keeps whether the Mac said its list is partial, as a Mac whose window is closed answers from its core (item 222b)", async () => {
    let partial = true;
    const { remote, clock } = await setup({ answer: (message) => (message.t === "list" ? { t: "chats", chats: [], partial } : macAnswers()(message)) });
    await remote.start();
    await settle();
    expect(paired(remote.view)).toMatchObject({ chats: [], partial: true });
    // The window opens again: the page's whole list says nothing of it, and the list is whole again.
    partial = false;
    clock.advance(LIST_MS);
    await settle();
    expect(paired(remote.view).partial).toBe(false);
  });
});

describe("answering from the phone", () => {
  it("allows once only with a passkey over the Mac's challenge for exactly what the screen shows", async () => {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const { remote, passkeys, link } = await setup({
      answer: macAnswers((m) => (m.t === "allow" && m.answer === undefined
        ? { t: "challenge", chat: "buddy", ask: "req-1", revision: 2, option: "once", nonce: toBase64Url(nonce), expiresAt: 0 }
        : m.t === "allow" ? { t: "done" } : null)),
    });
    await openBuddy(remote);
    await remote.allowOnce("req-1");
    await settle();
    const sent = link().sent.filter((m) => m.t === "allow");
    expect(sent[0]).toEqual({ t: "allow", chat: "buddy", ask: "req-1", revision: 2 });
    // The passkey signed the challenge the phone computed from its own screen: this device, this ask, revision 2, once.
    const expected = await decisionChallenge(nonce, { deviceId: DEVICE, requestId: JSON.stringify(["buddy", "req-1"]), revision: 2, optionId: "once" });
    expect(passkeys.signed).toEqual([{ rpId: "phone.manut.test", challenge: expected, credentialId: passkeys.credentialId, purpose: "allow" }]);
    const answer = sent[1]!.answer as Record<string, string>;
    expect(sent[1]).toMatchObject({ t: "allow", chat: "buddy", ask: "req-1", revision: 2, option: "once" });
    expect(answer.challengeId).toBe(toBase64Url(nonce));
    expect(fromBase64Url(answer.signature!).length).toBeGreaterThan(60);
    expect(paired(remote.view).open!.asks.get("req-1")).toMatchObject({ busy: null, note: "allowed" });
  });

  // A passkey prompt can be open for as long as the person leaves it (Face ID). If the Mac settles the ask meanwhile, there is no
  // decision left to send, so nothing is sent; and nothing may be left saying an answer is on its way, or the sheet that shows
  // the ask (the phone's, over the whole screen) could not be closed by anyone.
  it.each([["completes", undefined], ["is closed", new PasskeyCancelled()]] as const)(
    "sends nothing and leaves nothing busy when the Mac settles the ask while the prompt is open and then the prompt %s",
    async (_ending, failure) => {
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const { remote, passkeys, link } = await setup({
        answer: macAnswers((m) => (m.t === "allow" && m.answer === undefined
          ? { t: "challenge", chat: "buddy", ask: "req-1", revision: 2, option: "once", nonce: toBase64Url(nonce), expiresAt: 0 }
          : m.t === "allow" ? { t: "done" } : null)),
      });
      await openBuddy(remote);
      // The prompt stays open until the test lets it go.
      let finish!: () => void;
      const open = new Promise<void>((resolve, reject) => {
        finish = () => (failure ? reject(failure) : resolve());
      });
      const sign = passkeys.get.bind(passkeys);
      passkeys.get = async (request) => {
        await open;
        return sign(request);
      };
      await remote.allowOnce("req-1");
      await settle();
      expect(paired(remote.view).open!.asks.get("req-1")).toMatchObject({ busy: "allow" });
      // The Mac settles it meanwhile, at the Mac: an event closes the ask on the chat on screen.
      link().push("buddy", { k: "ask", ask: { ...BUDDY.asks[0]!, open: false, outcome: "allowed" } }, 1);
      expect(paired(remote.view).open!.view.asks.find((a) => a.id === "req-1")).toMatchObject({ open: false });
      finish();
      await settle();
      expect(link().sent.filter((m) => m.t === "allow")).toHaveLength(1);
      expect(paired(remote.view).open!.asks.get("req-1")).toMatchObject({ busy: null, confirm: null });
    },
  );

  // The same window earlier on: the Mac settles the ask after the phone set it busy and before the prompt can open (the challenge
  // came, and the phone is still working out what it signs). No prompt opens, so nothing later can clear the busy state.
  it("sends nothing, opens no prompt and leaves nothing busy when the Mac settles the ask before the prompt can open", async () => {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    let settleAtMac = (): void => undefined;
    const { remote, passkeys, link } = await setup({
      answer: macAnswers((m) => {
        if (m.t !== "allow") return null;
        if (m.answer !== undefined) return { t: "done" };
        // the event that closes the ask reaches the phone just before the challenge does
        settleAtMac();
        return { t: "challenge", chat: "buddy", ask: "req-1", revision: 2, option: "once", nonce: toBase64Url(nonce), expiresAt: 0 };
      }),
    });
    settleAtMac = () => link().push("buddy", { k: "ask", ask: { ...BUDDY.asks[0]!, open: false, outcome: "allowed" } }, 1);
    await openBuddy(remote);
    await remote.allowOnce("req-1");
    await settle();
    expect(paired(remote.view).open!.view.asks.find((a) => a.id === "req-1")).toMatchObject({ open: false });
    expect(passkeys.signed).toEqual([]);
    expect(link().sent.filter((m) => m.t === "allow")).toHaveLength(1);
    expect(paired(remote.view).open!.asks.get("req-1")).toMatchObject({ busy: null, confirm: null });
  });

  it("opens no prompt for a challenge that names another ask, revision or choice", async () => {
    const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    for (const wrong of [
      { chat: "buddy", ask: "req-9", revision: 2, option: "once", nonce },
      { chat: "buddy", ask: "req-1", revision: 3, option: "once", nonce },
      { chat: "buddy", ask: "req-1", revision: 2, option: "always", nonce },
      { chat: "kit", ask: "req-1", revision: 2, option: "once", nonce },
      { chat: "buddy", ask: "req-1", revision: 2, option: "once", nonce: "short" },
    ]) {
      const { remote, passkeys, link } = await setup({ answer: macAnswers((m) => (m.t === "allow" ? { t: "challenge", ...wrong, expiresAt: 0 } : null)) });
      await openBuddy(remote);
      await remote.allowOnce("req-1");
      await settle();
      expect(passkeys.signed).toEqual([]);
      expect(link().sent.filter((m) => m.t === "allow").length).toBe(1);
      expect(paired(remote.view).open!.asks.get("req-1")?.note).toBe("no_answer");
    }
  });

  it("offers Confirm after the prompt was closed, and prompts again over the same challenge", async () => {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const { remote, passkeys, link } = await setup({
      answer: macAnswers((m) => (m.t === "allow" && m.answer === undefined
        ? { t: "challenge", chat: "buddy", ask: "req-1", revision: 2, option: "once", nonce: toBase64Url(nonce), expiresAt: 0 }
        : m.t === "allow" ? { t: "done" } : null)),
    });
    await openBuddy(remote);
    passkeys.refuse.push(new PasskeyCancelled());
    await remote.allowOnce("req-1");
    await settle();
    const waiting = paired(remote.view).open!.asks.get("req-1")!;
    expect(waiting).toMatchObject({ busy: null, note: "confirm" });
    expect(link().sent.filter((m) => m.t === "allow").length).toBe(1);
    waiting.confirm!();
    await settle();
    expect(passkeys.signed.length).toBe(2);
    expect(passkeys.signed[1]!.challenge).toEqual(passkeys.signed[0]!.challenge);
    expect(paired(remote.view).open!.asks.get("req-1")).toMatchObject({ note: "allowed", confirm: null });
  });

  it("answers a question through the same challenge and passkey as Allow once when the Mac asks for one, bound to the exact answer", async () => {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const option = await answerOption("Friday");
    const { remote, passkeys, link } = await setup({
      answer: macAnswers((m) => (m.t === "reply" && m.passkey === undefined
        ? { t: "challenge", chat: "buddy", ask: "q-1", revision: 1, option, nonce: toBase64Url(nonce), expiresAt: 0 }
        : m.t === "reply" ? { t: "done" } : null)),
    });
    await openBuddy(remote);
    await remote.answer("q-1", "Friday");
    await settle();
    const sent = link().sent.filter((m) => m.t === "reply");
    expect(sent[0]).toEqual({ t: "reply", chat: "buddy", ask: "q-1", revision: 1, answer: "Friday" });
    const expected = await decisionChallenge(nonce, { deviceId: DEVICE, requestId: JSON.stringify(["buddy", "q-1"]), revision: 1, optionId: option });
    expect(passkeys.signed.map((x) => x.challenge)).toEqual([expected]);
    // The client that shows its own sheet (the desktop's) is told what it is being asked to approve.
    expect(passkeys.signed.map((x) => x.purpose)).toEqual(["answer"]);
    expect(sent[1]).toMatchObject({ t: "reply", chat: "buddy", ask: "q-1", revision: 1, answer: "Friday", passkey: { challengeId: toBase64Url(nonce) } });
    expect(paired(remote.view).open!.asks.get("q-1")?.note).toBe("answered");
    // A challenge bound to another answer than the one on the screen opens no prompt.
    const other = await setup({
      answer: macAnswers((m) => (m.t === "reply" ? { t: "challenge", chat: "buddy", ask: "q-1", revision: 1, option: option.replace(/^./, "x"), nonce: toBase64Url(nonce), expiresAt: 0 } : null)),
    });
    await openBuddy(other.remote);
    await other.remote.answer("q-1", "Saturday");
    await settle();
    expect(other.passkeys.signed).toEqual([]);
    expect(paired(other.remote.view).open!.asks.get("q-1")?.note).toBe("no_answer");
    // The digest the phone binds is the Mac's own (the package's `answerOption`), not a digest of the request's JSON.
    expect(option).toMatch(/^answer:[A-Za-z0-9_-]{43}$/);
  });

  it("binds an interview's answers in the order the ask lists its questions, and sends exactly those questions", async () => {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const option = await answerOption([["a", "Friday"], ["b", null]]);
    const { remote, passkeys, link } = await setup({
      answer: macAnswers((m) => (m.t === "reply" && m.passkey === undefined
        ? { t: "challenge", chat: "buddy", ask: "q-2", revision: 1, option, nonce: toBase64Url(nonce), expiresAt: 0 }
        : m.t === "reply" ? { t: "done" } : null)),
    });
    await openBuddy(remote);
    // Given out of order, with a question the screen does not show: the phone sends and signs the ask's own questions.
    await remote.answer("q-2", { z: "and delete the shop", b: null, a: "Friday" });
    await settle();
    const sent = link().sent.filter((m) => m.t === "reply");
    expect(sent[0]).toEqual({ t: "reply", chat: "buddy", ask: "q-2", revision: 1, answers: { a: "Friday", b: null } });
    const expected = await decisionChallenge(nonce, { deviceId: DEVICE, requestId: JSON.stringify(["buddy", "q-2"]), revision: 1, optionId: option });
    expect(passkeys.signed.map((x) => x.challenge)).toEqual([expected]);
    expect(paired(remote.view).open!.asks.get("q-2")?.note).toBe("answered");
  });

  it("says No with no passkey, and sends answers and Stop as serve.ts reads them to a Mac that takes them at once", async () => {
    const { remote, passkeys, link } = await setup({ answer: macAnswers((m) => (m.t === "reply" || m.t === "stop" ? { t: "done" } : null)) });
    await openBuddy(remote);
    await remote.no("req-1");
    await remote.answer("q-1", "Friday");
    await remote.answer("q-2", { a: "Friday", b: null });
    // An interview takes answers per question, and a single question one text: the other shape sends nothing.
    await remote.answer("q-1", { a: "Friday" });
    await remote.stop();
    expect(link().sent.filter((m) => m.t !== "list" && m.t !== "open" && m.t !== "status")).toEqual([
      { t: "reply", chat: "buddy", ask: "req-1", revision: 2, no: true },
      { t: "reply", chat: "buddy", ask: "q-1", revision: 1, answer: "Friday" },
      { t: "reply", chat: "buddy", ask: "q-2", revision: 1, answers: { a: "Friday", b: null } },
      { t: "stop", chat: "buddy" },
    ]);
    expect(passkeys.signed).toEqual([]);
    const open = paired(remote.view).open!;
    expect([open.asks.get("req-1")?.note, open.asks.get("q-1")?.note, open.asks.get("q-2")?.note, open.stopNote]).toEqual(["declined", "answered", "answered", "stopped"]);
  });

  it("says each of the Mac's refusals in the phone's own words", async () => {
    const { remote } = await setup({ answer: macAnswers((m) => (m.t === "reply" ? { t: "refused", request: "reply", reason: "changed" } : null)) });
    await openBuddy(remote);
    await remote.no("req-1");
    expect(paired(remote.view).open!.asks.get("req-1")?.note).toBe("changed");
    // `loading` is a click or typing a preview's page could not take yet (item 108l): said as the Mac not taking it, as it always
    // was, and never as a passkey refusal, which is what a reason the table does not know is read as.
    // `uncertain` is typing into a phone simulator that did not finish (item 110): its own note, to look before sending again.
    // `too_long` is typing with more `%s` than a phone simulator takes at once (item 110a), its own note to send shorter parts.
    expect(["changed", "ask_closed", "no_ask", "stays_on_mac", "needs_update", "busy", "expired", "not_taken", "loading", "no_turn", "unknown_device", "level", "malformed", "no_verification", "uncertain", "too_long"].map((reason) => noteFor(reason)))
      .toEqual(["changed", "closed", "gone", "not_offered", "needs_update", "busy", "late", "not_taken", "not_taken", "no_turn", "forgotten", "level", "no_answer", "passkey_refused", "uncertain", "too_long"]);
    // `busy` of a tap, typing, Take control or a Start is that thing in use on the Mac (item 110a: another phone holds its
    // control, or it is busy with another press or act); of an opening it is this session's own view, open or opening
    // already, said as such (item 110b); of an Allow or an answer it is too many answers waiting.
    expect(["view_input", "sim_power"].map((request) => noteFor("busy", request))).toEqual(["in_use", "in_use"]);
    expect(noteFor("busy", "view_open")).toBe("already_open");
    expect(["allow", "reply", "start", "send"].map((request) => noteFor("busy", request))).toEqual(["busy", "busy", "busy", "busy"]);
    // The Mac's one preview window open is its own note, whatever the request (item 110b): neither a passkey refusal, which a
    // word the table does not know would be read as, nor `not_taken`, which an older Mac said of it.
    expect(["view_open", undefined].map((request) => noteFor("one_preview", request))).toEqual(["one_preview", "one_preview"]);
  });

  it("says plainly when the Mac does not let this phone do it (item 108b), and opens no passkey prompt", async () => {
    const { remote, passkeys } = await setup({ answer: macAnswers((m) => (m.t === "allow" || m.t === "reply" ? { t: "refused", request: m.t, reason: "level" } : null)) });
    await openBuddy(remote);
    await remote.allowOnce("req-1");
    await remote.answer("q-1", "Friday");
    const open = paired(remote.view).open!;
    expect([open.asks.get("req-1")?.note, open.asks.get("q-1")?.note]).toEqual(["level", "level"]);
    expect(passkeys.signed).toEqual([]);
  });
});

describe("staying current", () => {
  it("applies events in order, skips a repeat, and asks for what it missed after a gap", async () => {
    let caughtUp: Message | null = null;
    const { remote, link } = await setup({
      answer: macAnswers((m) => {
        if (m.t !== "catchup") return null;
        caughtUp = m;
        return { t: "events", chat: "buddy", events: [
          { event: { k: "message", message: { id: "m3", role: "assistant", text: "Third", ts: 3 } }, cursor: { journal: "j1", seq: 2 } },
          { event: { k: "message", message: { id: "m4", role: "assistant", text: "Fourth", ts: 4 } }, cursor: { journal: "j1", seq: 3 } },
        ] };
      }),
    });
    await openBuddy(remote);
    link().push("buddy", { k: "message", message: { id: "m2", role: "assistant", text: "Second", ts: 2 } }, 1);
    link().push("buddy", { k: "message", message: { id: "m2", role: "assistant", text: "Second, again", ts: 2 } }, 1);
    expect(paired(remote.view).open!.view.messages.map((m) => m.text)).toEqual(["Send the sale to everyone", "Second"]);
    // Number 3 before 2: the phone asks from the last number it holds.
    link().push("buddy", { k: "message", message: { id: "m4", role: "assistant", text: "Fourth", ts: 4 } }, 3);
    await settle();
    expect(caughtUp).toEqual({ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 1 } });
    expect(paired(remote.view).open!.view.messages.map((m) => m.text)).toEqual(["Send the sale to everyone", "Second", "Third", "Fourth"]);
    // A state change moves the chat's row in the list too.
    link().push("buddy", { k: "state", state: "done", step: null, title: BUDDY.title }, 4);
    expect(paired(remote.view).open!.view.state).toBe("done");
    expect(paired(remote.view).chats!.find((r) => r.chat === "buddy")!.state).toBe("done");
  });

  it("greys on a drop with nothing to press, dials again, catches up with its cursor, and clears 15 minutes after the Mac last confirmed it", async () => {
    const { remote, clock, links, refuse } = await setup();
    await openBuddy(remote);
    const confirmedAt = paired(remote.view).confirmedAt;
    expect(confirmedAt).toBe(clock.now);
    links[0]!.drop("lost");
    expect(paired(remote.view)).toMatchObject({ link: "down", down: "lost", cleared: false });
    expect(paired(remote.view).open!.view.chat).toBe("buddy");
    // Greyed: nothing can be answered.
    await remote.allowOnce("req-1");
    await remote.no("req-1");
    expect(links[0]!.sent.filter((m) => m.t === "allow" || m.t === "reply")).toEqual([]);
    // It dials again after a second, and catches the open chat up from the cursor it held.
    clock.advance(1_000);
    await settle();
    expect(links.length).toBe(2);
    expect(links[1]!.sent.filter((m) => m.t !== "status").slice(0, 2)).toEqual([{ t: "catchup", chat: "buddy", cursor: { journal: "j1", seq: 0 } }, { t: "list" }]);
    expect(paired(remote.view).link).toBe("live");

    // The Mac goes away for good: the view stays greyed until 15 minutes after the Mac last confirmed it, then goes.
    refuse({ why: "mac_away", state: "offline" });
    links[1]!.drop("mac_away");
    const lastConfirmed = paired(remote.view).confirmedAt!;
    clock.advance(CLEAR_MS - (clock.now - lastConfirmed) - 1);
    await settle();
    expect(paired(remote.view)).toMatchObject({ cleared: false, link: "down" });
    expect(paired(remote.view).open).not.toBeNull();
    clock.advance(1);
    await settle();
    expect(paired(remote.view)).toMatchObject({ cleared: true, chats: null, open: null });

    // Back: the list is read again, and the view is current.
    refuse(null);
    remote.setVisible(true);
    await settle();
    expect(paired(remote.view)).toMatchObject({ link: "live", cleared: false, chats: [{ chat: "buddy" }, { chat: "kit" }] });
  });

  it("clears on coming back into view when the phone slept through the 15 minutes", async () => {
    const { remote, clock, links, refuse } = await setup();
    await openBuddy(remote);
    remote.setVisible(false);
    refuse({ why: "lost" });
    links[0]!.drop("lost");
    // The phone slept: no timer ran, but the clock moved.
    clock.now += CLEAR_MS + 1;
    remote.setVisible(true);
    expect(paired(remote.view)).toMatchObject({ cleared: true, open: null, chats: null });
  });

  // `chats` is kept through a drop for the greyed view, and while the app is out of view nothing refreshes it, so a list can be
  // on the page that the Mac has not confirmed on the link that is up. `listed` is the Mac's own word, on this link, in view
  // (item 330: a page that says nothing needs the person must not say it from an old list).
  describe("whether the list shown is the Mac's word on the link that is up", () => {
    /** A Mac that holds back its answers to `list` while `holding`, and lets them go one at a time. */
    function listHeld() {
      const answers = macAnswers();
      const held: ((answer: Message | null) => void)[] = [];
      const state = { holding: false };
      return {
        held,
        state,
        answer: (message: Message): Message | null | Promise<Message | null> =>
          state.holding && message.t === "list" ? new Promise((resolve) => held.push(resolve)) : answers(message),
        list: answers({ t: "list" }),
      };
    }

    it("is not so before the Mac has answered, and is once it has", async () => {
      const mac = listHeld();
      mac.state.holding = true;
      const { remote } = await setup({ answer: mac.answer });
      await remote.start();
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false, chats: null });
      mac.held[0]!(mac.list);
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: true, chats: [{ chat: "buddy" }, { chat: "kit" }] });
    });

    it("is not so on the list kept through a drop, which stays for the greyed view, until the new link's answer", async () => {
      const mac = listHeld();
      const { remote, clock, links } = await setup({ answer: mac.answer });
      await remote.start();
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: true });
      links[0]!.drop("lost");
      expect(paired(remote.view)).toMatchObject({ link: "down", listed: false, chats: [{ chat: "buddy" }, { chat: "kit" }] });
      // The link is back, live, with the old list still on the page while the Mac has not answered the new request.
      mac.state.holding = true;
      clock.advance(1_000);
      await settle();
      expect(links.length).toBe(2);
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false, chats: [{ chat: "buddy" }, { chat: "kit" }] });
      mac.held[0]!(mac.list);
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: true });
    });

    it("is not so after a request the Mac never answers: the old list stays unconfirmed until one is", async () => {
      const mac = listHeld();
      const { remote, clock, links } = await setup({ answer: mac.answer });
      await remote.start();
      await settle();
      links[0]!.drop("lost");
      mac.state.holding = true;
      clock.advance(1_000);
      await settle();
      mac.held[0]!(null);
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false, chats: [{ chat: "buddy" }, { chat: "kit" }] });
      // The list is asked for again on its timer, and the next answer confirms it.
      mac.state.holding = false;
      clock.advance(LIST_MS);
      await settle();
      expect(paired(remote.view)).toMatchObject({ listed: true });
    });

    it("is not so while the app is out of view, nor on an answer that came while it was, until the list is read again in view", async () => {
      const mac = listHeld();
      const { remote, clock } = await setup({ answer: mac.answer });
      await remote.start();
      await settle();
      expect(paired(remote.view)).toMatchObject({ listed: true });
      // The list's own timer asks again, and the app goes out of view before the Mac answers.
      mac.state.holding = true;
      clock.advance(LIST_MS);
      await settle();
      expect(mac.held).toHaveLength(1);
      remote.setVisible(false);
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false, chats: [{ chat: "buddy" }, { chat: "kit" }] });
      // The answer that was on its way comes out of view: it is the list now, but nothing keeps it current from here.
      mac.held[0]!(mac.list);
      await settle();
      expect(paired(remote.view)).toMatchObject({ listed: false });
      // Back in view, the link is up and the list shown is the last one, until the Mac answers a new request.
      remote.setVisible(true);
      await settle();
      expect(mac.held).toHaveLength(2);
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false });
      mac.held[1]!(mac.list);
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: true });
    });

    /** The list's own timer has asked, the app goes out of view and comes back, and the return has asked again: two requests in
     *  flight, the first sent before the app left. */
    async function crossed() {
      const mac = listHeld();
      const { remote, clock } = await setup({ answer: mac.answer });
      await remote.start();
      await settle();
      mac.state.holding = true;
      clock.advance(LIST_MS);
      await settle();
      expect(mac.held).toHaveLength(1);
      remote.setVisible(false);
      remote.setVisible(true);
      await settle();
      expect(mac.held).toHaveLength(2);
      return { mac, remote };
    }

    it("is not confirmed by the answer to a request sent before the app left view, though it comes after the app is back", async () => {
      const { mac, remote } = await crossed();
      // The old request is answered first, with a list from before the app was away: it says nothing of now.
      mac.held[0]!({ t: "chats", chats: [] });
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false, chats: [{ chat: "buddy" }, { chat: "kit" }] });
      // The read the return asked for is what confirms the list.
      mac.held[1]!(mac.list);
      await settle();
      expect(paired(remote.view)).toMatchObject({ listed: true, chats: [{ chat: "buddy" }, { chat: "kit" }] });
    });

    it("does not let the older answer of two that crossed land over the newer one", async () => {
      const { mac, remote } = await crossed();
      mac.held[1]!(mac.list);
      await settle();
      expect(paired(remote.view)).toMatchObject({ listed: true, chats: [{ chat: "buddy" }, { chat: "kit" }] });
      mac.held[0]!({ t: "chats", chats: [] });
      await settle();
      expect(paired(remote.view)).toMatchObject({ listed: true, chats: [{ chat: "buddy" }, { chat: "kit" }] });
    });

    it("does not follow a chat's own change, which is one row and not the Mac's word on the list", async () => {
      const mac = listHeld();
      const { remote, clock, links } = await setup({ answer: mac.answer });
      await openBuddy(remote);
      links[0]!.drop("lost");
      mac.state.holding = true;
      clock.advance(1_000);
      await settle();
      expect(paired(remote.view)).toMatchObject({ link: "live", listed: false });
      links[1]!.push("buddy", { k: "state", state: "done", step: null, title: BUDDY.title }, 1);
      expect(paired(remote.view)).toMatchObject({ listed: false });
    });
  });

  it("says when the Mac no longer knows this phone, and keeps dialling only once a minute", async () => {
    const { remote, clock, links, refuse } = await setup();
    await remote.start();
    await settle();
    refuse({ why: "unknown_door" });
    links[0]!.drop("revoked");
    expect(paired(remote.view)).toMatchObject({ forgotten: true, link: "down" });
    expect(clock.pending()[0]).toBe(60_000);
  });
});

// A chat that comes slowly says so (docs/multi-machine.md, part 13): "Still loading" after 3 seconds, while the session, which
// waits as long as the Mac's frames come (session.ts), stays up. The Mac here holds its answers to `open` and `catchup` back
// until the test lets one go, on the same clock the client's timers run on.
describe("a slow answer for the chat on screen", () => {
  function heldBack(holding: () => boolean = () => true) {
    const answers = macAnswers();
    const held: ((answer: Message | null) => void)[] = [];
    return {
      held,
      answer: (message: Message): Message | null | Promise<Message | null> =>
        holding() && (message.t === "open" || message.t === "catchup") ? new Promise((resolve) => held.push(resolve)) : answers(message),
      chat: { t: "chat", view: BUDDY, cursor: { journal: "j1", seq: 0 } } as Message,
    };
  }

  it("adds Still loading when the Mac has not answered in 3 seconds, keeps the link up, and takes it away when the answer comes", async () => {
    const mac = heldBack();
    const { remote, clock } = await setup({ answer: mac.answer });
    await remote.start();
    await settle();
    const opening = remote.openChat("buddy");
    await settle();
    // The chat shows from its row at once, with nothing yet to say it is slow.
    expect(paired(remote.view).open).toMatchObject({ slow: false, view: { chat: "buddy", messages: [] } });
    clock.advance(SLOW_MS - 1);
    expect(paired(remote.view).open!.slow).toBe(false);
    clock.advance(1);
    expect(paired(remote.view).open!.slow).toBe(true);
    expect(paired(remote.view)).toMatchObject({ link: "live", down: null });
    mac.held[0]!(mac.chat);
    await opening;
    expect(paired(remote.view).open).toMatchObject({ slow: false, view: { messages: [{ id: "m1" }] } });
  });

  it("says nothing of a chat the Mac answers in time, and leaves no timer to say it later", async () => {
    const { remote, clock } = await setup();
    await openBuddy(remote);
    clock.advance(10 * SLOW_MS);
    expect(paired(remote.view).open!.slow).toBe(false);
  });

  it("says it of the catch-up after a redial too, which is the answer a greyed chat waits for", async () => {
    let holding = false;
    const mac = heldBack(() => holding);
    const { remote, clock, links } = await setup({ answer: mac.answer });
    await openBuddy(remote);
    links[0]!.drop("lost");
    holding = true;
    clock.advance(1_000);
    await settle();
    expect(links.length).toBe(2);
    expect(paired(remote.view)).toMatchObject({ link: "live", open: { slow: false } });
    clock.advance(SLOW_MS);
    expect(paired(remote.view).open!.slow).toBe(true);
    mac.held[0]!(mac.chat);
    await settle();
    expect(paired(remote.view).open!.slow).toBe(false);
  });

  it("stops saying it when the link goes, since a greyed chat is told by its own words", async () => {
    const mac = heldBack();
    const { remote, clock, links } = await setup({ answer: mac.answer });
    await remote.start();
    await settle();
    void remote.openChat("buddy");
    await settle();
    clock.advance(SLOW_MS);
    expect(paired(remote.view).open!.slow).toBe(true);
    links[0]!.drop("lost");
    expect(paired(remote.view)).toMatchObject({ link: "down", open: { slow: false } });
  });

  it.each(["kit", "buddy"])("keeps the slow state of a new opening of %s separate from the earlier Buddy request", async (chat) => {
    const mac = heldBack();
    const { remote, clock } = await setup({ answer: mac.answer });
    await remote.start();
    await settle();
    void remote.openChat("buddy");
    await settle();
    // The earlier timer comes due just after the person goes back and opens a chat, possibly the same one.
    clock.advance(SLOW_MS - 1);
    remote.closeChat();
    void remote.openChat(chat);
    await settle();
    clock.advance(1);
    expect(paired(remote.view).open).toMatchObject({ view: { chat }, slow: false });
    // The new opening reaches its own 3 seconds. The earlier answer must not clear its indicator.
    clock.advance(SLOW_MS - 2);
    expect(paired(remote.view).open!.slow).toBe(false);
    clock.advance(1);
    expect(paired(remote.view).open!.slow).toBe(true);
    mac.held[0]!(mac.chat);
    await settle();
    expect(paired(remote.view).open).toMatchObject({ view: { chat }, slow: true });
    mac.held[1]!(null);
    await settle();
    expect(paired(remote.view).open!.slow).toBe(false);
  });
});

describe("Forget this Mac", () => {
  it("deletes the vault's record, closes the session and forgets what was shown", async () => {
    const { remote, vault, links } = await setup();
    await openBuddy(remote);
    expect(await remote.forget()).toBe(true);
    expect(await vault.load()).toBeNull();
    expect(links[0]!.closed).toBe(true);
    expect(remote.view).toEqual({ phase: "unpaired", failed: null });
  });
});

describe("the Mac's tailnet door (item 78f-2c)", () => {
  it("is kept with the paired Mac when the Mac says it, and dropped when the Mac says it has none", async () => {
    const { remote, vault, link } = await setup();
    await remote.start();
    await settle();
    link().onRoad?.({ name: "mac.tail1234.ts.net", port: 47100 });
    await settle();
    expect((await vault.load())?.tailnet).toEqual({ name: "mac.tail1234.ts.net", port: 47100 });
    link().onRoad?.(null);
    await settle();
    expect((await vault.load())?.tailnet).toBeUndefined();
    expect((await vault.load())?.deviceId).toBe(DEVICE);
  });
});

