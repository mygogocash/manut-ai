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
// - The API answers whole (the gateway does not stream yet, docs/model-gateway.md), so the answer reaches the chat at once
//   when it comes, as one delta and then the whole message.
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

/** What posts a message to the route: the owner's session of the workspace being viewed, in the app (runtime/http/hostedLink.ts). */
export interface HostedLink {
  chat(body: HostedChat, signal: AbortSignal): Promise<HostedReply>;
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
export function hostedSaid(reply: Exclude<HostedReply, { kind: "ok" }> | { kind: "too_long" }): string {
  switch (reply.kind) {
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

  constructor(private readonly link: () => HostedLink | null) {}

  who(): BuddyWho {
    return { model: t("bai.hosted"), provider: "manut" };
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
    const mine = () => this.running.get(turn.key) === run;
    const finish = (fn: () => void) => {
      if (!mine()) return;
      this.running.delete(turn.key);
      fn();
    };
    void Promise.resolve()
      .then(() => link.chat({ system: turn.prompt, messages }, run.stop.signal))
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
