// Moved with prefersReducedMotion from apps/desktop/src/lib/reducedMotion.test.ts (item 321), and extended in M0 to
// hold packages/ui-kit/motion.css, tokens.json and app.css in step on the springs, press timings, Glide, Move, fades
// and reduced-motion fallbacks.
import { describe, expect, it, vi } from "vitest";
import { prefersReducedMotion } from "../src/motion";
import { parseCss, type CssRule } from "./cssRules";
import { read } from "./kit";

interface MotionSpring {
  name: string;
  var: string;
  fallback: string;
  value: string;
  dampingRatio: number;
  stiffness: number;
  damping: number;
}

interface MotionMove {
  name: string;
  seconds: number;
  minSeconds?: number;
  maxSeconds?: number;
  staggerMs?: number;
  loops?: boolean;
}

const TOKENS = JSON.parse(read("tokens.json")) as {
  motion: {
    ease: { var: string; value: string };
    plainEase: string;
    springs: MotionSpring[];
    moves: MotionMove[];
  };
};

const MOTION_TEXT = read("motion.css");
const MOTION = parseCss(MOTION_TEXT);
const APP_CSS = parseCss(read("app.css"));

const SUPPORTS_LINEAR = /^@supports\s*\(\s*transition-timing-function\s*:\s*linear\(\s*0\s*,\s*1\s*\)\s*\)$/;
const REDUCED_MOTION = /^@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/;

const normalize = (v: string) =>
  v
    .replace(/(\d*\.?\d+)ms\b/g, (_, n: string) => `${Number(n) / 1000}s`)
    .replace(/(\d*\.?\d+)s\b/g, (_, n: string) => `${Number(n)}s`)
    .replace(/(^|[^\d.])0\./g, "$1.")
    .replace(/\s*,\s*/g, ",")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s+/g, " ")
    .trim();

function declMap(rules: CssRule[], selector: string, matchAt: (at: string[]) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rules.filter((rule) => rule.selector === selector && matchAt(rule.at))) {
    for (const d of r.decls) out[d.prop] = d.value;
  }
  return out;
}

