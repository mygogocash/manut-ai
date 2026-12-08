// The press the palette's "Put up for review" runs is the header button's own, held while that button is offered (item 354).
import { describe, expect, it, vi } from "vitest";
import { getLaneReview, offerLaneReview } from "./laneReview";

describe("the lane's review press held for the palette", () => {
  it("is there while offered and gone once taken back", () => {
    expect(getLaneReview()).toBeNull();
    const press = vi.fn();
    const back = offerLaneReview({ lane: "/w/a", press });
    expect(getLaneReview()?.lane).toBe("/w/a");
    getLaneReview()!.press();
    expect(press).toHaveBeenCalledTimes(1);
    back();
    expect(getLaneReview()).toBeNull();
  });

  it("is not cleared by an older lane's late cleanup once a newer lane has offered its own", () => {
    const olderBack = offerLaneReview({ lane: "/w/a", press: vi.fn() });
    const newerBack = offerLaneReview({ lane: "/w/b", press: vi.fn() });
    olderBack();
    expect(getLaneReview()?.lane).toBe("/w/b");
    newerBack();
    expect(getLaneReview()).toBeNull();
  });
});
