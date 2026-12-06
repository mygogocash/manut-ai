import type { CSSProperties } from "react";
import { OWNER_CARD } from "@manut/ui-kit";

/// The pieces the owner's two pages share, the approval page and the deletion page, so both look and read the
/// same: the card, the notice for a link that cannot be used, the loading skeleton, and how an expiry is said.
///
/// The card, the touch sizes, the notice and the pulse live in @manut/ui-kit, and `whenText` in @manut/format (item 335b),
/// so the shared mobile views read the same copies without this app's link pages importing @manut/mobile-ui. They keep
/// their names here.
export { Notice, OWNER_CARD, OWNER_TAP, OWNER_TOUCH, Pulse } from "@manut/ui-kit";
export { whenText, type WhenWords } from "@manut/format";

/// The column both pages sit in: a phone's reading width, and words that have nowhere to break (a customer's name made of
/// one word, an order id, a link) break at the edge of their card instead of running out of it and widening the page. The
/// message and the reply say the same for themselves, because that is where such words usually are; a name in a heading,
/// at a larger text size, is the other place, and this covers it and every other line the page writes.
export const OWNER_MAIN: CSSProperties = { maxWidth: 560, padding: "16px 16px 40px", gap: 16, overflowWrap: "anywhere" };

export function Loading({ label }: { label: string }) {
  return (
    <div className="box" style={OWNER_CARD} role="status" aria-busy="true">
      <span className="vh">{label}</span>
      <div className="skel" style={{ width: "45%", height: 14 }} />
      <div className="skel" style={{ width: "90%", height: 20 }} />
      <div className="skel" style={{ width: "100%", height: 72 }} />
      <div className="skel" style={{ width: "100%", height: 44 }} />
    </div>
  );
}
