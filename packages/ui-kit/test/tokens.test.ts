// The kit carries the approved design's colours (docs/design/redesign/design-system/tokens.json, 4 Dec 2026) plus the
// mobile glass and OLED tokens added in item 335a and the colour that means yes with the words on it (item 380c, version
// 0.5), light and dark, and app.css's two token blocks say what tokens.json says. Every value kept different from the frozen 4 Dec design file is listed in KEPT with its
// contrast proof, and every face swatch is held equal to packages/faces/src/looks.ts so CSS tokens and SVG faces never
// drift apart.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast } from "./colour";
import { DESIGN, ROOT, TOKENS, appCssBlock, kitColours, read } from "./kit";

/** Where the kit keeps its own value on purpose, and why: contrast rules hold every text token to 4.5 to 1 and every
 *  face wear hue to 3 to 1 on both its ground and figure (reconciled with packages/faces/src/looks.ts, item 335a). */
const KEPT: Record<string, { theme: "light" | "dark" | "both"; ours: string; why: string }> = {
  "--aui-success": { theme: "light", ours: "#16783a", why: "the approved #177a3b reads 4.495 to 1 on the hover fill (--hov), under 4.5" },
  "--face-mali-wear": { theme: "both", ours: "#ce5639", why: "reconciled with @manut/faces from #d0573a so Mali's wear reads 3 to 1 on ground and figure" },
  "--face-nok-wear": { theme: "both", ours: "#2c955d", why: "reconciled with @manut/faces from #2f9e62 so Nok's wear reads 3 to 1 on ground and figure" },
  "--face-ploy-wear": { theme: "both", ours: "#8b51c1", why: "reconciled with @manut/faces from #8a4fc0 so Ploy's wear reads 3 to 1 on ground and figure" },
  "--face-arm-wear": { theme: "both", ours: "#a97c18", why: "reconciled with @manut/faces from #b8871a so Arm's wear reads 3 to 1 on ground and figure" },
};

const MEMBER_FOR_SWATCH: Record<string, string> = {
  peach: "mali",
  sky: "kit",
  mint: "nok",
  lilac: "ploy",
  butter: "arm",
  rose: "t1",
  aqua: "t2",
};

describe("tokens.json against the approved design", () => {
  const kit = kitColours();

  it("is version 0.5, carrying all 51 approved colours plus the 4 mobile glass and OLED tokens", () => {
    expect(TOKENS.version).toBe("0.5");
    expect(DESIGN.color.tokens).toHaveLength(51);
    for (const t of DESIGN.color.tokens) expect(kit.has(`--${t.name}`), t.name).toBe(true);
    for (const mobile of ["--glass-bg", "--glass-border", "--glass-scrim", "--surface-oled"]) {
      expect(kit.has(mobile), mobile).toBe(true);
    }
  });

  it("carries the owner's colour for the button that sends, posts or pays, and the white words on it (item 380c)", () => {
    expect(kit.get("--aui-yes")).toEqual({ light: "#7a2a48", dark: "#a84a6e" });
    expect(kit.get("--aui-on-yes")).toEqual({ light: "#ffffff", dark: "#ffffff" });
  });

  it("gives every approved colour its approved value in light and in dark, except the listed contrast adjustments", () => {
    for (const t of DESIGN.color.tokens) {
      const name = `--${t.name}`;
      const ours = kit.get(name)!;
      const want = typeof t.value === "string" ? { light: t.value, dark: t.value } : t.value;
      for (const theme of ["light", "dark"] as const) {
        const kept = KEPT[name];
        if (kept && (kept.theme === "both" || kept.theme === theme)) {
          expect(ours[theme], `${name} ${theme}`).toBe(kept.ours);
          continue;
        }
        expect(ours[theme], `${name} ${theme}`).toBe(want[theme].toLowerCase());
      }
    }
  });

  it("keeps its own value only where the approved one would break the contrast rule", () => {
    const approvedSuccess = DESIGN.color.tokens.find((t) => t.name === "aui-success")!.value as { light: string };
    expect(contrast(approvedSuccess.light, "#eceae4")).toBeLessThan(4.5);
    expect(contrast(KEPT["--aui-success"]!.ours, "#eceae4")).toBeGreaterThanOrEqual(4.5);

    for (const member of ["mali", "nok", "arm"] as const) {
      const ground = kit.get(`--face-${member}-ground`)!.light;
      const figure = kit.get(`--face-${member}-figure`)!.light;
      const approvedWear = DESIGN.color.tokens.find((t) => t.name === `face-${member}-wear`)!.value as string;
      const ours = KEPT[`--face-${member}-wear`]!.ours;
      expect(contrast(approvedWear, ground), `${member} approved fails 3:1 on ground`).toBeLessThan(3);
      expect(contrast(ours, ground), `${member} ours on ground`).toBeGreaterThanOrEqual(3);
      expect(contrast(ours, figure), `${member} ours on figure`).toBeGreaterThanOrEqual(3);
    }
    // Ploy's frozen #8a4fc0 sat at 3.0087 on its figure; item 322 nudged it to #8b51c1 (3.0730) for contrast headroom.
    const ployGround = kit.get("--face-ploy-ground")!.light;
    const ployFigure = kit.get("--face-ploy-figure")!.light;
    const ployApproved = DESIGN.color.tokens.find((t) => t.name === "face-ploy-wear")!.value as string;
    const ployOurs = KEPT["--face-ploy-wear"]!.ours;
    expect(contrast(ployOurs, ployFigure)).toBeGreaterThan(contrast(ployApproved, ployFigure));
    expect(contrast(ployOurs, ployGround)).toBeGreaterThanOrEqual(3);
    expect(contrast(ployOurs, ployFigure)).toBeGreaterThanOrEqual(3);
  });
});

