// The kit carries the approved design's colours (docs/design/redesign/design-system/tokens.json, 4 Dec 2026): all 51,
// under the CSS names the kit already used, light and dark, and app.css's two token blocks say what tokens.json says.
// The one value the kit keeps different is named here with its reason, so no other drift can hide behind it.
import { describe, expect, it } from "vitest";
import { contrast } from "./colour";
import { DESIGN, TOKENS, appCssBlock, kitColours } from "./kit";

/** Where the kit keeps its own value on purpose, and why: `contrast.test.ts` holds every text token to 4.5 to 1. */
const KEPT: Record<string, { theme: "light" | "dark"; ours: string; why: string }> = {
  "--aui-success": { theme: "light", ours: "#16783a", why: "the approved #177a3b reads 4.495 to 1 on the hover fill (--hov), under 4.5" },
};

describe("tokens.json against the approved design", () => {
  const kit = kitColours();

  it("is version 0.3, with 51 colours under CSS names", () => {
    expect(TOKENS.version).toBe("0.3");
    expect(DESIGN.color.tokens).toHaveLength(51);
    for (const t of DESIGN.color.tokens) expect(kit.has(`--${t.name}`), t.name).toBe(true);
  });

  it("gives every approved colour its approved value in light and in dark", () => {
    for (const t of DESIGN.color.tokens) {
      const name = `--${t.name}`;
      const ours = kit.get(name)!;
      const want = typeof t.value === "string" ? { light: t.value, dark: t.value } : t.value;
      for (const theme of ["light", "dark"] as const) {
        const kept = KEPT[name];
        if (kept?.theme === theme) {
          expect(ours[theme], `${name} ${theme}`).toBe(kept.ours);
          continue;
        }
        expect(ours[theme], `${name} ${theme}`).toBe(want[theme].toLowerCase());
      }
    }
  });

  it("keeps its own value only where the approved one would break the contrast rule", () => {
    const approved = DESIGN.color.tokens.find((t) => t.name === "aui-success")!.value as { light: string };
    expect(contrast(approved.light, "#eceae4")).toBeLessThan(4.5);
    expect(contrast(KEPT["--aui-success"]!.ours, "#eceae4")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("app.css's token blocks against tokens.json", () => {
  const light = appCssBlock(".r");
  const dark = appCssBlock('.r[data-t="dark"]');

  it("writes every themed colour in the light block and its dark value in the dark one", () => {
    for (const c of TOKENS.color) {
      expect(light[c.var], `${c.name} light`).toBe(c.light.toLowerCase());
      expect(dark[c.var], `${c.name} dark`).toBe(c.dark.toLowerCase());
    }
  });

  it("writes a colour that is the same in both themes once, in the light block", () => {
    for (const c of TOKENS.fixedColor) {
      if (!c.var) continue; // the team colours have no variable: they are used where a face is drawn
      expect(light[c.var], c.name).toBe(c.value.toLowerCase());
      expect(dark[c.var], c.name).toBeUndefined();
    }
  });
});
