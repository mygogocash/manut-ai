import { describe, expect, it } from "vitest";
import { isOlderCard } from "../src/api/ownerLine";
import type { OwnerCard } from "../src/api";

// The API counts the pushes of one reply's card (`attempts`, apps/api/src/owner-line-store.ts): each claim is the next attempt, the
// count never goes back, and an attempt keeps its number as it goes from `sending` to its outcome. These are the orders that count
// makes, which the console uses to tell a read of the list that was asked before a send answered from one asked after it.
describe("which of two cards for one reply is the older", () => {
  const TRIED = "2026-12-04T07:00:00.000Z";
  const card = (state: OwnerCard["state"], attempts: number): OwnerCard => ({ state, attempts, lastTriedAt: TRIED });

  it("is the one with fewer attempts, whatever either says", () => {
    expect(isOlderCard(card("failed", 1), card("sent", 2))).toBe(true);
    expect(isOlderCard(card("sent", 1), card("failed", 2))).toBe(true);
    expect(isOlderCard(card("sending", 2), card("failed", 3))).toBe(true);
    expect(isOlderCard(card("unknown", 3), card("sent", 2))).toBe(false);
    expect(isOlderCard(card("failed", 4), card("sent", 2))).toBe(false);
  });

  it("is the one still sending when both are the same attempt, since an attempt goes from sending to its outcome and no further", () => {
    expect(isOlderCard(card("sending", 2), card("sent", 2))).toBe(true);
    expect(isOlderCard(card("sending", 2), card("failed", 2))).toBe(true);
    expect(isOlderCard(card("sending", 2), card("unknown", 2))).toBe(true);
    // Two outcomes of one attempt are one record, and neither is older; neither is a card still sending against another.
    expect(isOlderCard(card("sent", 2), card("sent", 2))).toBe(false);
    expect(isOlderCard(card("sent", 2), card("sending", 2))).toBe(false);
    expect(isOlderCard(card("sending", 2), card("sending", 2))).toBe(false);
  });

  it("is never a read with no card, which is the API showing none for the owner linked now", () => {
    // The list shows no card both before a first push and for an owner link that has moved on (`cardOf` in `listActions`, apps/api/src/
    // pilot.ts, which shows a card only for the owner linked now), and the two cannot be told apart from the read. Calling it older
    // would keep a card that went to an owner who is gone.
    expect(isOlderCard(undefined, card("sent", 2))).toBe(false);
  });
});
