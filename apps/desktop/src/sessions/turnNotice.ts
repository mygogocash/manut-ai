// A turn's end told outside the window, for a chat of the app's own process (item 216b). The core keeps one notice per turn end
// (`agent_chat/adopt.rs`, `Notice`) and gives it to the first page that asks for it (`chat_notice`), so the notification fires once
// whether the turn ended while this page listened, during a reload, or both. The words and the rules for showing it (quiet hours,
// Hide details, the chat the person is looking at, "Also notify on errors") stay the page's: this turns a notice into the one
// event `notifySessionEvent` already knows how to say.
import type { ChatEvent } from "./host";

/** What the core keeps of a turn's end: how it ended, its error, and the last message the agent said in it. */
export interface TurnNotice {
  outcome: string;
  error?: string;
  text?: string;
}

/** The event that says notice `n`, or null when a turn's end is nothing worth interrupting for. A turn that failed says its error
 *  when the person asked to hear of errors (`errors`), and otherwise what the agent last said, as a turn that finished does. A turn
 *  the person stopped, or one in which the agent said nothing, says nothing. Pure. */
export function noticeEvent(n: TurnNotice, errors: boolean): ChatEvent | null {
  if (n.outcome === "interrupted") return null;
  if (n.outcome === "error" && errors) return { event: "turn.end", outcome: "error", ...(n.error ? { error: n.error } : {}) };
  const text = n.text?.trim() ?? "";
  return text ? { event: "message", text } : null;
}

/** Whether event `ev` of a chat is one whose notification the core holds for its turn's end: the core numbers each message and
 *  turn end of such a chat (`chat_seq`), and a host that can be asked for the notice is needed to say it at all. */
export function heldByCore(ev: ChatEvent, canTake: boolean): boolean {
  return canTake && typeof ev.chat_seq === "number" && (ev.event === "message" || ev.event === "turn.end");
}
