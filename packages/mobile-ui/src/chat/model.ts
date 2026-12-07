// What the chat screen (item 338, Gate G7) decides apart from how it is drawn, so each rule is tested on its own
// (test/chatModel.test.ts): how a chat's answers are drawn, and the honest receipt of a message the person sent.
//
// A receipt says only what this phone knows. `Sending` while the Mac has not answered the send; `Queued` once the Mac took
// it, until it is in the chat's own messages (a message to a coding chat waits behind a turn or an ask on the Mac, and never
// answers one); `Didn't send` when the Mac refused it or did not answer. Once the message is in the chat, what the Mac says of
// it is the receipt (item 343b, `threadReceipt`): `Seen` only from the Mac's read acknowledgement (`seenAt`, set when the
// agent's session took the message), `Queued` while the Mac says its agent still holds it, and nothing from a Mac that says
// neither. Nothing here guesses a read or shows one on a timer: a receipt that guesses one is a lie the person acts on.
import type { Attachment } from "./attachRules";
import { FAMILY } from "@manut/faces";
import type { MessageView } from "@manut/machine-client";
import { memberOf } from "../frame/model";

export type Receipt = "sending" | "queued" | "failed";

/** A message the person sent from this phone, from the moment they pressed Send until the chat holds it. */
export interface Outgoing {
  readonly key: number;
  readonly text: string;
  readonly receipt: Receipt;
  /** The ids of the chat's messages when it was sent, so its own arrival is told from an older message with the same words. */
  readonly before: ReadonlySet<string>;
  /** The text file that went with it (item 343b), shown by its name and length; Try again sends it again. */
  readonly file?: Attachment;
}

/** What the Mac says of the person's newest message once it is in the chat (item 343b). */
export type ThreadReceipt = "seen" | "queued";

/** The receipt under the person's newest message in the chat, and which message it is, or null. It is shown once, as the
 *  chat with Manut shows Seen, and not while a message of this phone's is still on its way, whose own receipt is the newer
 *  word. `seen` only where the Mac sent its read acknowledgement; `queued` only where the Mac says its agent holds it. */
export function threadReceipt(messages: readonly MessageView[], pending: readonly Outgoing[]): { readonly id: string; readonly receipt: ThreadReceipt } | null {
  if (pending.length > 0) return null;
  const mine = messages.findLast((m) => m.role === "user");
  if (!mine) return null;
  if (mine.seenAt !== undefined) return { id: mine.id, receipt: "seen" };
  if (mine.queued) return { id: mine.id, receipt: "queued" };
  return null;
}

/** How a chat's answers are drawn (Gate G7): in a bubble in the companion, the Manut tab's one conversation, for warmth; full
 *  width and unbubbled in a task or code chat, where an answer is a long piece of work to read. The person's own words are in
 *  a bubble in both. */
export type AnswerStyle = "bubble" | "flat";

export const answerStyle = (companion: boolean): AnswerStyle => (companion ? "bubble" : "flat");

/** The receipt a send's answer leaves: the Mac's `done` is Queued; a refusal, or no answer at all, is Didn't send. */
export function receiptOf(answer: Readonly<Record<string, unknown>> | null | undefined): Receipt {
  return answer?.t === "done" ? "queued" : "failed";
}

/** The Mac's refusals that sending the same words again cannot change (item 342): its level for this phone, a passkey the
 *  phone could not give or the Mac did not accept (a live iPhone has none until item 243), a Mac that no longer knows this
 *  phone, and a file the Mac would not take (item 343b). Each is shown as the Mac's refusal in its one plain line, with no
 *  Try again: the request is never retried, here or another way. What may pass (no answer, too late, busy) keeps Try again. */
const FINAL: ReadonlySet<string> = new Set(["level", "passkey_failed", "passkey_refused", "forgotten", "bad_file"]);

export const finalRefusal = (note: string | null | undefined): boolean => note != null && FINAL.has(note);

/** Whether `out` has arrived in the chat: one of the person's messages with its words that was not there when it was sent. */
export function landed(out: Outgoing, messages: readonly MessageView[]): boolean {
  // One sent with a file arrives as a message that names a file: the Mac masks the name it shows, so a file is matched by
  // being there rather than by its name.
  return messages.some((m) => m.role === "user" && !out.before.has(m.id) && m.text.trim() === out.text.trim() && (!out.file || !!m.files?.length));
}

/** The receipts still to show: a message that has arrived is the chat's own now and carries none, even one this phone took
 *  for lost (the Mac took it and its answer did not come back), so Try again is never offered for a message that is there.
 *  A failed one that has not arrived stays, with Try again. */
export function stillOutgoing(outgoing: readonly Outgoing[], messages: readonly MessageView[], claimed: ReadonlySet<string> = new Set()): Outgoing[] {
  const gone = reconciledKeys(outgoing, messages, claimed);
  return outgoing.filter((out) => !gone.has(out.key));
}

/** The keys of the sends whose message has arrived. Each arriving message answers at most one send: two sends of the same words
 *  made before the first left the Mac's held queue share a `before` set, so without this the first message to arrive would clear
 *  both and take Try again from the one that really failed. A send the Mac took (sending, queued) claims a message before a
 *  failed one does, and the older before the newer. `claimed` holds the ids of messages that already answered a send which was then
 *  dropped from `outgoing`: without it the next render would offer the same message to the failed twin and clear it too. */
export function reconciledKeys(outgoing: readonly Outgoing[], messages: readonly MessageView[], claimed: ReadonlySet<string> = new Set()): ReadonlySet<number> {
  return new Set(reconcile(outgoing, messages, claimed).keys());
}

/** Which message answered each send that has been answered: send key to message id. */
export function reconcile(outgoing: readonly Outgoing[], messages: readonly MessageView[], claimed: ReadonlySet<string> = new Set()): ReadonlyMap<number, string> {
  const taken = new Set<string>(claimed);
  const gone = new Map<number, string>();
  const order = [...outgoing].sort((a, b) => Number(a.receipt === "failed") - Number(b.receipt === "failed") || a.key - b.key);
  for (const out of order) {
    // A file sent with no words (item 343c) has no words to match by: it is the message that has no words and names a file, so a
    // wordless message of any other kind never answers it.
    const hit = messages.find((m) => m.role === "user" && !out.before.has(m.id) && !taken.has(m.id) && m.text.trim() === out.text.trim() && (out.text.trim() !== "" || !!m.files?.length));
    if (!hit) continue;
    taken.add(hit.id);
    gone.set(out.key, hit.id);
  }
  return gone;
}

/** `outgoing` with the one keyed `key` given `receipt`. */
export function withReceipt(outgoing: readonly Outgoing[], key: number, receipt: Receipt): Outgoing[] {
  return outgoing.map((out) => (out.key === key ? { ...out, receipt } : out));
}

/** Whether a chat is the companion, Manut's own conversation (`buddy`), whose answers are bubbled and whose floating title is
 *  Manut's face and name. Until item 342 brings the one lifelong thread, the Manut tab may open on a task chat (336's
 *  mapping, `PhoneFrame.tsx` `manutPage`): that one keeps its own title and full-width answers, since calling a member's task
 *  "Manut" would name the wrong one. */
export const isCompanion = (chat: string): boolean => memberOf(chat, FAMILY) === "manut";
