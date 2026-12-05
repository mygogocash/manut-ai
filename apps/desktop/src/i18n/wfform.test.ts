import { describe, expect, it } from "vitest";
import { DICT, LANGS } from "./index";

// CodeRabbit on #408: the ja, ko and zh form files were copies of the English text, and the general language test only
// checks that a lookup differs from its key, so copied English passed. Only these two example values (a path and a
// time zone, which are written the same in every language) may equal the English.
const SAME = new Set(["wfform.project.ph", "wfform.zone.ph"]);

describe("wfform dictionaries", () => {
  it("translates every form string in ja, ko and zh", () => {
    for (const l of LANGS.filter((x) => x !== "en"))
      for (const [k, en] of Object.entries(DICT.en).filter(([k]) => k.startsWith("wfform.")))
        if (!SAME.has(k)) expect(DICT[l][k as keyof typeof DICT.en], `${l} ${k}`).not.toBe(en);
  });
});
