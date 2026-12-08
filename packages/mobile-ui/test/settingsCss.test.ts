// What the Settings and Search stylesheet (src/settings/settings.css, item 340) promises beyond the rules every stylesheet
// under src/ already passes (test/shellCss.test.ts): the page sheet is the one that slides, by the kit's slide move and
// nothing else, and the Search pill docks over the keyboard.
import { describe, expect, it } from "vitest";
import settingsCss from "../src/settings/settings.css?raw";

const css = settingsCss.replace(/\/\*[\s\S]*?\*\//g, "");

function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!found) throw new Error(`no rule for ${selector}`);
  return Object.fromEntries(
    found[1]!
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
}

describe("the settings stylesheet", () => {
  it("slides the page sheet by the kit's slide move and nothing else, and its scrim fades on the same", () => {
    expect(rule(".pf-modal-sheet").transition).toBe("transform var(--tr-slide)");
    expect(rule(".pf-modal-sheet").transform).toBe("translateY(100%)");
    expect(rule(".pf-modal-sheet[data-open]").transform).toBe("translateY(0)");
    expect(rule(".pf-modal-scrim").transition).toBe("opacity var(--tr-slide)");
    expect(css).not.toMatch(/@keyframes|\banimation(-name)?:/);
  });

  it("never names the ask sheet, which never moves", () => {
    expect(css).not.toMatch(/\.pf-sheet\b/);
  });

  it("docks the Search pill 10px over the keyboard (or the Home indicator), by --pf-kb", () => {
    expect(rule(".pm-dock").bottom).toBe("calc(max(var(--pf-kb, 0px), env(safe-area-inset-bottom, 0px)) + 10px)");
    expect(rule(".pm-dock").position).toBe("fixed");
  });

  it("keeps the results clear of the pill and the keyboard", () => {
    expect(rule(".pm-results")["padding"]).toContain("var(--pf-kb, 0px)");
  });

  it("makes every row, field and pill at least 44 points, and the pills 48", () => {
    expect(rule(".pm-row")["min-height"]).toBe("44px");
    expect(rule(".pm-stack")["min-height"]).toBe("44px");
    expect(rule(".pm-chip")["min-height"]).toBe("44px");
    expect(rule(".pm-retry")["min-height"]).toBe("44px");
    expect(rule(".pm-field")["min-height"]).toBe("48px");
    expect(rule(".pm-input")["min-height"]).toBe("48px");
    expect(rule(".pm-launch")["min-height"]).toBe("48px");
  });

  it("wraps Search scope chips instead of scrolling sideways so narrow phones never clip", () => {
    expect(rule(".pm-scopes")["flex-wrap"]).toBe("wrap");
    expect(rule(".pm-scopes")["overflow-x"]).toBeUndefined();
    expect(rule(".pm-chip")["white-space"]).toBeUndefined();
    expect(rule(".pm-chip")["overflow-wrap"]).toBe("anywhere");
  });

  it("draws red only with the kit's danger token, on the one row that ends something", () => {
    expect(rule(".pm-danger").color).toBe("var(--aui-danger)");
    expect(css).not.toMatch(/--(aui-)?blue|--aui-info/);
  });
});