describe("prefersReducedMotion", () => {
  it("is false when the page cannot ask", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });
  it("reads the system setting", () => {
    const mm = vi.fn((q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    vi.stubGlobal("matchMedia", mm);
    expect(prefersReducedMotion()).toBe(true);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe("M0 motion values across motion.css, tokens.json and app.css", () => {
  const motionRoot = declMap(MOTION, ":root", (at) => at.length === 0);
  const motionLinear = declMap(MOTION, ":root", (at) => at.some((a) => SUPPORTS_LINEAR.test(a)));
  const motionReduced = declMap(MOTION, ":root", (at) => at.some((a) => REDUCED_MOTION.test(a)));
  const appRoot = declMap(APP_CSS, ".r", (at) => at.length === 0);
  const appLinear = declMap(APP_CSS, ".r", (at) => at.some((a) => SUPPORTS_LINEAR.test(a)));

  it("declares plain cubic-bezier spring fallbacks outside @supports before upgrading with linear()", () => {
    const motionBaseIdx = MOTION.findIndex((r) => r.selector === ":root" && r.at.length === 0);
    const motionSupIdx = MOTION.findIndex((r) => r.selector === ":root" && r.at.some((a) => SUPPORTS_LINEAR.test(a)));
    expect(motionBaseIdx).toBeGreaterThanOrEqual(0);
    expect(motionSupIdx).toBeGreaterThan(motionBaseIdx);

    const appBaseIdx = APP_CSS.findIndex((r) => r.selector === ".r" && r.at.length === 0);
    const appSupIdx = APP_CSS.findIndex((r) => r.selector === ".r" && r.at.some((a) => SUPPORTS_LINEAR.test(a)));
    expect(appBaseIdx).toBeGreaterThanOrEqual(0);
    expect(appSupIdx).toBeGreaterThan(appBaseIdx);

    expect(TOKENS.motion.springs.map((s) => s.var)).toEqual(["--spring-press", "--spring-glide", "--spring-move"]);
    for (const s of TOKENS.motion.springs) {
      expect(motionRoot[s.var], `motion.css fallback ${s.var}`).not.toContain("linear(");
      expect(normalize(motionRoot[s.var] ?? ""), `motion.css fallback ${s.var}`).toBe(normalize(s.fallback));
      expect(normalize(appRoot[s.var] ?? ""), `app.css fallback ${s.var}`).toBe(normalize(s.fallback));
      expect(normalize(motionLinear[s.var] ?? ""), `motion.css linear() ${s.var}`).toBe(normalize(s.value));
      expect(normalize(appLinear[s.var] ?? ""), `app.css linear() ${s.var}`).toBe(normalize(s.value));
    }
  });

  it("agrees on Press down/up, Glide, Move, Fade in/out and Hover out tokens", () => {
    const move = (name: string) => {
      const m = TOKENS.motion.moves.find((x) => x.name === name);
      expect(m, name).toBeDefined();
      return m!;
    };
    const pairs: [string, string, number][] = [
      ["--move-press-down", "pressDown", 0.08],
      ["--move-press-up", "pressUp", 0.42],
      ["--move-glide", "glide", 0.32],
      ["--move-move", "move", 0.36],
      ["--move-fade-in", "fadeIn", 0.16],
      ["--move-fade-out", "fadeOut", 0.15],
      ["--move-hover-out", "hoverOut", 0.12],
    ];
    for (const [cssVar, name, sec] of pairs) {
      expect(move(name).seconds, name).toBe(sec);
      expect(normalize(motionRoot[cssVar] ?? ""), cssVar).toBe(normalize(`${sec}s`));
    }
    expect(move("fadeIn").seconds).toBeGreaterThanOrEqual(0.15);
    expect(move("fadeIn").seconds).toBeLessThanOrEqual(0.18);
    expect(move("fadeOut").seconds).toBeGreaterThanOrEqual(0.12);
    expect(move("fadeOut").seconds).toBeLessThanOrEqual(0.15);

    expect(motionRoot["--press-by"]).toBe("0.97");
    expect(motionRoot["--press-by-round"]).toBe("0.94");
    expect(motionRoot["--tr-press-down"]).toBe("var(--move-press-down) var(--ease-plain)");
    expect(motionRoot["--tr-press-up"]).toBe("var(--move-press-up) var(--spring-press)");
    expect(motionRoot["--tr-press"]).toBe("var(--tr-press-up)");
    expect(motionRoot["--tr-glide"]).toBe("var(--move-glide) var(--spring-glide)");
    expect(motionRoot["--tr-move"]).toBe("var(--move-move) var(--spring-move)");
    expect(motionRoot["--tr-fade-in"]).toBe("var(--move-fade-in) var(--ease-plain)");
    expect(motionRoot["--tr-fade-out"]).toBe("var(--move-fade-out) var(--ease-plain)");
    expect(motionRoot["--tr-hover-out"]).toBe("var(--move-hover-out) var(--ease-plain)");
    expect(motionRoot["--tr-button"]).toBe(
      "background-color var(--tr-hover-out), border-color var(--tr-hover-out), color var(--tr-hover-out), scale var(--tr-press)",
    );
    // Resting buttons fade hover colour out, not disabled opacity, so a header button enabling on mount stays still.
    expect(motionRoot["--tr-button"]).not.toContain("opacity");
  });

  it("presses buttons down in 80 ms with instant colour, springs back in 420 ms, and fades single-button hover out in 120 ms", () => {
    const restButtons = MOTION.find((r) => r.at.length === 0 && r.selector.includes(".k-btn") && !r.selector.includes(":active"));
    expect(restButtons?.decls).toContainEqual({ prop: "transition", value: "var(--tr-button)" });

    const activeRegular = MOTION.find((r) => r.selector.includes(".k-btn):active"));
    expect(activeRegular?.decls).toContainEqual({ prop: "scale", value: "var(--press-by)" });
    expect(activeRegular?.decls).toContainEqual({ prop: "transition", value: "scale var(--tr-press-down)" });

    const activeRound = MOTION.find((r) => r.selector.includes(".k-send):active"));
    expect(activeRound?.decls).toContainEqual({ prop: "scale", value: "var(--press-by-round)" });
    expect(activeRound?.decls).toContainEqual({ prop: "transition", value: "scale var(--tr-press-down)" });

    const appBtn = APP_CSS.find((r) => r.selector === ".btn" && r.at.length === 0);
    expect(appBtn?.decls.find((d) => d.prop === "transition")?.value).toBe("background .12s var(--ease-plain),transform .42s var(--spring-press)");
    const appBtnActive = APP_CSS.find((r) => r.selector === ".btn:active");
    expect(appBtnActive?.decls.find((d) => d.prop === "transition")?.value).toBe("transform .08s var(--ease-plain)");
    const appSend = APP_CSS.find((r) => r.selector === ".send" && r.at.length === 0);
    expect(appSend?.decls.find((d) => d.prop === "transition")?.value).toBe("transform .42s var(--spring-press)");
    const appSendActive = APP_CSS.find((r) => r.selector === ".send:active");
    expect(appSendActive?.decls.find((d) => d.prop === "transition")?.value).toBe("transform .08s var(--ease-plain)");
  });

  it("zeroes every new duration token and removes spring overshoot under prefers-reduced-motion: reduce", () => {
    expect(MOTION_TEXT.match(/prefers-reduced-motion/g)).toHaveLength(1);
    for (const spring of ["--spring-press", "--spring-glide", "--spring-move"]) {
      expect(motionReduced[spring], spring).toBe("linear");
    }
    for (const dur of [
      "--move-press-down",
      "--move-press-up",
      "--move-glide",
      "--move-move",
      "--move-fade-in",
      "--move-fade-out",
      "--move-hover-out",
    ]) {
      expect(motionReduced[dur], dur).toBe("0ms");
    }
  });
});
