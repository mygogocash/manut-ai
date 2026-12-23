import { describe, expect, it } from "vitest";
import { DICT, type Key } from "./index";

// Item 282: the lane review, Viewed, lane-command, sync, fork, from-a-branch, board and design words were English
// copies in ko, ja and zh. This keeps every `lane.*` word from sliding back to English.
const keptEnglish = new Set<Key>([
  // The product's own agent name, the tab words the app keeps in English, and a line that is only a placeholder.
  "lane.who",
  "lane.pane.diff",
  "lane.pane.files",
  "lane.preview.why.other",
  // A bare count: it reads the same in every language.
  "lane.pane.diff.place",
  // Brand names.
  "lane.evidence.githubLabel",
  "lane.evidence.gitlabLabel",
]);
const words = (Object.keys(DICT.en) as Key[]).filter((k) => k.startsWith("lane.") && !keptEnglish.has(k));

describe("lane words", () => {
  it("are translated, not copied from English, in th, ko, ja and zh", () => {
    expect(words.length).toBeGreaterThan(200);
    for (const l of ["th", "ko", "ja", "zh"] as const) {
      for (const k of words) {
        // Only an English copy fails here: a line that merely has the same letters in it (a bare "{n}") has no words.
        if (!/[A-Za-z]{3}/.test(DICT.en[k].replace(/\{[^}]*\}/g, ""))) continue;
        expect(DICT[l][k], `${l} ${k}`).not.toBe(DICT.en[k]);
      }
    }
  });

  it("keep every placeholder the English line has", () => {
    const holes = (s: string) => (s.match(/\{[^}]*\}/g) ?? []).sort().join(",");
    for (const l of ["th", "ko", "ja", "zh"] as const) for (const k of words) expect(holes(DICT[l][k]), `${l} ${k}`).toBe(holes(DICT.en[k]));
  });
});
