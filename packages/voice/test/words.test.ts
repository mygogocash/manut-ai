// The consent's words and the sentence said when an ask opens (words.ts), for the iPhone and the web, in the language the
// person speaks, Thai included: what is sent, to whom, that nothing is kept, and where to change it.
import { describe, expect, it } from "vitest";
import { SPOKEN } from "../src/rules";
import { voiceWords, type Platform } from "../src/words";

describe("the question before audio leaves the device", () => {
  it("is asked in the person's own language, Thai in Thai", () => {
    const th = voiceWords("th-TH").consent("iphone", "th-TH");
    expect(th.title).toContain("ภาษาไทย");
    expect(th.body).toMatch(/[฀-๿]/);
    expect(th.yes).toContain("Apple");
    expect(voiceWords("en-US").consent("iphone", "en-US").title).toBe("English is turned into text by Apple's servers");
  });

  it("names where the audio goes on each platform, and says nothing is kept", () => {
    for (const lang of SPOKEN) {
      for (const p of ["iphone", "web"] as Platform[]) {
        const w = voiceWords(lang).consent(p, lang);
        for (const s of [w.title, w.body, w.yes, w.no]) expect(s.trim().length, `${lang} ${p}`).toBeGreaterThan(3);
        expect(w.body).toContain("Manut AI");
        expect(w.body).toContain(p === "iphone" ? "Apple" : "Google");
        // no emoji and no em-dash, as every string in this repository
        expect(`${w.title}${w.body}`).not.toMatch(/—|\p{Extended_Pictographic}/u);
      }
    }
    expect(voiceWords("en-US").consent("web", "en-US").body).toContain("keeps no recording");
  });

  it("says aloud that an ask waits on the screen", () => {
    expect(voiceWords("en-US").askSpoken).toContain("approve");
    expect(voiceWords("th-TH").askSpoken).toContain("อนุมัติ");
  });
});