describe("face tokens against packages/faces/src/looks.ts", () => {
  const looksSource = readFileSync(join(ROOT, "packages", "faces", "src", "looks.ts"), "utf8");
  const swatches = [...looksSource.matchAll(/\{\s*id:\s*"(\w+)",\s*ground:\s*"(#[0-9a-f]{6})",\s*figure:\s*"(#[0-9a-f]{6})",\s*wear:\s*"(#[0-9a-f]{6})"\s*\}/gi)].map((m) => ({
    id: m[1]!,
    ground: m[2]!.toLowerCase(),
    figure: m[3]!.toLowerCase(),
    wear: m[4]!.toLowerCase(),
  }));

  it("matches every face swatch ground, figure and wear colour in tokens.json and app.css", () => {
    expect(swatches).toHaveLength(7);
    const kit = kitColours();
    const appLight = appCssBlock(".r");
    for (const s of swatches) {
      const m = MEMBER_FOR_SWATCH[s.id];
      expect(m, s.id).toBeDefined();
      for (const [part, hex] of [
        ["ground", s.ground],
        ["figure", s.figure],
        ["wear", s.wear],
      ] as const) {
        const cssVar = `--face-${m}-${part}`;
        expect(kit.get(cssVar)?.light, `tokens.json ${cssVar}`).toBe(hex);
        expect(appLight[cssVar], `app.css ${cssVar}`).toBe(hex);
      }
    }
  });
});

describe("app.css's token blocks against tokens.json", () => {
  const light = appCssBlock(".r");
  const dark = appCssBlock('.r[data-t="dark"]');
  const appCss = read("app.css");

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

  it("wires the optional dark OLED override and the reduced-transparency glass fallback for both light and dark", () => {
    expect(appCss).toContain('.r[data-t="dark"][data-oled="true"]{--main:var(--surface-oled);--side:var(--surface-oled)}');
    const reduced = '@media (prefers-reduced-transparency: reduce){.r,.r[data-t="dark"]{--glass-bg:var(--aui-overlay);--glass-border:var(--aui-border)}}';
    expect(appCss).toContain(reduced);
    // Must appear after .r[data-t="dark"] with matching (0, 2, 0) specificity so dark mode also becomes opaque.
    expect(appCss.indexOf(reduced)).toBeGreaterThan(appCss.indexOf('\n.r[data-t="dark"]{'));
  });
});

interface RadiusToken {
  name: string;
  var: string;
  value: number;
  use: string;
}

interface FontToken {
  name: string;
  var: string;
  value: string;
  weights: number[];
}

interface TypeToken {
  name: string;
  size: number;
  lineHeight: number;
  weight: number;
  tracking: string;
  class: string | null;
}

const FULL_TOKENS = JSON.parse(read("tokens.json")) as {
  radius: RadiusToken[];
  font: FontToken[];
  type: TypeToken[];
  size: { name: string; value: number | string }[];
};

