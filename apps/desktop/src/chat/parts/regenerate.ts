// Regenerate (item 302): Buddy's last answer, written again. It is the person's last message sent once more as a new turn, through
// the very send a typed message takes, so anything the new turn asks (an approval, a question) is asked exactly as before: this file
// decides only which answer carries the control and what is sent, and never sends or approves anything itself.
import type { TimelineItem } from "../../state/store";

/** The answer that carries Regenerate and the words it sends again, or null when the chat has no answer to write again. */
export interface RegenerateTarget {
  /** the answer's id */
  answer: string;
  /** the person's last message, as typed */
  text: string;
}

/** The last answer of a chat, when it answers the person's last message and that message can be sent again as it stands. Not offered
 *  when:
 *  - the last thing said is the person's (nothing answers it yet, and Stop is the control then);
 *  - that message failed, is held or queued, or was steered into a turn (it is not one plain turn to repeat);
 *  - it carried files (`SentFile` or reopened `kept` attachments), which are never read back, so sending its words alone would be another question;
 *  - the answer is an automation's (`watch`), which answers a delivered result and not the person. */
export function regenerateTarget(items: readonly TimelineItem[]): RegenerateTarget | null {
  let answerAt = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "user") {
      if (answerAt < 0) return null;
      if (it.error || it.wait || it.held || it.steered || it.steerUnknown || it.files?.length || it.kept?.length || !it.text.trim()) return null;
      const answer = items[answerAt];
      if (answer.kind !== "assistant" || answer.watch || answer.id.startsWith("clarify-note-") || !answer.text.trim()) return null;
      return { answer: answer.id, text: it.text };
    }
    if (it.kind === "assistant" && answerAt < 0) answerAt = i;
  }
  return null;
}
