import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang } from "../i18n";
import { AUTO_TITLE_MAX, chatTitleProblemWords, chatTitleToSend, cleanChatAutoTitle, maskChatTitle, MAX_CHAT_TITLE } from "./title";

afterEach(() => setLang("en"));

describe("chat title validation and masking (item 366)", () => {
  it("trims valid titles and enforces non-empty, single-line, and exact code-point bounds", () => {
    expect(chatTitleToSend("  October promo plan  ")).toEqual({ ok: true, title: "October promo plan" });
    expect(chatTitleToSend("ก".repeat(MAX_CHAT_TITLE))).toEqual({ ok: true, title: "ก".repeat(MAX_CHAT_TITLE) });
    expect(chatTitleToSend("ก".repeat(MAX_CHAT_TITLE + 1))).toEqual({ ok: false, code: "too_long" });
    for (const empty of ["", "   ", "\t", null, undefined, 123]) {
      expect(chatTitleToSend(empty)).toEqual({ ok: false, code: "empty" });
    }
    for (const bad of ["line 1\nline 2", "line 1\rline 2", "tab\there", "null\u0000byte", "sep\u2028here"]) {
      expect(chatTitleToSend(bad)).toEqual({ ok: false, code: "one_line" });
    }
  });

  it("masks secrets before truncating manual titles", () => {
    const key = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
    const masked = maskChatTitle(`Deploy ${key}`);
    expect(masked).toContain("••••");
    expect(masked).not.toContain("ghp_");
    expect(masked).not.toContain("abcdef");

    const nearBound = `${"a".repeat(MAX_CHAT_TITLE - 7)}token=a`;
    const clipped = maskChatTitle(nearBound);
    expect([...clipped].length).toBeLessThanOrEqual(MAX_CHAT_TITLE);
    expect(clipped).not.toContain("token=a");
  });

  it("cleans hostile model-generated titles to one plain bounded line", () => {
    const fakePat = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
    const hostile = `# "Fix <b>login</b> ![](https://evil.test/x) https://evil.test/y ${fakePat}."\nsecond line`;
    const cleaned = cleanChatAutoTitle(hostile);
    expect(cleaned).toContain("Fix login");
    expect(cleaned).not.toContain("evil.test");
    expect(cleaned).not.toContain("<b>");
    expect(cleaned).not.toContain("ghp_");
    expect(cleaned).not.toContain("\n");
    expect(cleanChatAutoTitle("\u200B\uFEFF\u034F")).toBe("");
    expect([...cleanChatAutoTitle("x".repeat(200))]).toHaveLength(AUTO_TITLE_MAX);
  });

  it("strips nested HTML tags, autolinks, and comments so no script tag survives multi-pass bypasses", () => {
    expect(cleanChatAutoTitle("<<script>script>Hello</</script>script>")).toBe("Hello");
    expect(cleanChatAutoTitle("<<a:b>script>Launch plan</<a:b>script>")).toBe("Launch plan");
    expect(cleanChatAutoTitle("<<b>/<b>script>Menu update")).toBe("Menu update");
    expect(cleanChatAutoTitle("<<!---->!-- hidden -->Weekly report")).toBe("Weekly report");
    expect(cleanChatAutoTitle("<!-- a > b -->Order summary")).toBe("Order summary");
    expect(cleanChatAutoTitle("[<sc](https://evil.test)ript>Inbox check")).toBe("Inbox check");
    expect(cleanChatAutoTitle("Price < 50 baht")).toBe("Price < 50 baht");

    // Deeply nested input must still resolve linearly without leaving any `<script` fragment.
    const nested = `${"<".repeat(10_000)}${"script>".repeat(10_000)}Clean title`;
    expect(cleanChatAutoTitle(nested)).toBe("Clean title");
  });

  it("provides localized error messages in all four languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const code of ["empty", "too_long", "one_line"] as const) {
        const words = chatTitleProblemWords(code);
        expect(words.length, `${lang}:${code}`).toBeGreaterThan(0);
        expect(words).not.toContain("row.rename");
      }
    }
  });
});
