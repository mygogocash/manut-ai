// Every reason a session terminal's screen cannot be copied to another window (item 163j): the owner's `capture`
// (sessions/termOwner.ts) says one of these, `cannotPark` (term/park.ts) supplies the ones for the screen states it refuses, and
// windows/terminalWords.ts explains each to the person in their own words. A list of plain words with no import, so the second window
// can reach it without reaching an owner. `termOwner.test.ts` reads those sources and fails when one of them names a reason that is not
// here, and `terminalWords.ts` has a table typed over this list.
export const CAPTURE_REASONS = [
  "superseded",
  "unknown engine state",
  "selection",
  "mouse tracking",
  "origin mode",
  "synchronized output",
  "scroll region",
  "charset",
  "mid sequence",
  "input provenance",
  "images",
  "pending wrap",
  "truncated wrapped scrollback",
  "win32 input mode",
  "serialization failed",
  "snapshot limit",
  "closed",
] as const;
export type CaptureReason = (typeof CAPTURE_REASONS)[number];
