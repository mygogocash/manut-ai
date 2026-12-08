// The first launch's offer of the ChatGPT import (item 311d: the owner, 6 Dec 2026, item 310's answer applied to this step): once,
// and only on the person's yes. Nothing is read before the yes: no file is asked for, no store is opened, and the one thing this
// file keeps is a flag that the offer was made (localStorage `manut.chatgptOffer`). A yes opens the import dialog (Chatgpt.tsx),
// which asks for the export file itself; a no, a close or Esc counts as the offer made too, and Settings › General keeps the rows.
import { useSyncExternalStore } from "react";
import type { ImportRecord } from "../importPast/offer";

const OFFER_KEY = "manut.chatgptOffer";

let made: boolean | null = null;
const listeners = new Set<() => void>();

/** Whether the offer was made on this computer. Storage that cannot be read says yes, so the offer is never drawn again and
 *  again over someone whose storage fails: the rows in Settings are still there. */
export function chatgptOfferMade(): boolean {
  if (made === null) {
    try {
      made = localStorage.getItem(OFFER_KEY) === "1";
    } catch {
      made = true;
    }
  }
  return made;
}

/** The offer was made: it does not open by itself again. */
export function markChatgptOffered(): void {
  if (chatgptOfferMade()) return;
  made = true;
  try {
    localStorage.setItem(OFFER_KEY, "1");
  } catch {
    /* no storage: it stays made until the app is closed */
  }
  for (const fn of listeners) fn();
}

export function useChatgptOfferMade(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    chatgptOfferMade,
    chatgptOfferMade,
  );
}

/** For tests: forget what was read, so the next read is from storage again. */
export function resetChatgptOfferForTests(): void {
  made = null;
}

/** Whether a launch draws the offer: the first-run setup is out of the way and the offer was not made. When Bring over's own
 *  offer is going to open on this launch (`bringComes`: this app can look, and the person writes code or is an old profile) and
 *  has not been made yet (`bring`, its record), this one waits for it, so two dialogs are never drawn over each other. */
export function shouldOfferChatgpt(o: { firstRun: boolean; made: boolean; bring: ImportRecord; bringComes: boolean }): boolean {
  if (o.firstRun || o.made) return false;
  return !(o.bringComes && !o.bring.offered);
}

/** What the offer remembers of the first-run setup within this run of the app: `saw` that it was open, and `finished` once it
 *  closed after being open. A launch that begins with the setup already done never finishes one, so it is not offered here. */
export interface SetupSeen {
  saw: boolean;
  finished: boolean;
}

export function setupSeen(s: SetupSeen, firstRun: boolean): SetupSeen {
  if (firstRun) return s.saw ? s : { saw: true, finished: false };
  return s.saw && !s.finished ? { saw: true, finished: true } : s;
}
