// An answer to an agent's ask, sent to the core (item 216, `session_core/agent_asks.rs`). The core holds each ask of a chat the
// app's own process runs as an approval-core record, decides an answer there once and only then delivers it to the agent, so the
// card, Home, a notification, the phone, a second window and Kit's dial, which all come through respond.ts and the store's
// respondApproval, reach one store. What comes back is a receipt; this turns it into what the store's respondApproval already
// reads: nothing for an answer that was taken, or an error with the runtime's word (`code`) and the card's words for it.
import { t } from "../i18n";
import { errText } from "../lib/errText";
import type { ChatInput, CoreReceipt, SessionHost } from "./host";

/** Who decided when the press was made on this Mac: its owner, the one role this app's own chats know. */
export const LOCAL_OWNER = "local:owner";

type Answer = Extract<ChatInput, { kind: "approve" } | { kind: "clarify" }>;

/** The words and the runtime's word for an answer the core did not take. `undelivered` is decided and never sent again, which
 *  respond.ts reads as an answer whose fate is not this caller's to repeat. */
export function receiptError(r: Exclude<CoreReceipt, { status: "accepted" }>): Error & { code: string } {
  if (r.status === "undelivered") return Object.assign(new Error(t("card.notDelivered")), { code: "undelivered" });
  const words =
    r.code === "already_decided" ? t("card.answeredElsewhere")
    : r.code === "changed" ? t("rt.ask.changed")
    : r.code === "not_offered" ? t("rt.ask.notOffered")
    : r.code === "not_found" || r.code === "superseded" || r.code === "expired" ? t("rt.ask.gone")
    : t("card.notTaken");
  return Object.assign(new Error(words), { code: r.code });
}

let made = 0;
/** A command id for one press. The core gives the same id the same receipt, so it is never made twice for two presses. */
const commandId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `page-${Date.now()}-${++made}`;
};

/** Sends answer `i` to chat `hostId`'s ask in the core, from `by`. Resolves once the core decided it and the agent took it; rejects
 *  `askGen` is the core's stamp on the ask the surface showed, so a press on an ask the core has replaced settles nothing.
 *  otherwise with the runtime's word as `code`. A call that failed on its way is `unknown`: it may have been decided, so it is never
 *  read as refused, nor sent again. */
export async function answerInCore(host: Pick<SessionHost, "coreAnswer">, hostId: number, i: Answer, by: string = LOCAL_OWNER, askGen?: number): Promise<void> {
  if (!host.coreAnswer) throw Object.assign(new Error(t("card.notTaken")), { code: "not_taken" });
  const command =
    i.kind === "approve"
      ? { command_id: commandId(), request_id: i.request_id, option: i.choice, seen_revision: 1, ...(askGen === undefined ? {} : { ask_gen: askGen }), by }
      : { command_id: commandId(), request_id: i.request_id, option: "answer", answer: i.answer, seen_revision: 1, ...(askGen === undefined ? {} : { ask_gen: askGen }), by };
  let receipt: CoreReceipt;
  try {
    receipt = await host.coreAnswer(hostId, command);
  } catch (e) {
    // the shell's one refusal before the core reads the answer: the chat has ended, so its ask is gone
    if (errText(e) === "no such session") throw Object.assign(new Error(t("rt.ask.gone")), { code: "not_found" });
    throw Object.assign(new Error(errText(e)), { code: "unknown" });
  }
  if (receipt.status !== "accepted") throw receiptError(receipt);
}
