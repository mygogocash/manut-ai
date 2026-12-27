// The one HistoryEntryV1 reader shared by local chats on this computer (`localChatLog.ts`) and server chats
// (`http/chat.ts`), powered by `@manut/agent-events` (item 400).
//
// Rules kept here:
// - Every entry is decoded through `@manut/agent-events`'s `decodeHistoryEntry`, which refuses any version other than 1
//   rather than guessing.
// - Entries whose `what.type` this build does not know are kept intact in the decoded list and draw nothing in the chat
//   timeline (a later slice can add a job or approval with no new version).
// - When a chat is reopened with no turn running, an owner message at the end with no answer after it (or a cut answer)
//   is marked `cut_short: true` so the timeline renders "This answer was cut short" and a manual "Try again" control.
import {
  decodeHistoryEntries,
  decodeHistoryEntry,
  isHistoryMessage,
  isHistoryOmit,
  type HistoryEntryV1,
} from "@manut/agent-events";
import type { Msg, MsgGiven, MsgJob } from "../lib/protocol";

export { decodeHistoryEntries, decodeHistoryEntry, isHistoryMessage, isHistoryOmit, type HistoryEntryV1 };

/** Optional extra display metadata carried beside a `HistoryEntryV1` (used by server chats for reach/file/job notes). */
export interface HistoryOverlay {
  /** Overrides rendered text (for example `fromChatText` or `hideReachBlocks` / `answerText`). */
  text?: string;
  /** Suppresses drawing a message entry (for example a server answer that held only a hidden reach block). */
  hidden?: boolean;
  files?: { name: string; chars: number }[];
  job?: MsgJob;
  given?: MsgGiven;
}

/** Converts decoded `HistoryEntryV1[]` (oldest first) into chat screen `Msg[]`.
 *  - Unknown `what.type` entries are kept in the decoded array by callers and draw nothing here (unless an overlay gives
 *    a Connected `given` job line).
 *  - When `running` is false, a trailing owner message with no answer after it carries `cut_short: true` so the screen
 *    shows "This answer was cut short" and Try again without auto-resending. */
export function historyEntriesToMsgs(
  entries: readonly HistoryEntryV1[],
  opts: { running?: boolean; overlay?: ReadonlyMap<string, HistoryOverlay>; omittedIds?: ReadonlySet<string> } = {},
): Msg[] {
  const { running = false, overlay, omittedIds } = opts;
  const omitted = new Set<string>(omittedIds ?? []);
  for (const e of entries) {
    if (isHistoryOmit(e)) {
      for (const id of e.what.ids) omitted.add(id);
    }
  }
  const out: Msg[] = [];
  // Find the index of the last entry that represents a visible message or job line.
  let lastMeaningful = -1;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i];
    const ov = overlay?.get(e.id);
    if (isHistoryMessage(e) && !ov?.hidden) {
      lastMeaningful = i;
      break;
    }
    if (ov?.job && ov?.given) {
      lastMeaningful = i;
      break;
    }
  }

  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    const ov = overlay?.get(e.id);
    const ts = e.at / 1000;

    if (!isHistoryMessage(e)) {
      // Unknown `what.type` (e.g. future job/approval): draw nothing unless Connected supplied a legacy `given` overlay.
      if (ov?.job && ov?.given) {
        out.push({ id: e.id, role: "assistant", text: "", ts, job: ov.job, given: ov.given });
      }
      continue;
    }

    if (ov?.hidden) continue;

    const role: "user" | "assistant" = e.by.kind === "member" ? "assistant" : "user";
    const text = ov?.text !== undefined ? ov.text : e.what.text;

    if (role === "user") {
      // A person's message at the end of a stopped/reopened chat with no answer after it was cut short,
      // unless it was explicitly omitted (for example cancelled at a privacy confirmation card).
      const cutShort = !running && i === lastMeaningful && !omitted.has(e.id);
      out.push({
        id: e.id,
        role: "user",
        text,
        ts,
        ...(ov?.files?.length ? { files: ov.files } : {}),
        ...(cutShort ? { cut_short: true as const } : {}),
      });
      continue;
    }

    const cutShort = !running && e.what.ended === "cut";
    out.push({
      id: e.id,
      role: "assistant",
      text,
      ts,
      ...(ov?.job ? { job: ov.job } : {}),
      ...(ov?.given ? { given: ov.given } : {}),
      ...(cutShort ? { cut_short: true as const } : {}),
    });
  }

  return out;
}
