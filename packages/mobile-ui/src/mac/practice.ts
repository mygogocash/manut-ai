/// Practice mode's pretend Mac (docs/web-app.md, "Practice mode"): the Your Mac tab with no relay, no camera and no
/// passkey. Any pasted text pairs, the four digits are 4821 and the person presses "Type them for me" in place of typing
/// them at a Mac, the passkey is pretend (the browser is never asked for one), and the Mac's three chats answer Allow
/// once, No, an answer and Stop as the real Mac's serve.ts does, with events numbered as its journal numbers them. The
/// phone goes "offline" with the browser, so the greyed view can be seen. Nothing leaves the page and nothing is kept:
/// the pairing lives in memory and goes with a reload.
import { DEFAULT_GRANT, answerOption, toBase64Url, importSharedSecret, type Grant } from "@manut/remote-channel";
import {
  type AskView,
  type ChatEvent,
  type ChatView,
  type MacBackend,
  type MacLink,
  type Message,
  type MessageView,
  type PairStep,
  type PairedMac,
  type Passkeys,
  type PhonePush,
  memoryVault,
  readSentFile,
  readLimit,
  readQuery,
  readScope,
  type SearchChat,
  searchChats,
  type SessionEnd,
  systemTimers,
  type Timers,
} from "@manut/machine-client";

export const PRACTICE_DIGITS = "4821";
/// How long the pretend agent takes to read a message sent to it (item 343b): long enough that Queued is seen first.
export const PRACTICE_TAKES_MS = 1500;
/// `/app/?demo=mac-off` shows the tab as it is for a phone paired before, with the relay off and no door over the person's
/// tailnet: the one case left with no way to its Mac (item 78f-2d), since an unpaired phone is still offered the code.
export const PRACTICE_MAC_OFF = "demo=mac-off";

/// The pretend Mac as the phone keeps it once paired, with no door over the person's tailnet.
async function practiceMac(index = 0) {
  return {
    hostId: String.fromCharCode(80 + index).repeat(43),
    deviceId: crypto.randomUUID().toUpperCase(),
    doorToken: new Uint8Array(32),
    k: await importSharedSecret(crypto.getRandomValues(new Uint8Array(32))),
    credentialId: new Uint8Array(16).fill(1),
    rpId: typeof location === "undefined" ? "localhost" : location.hostname,
    pairedAt: Date.now(),
  };
}

/// The pretend Mac's chats, as the real Mac would show them, timed a little before `now` (seconds, as the Mac's are).
function sampleChats(now: number): ChatView[] {
  const ago = (minutes: number) => Math.floor(now / 1000) - minutes * 60;
  return [
    {
      chat: "launch",
      title: "December client update",
      state: "needs_you",
      step: "Waiting for your answer",
      messages: [
        { id: "l1", role: "user", text: "Draft the December update and tell every client.", ts: ago(14) },
        {
          id: "l2",
          role: "assistant",
          text: "I drafted the update email. It goes to all 41 clients once you allow it. The preview is at https://studio.example/december.",
          ts: ago(12),
        },
      ],
      asks: [
        {
          kind: "approval",
          id: "broadcast",
          revision: 1,
          open: true,
          ts: ago(12),
          title: "Send an email to all clients",
          command: 'mail send --to all-clients --subject "December update" --body "The studio closes on 22 December and opens again on 5 January."',
          cwd: "/Users/fon/studio",
          offers: ["once", "deny"],
        },
        {
          kind: "question",
          id: "day",
          revision: 1,
          open: true,
          ts: ago(11),
          question: "Which day should the update go out?",
          choices: ["Friday", "Saturday"],
        },
      ],
    },
    {
      chat: "prices",
      title: "Rates for next year",
      state: "working",
      step: "Comparing last year's rates",
      messages: [{ id: "p1", role: "user", text: "Update our rates sheet from the new project estimates.", ts: ago(40) }],
      asks: [],
    },
    {
      chat: "site",
      title: "Tidy the studio's website",
      state: "done",
      step: null,
      messages: [
        { id: "s1", role: "user", text: "Fix the opening hours on the website.", ts: ago(190) },
        // A picture an agent took of the page: one tiny image, so Show picture can be tried with nothing sent anywhere.
        { id: "s2", role: "assistant", text: "Done. The website now says 9:00 to 18:00, every day but Monday.", ts: ago(185), pictures: [{ index: 0, name: "website.png" }] },
      ],
      asks: [],
    },
  ];
}

