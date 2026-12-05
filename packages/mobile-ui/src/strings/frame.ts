// The words of the phone's chat frame (item 330: the top bar, the drawer, its pages and the approval's sheet), by key.
//
// The words themselves stay in the desktop app's four dictionaries, as the `phone` area (apps/desktop/src/i18n/<lang>/phone.ts),
// so they keep being written once in English, Japanese, Korean and Chinese and checked by the desktop's i18n snapshot. This
// package may not import the desktop app (test/boundaries.test.ts), so it names the keys it reads and the host hands the
// words over (apps/phone/src/strings.ts); a dictionary that lost a key would fail the phone's type check there.
import type { WhenWords } from "@manut/format";
import type { MacStrings } from "./mac";

export const FRAME_WORD_KEYS = [
  "phone.menu",
  "phone.closeMenu",
  "phone.newChat",
  "phone.manut",
  "phone.needsYou",
  "phone.needsYouCount",
  "phone.more",
  "phone.today",
  "phone.yesterday",
  "phone.earlier",
  "phone.onMachine",
  "phone.practice",
  "phone.practiceNote",
  "phone.home",
  "phone.back",
  "phone.tabs",
  "phone.exitPractice",
  "phone.morning",
  "phone.afternoon",
  "phone.evening",
  "phone.waitingOne",
  "phone.waitingMany",
  "phone.allClear",
  "phone.allClearBody",
  "phone.recent",
  "phone.greetNamed",
  "phone.homeAsk",
  "phone.deck",
  "phone.askAnything",
  "phone.cannotStart",
  "phone.boxLocked",
  "phone.showAll",
  "phone.showLess",
  "phone.backOnline",
  "phone.answerLater",
  "phone.sending",
  "phone.queued",
  "phone.notSent",
  "phone.tryAgain",
] as const;

export type FrameWordKey = (typeof FRAME_WORD_KEYS)[number];

/** The frame's words, by the dictionaries' keys. */
export type FrameWords = Readonly<Record<FrameWordKey, string>>;

/** What the frame reads of the host's words: the frame's own, under `frame`. */
export interface MobileWords {
  frame: FrameWords;
}

/** What the shared views read of the app's strings table: the Mac pages' words, and the words for when something happened.
 *  The web app's `AppStrings` is one of these, so either host hands over the table it has. */
export type MobileStrings = WhenWords & { mac: MacStrings };

/** The shell's words (shell/MobileShell.tsx) from the frame's: the phone hands its dictionaries' `phone` area. */
export function shellWordsOf(f: FrameWords) {
  return {
    home: f["phone.home"],
    manut: f["phone.manut"],
    more: f["phone.more"],
    back: f["phone.back"],
    menu: f["phone.menu"],
    tabs: f["phone.tabs"],
    practice: f["phone.practice"],
    exitPractice: f["phone.exitPractice"],
  };
}

/** A word with its `{slot}`s filled, as the desktop's dictionaries write them. A slot with no value stays as written, so a
 *  missing one shows rather than vanishing. */
export function fill(text: string, slots: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(slots, name) ? String(slots[name]) : whole));
}
