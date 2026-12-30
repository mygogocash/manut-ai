// A face is the approved Cast portrait on a 30% portrait ground (while the brand mark keeps 22.5%), cropped across three
// size tiers (16-144px), with strict render-boundary validation and the 55 approved Cast SVGs verified clean.
import { describe, expect, it } from "vitest";
import MARK from "../../../apps/desktop/src/assets/manut-mark.svg?raw";
import { simplifySmall } from "../src/draw";
import {
  CAST_HEADS,
  CORNER,
  FACE_STATES,
  FAMILY,
  MANUT_LOOK,
  OWNER_LOOK,
  PORTRAIT_CORNER,
  SILHOUETTE,
  SWATCHES,
  TICK,
  face,
  faceDetail,
  familyLook,
  grey,
  lookOf,
  makePick,
  type FaceLook,
  type FaceState,
} from "../src/index";

/** All 55 owner-approved Cast SVGs bundled in `packages/faces/assets/cast/`. */
const CAST_SVGS = import.meta.glob("../assets/cast/*.svg", { query: "?raw", import: "default", eager: true });

/** The element names in `svg`, checking as it goes that every element opened is closed in order. */
function elements(svg: string): string[] {
  const open: string[] = [];
  const seen: string[] = [];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z]+)\b[^>]*?(\/?)>/g)) {
    const [, closing, name, self] = m;
    if (closing) expect(open.pop(), `</${name}>`).toBe(name);
    else {
      seen.push(name!);
      if (!self) open.push(name!);
    }
  }
  expect(open).toEqual([]);
  return seen;
}

const mali = FAMILY.mali!;
const has = (svg: string, d: string) => svg.includes(`d="${d}"`);
const TICK_EYE = TICK;
const FOCUS = "M194 242 L230 238";
const HAPPY = "M190 242 C198 220 224 220 232 242";
const SHUT = "M190 232 C200 246 222 246 232 232";
const BROW = "M193 186 C204 172 224 168 243 177";
const SMILE = "M182 322 C191 335 208 331 216 314";
const OPEN_EYE = '<ellipse cx="212" cy="230" rx="15" ry="18"';

describe("the brand mark keeps 22.5% while portraits use 30%", () => {
  it("holds the brand mark file to its own 22.5% corner and draws portraits with the 30% corner", () => {
    const figure = /<path fill="#1F2022" d="([^"]+)"/.exec(MARK)?.[1];
    expect(figure).toBe(SILHOUETTE);
    expect(MARK).toContain(`d="${TICK}"`);
    expect(CORNER).toBe(115.2);
    expect(PORTRAIT_CORNER).toBe(153.6);
    expect(MARK).toContain(`rx="${CORNER}"`);
    // Manut's portrait keeps Manut's ground, figure and tick, on the 30% portrait ground
    const manut = face("manut", "idle", 64);
    expect(manut).toContain(`fill="${MANUT_LOOK.ground}"`);
    expect(manut).toContain(`fill="${MANUT_LOOK.figure}"`);
    expect(has(manut, TICK)).toBe(true);
    expect(manut).toContain(`<rect width="512" height="512" rx="${PORTRAIT_CORNER}"/>`);
    expect(manut).not.toContain(`rx="${CORNER}"`);
  });
});

describe("the 55 owner-approved Cast SVGs", () => {
  it("bundles all 55 Cast SVGs with valid SVG markup and zero scripts, links, or font references", () => {
    const entries = Object.entries(CAST_SVGS);
    expect(entries).toHaveLength(55);
    for (const [path, svg] of entries) {
      expect(svg.startsWith("<svg "), path).toBe(true);
      expect(svg.trimEnd().endsWith("</svg>"), path).toBe(true);
      const withoutNs = svg.replace('xmlns="http://www.w3.org/2000/svg"', "");
      expect(withoutNs, path).not.toMatch(/<script|<a\b|<link\b|href=|xlink:href|@font-face|font-family|https?:|javascript:|on[a-z]+=/i);
    }
    for (const head of ["manut", ...CAST_HEADS] as const) {
      expect(CAST_SVGS[`../assets/cast/${head}.svg`], head).toBeTruthy();
    }
  });
});

