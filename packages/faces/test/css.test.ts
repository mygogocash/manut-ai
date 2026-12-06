// The faces' moves keep the Motion board (docs/motion.md): only work loops; done and join play once in 0.6 s; ask and paused
// never move; and the "Faces move" switch and the system's reduced motion stop them all, leaving each face on its still
// drawing, which for done and join has the hands back below the frame where they began.
import { describe, expect, it } from "vitest";
import CSS from "../src/faces.css?raw";
import { FACE_STATES, face } from "../src/index";

const text = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
/** Each rule's selector and its declarations, outside the keyframes and the media block. */
const rules = [...text.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
const keyframes = new Map([...text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^}]*\})*)\s*\}/g)].map((m) => [m[1]!, m[2]!]));
const moves = rules.filter((r) => /(^|;)\s*animation\s*:/.test(r.body) && !/animation\s*:\s*none/.test(r.body));

describe("the faces' moves", () => {
  it("loop only for work: a 1 s bob of the whole figure, for as long as the work lasts", () => {
    const loops = moves.filter((r) => /\binfinite\b/.test(r.body));
    expect(loops.map((r) => r.sel)).toEqual(['.mf[data-s="work"] .mf-body']);
    expect(loops[0]!.body).toMatch(/animation:mf-type 1s ease-in-out infinite/);
    // a small distance, as the board asks: 4 units of the 512 frame
    expect(keyframes.get("mf-type")).toBe("0%,100%{transform:translateY(0)}50%{transform:translateY(4px)}");
  });

  it("play once in 0.6 s for done (both hands) and join (one wave), and never for ask, paused or idle", () => {
    // with no count written, each plays its one time; the cheer on the design's own springy curve, the wave on a plain one
    const once = Object.fromEntries(moves.filter((r) => !/\binfinite\b/.test(r.body)).map((r) => [r.sel, r.body]));
    expect(once).toEqual({
      '.mf[data-s="done"] .mf-hl': "animation:mf-cheer-l .6s cubic-bezier(.34,1.56,.64,1)",
      '.mf[data-s="done"] .mf-hr': "animation:mf-cheer-r .6s cubic-bezier(.34,1.56,.64,1)",
      '.mf[data-s="join"] .mf-hr': "animation:mf-wave .6s ease-in-out",
    });
    for (const st of ["ask", "paused", "idle"]) expect(moves.some((r) => r.sel.includes(`"${st}"`)), st).toBe(false);
  });

  it("start and end each once-only move with the hands below the frame, so the still drawing is the one they end on", () => {
    for (const name of ["mf-cheer-l", "mf-cheer-r", "mf-wave"]) expect(keyframes.get(name), name).toMatch(/^0%,100%\{transform:translateY\(240px\)\}/);
    // and the SVG puts each hand there before any move: the same still drawing with no stylesheet at all
    expect(face("mali", "done")).toContain('class="mf-hl" transform="translate(0 240)"');
    expect(face("mali", "join")).toContain('class="mf-hr" transform="translate(0 240)"');
  });

  it("names only moves it defines, and defines only moves it names", () => {
    const used = new Set(moves.map((r) => /animation:([\w-]+)/.exec(r.body)![1]!));
    expect(used).toEqual(new Set(keyframes.keys()));
  });

  it("moves only the parts the SVG marks for each state", () => {
    for (const r of moves) {
      const [, st, part] = /\.mf\[data-s="(\w+)"\] \.([\w-]+)/.exec(r.sel)!;
      expect(FACE_STATES).toContain(st);
      expect(face("mali", st as never), r.sel).toContain(`class="${part}"`);
    }
  });

  it("stops every move with the Faces move switch off and with the system's reduced motion", () => {
    expect(text).toContain('[data-faces="still"] .mf *{animation:none!important}');
    expect(text).toMatch(/@media \(prefers-reduced-motion:reduce\)\{\.mf \*\{animation:none!important\}\}/);
  });
});
