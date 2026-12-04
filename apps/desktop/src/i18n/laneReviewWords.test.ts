import { describe, expect, it } from "vitest";
import { DICT, type Key } from "./index";

// Item 282: the lane review, Viewed and lane-command words were English copies in ko, ja and zh. This keeps them
// from sliding back; words the app keeps in English on purpose (Diff, Files on the lane tab) are not in the list.
const words = (Object.keys(DICT.en) as Key[]).filter(
  (k) => (k.startsWith("lane.pane.diff.") && !["lane.pane.diff.openLine"].includes(k)) || k.startsWith("lane.scripts.") || k === "lane.kept.why.scripts",
);

describe("lane review and lane command words", () => {
  it("are translated, not copied from English, in ko, ja and zh", () => {
    // These few read the same in every language on purpose: a bare count, or a line that is only a placeholder.
    const bare = new Set<Key>(["lane.pane.diff.place"]);
    expect(words.length).toBeGreaterThan(50);
    for (const l of ["ko", "ja", "zh"] as const) {
      for (const k of words) {
        if (bare.has(k)) continue;
        // Lines the earlier items already translated differ from English too; only an English copy fails here.
        expect(DICT[l][k], `${l} ${k}`).not.toBe(DICT.en[k]);
      }
    }
  });
});
