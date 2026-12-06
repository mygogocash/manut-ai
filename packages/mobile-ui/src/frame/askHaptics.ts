// The haptic for an ask the person answered (item 347b). It follows the Mac, never the press: the card's answer goes out
// with `busy` set and no note, and only when the Mac's reply comes back (`MacRemote` clears `busy` and sets the note) does
// this fire, so a tap on the phone never says "done" before the Mac has settled it, and an answer that was lost says nothing.
//
// A success is a settled ask (Allowed, Declined, Answered); a warning is the Mac refusing it (it changed, it is late, the
// Mac is busy, the level does not allow it). The notes that are the person's own side or no reply at all (the passkey prompt
// closed, nothing came back, the outcome unknown) are neither, so they stay quiet and the words under the card say it.
import type { AskNote, AskState } from "@manut/machine-client";
import { useEffect, useRef } from "react";
import type { HostHaptics } from "../host";

const SETTLED: ReadonlySet<AskNote> = new Set<AskNote>(["allowed", "declined", "answered"]);
const NOT_THE_MAC_REFUSING: ReadonlySet<AskNote> = new Set<AskNote>(["confirm", "passkey_failed", "passkey_refused", "no_answer", "uncertain", "forgotten"]);

/** The haptic a finished answer earns, or none. */
export function hapticFor(note: AskNote): "success" | "warning" | null {
  if (SETTLED.has(note)) return "success";
  return NOT_THE_MAC_REFUSING.has(note) ? null : "warning";
}

/** Plays the haptic when an ask that was waiting on the Mac (`busy`) is answered. `chat` keys the asks, so another chat's are never
 *  mistaken for these; the first sight of an ask (an old settled one among them) plays nothing, since it was not waiting. */
export function useAskHaptics(haptics: HostHaptics | undefined, chat: string | null, asks: ReadonlyMap<string, AskState> | null): void {
  const waiting = useRef<{ chat: string | null; ids: Set<string> }>({ chat: null, ids: new Set() });
  useEffect(() => {
    if (waiting.current.chat !== chat) waiting.current = { chat, ids: new Set() };
    const ids = waiting.current.ids;
    for (const [id, state] of asks ?? []) {
      if (state.busy !== null) {
        ids.add(id);
        continue;
      }
      if (!ids.delete(id) || !state.note) continue;
      const kind = hapticFor(state.note);
      if (kind) haptics?.notification(kind);
    }
  }, [haptics, chat, asks]);
}
