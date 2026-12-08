// The allowance offer's own rules on the desktop (item 237p): which routine rows are a card, and what Allow finds when it reads the
// routines again before the night-replies confirm opens.
import { describe, expect, it } from "vitest";
import type { RoutineRow } from "../runtime/routines";
import { checkOffer, isOffered, OFFERS_SHOWN, offersOf } from "./offers";

const row = (over: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "night-replies", name: "Answer order-status questions", when: "Between 21:00 and 08:00", action: "reply", asksFirst: true,
  enabled: true, next: null, timeZone: "Asia/Bangkok", removable: true, nightReplies: null, nightRepliesAllowable: true,
  nightWindow: { from: "21:00", to: "08:00" }, allowanceOffer: true, ...over,
});

describe("which routines are offered", () => {
  it("is a routine the runtime offers that the night-replies confirm can open for", () => {
    expect(isOffered(row())).toBe(true);
  });

  it("is never a routine the runtime does not offer, one already on, one that is not allowable, or one with no window", () => {
    expect(isOffered(row({ allowanceOffer: false }))).toBe(false);
    expect(isOffered(row({ nightReplies: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok", since: 1 } }))).toBe(false);
    expect(isOffered(row({ nightRepliesAllowable: false }))).toBe(false);
    expect(isOffered(row({ nightWindow: null }))).toBe(false);
  });

  it("shows at most OFFERS_SHOWN cards, in the list's order", () => {
    const rows = Array.from({ length: OFFERS_SHOWN + 1 }, (_, i) => row({ id: `r${i}` }));
    expect(offersOf([row({ id: "off", allowanceOffer: false }), ...rows]).map((r) => r.id)).toEqual(rows.slice(0, OFFERS_SHOWN).map((r) => r.id));
  });
});

describe("Allow reads the routines again first", () => {
  const calls = (shop: string | null, routines: RoutineRow[]) => ({ routineList: async () => ({ shop, routines }) });

  it("opens only while the same routine is still offered for the same workspace", async () => {
    expect(await checkOffer(calls("ws-a", [row()]), "ws-a", "night-replies")).toMatchObject({ kind: "open" });
  });

  it("is gone when the routine was turned on, declined elsewhere or removed meanwhile", async () => {
    for (const routines of [[row({ nightReplies: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok", since: 1 } })],
      [row({ allowanceOffer: false })], []]) {
      expect(await checkOffer(calls("ws-a", routines), "ws-a", "night-replies")).toEqual({ kind: "gone", rows: routines });
    }
  });

  it("says nothing about the card when the list answered for another workspace", async () => {
    expect(await checkOffer(calls("ws-b", [row()]), "ws-a", "night-replies")).toEqual({ kind: "moved" });
  });
});
