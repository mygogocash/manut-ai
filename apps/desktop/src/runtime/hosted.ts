// Buddy on Manut AI's free allowance (item 304b, docs/buddy-ai.md, "The hosted allowance"): one message posted to the API's
// `POST /v1/buddy/hosted/chat` with the conversation so far, and the answer said as one turn.
//
// Rules this module keeps:
// - Words only. The route offers the model no tool, so nothing Buddy says here can send, post, pay or delete, and nothing
//   here opens an ask: there is no way round approval-core (docs/buddy-ai.md, "Approvals").
// - A message is posted once. Nothing here retries it: the API may have made the model call (and spent some of the
//   allowance) even when its answer was lost, so a lost answer is said as "could not confirm", never as "nothing happened",
//   and the person sends again if they want to.
// - Stop drops the answer. Stop before the request leaves sends nothing (the link checks the signal); once it has left, the
//   API makes the call and its meter counts it, and the answer that comes back is not said: a late answer changes nothing
//   (`.claude/rules/coderabbit-standard.md`, rule 1).
// - What the API would refuse is refused here first, with nothing sent: a message of more characters than the route takes,
//   and instructions longer than it takes. The conversation is cut to the route's own limits, newest kept.
// - Streamed when the link can (item 304c): each piece reaches the chat as a delta as it comes, then the whole message.
//   A piece is said only while its answer is still the one wanted: after Stop, close, a switch of workspace or a sign-out
//   (`HostedScope`), a late piece is dropped and the request stopped. A link that cannot stream answers whole, as one
//   delta and then the whole message (304b).
// - A streamed message carries an id of its own (`requestId`), made once when it is sent, so the API refuses a second
//   delivery of it (`already_sent`) rather than spend the allowance twice.
import type { HistoryModel } from "@manut/agent-events";
import type { AgentBox, ClarifyAnswers } from "../lib/protocol";
import { t } from "../i18n";
import type { BuddyLine, BuddyMind, BuddyOut, BuddyTurn, BuddyWho, BuddyChoice } from "./mock/buddy";
import type { AgentCommand } from "../chat/parts/commands";
import { linesFor } from "./ownKey";

/** The route's path (apps/api/src/buddy-hosted.ts, `BUDDY_HOSTED_CHAT_PATH`). */
export const HOSTED_CHAT_PATH = "/v1/buddy/hosted/chat";

/** The model the route answers with (`BUDDY_HOSTED_MODEL`). The page cannot ask for another: the route fixes it. */
export const HOSTED_MODEL = "claude-haiku-5-5";

/** The route's limits (`MAX_SYSTEM_CHARS`, `MAX_MESSAGES`, `MAX_TEXT_CHARS` in buddy-hosted.ts), counted as it counts them,
 *  by code point. `HOSTED_MAX_BODY_BYTES` is kept just under the route's 256 KB body limit and counts the whole serialized request:
 *  the instructions, the lines and the `\n\n` that `linesFor` puts between same-role lines, which its own budget does not count. */
export const HOSTED_MAX_SYSTEM_CHARS = 16_000;
export const HOSTED_MAX_MESSAGES = 100;
export const HOSTED_MAX_TEXT_CHARS = 20_000;
export const HOSTED_MAX_BODY_BYTES = 250_000;
const encoder = new TextEncoder();

/** What the route's answer came to, as the link reads it. `unknown`: the request went and no answer that says what happened
 *  came back (offline after it left, a 5xx, an answer that was not one), so the call may or may not have been made. */
export type HostedReply =
  | { kind: "ok"; text: string }
  | { kind: "refused"; status: number; code: string }
  | { kind: "signed_out" }
  | { kind: "no_shop" }
  | { kind: "unknown" };

/** The conversation as the route takes it (`{ system, messages }`). */
export interface HostedChat {
  system: string;
  messages: BuddyLine[];
}

/** The route that streams the answer (apps/api/src/buddy-hosted.ts, `BUDDY_HOSTED_STREAM_PATH`). */
export const HOSTED_STREAM_PATH = "/v1/buddy/hosted/stream";

/** How a streamed answer ended. `done`: whole. `cut`: the API stopped it at its length limit. `limit`: this app stopped
 *  reading it at one of its own limits (a line's bytes, an answer's bytes, the total time; item 304d). `broken`: it stopped
 *  part way (the connection broke or went silent, or a line could not be read), so what it used could not be confirmed.
 *  Anything that stopped it before it began is a `HostedReply` refusal, as for a whole answer. */