describe("six distinct cast heads and three size tiers", () => {
  it("draws distinct silhouettes for Manut and all six cast heads, even worn plain in the same colour", () => {
    const svgs = new Set<string>();
    for (const head of ["manut", ...CAST_HEADS] as const) {
      const look: FaceLook = head === "manut" ? MANUT_LOOK : lookOf(makePick("sky", head, true));
      const svg = face(look, "idle", 36, { id: head });
      expect(svg).toContain(`data-head="${head}"`);
      // Every portrait uses the 512x512 frame with 30% corner (153.6) and applies the md crop transform at 36px.
      expect(svg).toContain(`rx="${PORTRAIT_CORNER}"`);
      expect(svg).toContain('transform="scale(1.1480) translate(-74 -4)"');
      svgs.add(svg.replaceAll(head, "X"));
    }
    expect(svgs.size).toBe(7);
  });

  it("crops and adapts detail across small (<28px), medium (28-55px, including 36px side menu), and large (>=56px up to 144px)", () => {
    expect(faceDetail(20)).toBe("sm");
    expect(faceDetail(27)).toBe("sm");
    expect(faceDetail(28)).toBe("md");
    expect(faceDetail(36)).toBe("md");
    expect(faceDetail(55)).toBe("md");
    expect(faceDetail(56)).toBe("lg");
    expect(faceDetail(144)).toBe("lg");

    const sm = face(mali, "idle", 20, { id: "s" });
    const md = face(mali, "idle", 36, { id: "m" });
    const lg = face(mali, "idle", 144, { id: "l" });
    expect(sm).toContain('data-d="sm"');
    expect(sm).toContain('transform="scale(1.2190) translate(-86 -14)"');
    expect(sm).toContain(`rx="${PORTRAIT_CORNER}"`);
    expect(md).toContain('data-d="md"');
    expect(md).toContain('transform="scale(1.1480) translate(-74 -4)"');
    expect(md).toContain(`rx="${PORTRAIT_CORNER}"`);
    expect(lg).toContain('data-d="lg"');
    expect(lg).not.toContain('transform="scale(1.');
    expect(lg).toContain(`rx="${PORTRAIT_CORNER}"`);
    // Small size strips thin 8px hair-strand lines for clarity at 16-24px.
    expect(sm).not.toContain('stroke-width="8"');
    expect(md).toContain('stroke-width="8"');
  });
});

