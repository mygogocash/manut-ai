// The picker contract and limits are adapted from Paradev, MIT, Copyright (c) 2025-2026 Superset Inc.
// paradevai/paradev at 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c, shared/browser-design-mode.ts
// and main/lib/browser/design-mode-payload.ts. Manut AI rejects malformed or oversized messages outright.
import { carry, noteChip, type Scope, type Carried } from "../chat/box/carry";
import { designQuote, type DesignPick } from "./designPick";
import { recordReviewNote, visualAnchorFromPick } from "./reviewNotes";

// The picker's contract and its checks live in designPick.ts, which holds no note: they are read here as they always were.
export { DESIGN_POLICY, designArrival, designFrameName, designMessage, designQuote, parseDesignPick, sendDesignControl, type DesignPick } from "./designPick";

/** Reuse the existing removable note chip and attach a revision-bound visual anchor so later preview generations detect
 *  moved or missing elements without silently jumping (UX E04, #1118). Its only output is draft state; Send remains the
 *  person's action. The person's own note goes in as they wrote it (the chip keeps one line of at most 500 characters):
 *  only what came from the page is masked, and masking the person's words would hide a note such as "make the password field wider". */
export function addDesignNote(
  chatKey: string,
  pick: DesignPick,
  note: string,
  scope: Scope,
  put: (key: string, chip: Carried) => ReturnType<typeof carry> = carry,
  revision?: string,
): boolean {
  const visualAnchor = visualAnchorFromPick(pick);
  const anchorRev = revision?.trim() || "preview";
  const chip = noteChip(designQuote(pick), note, scope, undefined, undefined, {
    anchorRev,
    anchorStatus: "valid",
    visualAnchor,
  });
  if (!chip || put(chatKey, chip) !== null) return false;
  recordReviewNote(chatKey, chip, { kind: "visual", rev: anchorRev });
  return true;
}