export type HostedEnd = { kind: "done" } | { kind: "cut" } | { kind: "limit" } | { kind: "broken" } | Exclude<HostedReply, { kind: "ok" }>;

/** What posts a message to the route: the owner's session of the workspace being viewed, in the app (runtime/http/hostedLink.ts). */
export interface HostedLink {
  chat(body: HostedChat, signal: AbortSignal): Promise<HostedReply>;
  /** The same message, its answer streamed: `onText` is called with each piece as it comes. A link without it answers whole. */
  stream?(body: HostedChat & { requestId: string }, signal: AbortSignal, onText: (text: string) => void): Promise<HostedEnd>;
}

/** Which workspace and sign-in an answer belongs to, read when the message is sent and again at each piece: a piece that
 *  comes after it changed (a switch of workspace, a sign-out, someone else's sign-in) is dropped and the request stopped.
 *  Null while there is no sign-in. */
export type HostedScope = () => string | null;

/** The most one line of the streamed answer may hold, and the most the whole answer may, in UTF-8 bytes. The API sends a
 *  piece of a few words a line and at most 256 KB of text an answer (apps/api/src/model-gateway.ts, `MAX_STREAM_TEXT_BYTES`),
 *  which JSON's escapes can make up to six times longer; past either, the answer is not one the API sends, and it ends at the
 *  limit. The shell stops its request at the same two (src-tauri/src/api_stream.rs, `LIMITS`). */
export const HOSTED_MAX_LINE_BYTES = 64 * 1024;
export const HOSTED_MAX_STREAM_BYTES = 6 * 256 * 1024 + 64 * 1024;

/** Reads the streamed answer's lines (`{ type: "text", text }`, then one `{ type: "end", outcome }`) from chunks of text as they
 *  arrive, which may split a line or hold several. Answers each piece of text through `onText`; `end()` says how it ended once
 *  the chunks stop: the end line's outcome, `limit` for one that passed a limit, or `broken` for a stream that stopped before
 *  its end line or held a line it could not read. Nothing after the end line is read. */
export class HostedLines {
  private held = "";
  private bytes = 0;
  private ended: "done" | "cut" | "limit" | "broken" | null = null;

  constructor(private readonly onText: (text: string) => void) {}

  /** Takes the next chunk; false once nothing more will be read (ended, or broken). */
  push(chunk: string): boolean {
    if (this.ended) return false;
    this.bytes += encoder.encode(chunk).byteLength;
    if (this.bytes > HOSTED_MAX_STREAM_BYTES) return this.stop("limit");
    this.held += chunk;
    let at: number;
    while ((at = this.held.indexOf("\n")) >= 0) {
      const line = this.held.slice(0, at);
      this.held = this.held.slice(at + 1);
      if (encoder.encode(line).byteLength > HOSTED_MAX_LINE_BYTES) return this.stop("limit");
      if (!this.line(line)) return false;
    }
    if (encoder.encode(this.held).byteLength > HOSTED_MAX_LINE_BYTES) return this.stop("limit");
    return true;
  }

  /** How the stream ended, once its chunks have stopped. */
  end(): "done" | "cut" | "limit" | "broken" {
    return this.ended ?? "broken";
  }

  /** Whether the reader came to an end of its own (the end line, a limit or a line it could not read), rather than the chunks
   *  stopping before one. */
  get over(): boolean {
    return this.ended !== null;
  }

  private stop(how: "done" | "cut" | "limit" | "broken"): false {
    this.ended = how;
    this.held = "";
    return false;
  }

  private line(line: string): boolean {
    if (!line.trim()) return true;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return this.stop("broken");
    }
    if (typeof value !== "object" || value === null) return this.stop("broken");
    const v = value as { type?: unknown; text?: unknown; outcome?: unknown };
    if (v.type === "text" && typeof v.text === "string") {
      if (v.text) this.onText(v.text);
      return true;
    }
    if (v.type === "end") return this.stop(v.outcome === "done" || v.outcome === "cut" ? v.outcome : "broken");
    return this.stop("broken");
  }
}

/** A new message's own id, as the API takes it (16 to 64 letters, digits, `-` or `_`). */
export function hostedRequestId(): string {
  return `buddy-${crypto.randomUUID()}`;
}

const chars = (text: string): number => [...text].length;

/** The lines to send for `text` after `before`, within the route's limits, newest kept, starting with the person; or null when
 *  the new message alone is longer than the route takes. */
