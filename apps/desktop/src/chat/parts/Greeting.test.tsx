// The empty member chat's welcome (item 306): face, name, role and three starters, in every language, not one 11px line.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { setLang, t } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { GREETING_STARTERS, Greeting } from "./Greeting";

const kit: Bot = { name: "kit", display_name: "Kit", is_default: false, model: "", provider: "", description: "Writes your replies", status: "online", running: false };

afterEach(() => setLang("en"));

describe("the empty chat's greeting", () => {
  it("names the member, says their role, offers three starters and still says hi", () => {
    const html = renderToString(<Greeting bot={kit} />);
    expect(html).toContain('data-testid="chat-greeting"');
    expect(html).toMatch(/<h2 class="greet-name">Kit<\/h2>/);
    expect(html).toContain("Writes your replies");
    expect(html).toContain("Say hi to Kit");
    expect(html.match(/data-testid="chat-greeting-starter"/g)).toHaveLength(3);
    expect(html).toContain("What can you do for me?");
  });

  it("leaves out the role line when the member has none", () => {
    expect(renderToString(<Greeting bot={{ ...kit, description: "" }} />)).not.toContain("greet-role");
  });

  it("has its starters in all four languages, each different from the others", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const words = GREETING_STARTERS.map((k) => t(k));
      expect(new Set(words).size).toBe(3);
      expect(words.every((w) => w.length > 0 && !w.startsWith("tl.greet"))).toBe(true);
    }
  });
});

describe("the chat's surfaces use one look", () => {
  const css = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  it("draws the composer on the elevated surface with a light shadow and a 34px black circle for Send, with no raw colours", () => {
    const chat = css("../chat.css");
    const box = /\n\.composer \{[^}]*\}/.exec(chat)?.[0] ?? "";
    expect(box).toContain("background: var(--aui-surface)");
    expect(box).toContain("box-shadow: var(--aui-shadow-card)");
    expect(box).not.toMatch(/rgba\(|#[0-9a-f]{3,6}/i);
    const send = /\n\.send \{[^}]*\}/.exec(chat)?.[0] ?? "";
    expect(send).toContain("width: 34px");
    expect(send).toContain("height: 34px");
    expect(send).toContain("background: var(--aui-primary)");
    expect(send).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it("gives the job page no ask box of its own: no surface, input or Send rules beside the chat's", () => {
    const job = css("../../pages/mission.css");
    expect(job).not.toContain(".jobv .askin");
    expect(job).not.toContain(".jobv .send");
    expect(job).not.toContain("--aui-shadow-card);\n  display: flex");
  });

  it("fades the thread above the box without masking the Jump to latest pill", () => {
    const chat = css("../chat.css");
    expect(chat).toMatch(/\.thread::after \{[^}]*linear-gradient\(to bottom, transparent, var\(--bg\)\)/);
  });

  // Home quotes nobody since item 382c: its rows say what is asked and open the card, which has the words.
  it("sets quoted customer text in the reading face on Needs you and the chat's cards, and keeps commands mono", () => {
    for (const p of ["../../pages/needs.css", "../cards/cards.css"]) {
      const quote = /\.[\w. -]*(?:act\.quote|card-cmd\.whole) \{[^}]*\}/.exec(css(p))?.[0] ?? "";
      expect(quote, p).toContain("font-family: var(--font-read)");
      // 15px on the type scale (theme/tokens.css), which grows with the person's text size as every size from 9 to 17px does
      expect(quote, p).toContain("font-size: var(--fs-15)");
    }
    expect(/\n\.card-cmd \{[^}]*\}/.exec(css("../cards/cards.css"))?.[0]).toContain("var(--mono)");
  });

  it("makes the interview card's rows borderless 40px rows that show their number key only on hover or focus", () => {
    const cards = css("../cards/cards.css");
    const row = /\n\.iv-chip \{[^}]*\}/.exec(cards)?.[0] ?? "";
    expect(row).toContain("min-height: 40px");
    expect(row).not.toContain("box-shadow");
    expect(row).toContain("font-weight: 400");
    expect(/\n\.iv-num \{[^}]*\}/.exec(cards)?.[0]).toContain("opacity: 0");
    expect(cards).toMatch(/\.iv-chip:hover \.iv-num,\s*\.iv-chip:focus-visible \.iv-num/);
    expect(/\n\.iv-title \{[^}]*\}/.exec(cards)?.[0]).toContain("font-weight: 400");
  });
});
