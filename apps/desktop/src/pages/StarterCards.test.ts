// The starter cards' states (item 324, the flow's Loading and Error for the new chat): what their place shows.
import { describe, expect, it } from "vitest";
import { STARTERS_WAIT_MS, startersShown } from "./StarterCards";

describe("the starter cards' place", () => {
  it("shows the cards when there are some", () => {
    expect(startersShown(["Reply to waiting customers"], false)).toBe("cards");
  });

  it("shows three skeletons while the cards are written, for a second at most, then nothing", () => {
    expect(STARTERS_WAIT_MS).toBe(1_000);
    expect(startersShown("loading", false)).toBe("skeletons");
    expect(startersShown("loading", true)).toBe("none");
  });

  it("shows nothing when none could be written or there are none: the box works without them", () => {
    expect(startersShown(null, false)).toBe("none");
    expect(startersShown([], false)).toBe("none");
  });
});