export function hostedLines(before: readonly BuddyLine[], text: string, system = ""): BuddyLine[] | null {
  if (chars(text) > HOSTED_MAX_TEXT_CHARS) return null;
  const all = linesFor(before, text);
  // Consecutive user messages are joined by `linesFor`. When the join is longer than the route takes, the older text gives way
  // (its end is kept, as the newest is), never the new message, which fits alone (checked above).
  const last = all[all.length - 1];
  if (last && chars(last.text) > HOSTED_MAX_TEXT_CHARS && last.text.endsWith(text) && last.text.length > text.length) {
    const room = HOSTED_MAX_TEXT_CHARS - chars(text) - 2;
    const older = [...last.text.slice(0, last.text.length - text.length - 2)];
    last.text = room > 0 ? `${older.slice(-room).join("")}\n\n${text}` : text;
  }
  // Newest first, so the cut keeps the end of the conversation; a joined line longer than the route takes ends what is kept.
  const kept: BuddyLine[] = [];
  for (let i = all.length - 1; i >= 0 && kept.length < HOSTED_MAX_MESSAGES; i--) {
    if (chars(all[i].text) > HOSTED_MAX_TEXT_CHARS) break;
    kept.unshift(all[i]);
  }
  // The whole request, as the route reads it, must fit its body limit: the oldest lines give way until it does. The new message
  // alone always fits (20,000 characters of the longest JSON escapes and the longest instructions come to under the limit).
  const body = () => encoder.encode(JSON.stringify({ system, messages: kept })).length;
  while (kept.length > 1 && body() > HOSTED_MAX_BODY_BYTES) kept.shift();
  while (kept.length && kept[0].role !== "user") kept.shift();
  return kept.length ? kept : null;
}

/** The plain words for a hosted answer that was not an answer. */
export function hostedSaid(reply: Exclude<HostedReply, { kind: "ok" }> | { kind: "too_long" | "cut" | "limit" | "broken" }): string {
  switch (reply.kind) {
    case "cut":
      return t("bai.h.cut");
    case "limit":
      return t("bai.h.limit");
    case "broken":
      return t("bai.h.broken");
    case "signed_out":
      return t("bai.h.signedOut");
    case "no_shop":
      return t("bai.h.noWorkspace");
    case "too_long":
      return t("bai.h.tooLong", { max: HOSTED_MAX_TEXT_CHARS });
    case "unknown":
      return t("bai.h.unknown");
    case "refused":
      switch (reply.code) {
        case "allowance_used":
          return t("bai.h.used");
        case "consent_required":
          return t("bai.h.consent");
        case "owner_only":
          return t("bai.h.ownerOnly");
        case "not_enabled":
          return t("bai.hostedSoon");
        case "rate_limited":
          return t("bai.h.busy");
        case "not_sent":
          return t("bai.h.notSent");
        case "already_sent":
          return t("bai.h.alreadySent");
        default:
          return t("bai.h.refused");
      }
  }
}

/** Buddy answering on Manut AI's free allowance. One answer per conversation at a time; Stop ends it. */
export class HostedBuddy implements BuddyMind {
  /** The answer each conversation waits for: its abort and where it is said. Stop and close drop the entry, and an answer
   *  whose entry is not its own is not said. */
  private readonly running = new Map<string, { stop: AbortController; out: BuddyOut }>();

  constructor(
    private readonly link: () => HostedLink | null,
    private readonly scope: HostedScope = () => "",
  ) {}

  who(): BuddyWho {
    return { model: t("bai.hosted"), provider: "manut" };
  }
  async describeRoad(): Promise<{ real: boolean; model?: HistoryModel }> {
    return { real: true, model: { road: "manut", maker: "manut", name: this.who().model } };
  }
  onWho(_fn: () => void): () => void {
    // Who answers on this road never changes.
    return () => {};
  }
  ready(): Promise<void> {
    return Promise.resolve();
  }

