// The kit's own words come from the desktop's dictionaries in every language, with their numbers and notes in place,
// and the English ones are the kit's own fallback words, so a control reads the same with or without the hand-over.
import { ENGLISH } from "@manut/ui-kit";
import { describe, expect, it } from "vitest";
import { LANGS } from "../i18n";
import { kitWords } from "./kitWords";

describe("kitWords", () => {
  it("are the kit's own English words in English", () => {
    const en = kitWords("en");
    expect([en.left(12), en.limit(80), en.undo, en.undoAvailable("Removed"), en.loading, en.stillLoading]).toEqual([
      ENGLISH.left(12),
      ENGLISH.limit(80),
      ENGLISH.undo,
      ENGLISH.undoAvailable("Removed"),
      ENGLISH.loading,
      ENGLISH.stillLoading,
    ]);
  });

  it("are in each language, with the count and the note filled in", () => {
    for (const l of LANGS) {
      const w = kitWords(l);
      expect(w.left(12), l).toContain("12");
      expect(w.limit(80), l).toContain("80");
      expect(w.undoAvailable("ลบแล้ว"), l).toContain("ลบแล้ว");
      if (l !== "en") expect(w.undo, l).not.toBe(ENGLISH.undo);
    }
    expect(kitWords("zh").undo).toBe("撤销");
  });
});