describe("each state draws its own parts", () => {
  const parts = (st: FaceState) => {
    const svg = face(mali, st, 56, { id: st });
    return {
      tick: has(svg, TICK_EYE),
      focus: has(svg, FOCUS),
      open: svg.includes(OPEN_EYE),
      happy: has(svg, HAPPY),
      shut: has(svg, SHUT),
      brow: has(svg, BROW),
      smile: has(svg, SMILE),
      laptop: svg.includes(`fill="${mali.wear}" stroke="${mali.ground}"`),
      hands: [...svg.matchAll(/class="mf-h([lr])" transform="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`),
    };
  };
  const none = { tick: false, focus: false, open: false, happy: false, shut: false, brow: false, smile: false, laptop: false, hands: [] };

  it("idle: the mark's tick is the eye, and nothing else", () => {
    expect(parts("idle")).toEqual({ ...none, tick: true });
  });
  it("work: a focused eye and a laptop", () => {
    expect(parts("work")).toEqual({ ...none, focus: true, laptop: true });
  });
  it("ask: an open eye, a raised brow and one hand up, raised and still", () => {
    expect(parts("ask")).toEqual({ ...none, open: true, brow: true, hands: ["r rotate(-4)"] });
  });
  it("done: a happy eye and a smile, both hands waiting below the frame for their one cheer", () => {
    expect(parts("done")).toEqual({ ...none, happy: true, smile: true, hands: ["l translate(0 240)", "r translate(0 240)"] });
  });
  it("join: the tick and a smile, one hand waiting below the frame for its one wave", () => {
    expect(parts("join")).toEqual({ ...none, tick: true, smile: true, hands: ["r translate(0 240)"] });
  });
  it("paused: the eye closed, greyed as the design's filter greys it", () => {
    expect(parts("paused")).toEqual({ ...none, shut: true });
    const svg = face(mali, "paused", 56);
    expect(svg).toContain('opacity=".7"');
    for (const c of [mali.ground, mali.figure, mali.wear!]) {
      expect(svg).not.toContain(c);
      expect(svg).toContain(grey(c));
    }
  });

  it("marks the state on the face, for the stylesheet's moves, and reads an unknown state as idle", () => {
    for (const st of FACE_STATES) expect(face(mali, st)).toContain(`class="mf" data-s="${st}"`);
    expect(face(mali, "dancing" as FaceState)).toContain('data-s="idle"');
  });
});

describe("a face's look", () => {
  it("draws in the member's colours: the ground, the figure and the thing worn", () => {
    const svg = face(mali, "work", 34);
    expect(svg).toContain(`<rect width="512" height="512" fill="${mali.ground}"/>`);
    expect(svg).toContain(`fill="${mali.figure}"`);
    expect(svg).toContain(`stroke="${mali.wear}" stroke-width="28"`);
  });

  it("draws every legacy accessory cleanly and maps each to its cast head", () => {
    const drawn = new Set<string>();
    for (const accessory of ["headset", "cap", "glasses", "beret", "coin", "flower", "bowtie"] as const) {
      const svg = face(lookOf({ colour: "sky", accessory }), "idle", 56, { id: "x" });
      expect(svg.length, accessory).toBeGreaterThan(face(lookOf({ colour: "sky", accessory: "none" }), "idle", 56, { id: "x" }).length);
      drawn.add(svg);
    }
    expect(drawn.size).toBe(7);
    expect(face(FAMILY.arm!, "idle")).not.toContain("<text");
  });

  it("draws a person round and wearing nothing, so nobody mistakes an AI member for a person", () => {
    const person: FaceLook = { ...OWNER_LOOK, accessory: "headset", head: "mali" };
    const svg = face(person, "idle", 34);
    expect(svg).toContain('<clipPath id="');
    expect(svg).toContain('<circle cx="256" cy="256" r="256"/>');
    expect(svg).not.toContain(`rx="${PORTRAIT_CORNER}"`);
    expect(svg).toContain('data-head="plain"');
    expect(svg).toBe(face(OWNER_LOOK, "idle", 34));
  });

  it("knows the family by name, and falls back safely to a plain member for unknown names", () => {
    expect(face("kit", "idle", 24, { id: "a" })).toBe(face(FAMILY.kit!, "idle", 24, { id: "a" }));
    expect(face("guest", "idle", 36, { id: "g" })).toBe(face(FAMILY.guest!, "idle", 36, { id: "g" }));
    const other = familyLook("stock");
    expect(SWATCHES.map((s) => s.ground)).toContain(other.ground);
    expect(other.accessory).toBe("none");
    expect(other.plain).toBe(true);
    expect(familyLook("stock")).toEqual(other);
    expect(face("unknown-face-name", "idle", 36)).toContain('data-head="plain"');
  });

  it("draws prototype-inherited names and untrusted strings safely as plain members without injection", () => {
    const grounds = SWATCHES.map((s) => s.ground);
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", '"/><script>alert(1)</script>']) {
      const look = familyLook(name);
      expect(typeof look, name).toBe("object");
      expect(grounds, name).toContain(look.ground);
      expect(look.accessory, name).toBe("none");
      expect(look.plain, name).toBe(true);
      const svg = face(name, "idle", 24, { id: "p" });
      expect(svg, name).toContain(`fill="${look.ground}"`);
      expect(svg, name).toContain('data-head="plain"');
      expect(svg, name).not.toMatch(/script|alert\(/i);
    }
  });

  it("falls back safely to a plain member when an unrecognised head reaches the render boundary", () => {
    const badHead = { ground: "#D6E2FA", figure: "#16264A", wear: "#3D6FD8", accessory: "cap", head: 'dragon"/><script>' } as unknown as FaceLook;
    const svg = face(badHead, "idle", 36, { id: "bh" });
    expect(svg).toContain('data-head="plain"');
    expect(svg).not.toContain("dragon");
    expect(svg).not.toContain("<script");
    expect(svg).toBe(face({ ground: "#D6E2FA", figure: "#16264A", wear: "#3D6FD8", accessory: "none", plain: true }, "idle", 36, { id: "bh" }));
  });
});

describe("markup that is safe and well formed", () => {
  it("is one svg element, sized across 20-144px, hidden from a screen reader, with zero network/script markup", () => {
    for (const size of [20, 24, 32, 36, 56, 64, 144]) {
      const svg = face(mali, "ask", size);
      expect(elements(svg)[0]).toBe("svg");
      expect(svg).toMatch(new RegExp(`^<svg [^>]*width="${size}" height="${size}"`));
      expect(svg).toContain('aria-hidden="true"');
      expect(svg.endsWith("</svg>")).toBe(true);
      const withoutNs = svg.replace('xmlns="http://www.w3.org/2000/svg"', "");
      expect(withoutNs).not.toMatch(/<script|<text|href=|xlink:href|https?:|javascript:|on[a-z]+=/i);
    }
    expect(face(mali, "idle", Number.NaN)).toContain('width="32"');
    expect(face(mali, "idle", -4)).toContain('width="32"');
  });

  it("names its clip paths by the caller's id, cleaned, so two faces in one page never share them", () => {
    const a = face(mali, "idle", 34, { id: ":r1:" });
    const b = face(mali, "idle", 34, { id: ":r2:" });
    expect(a).toContain('clip-path="url(#cmfr1)"');
    expect(a).toContain('clip-path="url(#bmfr1)"');
    expect(b).toContain('clip-path="url(#cmfr2)"');
    expect(b).toContain('clip-path="url(#bmfr2)"');
    expect(a).not.toContain(":r1:");
    expect(face(mali, "idle")).toBe(face(mali, "idle"));
    expect(/id="(c[^"]+)"/.exec(face(mali, "idle"))![1]).not.toBe(/id="(c[^"]+)"/.exec(face(mali, "work"))![1]);
  });

  it("reads colours as 6-digit #RRGGBB only, so malformed hex or injected text never reaches the page", () => {
    const bad = {
      ground: '"/><script>alert(1)</script>',
      figure: "#fff",
      wear: "url(https://evil.example/x.svg)",
      accessory: "headset",
    } as unknown as FaceLook;
    const svg = face(bad, "work", 34);
    expect(svg).not.toMatch(/script|#fff|evil\.example|url\(https/i);
    expect(svg).toContain(`fill="${MANUT_LOOK.ground}"`);
    expect(svg).toContain(`fill="${MANUT_LOOK.figure}"`);
    expect(elements(svg).filter((e) => e === "svg")).toHaveLength(1);
  });
});

describe("grey", () => {
  it("leaves a grey grey and moves a colour 85% of the way to its own grey", () => {
    expect(grey("#FFFFFF")).toBe("#FFFFFF");
    expect(grey("#000000")).toBe("#000000");
    expect(grey("#808080")).toBe("#808080");
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(grey("#D0573A").slice(i, i + 2), 16));
    expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThan(0.2 * (0xd0 - 0x3a));
  });
});

describe("simplifySmall", () => {
  it("strips only hair-strand strokes (widths 7,8,9,11,12) and lens glints at small sizes", () => {
    const thin = '<path d="M0 0 L1 1" fill="none" stroke="#112233" stroke-width="8" stroke-linecap="round"/>';
    const thick = '<path d="M0 0 L1 1" fill="none" stroke="#112233" stroke-width="14" stroke-linecap="round"/>';
    const glint = '<path class="glint" d="M186 206 L176 226" stroke="#FFFFFF" stroke-width="8" fill="none"/>';
    const sample = `<g>${thin}${thick}${glint}</g>`;
    expect(simplifySmall(sample, "sm")).toBe(`<g>${thick}</g>`);
    expect(simplifySmall(sample, "md")).toBe(sample);
    expect(simplifySmall(sample, "lg")).toBe(sample);
  });

  it("runs in linear time on pathological repeated unclosed path and glint prefixes", () => {
    const repeatedPath = '<path d="" fill="none" stroke="" stroke-width="7"'.repeat(10_000);
    expect(simplifySmall(repeatedPath, "sm")).toBe(repeatedPath);
    expect(simplifySmall(`${repeatedPath}>`, "sm")).toBe(`${repeatedPath}>`);

    const repeatedGlint = '<path class="glint"'.repeat(10_000);
    expect(simplifySmall(repeatedGlint, "sm")).toBe(repeatedGlint);
    expect(simplifySmall(`${repeatedGlint}/>`, "sm")).toBe('<path class="glint"'.repeat(9_999));

    const measure = (prefix: string, n: number): number => {
      const input = `${prefix.repeat(n)}>`;
      const started = performance.now();
      for (let i = 0; i < 4; i += 1) simplifySmall(input, "sm");
      return performance.now() - started;
    };
    for (const prefix of ['<path d="" fill="none" stroke="" stroke-width="7"', '<path class="glint"']) {
      measure(prefix, 2_500);
      let ratio = Infinity;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let small = Infinity;
        let large = Infinity;
        for (let r = 0; r < 5; r += 1) {
          small = Math.min(small, measure(prefix, 2_500));
          large = Math.min(large, measure(prefix, 10_000));
        }
        ratio = large / Math.max(small, 1);
        if (ratio < 10) break;
      }
      expect(ratio, prefix).toBeLessThan(10);
    }
  });
});