const isOpen = (view: ChatView) => view.asks.some((a) => a.open);

/// The preview the pretend Mac shows (item 108g): a small PNG of a web page, made once, sent as the one picture of a window that
/// never changes. Its frame is a UUID, as the real machine's is.
const PREVIEW_VIEW = "0b5c2d11-7e4a-4f0b-9c3d-2a1b3c4d5e6f";
/// What a real, up-to-date Mac reports beside its work, so every line of Practice's machine card reads as a sentence. This is
/// only the pretend Mac's sample: a live Mac that reports none of these still shows "Not reported", which is the truth.
export const PRACTICE_REPORT = {
  version: "1.4.0",
  update: { newest: "1.4.0", state: "idle", reason: null },
  asks: 1,
  keepAwake: true,
  tailscale: "off",
  roads: { relay: true, tailnet: false, local: true },
  tools: { ios: true, android: false },
} as const;
/** The pretend machine's phone simulators (item 110), as a real machine's `sim_list` names them. */
const PRACTICE_SIMULATORS = [
  { id: "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9", name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" },
  { id: "android:Pixel_9_API_36", name: "Pixel_9_API_36", platform: "android", system: "Android", state: "off" },
] as const;
const PREVIEW_PNG = "iVBORw0KGgoAAAANSUhEUgAAAMAAAAB4CAIAAAArJ2pIAAABRUlEQVR42u3coQ2FQBBF0SmAFqiBAlB0jEYgKAeLwNLChgSGXU5yPQn_iBHvE_04SLcLr0AACSABJIAkgASQABJAEkACSAAJIAkgASSABJAEkABSMqDz2Atbl1kfrPwXfKLIfbxqDyABJIAEkACSABJAAkgASQAJIAEkgCSAlAjI8sYeCCCAAJJFohzREkACSAAJIAEkASSABJAAkgASQAJIAEn2QPZAAAkgWSRKAAkgASSABJAEkAASQAJIAkgACSABJAEkeyAZlAkgAeQGEkACSH8DtE1dk0EAEEAAAQQQQAABJIAAAggggAACCCABBBBAAAEEEECtArIHAggggAACyA3kBgJIAAEEEEAAAQQQQAIIIIAAAggggAASQAD5a7MAEkASQHoTkG-B2QMBBBBA8o1EOaIlgASQABJAAkgCSACpqi6B1PtYLd87OQAAAABJRU5ErkJggg";
const PREVIEW_BYTES = 382;

/// The pretend Mac's session: the six requests, and an event for each change to a chat the phone opened.
class PracticeLink implements MacLink {
  onEvent: ((message: Message) => void) | null = null;
  onEnd: ((end: SessionEnd) => void) | null = null;
  readonly #chats: ChatView[];
  readonly #journal = `practice-${Math.random().toString(36).slice(2)}`;
  readonly #seq = new Map<string, number>();
  readonly #timers: Timers;
  #closed = false;
  readonly #offline = () => this.#end({ why: "lost" });

  readonly #mac: PairedMac;
  readonly #grant: () => Grant;
  #workAt: number | null = null;
  /// The pretend preview window: open or not, and whether its one picture was sent.
  #view = false;
  #shown = false;
  #simulators = new Map<string, string>();
  constructor(chats: ChatView[], timers: Timers, mac: PairedMac, grant: () => Grant) {
    this.#mac = mac; this.#grant = grant;
    this.#chats = chats;
    this.#timers = timers;
    if (typeof window !== "undefined") window.addEventListener("offline", this.#offline);
    // A message a link before this one left Queued (it closed before the pretend agent took it) is taken by this link's own clock, so a
    // reconnect never leaves it waiting for good (CodeRabbit, PR 537).
    for (const c of chats) for (const m of c.messages) if (m.queued) this.#take(c.chat, m.id);
  }

  /** The pretend agent takes message `id` of `chat` a moment on: its Queued mark goes and a Seen time is put in its place. */
  #take(chat: string, id: string): void {
    this.#timers.set(() => {
      if (this.#closed) return;
      this.#change(chat, (v) => {
        const was = v.messages.find((x) => x.id === id);
        if (!was?.queued) return { view: v, events: [] };
        const { queued: _queued, ...rest } = was;
        const m: MessageView = { ...rest, seenAt: Date.now() };
        return { view: { ...v, messages: v.messages.map((x) => (x.id === id ? m : x)) }, events: [{ k: "message", message: m }] };
      });
    }, PRACTICE_TAKES_MS);
  }

  #end(end: SessionEnd): void {
    if (this.#closed) return;
    this.#closed = true;
    if (typeof window !== "undefined") window.removeEventListener("offline", this.#offline);
    this.onEnd?.(end);
  }

  close(): void {
    this.#end({ why: "closed" });
  }

  #cursor(chat: string) {
    return { journal: this.#journal, seq: this.#seq.get(chat) ?? 0 };
  }

  #change(chat: string, change: (view: ChatView) => { view: ChatView; events: ChatEvent[] }): void {
    const at = this.#chats.findIndex((c) => c.chat === chat);
    if (at === -1) return;
    const { view, events } = change(this.#chats[at]!);
    this.#chats[at] = view;
    if (!this.#seq.has(chat)) return;
    // As the real Mac's journal does, a little after the answer that caused them.
    this.#timers.set(() => {
      for (const event of events) {
        if (this.#closed) return;
        this.#seq.set(chat, (this.#seq.get(chat) ?? 0) + 1);
        this.onEvent?.({ t: "event", chat, event, cursor: this.#cursor(chat) });
      }
    }, 150);
  }

  #settleAsk(chat: string, id: string, outcome: "allowed" | "declined" | "answered"): void {
    this.#change(chat, (view) => {
      const asks = view.asks.map((a): AskView => (a.id !== id ? a : a.kind === "approval" ? { ...a, open: false, outcome: outcome === "declined" ? "declined" : "allowed" } : { ...a, open: false, outcome: "answered" }));
      const settled = asks.find((a) => a.id === id)!;
      const next: ChatView = { ...view, asks };
      const state: ChatView["state"] = isOpen(next) ? "needs_you" : outcome === "declined" ? "done" : "working";
      const step = state === "working" ? "Sending the broadcast" : state === "needs_you" ? view.step : null;
      return { view: { ...next, state, step }, events: [{ k: "ask", ask: settled }, { k: "state", state, step, title: view.title }] };
    });
  }

  async request(message: Message): Promise<Message | null> {
    await new Promise<void>((resolve) => this.#timers.set(resolve, 200));
    if (this.#closed) return null;
    const chat = typeof message.chat === "string" ? this.#chats.find((c) => c.chat === message.chat) : undefined;
    const refuse = (reason: string) => ({ t: "refused", request: message.t, reason });
    switch (message.t) {
      case "status": return { t: "status", status: { name: this.#mac.hostId.startsWith("P") ? "Practice Mac" : "Practice Mac mini", memory: null, atOnce: 2, working: this.#chats.filter((c) => c.state === "working").length, waiting: 0, disk: { level: "ok", free: 100_000_000_000 }, ...PRACTICE_REPORT, asks: this.#chats.reduce((n, c) => n + c.asks.filter((a) => a.open).length, 0), agents: [{ id: "claude", name: "Claude Code", ready: true, installed: true, enabled: true, signedIn: true }] }, grant: this.#grant(), requests: ["list", "open", "catchup", "search", "allow", "reply", "stop", "notify", "status", "projects", "start", "send", "send_file", "picture", "revoke", "view_open", "view_input", "view_close", "sim_list", "sim_power"], binding: JSON.stringify(["machine-work", JSON.stringify([this.#mac.deviceId, this.#journal])]) };
      case "projects": return { t: "projects", projects: [{ id: "website", name: "Studio website", identity: { remote: "github.com/practice/website", first: "first" } }] };
      case "start":
      case "send":
      case "send_file":
      case "revoke": {
        if (message.t !== "revoke" && this.#grant().level !== "work") return refuse("level");
        const { t, passkey: _proof, id: _id, ...payload } = message;
        // A file the real Mac would refuse is refused before any passkey, as serve.ts refuses it (item 343b).
        const file = t === "send_file" ? readSentFile(message.file) : null;
        if (file && !file.ok) return refuse(file.why);
        const needs = t === "revoke" ? message.device !== this.#mac.deviceId : this.#workAt === null || Date.now() - this.#workAt >= 15 * 60_000;
        if (needs && message.passkey === undefined) return { t: "challenge", binding: JSON.stringify(["machine-work", JSON.stringify([this.#mac.deviceId, this.#journal])]), revision: 1, option: await answerOption(JSON.stringify([t, payload])), nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(32))), expiresAt: Date.now() + 60_000 };
        if (t === "revoke") { if (message.device === this.#mac.deviceId) this.#timers.set(() => this.#end({ why: "revoked" }), 0); return { t: "done" }; }
        this.#workAt = Date.now();
        if (t === "start") {
          const id = `agent:practice-${this.#chats.length}`;
          this.#chats.push({ chat: id, title: String(message.title), state: "working", step: "Reading your message", messages: [{ id: "first", role: "user", text: String(message.message), ts: Math.floor(Date.now() / 1000) }], asks: [] });
          return { t: "done", chat: id };
        }
        if (!chat) return refuse("no_chat");
        // As the real Mac's agent does (item 343b): the message waits in its queue, Queued, and a moment later the pretend agent
        // takes it, which is the read acknowledgement the phone shows as Seen. The file shows by its name alone.
        const id = `m-${chat.messages.length}`;
        const named = file?.ok ? { files: [{ name: file.file.name }] } : {};
        this.#change(chat.chat, (v) => { const m: MessageView = { id, role: "user", text: String(message.message), ts: Math.floor(Date.now() / 1000), ...named, queued: true }; return { view: { ...v, messages: [...v.messages, m] }, events: [{ k: "message", message: m }] }; });
        this.#take(chat.chat, id);
        return { t: "done" };
      }
      case "view_open":
      case "view_input":
      case "view_close": {
        if (this.#grant().level !== "work") return refuse("level");
        const { t, passkey: _proof, id: _id, ...payload } = message;
        // As the real machine: the first act of a session, and the first after 15 minutes, asks for a passkey, and only an act
        // renews that time, never looking at a picture or letting go. A close and a release are done whenever they come, and a
        // picture past the 15 minutes is refused plainly, never asked about (item 108l).
        const action = (message.action ?? {}) as { kind?: string; frame?: string | null; held?: boolean };
        const release = t === "view_close" || t === "view_input" && action.kind === "control" && action.held === false;
        const look = t === "view_input" && action.kind === "picture";
        const needs = this.#workAt === null || Date.now() - this.#workAt >= 15 * 60_000;
        if (needs && !release && look) return refuse("passkey_required");
        if (needs && !release && message.passkey === undefined) return { t: "challenge", binding: JSON.stringify(["machine-work", JSON.stringify([this.#mac.deviceId, this.#journal])]), revision: 1, option: await answerOption(JSON.stringify([t, payload])), nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(32))), expiresAt: Date.now() + 60_000 };
        if (t === "view_open") { this.#workAt = Date.now(); this.#view = true; this.#shown = false; return { t: "done", view: PREVIEW_VIEW }; }
        if (!this.#view || message.view !== PREVIEW_VIEW) return refuse("not_taken");
        if (t === "view_close") { this.#view = false; return { t: "done" }; }
        if (release) return { t: "done" };
        if (action.kind === "picture") {
          // Nothing changes in the pretend window, so it sends its one picture once and says "unchanged" after.
          if (action.frame === null && this.#shown) return { t: "done", picture: null };
          this.#shown = true;
          return { t: "done", picture: { frame: PREVIEW_VIEW, mime: "image/png", data: PREVIEW_PNG, total: PREVIEW_BYTES, offset: 0, width: 192, height: 120 } };
        }
        this.#workAt = Date.now();
        return { t: "done" };
      }
      // This pretend machine's phone simulators (item 110): two devices, started and shut down with the session's passkey as
      // the real machine asks for one; a simulator's screen opens as the pretend preview's view above does.
      case "sim_list": {
        if (this.#grant().level !== "work") return refuse("level");
        return { t: "simulators", simulators: { ios: "ready", android: "ready", devices: PRACTICE_SIMULATORS.map((d) => ({ ...d, state: this.#simulators.get(d.id) ?? d.state })) } };
      }
      case "sim_power": {
        if (this.#grant().level !== "work") return refuse("level");
        const { t, passkey: _proof, id: _id, ...payload } = message;
        const needs = this.#workAt === null || Date.now() - this.#workAt >= 15 * 60_000;
        if (needs && message.passkey === undefined) return { t: "challenge", binding: JSON.stringify(["machine-work", JSON.stringify([this.#mac.deviceId, this.#journal])]), revision: 1, option: await answerOption(JSON.stringify([t, payload])), nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(32))), expiresAt: Date.now() + 60_000 };
        if (!PRACTICE_SIMULATORS.some((d) => d.id === message.simulator)) return refuse("unknown_device");
        this.#workAt = Date.now();
        this.#simulators.set(String(message.simulator), message.action === "boot" ? "on" : "off");
        return { t: "done" };
      }
      case "picture": return { t: "picture", picture: { mime: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8_x8AAwMCAO-5l9sAAAAASUVORK5CYII", offset: 0, total: 68 } };
      case "list":
        return { t: "chats", chats: this.#chats.map((c) => ({ chat: c.chat, title: c.title, state: c.state, updatedAt: Math.max(...c.messages.map((x) => x.ts), ...c.asks.map((x) => x.ts)) })) };
      // Finding words in the pretend chats (item 348b) by the real Mac's rule, order and bounds, at any level as there.
      case "search": {
        const q = readQuery(message.q);
        const limit = readLimit(message.limit);
        const scope = readScope(message.scope);
        if (q === null || limit === null || scope === null || Object.keys(message).some((k) => !["t", "id", "q", "limit", "scope"].includes(k))) return refuse("malformed");
        const found = searchChats(this.#chats.map(practiceTexts), q, { limit, scope, now: () => Date.now(), mask: (text) => text });
        return { t: "found", hits: [...found.hits], partial: found.partial };
      }
      case "open":
      case "catchup":
        if (!chat) return refuse("no_chat");
        this.#seq.set(chat.chat, this.#seq.get(chat.chat) ?? 0);
        return { t: "chat", view: chat, cursor: this.#cursor(chat.chat) };
      case "allow": {
        const ask = chat?.asks.find((a) => a.id === message.ask);
        if (!chat || ask?.kind !== "approval") return refuse("no_ask");
        if (!ask.open) return refuse("ask_closed");
        if (message.answer === undefined) {
          const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
          return { t: "challenge", chat: chat.chat, ask: ask.id, revision: ask.revision, option: "once", nonce, expiresAt: Date.now() + 60_000 };
        }
        this.#settleAsk(chat.chat, ask.id, "allowed");
        return { t: "done" };
      }
      case "reply": {
        const ask = chat?.asks.find((a) => a.id === message.ask);
        if (!chat || !ask) return refuse("no_ask");
        if (!ask.open) return refuse("ask_closed");
        this.#settleAsk(chat.chat, ask.id, ask.kind === "approval" ? "declined" : "answered");
        return { t: "done" };
      }
      case "stop":
        if (!chat) return refuse("no_chat");
        if (chat.state !== "working") return refuse("no_turn");
        this.#change(chat.chat, (view) => ({ view: { ...view, state: "done", step: null }, events: [{ k: "state", state: "done", step: null, title: view.title }] }));
        return { t: "done" };
      case "notify":
        // The pretend Mac keeps the pretend push address, and never pushes.
        return { t: "done" };
      default:
        return refuse("unknown_request");
    }
  }
}

/// What a search reads of one pretend chat, as the real Mac reads a chat's view (apps/desktop/src/remote/project.ts
/// `searchTexts`): its title at its newest time, its messages' words, and each ask's words as its card shows them, an open
/// one waiting. Practice's chats hold no keys and nothing typed here leaves the page, so its snippets pass unmasked: the web
/// app carries no masker, and adding the app's for pretend words would only grow the page.
function practiceTexts(view: ChatView): SearchChat {
  const newest = Math.max(0, ...view.messages.map((m) => m.ts), ...view.asks.map((a) => a.ts));
  const askWords = (a: AskView) =>
    (a.kind === "approval" ? [a.title, a.command, a.cwd, a.plan, a.from] : [a.question, ...(a.choices ?? []), ...(a.questions ?? []).flatMap((q) => [q.question, ...(q.choices ?? [])]), a.from])
      .filter((x) => !!x)
      .join("\n");
  return {
    chat: view.chat,
    texts: [
      { kind: "title", ref: null, ts: newest, waiting: false, text: () => view.title },
      ...view.messages.map((m) => ({ kind: "message" as const, ref: m.id, ts: m.ts, waiting: false, text: () => m.text })),
      ...view.asks.map((a) => ({ kind: "ask" as const, ref: a.id, ts: a.ts, waiting: a.open, text: () => askWords(a) })),
    ],
  };
}

/// A passkey that is never the browser's: practice asks for no Face ID.
const practicePasskeys: Passkeys = {
  available: true,
  create: async () => ({ credentialId: new Uint8Array(16).fill(1), clientDataJSON: new Uint8Array(0), authenticatorData: new Uint8Array(0) }),
  get: async () => ({ credentialId: new Uint8Array(16).fill(1), clientDataJSON: new Uint8Array(0), authenticatorData: new Uint8Array(0), signature: new Uint8Array(0) }),
};

/// Notifications that are never the browser's: practice asks for no permission and subscribes nowhere, so the switch for
/// "Tell me when my Mac needs me" can be tried and nothing is ever sent.
function practicePush(): PhonePush {
  let on = false;
  return {
    supported: () => true,
    current: async () => (on ? PRACTICE_PUSH_ADDRESS : null),
    subscribe: async () => {
      on = true;
      return { ok: true, endpoint: PRACTICE_PUSH_ADDRESS };
    },
    unsubscribe: async () => {
      on = false;
    },
  };
}

/// A push address of the right form that no push service holds.
const PRACTICE_PUSH_ADDRESS = "https://fcm.googleapis.com/fcm/send/practice";
/// A pretend push key: practice never subscribes with it.
const PRACTICE_PUSH_KEY = "B".padEnd(87, "A");

export interface PracticeBackend extends MacBackend {
  /// Stands for the person typing the four digits at the Mac.
  typeDigits(): void;
  setGrant(grant: Grant): void;
}

/// `paired` starts with the pretend Mac already kept, as a phone paired before keeps it, with no door over the tailnet.
export function practiceBackend(options: { relay?: "on" | "off"; paired?: boolean; machines?: number; grant?: Grant; timers?: Timers } = {}): PracticeBackend {
  const timers = options.timers ?? systemTimers;
  const vault = memoryVault();
  let count = 0;
  let grant = options.grant ?? DEFAULT_GRANT;
  const chats = new Map<string, ChatView[]>();
  const add = async () => { const mac = await practiceMac(count++); chats.set(mac.hostId, sampleChats(Date.now())); await vault.save(mac); return mac; };
  const ready = options.paired ? Promise.all(Array.from({ length: options.machines ?? 1 }, () => add())) : Promise.resolve();
  let typed: (() => void) | null = null;
  const wait = (ms: number) => new Promise<void>((resolve) => timers.set(resolve, ms));
  return {
    relay: async () => {
      await ready;
      return options.relay ?? "on";
    },
    pushKey: async () => PRACTICE_PUSH_KEY,
    push: practicePush(),
    vault,
    passkeys: practicePasskeys,
    now: () => Date.now(),
    timers,
    typeDigits: () => typed?.(),
    setGrant: (next) => { grant = next; },
    pair: async (text, onStep: (step: PairStep) => void) => {
      if (text.trim() === "") return { ok: false, why: "bad_link" };
      onStep({ step: "connecting" });
      await wait(400);
      onStep({ step: "digits", digits: PRACTICE_DIGITS });
      await new Promise<void>((resolve) => (typed = resolve));
      typed = null;
      await new Promise<void>((resolve) => onStep({ step: "passkey", make: resolve, cancelled: false }));
      onStep({ step: "finishing" });
      await wait(300);
      const mac = await add();
      return { ok: true, mac };
    },
    connect: async (mac) => {
      await wait(300);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, end: { why: "lost" } };
      return { ok: true, link: new PracticeLink(chats.get(mac.hostId) ?? [], timers, mac, () => grant) };
    },
  };
}