  send(turn: BuddyTurn, out: BuddyOut): void {
    // A message sent while the last answer is still on its way replaces it, as on the key's road: the older answer is dropped.
    this.interrupt(turn.key);
    const link = this.link();
    const fail = (said: string) => {
      out.say(said);
      out.end("error");
    };
    if (!link) return fail(t("bai.hostedSoon"));
    const messages = hostedLines(turn.before, turn.text, turn.prompt);
    if (!messages) return fail(hostedSaid({ kind: "too_long" }));
    if (!turn.prompt.trim() || chars(turn.prompt) > HOSTED_MAX_SYSTEM_CHARS) return fail(hostedSaid({ kind: "refused", status: 400, code: "invalid_request" }));
    const run = { stop: new AbortController(), out };
    this.running.set(turn.key, run);
    // Taken before anything is sent: a piece or an answer that comes after the workspace or the sign-in changed is not this
    // answer's any more.
    const scope = this.scope();
    // A run once stopped stays stopped: an abort is never undone by the scope coming back (A, then B, then A again).
    const mine = () => this.running.get(turn.key) === run && !run.stop.signal.aborted && scope !== null && this.scope() === scope;
    const finish = (fn: () => void) => {
      if (!mine()) {
        // A late answer, or one from a workspace or sign-in no longer shown: dropped, and its request stopped.
        if (this.running.get(turn.key) === run) this.running.delete(turn.key);
        run.stop.abort();
        return;
      }
      this.running.delete(turn.key);
      fn();
    };
    if (scope === null) {
      this.running.delete(turn.key);
      return fail(hostedSaid({ kind: "signed_out" }));
    }
    const chat = { system: turn.prompt, messages };
    if (link.stream) {
      const stream = link.stream.bind(link);
      let said = "";
      const onText = (text: string) => {
        if (!mine()) {
          // Stop, close, a switch or a sign-out came first: the piece is dropped, the run let go of and the request stopped,
          // so a later piece or end finds it gone even once the scope is back to where it started.
          if (this.running.get(turn.key) === run) this.running.delete(turn.key);
          run.stop.abort();
          return;
        }
        said += text;
        out.step("delta", { text });
      };
      void Promise.resolve()
        .then(() => stream({ ...chat, requestId: hostedRequestId() }, run.stop.signal, onText))
        .then(
          (end) =>
            finish(() => {
              if (end.kind === "done" && said.trim()) {
                out.say(said);
                out.end("done");
              } else if (end.kind === "done" || end.kind === "cut" || end.kind === "limit" || end.kind === "broken") {
                // What came stays, and the reason follows it; an answer with no words is not taken for a whole one.
                const why = hostedSaid(end.kind === "done" ? { kind: "unknown" } : end);
                fail(said.trim() ? `${said}\n\n${why}` : why);
              } else fail(hostedSaid(end));
            }),
          () => finish(() => fail(said.trim() ? `${said}\n\n${hostedSaid({ kind: "broken" })}` : hostedSaid({ kind: "unknown" }))),
        );
      return;
    }
    void Promise.resolve()
      .then(() => link.chat(chat, run.stop.signal))
      .then(
        (reply) =>
          finish(() => {
            if (reply.kind === "ok" && reply.text.trim()) {
              out.step("delta", { text: reply.text });
              out.say(reply.text);
              out.end("done");
            } else fail(hostedSaid(reply.kind === "ok" ? { kind: "unknown" } : reply));
          }),
        () => finish(() => fail(hostedSaid({ kind: "unknown" }))),
      );
  }

  interrupt(key: string): void {
    const run = this.running.get(key);
    if (!run) return;
    this.running.delete(key);
    run.stop.abort();
  }

  // No asks and no questions are ever raised on this road, so there is nothing to answer.
  approve(_key: string, _id: string, _choice: "once" | "deny"): void {}
  answer(_key: string, _id: string, _answer: string | ClarifyAnswers): void {}

  close(key: string): void {
    this.interrupt(key);
  }
  closeAll(): void {
    for (const key of [...this.running.keys()]) this.interrupt(key);
  }

  box(_key: string): AgentBox {
    return {
      agent: "manut",
      label: t("bai.hosted"),
      models: [{ id: HOSTED_MODEL, label: HOSTED_MODEL }],
      model: HOSTED_MODEL,
      running: HOSTED_MODEL,
      efforts: [],
      effort: "",
      approvals: ["default"],
      approval: "default",
    };
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    const box = this.box(key);
    if (choice.model !== undefined && choice.model !== box.model) throw new Error(`not a model the allowance answers with: ${choice.model}`);
    if (choice.effort !== undefined || (choice.approval !== undefined && choice.approval !== "default")) throw new Error("the allowance's answers have no other level");
    return box;
  }
  onBox(_fn: () => void): () => void {
    return () => {};
  }
  commands(): AgentCommand[] {
    return [];
  }
  saveFile(_name: string, _data: Uint8Array): Promise<string> {
    // The route takes words only, so a file is not taken rather than named and ignored.
    return Promise.reject(new Error(t("bai.h.noFiles")));
  }
}
