// A stand-in phone on the local road, for item 212's steps (docs/session-core-rust.md, "Row 212's steps") and for tests. It is a
// paired device that comes to the Mac after the window has been hidden for a while and times what a phone does first: the
// session's start, the list, opening a chat, catching up from where it was, and Allow on an ask that waits. The numbers are the
// before and after of rows 213 to 222, which move what answers a phone from the page to the core, so the stand-in only asks
// what a phone asks and reads what the Mac sends; it never reaches into the app.
//
// It is built on `TestPhone` (the package's phone side with a stand-in passkey), paired under `DESKTOP_NAME`, because the Mac
// tells its local door's address to a paired desktop alone and never to a phone (host.ts, `#road`): on this road the stand-in is
// item 108's client of a machine, which is what the study means by a phone on this Mac. Allow is the phone's own, both steps, so
// the Mac checks a passkey as it does for a phone.
//
// It signs Allow only for an ask the stand-in agent made (`STANDIN_ASK_PREFIX`): the Mac it visits may have real work waiting on a
// person, and a benchmark must never release an action that nobody meant it to. Any other open ask is left alone, and the row says so.
//
// Time and waiting are handed in (`Timing`), so a test moves a clock by hand and the hour's wait takes no time, while the steps
// use the real ones. Nothing here keeps or prints a token, a key or a chat's words: a row holds a number and a fixed word.
import { DESKTOP_NAME } from "@manut/machine-client";
import { fromBase64Url } from "@manut/remote-channel";
import { localHello } from "./localHello";
import { type PhoneConnect, type PhoneSession, type PhoneSocket, TestAuthenticator, TestPhone } from "./phone";

/** What a visit times, in the order a phone does it. */
export const MOVES = ["connect", "list", "open", "catchup", "allow"] as const;
export type Move = (typeof MOVES)[number];

/** One timed move. `ms` is null when it has no time to report: it was refused, got no answer, or was not tried, and `note` says
 *  which in a few fixed words. `hidden` is how many minutes the window had been hidden when the visit began. */
export interface Row {
  readonly hidden: number;
  readonly move: Move;
  readonly ms: number | null;
  readonly note: string;
}

/** The clock and the waiting a visit and a sweep use. */
export interface Timing {
  now(): number;
  wait(ms: number): Promise<void>;
}

/** Real time, for the steps. The monotonic clock, since a duration must never go backwards when the wall clock is set; the Mac
 *  is kept awake for the hour (the steps say how), as a clock that does not run in sleep would stretch the waits. */
