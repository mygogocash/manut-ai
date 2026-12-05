// A face is the brand mark's own silhouette in a member's colours, and each state draws its own parts and no others, so a
// face is right with no stylesheet (the moves are faces.css's: test/css.test.ts).
import { describe, expect, it } from "vitest";
import MARK from "../../../apps/desktop/src/assets/manut-mark.svg?raw";
import { CORNER, FACE_STATES, FAMILY, MANUT_LOOK, OWNER_LOOK, SILHOUETTE, SWATCHES, TICK, face, familyLook, grey, lookOf, type FaceLook, type FaceState } from "../src/index";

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
const FOCUS = "M194 244 L230 240";
const HAPPY = "M192 240 C200 222 222 222 230 240";
const SHUT = "M192 230 C200 246 222 246 230 230";
const BROW = "M188 190 C200 178 222 176 238 182";
const SMILE = "M174 318 C184 326 198 322 204 312";
const LAPTOP = '<rect x="150" y="410" width="250" height="140" rx="18"';
const OPEN_EYE = '<circle cx="212" cy="232" r="15"';

describe("the brand mark, unchanged", () => {
  it("draws the mark's own silhouette, tick and corner", () => {
    const figure = /<path fill="#1F2022" d="([^"]+)"/.exec(MARK)?.[1];
    expect(figure).toBe(SILHOUETTE);
    expect(MARK).toContain(`d="${TICK}"`);
    expect(MARK).toContain(`rx="${CORNER}"`);
    // Manut's own face at rest is the mark: its ground, its figure, its tick, its corner
    const manut = face("manut", "idle", 64);
    expect(manut).toContain(`d="${SILHOUETTE}"`);
    expect(manut).toContain(`fill="${MANUT_LOOK.ground}"`);
    expect(manut).toContain(`stop-color="${MANUT_LOOK.figure}"`);
    expect(has(manut, TICK)).toBe(true);
    expect(manut).toContain(`<rect width="512" height="512" rx="${CORNER}"/>`);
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
      laptop: svg.includes(LAPTOP),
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
    // none of the member's own colours is left, only their greys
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
    expect(svg).toContain(`stop-color="${mali.figure}"`);
    // the headset and the laptop in the wear colour
    expect(svg).toContain(`stroke="${mali.wear}" stroke-width="28"`);
    expect(svg).toContain(`${LAPTOP} fill="${mali.wear}"/>`);
  });

  it("draws every thing a member may wear, each different, and none for none", () => {
    const drawn = new Set<string>();
    for (const accessory of ["headset", "cap", "glasses", "beret", "coin", "flower", "bowtie"] as const) {
      const svg = face(lookOf({ colour: "sky", accessory }), "idle", 56, { id: "x" });
      expect(svg.length, accessory).toBeGreaterThan(face(lookOf({ colour: "sky", accessory: "none" }), "idle", 56, { id: "x" }).length);
      drawn.add(svg);
    }
    expect(drawn.size).toBe(7);
    // the coin's baht sign is a path, never text that waits on a font
    expect(face(FAMILY.arm!, "idle")).not.toContain("<text");
  });

  it("draws a person round and wearing nothing, so nobody mistakes an AI member for a person", () => {
    const person: FaceLook = { ...OWNER_LOOK, accessory: "headset" };
    const svg = face(person, "idle", 34);
    expect(svg).toContain('<clipPath id="');
    expect(svg).toContain('<circle cx="256" cy="256" r="256"/>');
    expect(svg).not.toContain(`rx="${CORNER}"`);
    expect(svg).toBe(face(OWNER_LOOK, "idle", 34));
  });

  it("knows the redesign's family by name, and draws any other name in a colour of the set, wearing nothing", () => {
    expect(face("kit", "idle", 24, { id: "a" })).toBe(face(FAMILY.kit!, "idle", 24, { id: "a" }));
    const other = familyLook("stock");
    expect(SWATCHES.map((s) => s.ground)).toContain(other.ground);
    expect(other.accessory).toBe("none");
    expect(familyLook("stock")).toEqual(other);
  });

  it("draws a name that every object inherits as any other name, never as what it inherits", () => {
    const grounds = SWATCHES.map((s) => s.ground);
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      const look = familyLook(name);
      // a look of the set, wearing nothing: not a function, and not Object's prototype
      expect(typeof look, name).toBe("object");
      expect(grounds, name).toContain(look.ground);
      expect(look.accessory, name).toBe("none");
      expect(look, name).toEqual(lookOf({ colour: SWATCHES.find((s) => s.ground === look.ground)!.id, accessory: "none" }));
      // and its face is drawn in that colour, not in Manut's fallback
      expect(face(name, "idle", 24, { id: "p" }), name).toContain(`fill="${look.ground}"`);
    }
  });
});

describe("markup that is safe and well formed", () => {
  it("is one svg element, sized as asked, hidden from a screen reader", () => {
    for (const size of [18, 34, 56]) {
      const svg = face(mali, "ask", size);
      expect(elements(svg)[0]).toBe("svg");
      expect(svg).toMatch(new RegExp(`^<svg [^>]*width="${size}" height="${size}"`));
      expect(svg).toContain('aria-hidden="true"');
      expect(svg.endsWith("</svg>")).toBe(true);
    }
    expect(face(mali, "idle", Number.NaN)).toContain('width="32"');
    expect(face(mali, "idle", -4)).toContain('width="32"');
  });

  it("names its clip and gradients by the caller's id, cleaned, so two faces in one page never share them", () => {
    const a = face(mali, "idle", 34, { id: ":r1:" });
    const b = face(mali, "idle", 34, { id: ":r2:" });
    expect(a).toContain('clip-path="url(#cmfr1)"');
    expect(b).toContain('clip-path="url(#cmfr2)"');
    expect(a).not.toContain(":r1:");
    // with no id, the same face has the same names, and another face others
    expect(face(mali, "idle")).toBe(face(mali, "idle"));
    expect(/id="(c[^"]+)"/.exec(face(mali, "idle"))![1]).not.toBe(/id="(c[^"]+)"/.exec(face(mali, "work"))![1]);
  });

  it("reads colours as #rrggbb only, so nothing typed elsewhere reaches the page", () => {
    const bad = { ground: '"/><script>alert(1)</script>', figure: "red", wear: "url(x)", accessory: "headset" } as unknown as FaceLook;
    const svg = face(bad, "work", 34);
    expect(svg).not.toMatch(/script|red"|url\(x\)/);
    expect(svg).toContain(`fill="${MANUT_LOOK.ground}"`);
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
