// The words for a terminal that cannot be shown in another window (item 163j). The owner's copy of a screen refuses a state it cannot
// reproduce (sessions/termOwner.ts `capture`, and `cannotPark` in term/park.ts), and says which in a short English reason meant for
// a log. A person is told in their own words, in four languages: what is wrong in terms of what they see, and that the terminal stays
// where it is and keeps running. Several reasons share one sentence when the person can do the same about them.
//
// This file imports no owner (the second window shows these words when the owner ends its display for one of them, and a window that
// is not main must not reach an owner): the reasons are in term/capture-reasons.ts, and this table's type, `Record<CaptureReason,
// ...>`, fails the type check when a reason is added there that this does not explain.
import { t, type Key, type Lang } from "../i18n";
import type { CaptureReason } from "../sessions/term/capture-reasons";

const WHY: Record<CaptureReason, Key> = {
  images: "second.whyImages",
  selection: "second.whySelection",
  // between two moves of the program's own drawing: it passes by itself
  superseded: "second.whyBusy",
  "synchronized output": "second.whyBusy",
  "mid sequence": "second.whyBusy",
  "pending wrap": "second.whyBusy",
  // a screen state the copy cannot reproduce yet
  "mouse tracking": "second.whyMode",
  "origin mode": "second.whyMode",
  "scroll region": "second.whyMode",
  charset: "second.whyMode",
  "win32 input mode": "second.whyMode",
  "truncated wrapped scrollback": "second.whyMode",
  "unknown engine state": "second.whyMode",
  "input provenance": "second.whyMode",
  "snapshot limit": "second.whyBig",
  "serialization failed": "second.whyFailed",
  closed: "second.whyFailed",
};

/** The sentence for `reason`, in the language in use or the one asked for; any reason this table does not know (a newer owner than
 *  this window) reads as a copy that failed. */
export function whyWords(reason: string | undefined, l?: Lang): string {
  return t((reason !== undefined && (WHY as Record<string, Key | undefined>)[reason]) || "second.whyFailed", undefined, l);
}

/** What the person is told in the main window when they ask to show a terminal that cannot be shown: why, and that it stays. */
export function explainRefusal(reason: string, l?: Lang): string {
  return t("second.termWontMove", { why: whyWords(reason, l) }, l);
}
