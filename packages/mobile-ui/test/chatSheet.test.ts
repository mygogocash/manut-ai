// What the chat's stylesheets promise (item 338), read as text since jsdom draws nothing: one blur behind the floating top,
// composited on its own layer and solid where the person asked for less transparency; no blur anywhere in the thread; the
// composer and its send button at 48 points; the page starting below the measured top. shellCss.test.ts holds both sheets
// to every package rule besides.
import { describe, expect, it } from "vitest";
import { parseCss, type CssRule } from "../../ui-kit/test/cssRules";
import chatCss from "../src/chat/chat.css?raw";
import shellCss from "../src/shell/shell.css?raw";

const shell = parseCss(shellCss);
const chat = parseCss(chatCss);
const REDUCED_T = /prefers-reduced-transparency: reduce/;

function decls(rules: CssRule[], selector: string, reduced = false): Record<string, string> {
  const found = rules.filter((r) => r.selector === selector && r.at.some((a) => REDUCED_T.test(a)) === reduced);
  if (found.length === 0) throw new Error(`no rule for ${selector}${reduced ? " under reduced transparency" : ""}`);
  return Object.fromEntries(found.flatMap((r) => r.decls.map((d) => [d.prop, d.value])));
}

describe("the scroll-under blur", () => {
  it("is one layer of its own behind the top, blurred and faded out by a mask, which nothing presses", () => {
    const blur = decls(shell, ".ps-blur");
    expect(blur["backdrop-filter"]).toMatch(/^blur\(/);
    expect(blur["mask-image"]).toMatch(/^linear-gradient\(to bottom/);
    expect(blur.transform).toBe("translateZ(0)");
    expect(blur["pointer-events"]).toBe("none");
    expect(blur.height).toContain("var(--ps-top-h)");
    // under the top, which floats above it
    expect(Number(blur["z-index"])).toBeLessThan(Number(decls(shell, ".pf-shell[data-float] .ps-top")["z-index"]));
  });

  it("is the page's own solid ground, with no blur and no fade, under reduced transparency", () => {
    const solid = decls(shell, ".ps-blur", true);
    expect(solid).toMatchObject({ "backdrop-filter": "none", "-webkit-backdrop-filter": "none", background: "var(--main)", "mask-image": "none" });
  });

  it("is the only blur a chat draws: nothing in the thread or the composer blurs", () => {
    expect(chat.filter((r) => r.decls.some((d) => d.prop.endsWith("backdrop-filter")))).toEqual([]);
    expect(shell.filter((r) => r.selector.includes(".pc-") && r.decls.some((d) => d.prop.endsWith("backdrop-filter")))).toEqual([]);
  });

  it("lets the page start below the measured top, and keeps the link's note just under it", () => {
    expect(decls(shell, ".pf-shell[data-float] .ps-body .pf-scroll")["padding-top"]).toBe("var(--ps-top-h)");
    expect(decls(shell, ".pf-shell[data-float] .pc-link").top).toBe("var(--ps-top-h)");
    expect(decls(chat, ".pc-link").position).toBe("sticky");
  });
});

describe("the composer", () => {
  it("is a 48-point pill whose box and send button are 48 too", () => {
    expect(decls(chat, ".pc-composer")["min-height"]).toBe("48px");
    expect(decls(chat, ".pc-input")["min-height"]).toBe("48px");
    expect(decls(chat, ".pc-send")).toMatchObject({ width: "48px", height: "48px", "min-height": "48px" });
  });

  it("is never blue: Send is the kit's monochrome primary, as blue means Working only", () => {
    expect(decls(chat, ".pc-send:not(:disabled)").background).toBe("var(--pri)");
    expect(chatCss).not.toMatch(/--(?:aui-)?(?:blue|info|work)/);
  });
});

describe("the answers", () => {
  it("bubble in the companion and run full width in a task chat", () => {
    expect(decls(chat, ".pc-bubble")["max-width"]).toBe("85%");
    expect(decls(chat, ".pf-reply.pc-flat")).toMatchObject({ "flex-direction": "column", "align-items": "stretch" });
  });

  it("keep Manut's face a rounded square, not a circle", () => {
    expect(decls(chat, ".pc-head-face")["border-radius"]).toBe("10px");
  });
});
