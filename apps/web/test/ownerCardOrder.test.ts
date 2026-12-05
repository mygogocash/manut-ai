import { describe, expect, it } from "vitest";
import { isOlderCard } from "../src/api/ownerLine";
import type { OwnerCard } from "../src/api";

// The API counts the pushes of one reply's card (`attempts`, apps/api/src/owner-line-store.ts): each claim is the next attempt, the
// count never goes back, and an attempt keeps its number as it goes from `sending` to its outcome. These are the orders that count
// makes, which the console uses to tell a card a send answered with from the one a read of the list shows, whichever came later.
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

  it("tells the same two ways round, so the card a read shows and the card a send answered with are each told from the other", () => {
    // The console asks it of the answer against the read, and so it must hold the other way round as well: a read that came back after
    // the answer is the newer card where it shows a later attempt, and is not where it shows an earlier one. No card is older than
    // itself, and of two cards at most one is the older.
    expect(isOlderCard(card("failed", 2), card("sent", 3))).toBe(true);
    expect(isOlderCard(card("sent", 3), card("failed", 2))).toBe(false);
    const states: OwnerCard["state"][] = ["sending", "sent", "failed", "unknown"];
    const cards = [1, 2, 3].flatMap((attempts) => states.map((state) => card(state, attempts)));
    for (const one of cards) {
      expect(isOlderCard(one, one), `${one.state} ${one.attempts} against itself`).toBe(false);
      for (const other of cards) {
        expect(isOlderCard(one, other) && isOlderCard(other, one), `${one.state} ${one.attempts} and ${other.state} ${other.attempts}`)
          .toBe(false);
      }
    }
  });
});
