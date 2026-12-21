// The words of a lane's rows that are not asks (item 221b): a message, a note, or a turn's line and its answer so far, as one text row
// of the window's view. Main's projection (`laneProjection.ts`) builds those rows with these functions, and the second window builds
// them from its own fold of the core's journal (`coreFeed.ts`), so a row reads the same whichever drew it. Nothing here reads a
// store, an ask or a setting, and `windows/secondary.test.ts` holds everything it reaches to that.
import { finishedLine } from "../chat/activity/turnLine";
import { maskSecrets } from "../lib/secrets";
import { answerSoFar } from "../state/activity";
import type { ChatItem } from "../state/types";
import { byteLength, carriesId, LIMITS, type ViewItem } from "./protocol";

export const MARK = "…";
const SURROGATE = /[\uD800-\uDFFF]/;

/** The protocol refuses a lone surrogate, since a Rust string cannot hold one, and an agent's text can carry one. One refused
 *  row would stop the whole view, so each becomes the replacement mark. */
export function wellFormed(text: string): string {
  if (!SURROGATE.test(text)) return text;
  let out = "";
  for (const ch of text) {
    const point = ch.codePointAt(0)!;
    out += point >= 0xd800 && point <= 0xdfff ? "�" : ch;
  }
  return out;
}

/** `text` cut to `max` UTF-8 bytes on a whole character, with a mark where it was cut. */
export function clip(text: string, max: number): string {
  if (byteLength(text) <= max) return text;
  let out = "";
  let bytes = byteLength(MARK);
  for (const ch of text) {
    const next = byteLength(ch);
    if (bytes + next > max) break;
    out += ch;
    bytes += next;
  }
  return out + MARK;
}

/** The words of a row that is not an ask, or null for a kind the view does not show. */
export function plainWords(item: ChatItem): string | null {
  switch (item.kind) {
    case "user": case "assistant": case "system": return item.text;
    // what the chat itself shows of an answer still being written (its whole lines after the latest tool call), never the raw turn
    // and, once the turn has ended, its one line first ("Worked for 2m 41s · 6 steps"), as the lane's owner-view line says it (item 251q):
    // the window has no steps to open, so the line is all it can say of the work. It rides in the text row, since the wire has no other kind
    case "activity": return [finishedLine(item.turn), answerSoFar(item.turn)].filter(Boolean).join("\n");
    default: return null;
  }
}

/** `item` as a text row, masked and cut to the protocol's size, or null when it shows nothing or has an id the protocol cannot carry. */
export function wordRow(item: ChatItem): ViewItem | null {
  const words = plainWords(item);
  // an id the protocol cannot carry (`carriesId`) would refuse the whole view: a question's note row takes its request id, as the question does
  if (words === null || !carriesId(item.id)) return null;
  const text = maskSecrets(wellFormed(words));
  return text ? { kind: "text", itemId: item.id, text: clip(text, LIMITS.textBytes) } : null;
}