export const systemTiming: Timing = {
  now: () => performance.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** How long a request may wait for the Mac before the visit says it got no answer. A hidden page's timers are held to a coarse
 *  beat, so a reply may take a minute and still be an answer; this is long enough to tell that from a Mac that is gone. */
export const ANSWER_MS = 120_000;

const MINUTE = 60_000;

/** An error from the phone's session, in words a table can hold. The Mac's own refusals never come this way: they are replies. */
function why(error: unknown, answerMs: number): string {
  const text = error instanceof Error ? error.message : String(error);
  // `PhoneSession.request` rejects with this when nothing came back in time, and with `closed` when the session ended
  if (text === "no message") return `no answer in ${answerMs} ms`;
  if (text === "closed") return "the session closed";
  // `TestPhone` says this when the door did not answer its hello with `ready` (a shut socket, a refused hello); what the door
  // sent is a message of its own, so the table says only that it did not say ready
  if (text.startsWith("relay said")) return "the door did not say ready";
  return text.slice(0, 120);
}

/** The first chat that needs the person, else the first chat: a phone opens what is waiting for it. */
function pickChat(reply: Record<string, unknown>): string | null {
  const chats = Array.isArray(reply.chats) ? (reply.chats as Record<string, unknown>[]) : [];
  const chosen = chats.find((c) => c.state === "needs_you") ?? chats[0];
  return typeof chosen?.chat === "string" ? chosen.chat : null;
}

/** How the stand-in agent names its asks (`scripts/standin-claude.sh`: `standin-ask-<process>-<turn>`). The Mac gives a phone the
 *  agent's own request id as an ask's `id`, which is how the stand-in phone tells an ask of its agent from one of real work that waits
 *  on the same Mac, and it allows only its agent's. */
export const STANDIN_ASK_PREFIX = "standin-ask-";

/** The approvals in a chat's view a phone may allow: open, and offered "once". */
function openAsks(view: unknown): { id: string; revision: number }[] {
  const asks = view !== null && typeof view === "object" && Array.isArray((view as { asks?: unknown }).asks) ? ((view as { asks: unknown[] }).asks as Record<string, unknown>[]) : [];
  const found: { id: string; revision: number }[] = [];
  for (const ask of asks) {
    const offers = ask.offers;
    if (ask.kind === "approval" && ask.open === true && Array.isArray(offers) && offers.includes("once") && typeof ask.id === "string" && typeof ask.revision === "number") {
      found.push({ id: ask.id, revision: ask.revision });
    }
  }
  return found;
}

export class StandInPhone {
  readonly #phone: TestPhone;
  readonly #open: (waitMs: number) => Promise<PhoneSession>;
  readonly #timing: Timing;
  readonly #answerMs: number;
  /** Where each chat was when the last visit opened it, so the next visit catches up from there, as a phone does after a while. */
  readonly #cursors = new Map<string, unknown>();

  /** `open` makes a session, and is told how long it may wait for the Mac (`answerMs`, the wait of every request): a window that has
   *  been hidden may welcome a phone later than a test's Mac does, and a start that is given up on early is a visit with no numbers. */
  constructor(params: { phone: TestPhone; open: (waitMs: number) => Promise<PhoneSession>; timing?: Timing; answerMs?: number }) {
    this.#phone = params.phone;
    this.#open = params.open;
    this.#timing = params.timing ?? systemTiming;
    this.#answerMs = params.answerMs ?? ANSWER_MS;
  }

  /** One visit: a new session, the list, the first chat that needs the person opened, a catch-up from where the last visit left
   *  it (or from this open's own cursor on a first visit), and Allow on the stand-in agent's ask that waits (no other is allowed).
   *  Each move gets a row. A move that gets no answer ends the visit, since what the Mac would say next is unknown, and the rest
   *  are rows with no time. */
  async visit(hidden: number): Promise<Row[]> {
    const rows: Row[] = [];
    const add = (move: Move, ms: number | null, note = "") => void rows.push({ hidden, move, ms, note });
    const rest = (from: Move, note: string) => {
      for (const move of MOVES.slice(MOVES.indexOf(from))) add(move, null, note);
    };
    const clock = this.#timing;
    const limit = this.#answerMs;

    let began = clock.now();
    let session: PhoneSession;
    try {
      session = await this.#open(limit);
      add("connect", clock.now() - began);
    } catch (e) {
      add("connect", null, why(e, limit));
      rest("list", "not tried: no session");
      return rows;
    }
    try {
      began = clock.now();
      const listed = await session.request({ t: "list" }, limit);
      const listMs = clock.now() - began;
      const chat = listed.t === "chats" ? pickChat(listed) : null;
      if (chat === null) {
        add("list", null, listed.t === "chats" ? "no chat to open" : `refused: ${String(listed.reason ?? listed.t)}`);
        rest("open", "not tried: no chat");
        return rows;
      }
      add("list", listMs);

      began = clock.now();
      const opened = await session.request({ t: "open", chat }, limit);
      const openMs = clock.now() - began;
      if (opened.t !== "chat") {
        add("open", null, `refused: ${String(opened.reason ?? opened.t)}`);
        rest("catchup", "not tried: no chat opened");
        return rows;
      }
      add("open", openMs);
      const since = this.#cursors.get(chat) ?? opened.cursor;
      this.#cursors.set(chat, opened.cursor);

      began = clock.now();
      const caught = await session.request({ t: "catchup", chat, cursor: since }, limit);
      const caughtMs = clock.now() - began;
      if (caught.t === "events") add("catchup", caughtMs, `${Array.isArray(caught.events) ? caught.events.length : 0} events`);
      else if (caught.t === "chat") add("catchup", caughtMs, "snapshot");
      else add("catchup", null, `refused: ${String(caught.reason ?? caught.t)}`);

      // Only the stand-in agent's own ask is allowed, wherever it stands among the chat's asks: another that waits here is real work,
      // and is left to the person
      const open = openAsks(opened.view);
      const waiting = open.find((a) => a.id.startsWith(STANDIN_ASK_PREFIX));
      if (waiting === undefined) {
        add("allow", null, open.length === 0 ? "no open ask to allow" : "an open ask that is not the stand-in agent's, left alone");
        return rows;
      }
      // Both of Allow's steps, and the stand-in's own signing (about a millisecond): a person's wait on Face ID is not in it
      began = clock.now();
      const answered = await this.#phone.allow(session, { chat, ask: waiting.id, revision: waiting.revision }, undefined, limit);
      const allowMs = clock.now() - began;
      if (answered.t === "done") add("allow", allowMs);
      else add("allow", null, `refused: ${String(answered.reason ?? answered.t)}`);
      return rows;
    } catch (e) {
      // Whichever move was waiting got no answer, or the session ended under it: it and everything after it have no time
      const done = new Set(rows.map((r) => r.move));
      const at = MOVES.findIndex((m) => !done.has(m));
      if (at >= 0) {
        add(MOVES[at]!, null, why(e, limit));
        if (at + 1 < MOVES.length) rest(MOVES[at + 1]!, "not tried: the move before it failed");
      }
      return rows;
    } finally {
      session.close();
    }
  }

  /** The visits at `marks` minutes after this call, each waiting until its minute. A visit that runs past the next mark leaves
   *  that one to begin at once and does not make up the time: the marks are of the window's hours, not of the visits. */
  async sweep(marks: readonly number[]): Promise<Row[]> {
    const clock = this.#timing;
    const began = clock.now();
    const rows: Row[] = [];
    for (const minutes of marks) {
      await clock.wait(Math.max(0, began + minutes * MINUTE - clock.now()));
      rows.push(...(await this.visit(minutes)));
    }
    return rows;
  }
}

const cell = (row: Row | undefined): string => {
  if (row === undefined) return "not run";
  if (row.ms === null) return row.note === "" ? "none" : `none (${row.note})`;
  const ms = row.ms < 10 ? row.ms.toFixed(1) : String(Math.round(row.ms));
  return row.note === "" ? `${ms} ms` : `${ms} ms (${row.note})`;
};

/** The rows as a markdown table, one line for each time the window had been hidden, for the study's table of numbers. */
export function renderRows(rows: readonly Row[]): string {
  const lines = ["| Window hidden | Connect | List | Open | Catch-up | Allow |", "| --- | --- | --- | --- | --- | --- |"];
  for (const hidden of [...new Set(rows.map((r) => r.hidden))]) {
    const found = (move: Move) => rows.find((r) => r.hidden === hidden && r.move === move);
    lines.push(`| ${hidden} ${hidden === 1 ? "minute" : "minutes"} | ${MOVES.map((m) => cell(found(m))).join(" | ")} |`);
  }
  return lines.join("\n");
}

/** What a run tells the person to remove when it is over, however it ended: the Mac keeps the desktop it paired from the moment the
 *  digits are accepted. The Mac lists that desktop under the desktop's name alone (`DESKTOP_NAME`, which it must, to tell it from a
 *  phone), and a desktop the person really pairs has the same name, so the reminder also says when this run began, in the form the
 *  list gives an entry's paired time, and that an entry with that name from before then is another desktop's. */
export function unpairReminder(began: Date, locale = "en"): string {
  const at = began.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return `Unpair the desktop this run leaves, in Settings, Sharing and access: the entry named "${DESKTOP_NAME}" paired at ${at} or later. An entry with that name paired before then is another desktop's: leave it.`;
}

/** A phone that can come by the relay or by the local door, one at a time (`use`), as the desktop can: by the door it says the
 *  local hello, a proof made with its token, and never the token, as the desktop's shell does. Paired as a desktop, so the Mac
 *  tells it where its door listens. `relay` and `local` make the sockets: the fake ones of a test's harness, or `webSocketTo`. */
export function roadPhone(params: { relay: PhoneConnect; local: PhoneConnect; authenticator?: TestAuthenticator; seconds?: () => number }): { phone: TestPhone; use(road: "relay" | "local"): void } {
  let road: "relay" | "local" = "relay";
  const seconds = params.seconds ?? (() => Math.floor(Date.now() / 1000));
  const phone = new TestPhone({
    name: DESKTOP_NAME,
    connect: (hostId) => (road === "relay" ? params.relay(hostId) : params.local(hostId)),
    hello: async ({ hostId, device, token }) => (road === "local" ? localHello(hostId, device, fromBase64Url(token), seconds()) : null),
    ...(params.authenticator ? { authenticator: params.authenticator } : {}),
  });
  return { phone, use: (next) => void (road = next) };
}

/** The part of a WebSocket the phone's socket needs, so a test can stand one in. */
export interface Wire {
  binaryType: string;
  readonly readyState: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: (() => void) | null;
}

const OPEN = 1;

/** The phone's end of a real socket, over the WebSocket that Node has from version 22, for the steps where the stand-in dials a
 *  built app. The phone says its hello the moment `connect` returns, before the socket is open, so what it sends early waits and
 *  goes in order when the socket opens. Binary frames arrive as an ArrayBuffer, as the phone's inbox reads them. */
export function webSocketTo(url: string, make: (url: string) => Wire = (u) => new WebSocket(u) as unknown as Wire): PhoneSocket {
  const wire = make(url);
  wire.binaryType = "arraybuffer";
  const early: (string | Uint8Array)[] = [];
  const socket: PhoneSocket = {
    onmessage: null,
    onclose: null,
    send: (data) => {
      if (wire.readyState === OPEN) wire.send(data);
      else early.push(data);
    },
    close: (code, reason) => wire.close(code, reason),
  };
  wire.onopen = () => {
    for (const data of early.splice(0)) wire.send(data);
  };
  wire.onmessage = (event) => socket.onmessage?.({ data: event.data });
  wire.onclose = (event) => socket.onclose?.({ code: event.code, reason: event.reason });
  // an error is always followed by a close, and the close is what the phone reads
  wire.onerror = () => undefined;
  return socket;
}