const normalizeStack = (v: string) =>
  v.toLowerCase().replace(/["']/g, "").replace(/\s*,\s*/g, ",").replace(/\s+/g, " ").trim();

/** Resolves single-level var(--x) indirection inside a CSS token block. */
function resolveToken(block: Record<string, string>, name: string): string | undefined {
  let cur = block[name];
  for (let i = 0; i < 4 && cur !== undefined; i++) {
    const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(cur);
    if (!ref) return cur;
    cur = block[ref[1]!];
  }
  return cur;
}

describe("corner scale, public OFL font fallbacks and type scale in tokens.json and app.css", () => {
  const light = appCssBlock(".r");
  const appCss = read("app.css");
  const tokensRaw = read("tokens.json");

  const EXPECTED_RADIUS: [string, string, number][] = [
    ["tick", "--rad-xs", 6],
    ["small", "--rad-sm", 10],
    ["control", "--rad", 16],
    ["surface", "--rad-lg", 22],
    ["large", "--rad-xl", 28],
    ["pill", "--rad-pill", 999],
  ];

  it("holds the canonical six-step corner scale in tokens.json and agrees with app.css", () => {
    expect(FULL_TOKENS.radius.map((r) => [r.name, r.var, r.value])).toEqual(EXPECTED_RADIUS);
    for (const [, cssVar, px] of EXPECTED_RADIUS) {
      expect(resolveToken(light, cssVar), `app.css ${cssVar}`).toBe(`${px}px`);
    }
    expect(appCss).toContain(".check{");
    expect(appCss).toMatch(/\.check\{[^}]*border-radius:var\(--rad-xs\)/);
  });

  it("uses public OFL Mitr fallbacks in tokens.json and app.css with zero private font references", () => {
    const byName = new Map(FULL_TOKENS.font.map((f) => [f.name, f]));
    expect(byName.get("interface")?.var).toBe("--aui-font");
    expect(byName.get("reading")?.var).toBe("--font-read");
    expect(byName.get("numeric")?.var).toBe("--font-num");
    expect(byName.get("serif")?.var).toBe("--font-serif");
    expect(byName.get("code")?.var).toBe("--aui-font-mono");

    expect(normalizeStack(byName.get("interface")!.value).startsWith("mitr,ibm plex sans thai,")).toBe(true);
    expect(normalizeStack(byName.get("reading")!.value).startsWith("mitr,ibm plex sans thai,")).toBe(true);
    expect(normalizeStack(byName.get("numeric")!.value).startsWith("geist,ibm plex sans thai,")).toBe(true);
    expect(normalizeStack(byName.get("serif")!.value).startsWith("source serif 4,")).toBe(true);
    expect(normalizeStack(byName.get("code")!.value).startsWith("geist mono,")).toBe(true);

    for (const f of FULL_TOKENS.font) {
      expect(normalizeStack(light[f.var] ?? ""), `app.css ${f.var}`).toBe(normalizeStack(f.value));
    }

    expect(tokensRaw).not.toMatch(/manut\s+sans/i);
    expect(appCss).not.toMatch(/manut\s+sans/i);
  });

  it("holds the agreed type-scale sizes and line heights with a 13px floor", () => {
    const expected: [string, number, number][] = [
      ["brandDisplay", 72, 1.2],
      ["sheetTitle", 44, 1.4],
      ["greeting", 36, 1.4],
      ["figure", 28, 1.2],
      ["said", 28, 1.4],
      ["section", 21.5, 1.5],
      ["consequence", 18.5, 1.4],
      ["reading", 17, 1.65],
      ["ask", 15, 1.5],
      ["body", 15, 1.5],
      ["label", 14, 1.5],
      ["note", 13.5, 1.5],
      ["tag", 13, 1.5],
      ["initial", 13, 1.5],
      ["code", 13, 1.6],
    ];
    expect(FULL_TOKENS.type.map((t) => [t.name, t.size, t.lineHeight])).toEqual(expected);
    for (const t of FULL_TOKENS.type) {
      expect(t.size, `${t.name} >= 13px`).toBeGreaterThanOrEqual(13);
    }
  });

  it("holds the updated sideMenu (276) and teamRow (58) sizes in tokens.json", () => {
    const sizes = new Map(FULL_TOKENS.size.map((s) => [s.name, s.value]));
    expect(sizes.get("sideMenu")).toBe(276);
    expect(sizes.get("teamRow")).toBe(58);
  });
});
