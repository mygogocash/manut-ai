// The words of the phone's chat frame (item 330: the top bar, the drawer, its pages and the approval's sheet), by key.
//
// The words themselves stay in the desktop app's four dictionaries, as the `phone` area (apps/desktop/src/i18n/<lang>/phone.ts),
// so they keep being written once in English, Japanese, Korean and Chinese and checked by the desktop's i18n snapshot. This
// package may not import the desktop app (test/boundaries.test.ts), so it names the keys it reads and the host hands the
// words over (apps/phone/src/strings.ts); a dictionary that lost a key would fail the phone's type check there.
import type { WhenWords } from "@manut/format";
import type { FeedWords } from "../cloud/reads";
import type { DataWords, SitesWords } from "../controls/dataWords";
import type { ControlsWords } from "../controls/words";
import type { SettingsWords } from "../settings/words";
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
  "phone.seen",
  "phone.notSent",
  "phone.tryAgain",
  "phone.yourMac",
  "phone.moreHint",
  "phone.pinTab",
  "phone.unpinTab",
  "phone.tileOptions",
  "phone.replaceTitle",
  "phone.replaceWith",
  "phone.cancel",
  "phone.pinnedNote",
  "phone.unpinnedNote",
  "phone.tabPinsFull",
  "phone.pinned",
  "phone.seeAll",
  "phone.chats",
  "phone.chatsPartial",
  "phone.chatsWhole",
  "phone.pinChat",
  "phone.unpinChat",
  "phone.chatActions",
  "phone.pinsFull",
  "phone.pinFailed",
  "phone.search",
  "phone.settings",
  "phone.account",
  "phone.sending",
  "phone.queued",
  "phone.notSent",
  "phone.tryAgain",
  "phone.brief",
  "phone.briefDismiss",
  "phone.briefMark",
] as const;

export type FrameWordKey = (typeof FRAME_WORD_KEYS)[number];

/** The frame's words, by the dictionaries' keys. */
export type FrameWords = Readonly<Record<FrameWordKey, string>>;

/** What the frame reads of the host's words: the frame's own, under `frame`. */
export interface MobileWords {
  frame: FrameWords;
  /** The update feed's words (item 341e), the desktop's `mfeed` area as the phone hands it over. With none, Home shows no
   *  feed card. */
  feed?: FeedWords;
  /** Settings' and Search's words (item 340). A host that gives none has neither screen. */
  settings?: SettingsWords;
}

/** What the shared views read of the app's strings table: the Mac pages' words, the words for when something happened,
 *  and optionally the live controls' words (items 344a, 344b, 344d). `AppStrings` satisfies this directly. */
export type MobileStrings = WhenWords & {
  mac: MacStrings;
  controls?: ControlsWords;
  sites?: SitesWords;
  data?: DataWords;
};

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

/** The words of More and the drawer's pins (item 339). A host that is not the phone (the web's `/app/`) writes these under its
 *  own table, and says "workspace", never "shop" (the owner, 4 Dec 2026). */
export interface MoreWords {
  more: string;
  hint: string;
  pin: string;
  unpin: string;
  /** "Options for {name}": the tile's own menu button, for a screen reader and the keyboard. */
  options: string;
  replaceTitle: string;
  /** "Replace {name}". */
  replaceWith: string;
  cancel: string;
  /** "{name} is pinned to the tab bar.", said politely once it is. */
  pinned: string;
  unpinned: string;
  /** Said when both slots hold pins this workspace hides, so nothing visible can be replaced and nothing is changed. */
  pinsFull: string;
  search: string;
  settings: string;
}

export function moreWordsOf(f: FrameWords): MoreWords {
  return {
    more: f["phone.more"],
    hint: f["phone.moreHint"],
    pin: f["phone.pinTab"],
    unpin: f["phone.unpinTab"],
    options: f["phone.tileOptions"],
    replaceTitle: f["phone.replaceTitle"],
    replaceWith: f["phone.replaceWith"],
    cancel: f["phone.cancel"],
    pinned: f["phone.pinnedNote"],
    unpinned: f["phone.unpinnedNote"],
    pinsFull: f["phone.tabPinsFull"],
    search: f["phone.search"],
    settings: f["phone.settings"],
  };
}
