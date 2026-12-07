// Manut's hello and its two starter cards after a first run (item 329).
import { MAX_TEXT } from "@manut/shop-memory";
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang } from "../i18n";
import { CHANNELS, DOES } from "../onboarding/shop";
import { factTextRefusal } from "../runtime/memory";
import { firstRunAskFact, helloLine, helloStarters } from "./firstHello";

describe("the hello", () => {
  afterEach(() => setLang("en"));

  it("names the workspace, and says it plainly when there is no name", () => {
    expect(helloLine("Northlight Studio")).toBe("Hi, I'm Manut. Where shall we start with Northlight Studio?");
    expect(helloLine("  ")).toBe("Hi, I'm Manut. Where shall we start?");
  });

  it("is said in the app's language", () => {
    setLang("ko");
    expect(helloLine("Northlight Studio")).toContain("Manut");
    expect(helloLine("Northlight Studio")).toContain("Northlight Studio");
    expect(helloLine("Northlight Studio")).not.toContain("Hi,");
  });
});

describe("the two cards", () => {
  afterEach(() => setLang("en"));

  it("are general ones when nothing was picked", () => {
    expect(helloStarters({ does: ["coding"], places: [] })[1]).toBe("Help me with a coding task in my project");
    expect(helloStarters({ does: [], places: [] })).toEqual(["Set up my team to help with the daily work", "Help me plan my week"]);
  });

  it("follow the first place picked and the first thing done, in the chips' own order", () => {
    expect(helloStarters({ does: ["products", "food"], places: ["line", "shopee"] })).toEqual([
      "Help me answer customers who write to me on LINE",
      "Write a post about something I sell this week",
    ]);
    expect(helloStarters({ does: ["content"], places: ["instagram", "facebook"] })[0]).toBe("Help me answer customers who write to me on Facebook");
  });

  it("do not ask about connecting a place when people only write in person", () => {
    expect(helloStarters({ does: ["service"], places: ["inperson"] })).toEqual(["Set up my team to help with the daily work", "Draft a reply to someone asking about my prices"]);
  });

  it("always come as two", () => {
    for (const does of [[], ["other"], ["food", "content"]] as const) expect(helloStarters({ does: [...does], places: [] })).toHaveLength(2);
  });
});

describe("the memory fact from skipped-question answers (item 329b)", () => {
  afterEach(() => setLang("en"));

  it("returns empty when nothing was picked, and formats does, places, or both in canonical chip order", () => {
    expect(firstRunAskFact({ does: [], places: [] })).toBe("");
    expect(firstRunAskFact({ does: ["coding", "products"], places: [] })).toBe("Work: Sell things and Write code.");
    expect(firstRunAskFact({ does: [], places: ["shopee", "line"] })).toBe("People write on LINE and Shopee.");
    expect(firstRunAskFact({ does: ["food"], places: ["instagram", "line"] })).toBe("Work: Food and drink. People write on LINE and Instagram.");
  });

  it("stays within MAX_TEXT and passes factTextRefusal even when every chip is picked in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const fact = firstRunAskFact({ does: [...DOES], places: [...CHANNELS] });
      expect(fact.length, lang).toBeGreaterThan(0);
      expect(Array.from(fact).length, lang).toBeLessThanOrEqual(MAX_TEXT);
      expect(factTextRefusal(fact), lang).toBeNull();
    }
  });
});
