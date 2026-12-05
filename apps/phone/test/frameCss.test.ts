// What the frame's stylesheet (src/frame/frame.css, item 330) promises, read as text, since jsdom draws nothing: the type
// scale the kit's controls need from a host, in step with the desktop's; touch targets of 44 points; the safe areas and the
// keyboard; the moves of docs/motion.md and no move of its own. The screenshots (the report) are what show how it looks; this
// is what keeps a later edit from breaking what they showed.
import { describe, expect, it } from "vitest";
import appCss from "../../../packages/ui-kit/app.css?raw";
import motionCss from "../../../packages/ui-kit/motion.css?raw";
import typeScaleCss from "../../../packages/ui-kit/type-scale.css?raw";
import tokensCss from "../../desktop/src/theme/tokens.css?raw";
import controlsCss from "../../../packages/ui-kit/controls.css?raw";
import frameCss from "../src/frame/frame.css?raw";
import { FOLD_LINES } from "../src/frame/model";

interface Rule {
  /** The at-rules around the rule, outermost first. */
  at: string[];
  selector: string;
  decls: { prop: string; value: string }[];
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The declarations of one rule's body: split on the semicolons that are not inside a function's parentheses. */
function declarations(body: string): Rule["decls"] {
  const out: Rule["decls"] = [];
  let depth = 0;
  let start = 0;
  const push = (end: number) => {
    const text = body.slice(start, end);
    const colon = text.indexOf(":");
    if (colon > 0) out.push({ prop: squash(text.slice(0, colon)).toLowerCase(), value: squash(text.slice(colon + 1)) });
  };
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "(") depth++;
    else if (body[i] === ")") depth--;
    else if (body[i] === ";" && depth === 0) {
      push(i);
      start = i + 1;
    }
  }
  push(body.length);
  return out;
}

/** The rules and keyframes of a stylesheet as this app writes them: plain CSS, no nesting but inside an at-rule, comments
 *  and all. Enough for the checks below, which fail loudly on a rule it cannot read rather than pass over it. */
function parse(css: string): { rules: Rule[]; keyframes: string[] } {
  const rules: Rule[] = [];
  const keyframes: string[] = [];
  const walk = (text: string, at: string[]) => {
    let from = 0;
    while (from < text.length) {
      const open = text.indexOf("{", from);
      if (open < 0) break;
      let depth = 0;
      let close = open;
      for (; close < text.length; close++) {
        if (text[close] === "{") depth++;
        else if (text[close] === "}" && --depth === 0) break;
      }
      if (close >= text.length) throw new Error(`an unclosed brace near ${squash(text.slice(from, open))}`);
      const head = squash(text.slice(from, open));
      const body = text.slice(open + 1, close);
      if (head.startsWith("@keyframes")) keyframes.push(head);
      else if (head.startsWith("@")) walk(body, [...at, head]);
      else rules.push({ at, selector: head, decls: declarations(body) });
      from = close + 1;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), []);
  return { rules, keyframes };
}

const frame = parse(frameCss);

/** The declarations of every rule whose selector is `selector`, merged (a later one wins, as in a stylesheet). */
function rule(sheet: { rules: Rule[] }, selector: string): Record<string, string> {
  const found = sheet.rules.filter((r) => r.selector === selector);
  if (found.length === 0) throw new Error(`no rule for ${selector}`);
  return Object.fromEntries(found.flatMap((r) => r.decls.map((d) => [d.prop, d.value] as const)));
}

describe("the type scale", () => {
  const defined = [...typeScaleCss.matchAll(/(--fs-\d+(?:-\d)?): (calc\([\d.]+px \* var\(--ui-scale\)\));/g)].map((m) => [m[1]!, m[2]!] as const);
  const used = (css: string) => new Set([...css.matchAll(/var\((--fs-\d+(?:-\d)?)\)/g)].map((m) => m[1]!));

  it("defines every step the kit's controls and this sheet use, loaded through @manut/ui-kit/app.css", () => {
    expect(appCss).toContain('@import "./type-scale.css";');
    expect(tokensCss).toContain('@import "@manut/ui-kit/type-scale.css";');
    const names = new Set(defined.map(([name]) => name));
    expect(names.has("--fs-11")).toBe(true);
    for (const name of new Set([...used(controlsCss), ...used(frameCss)])) expect(names.has(name), name).toBe(true);
  });

  it("is the shared ui-kit scale: each step the same size at medium, times --ui-scale", () => {
    expect(defined.length).toBeGreaterThanOrEqual(10);
    for (const [name, value] of defined) {
      const px = name.slice(5).replace("-", ".");
      expect(value).toBe(`calc(${px}px * var(--ui-scale))`);
    }
  });

  it("moves with the text size setting on <html>, at the small and large steps", () => {
    expect(typeScaleCss).toMatch(/:root \{\s*--ui-scale: 1;/);
    expect(typeScaleCss).toMatch(/:root\[data-text="small"\] \{\s*--ui-scale: 0\.9333;/);
    expect(typeScaleCss).toMatch(/:root\[data-text="large"\] \{\s*--ui-scale: 1\.1333;/);
  });

  it("is used for every size between 9px and 17px: no literal, so a larger text size grows every row and nothing is cut", () => {
    const literals: string[] = [];
    for (const r of frame.rules) {
      for (const d of r.decls) {
        const size = d.prop === "font-size" ? /^([\d.]+)px$/.exec(d.value) : null;
        if (size && Number(size[1]) >= 9 && Number(size[1]) <= 17) literals.push(`${r.selector} { ${d.prop}: ${d.value} }`);
      }
    }
    expect(literals).toEqual([]);
  });
});

describe("a touch target is 44 points", () => {
  it("makes the kit's buttons and icon buttons 44 each way, with no press area beyond the face", () => {
    expect(rule(frame, ".pf .k-btn")["min-height"]).toBe("44px");
    expect(rule(frame, ".pf .ui-ib.k-icon")).toMatchObject({ width: "44px", height: "44px" });
    expect(rule(frame, ".pf .k-btn::after, .pf .ui-ib.k-icon::after")).toMatchObject({ inset: "0" });
    // the kit's own are 34px with a taller press area: the override has to be the stronger rule
    expect(controlsCss).toMatch(/\.ui-ib\.k-icon \{[^}]*width: 34px;/);
  });

  it("makes every row, card and pill at least 44 high, and the sheet's buttons 48", () => {
    expect(rule(frame, ".pf-row")["min-height"]).toBe("44px");
    expect(rule(frame, ".pf-card")["min-height"]).toBe("44px");
    expect(rule(frame, ".pf-pill")["min-height"]).toBe("44px");
    expect(rule(frame, ".pf-sheet-buttons .k-btn")["min-height"]).toBe("48px");
    expect(rule(frame, ".pf-bar")["min-height"]).toBe("52px");
  });

  it("gives the sheet's buttons their own line each, so a longer label wraps and is not cut", () => {
    expect(rule(frame, ".pf-sheet-buttons")).toMatchObject({ display: "flex", "flex-direction": "column" });
    expect(rule(frame, ".pf-sheet-buttons .k-btn")).toMatchObject({ width: "100%", "white-space": "normal" });
    // twelve points between them, so the two press areas never meet
    expect(rule(frame, ".pf-sheet-buttons").gap).toBe("12px");
  });
});

describe("the safe areas and the keyboard", () => {
  it("keeps clear of the status bar, the Home indicator and the camera", () => {
    for (const edge of ["top", "bottom", "left", "right"]) expect(frameCss, edge).toContain(`env(safe-area-inset-${edge}`);
    expect(rule(frame, ".pf-bar").padding).toContain("env(safe-area-inset-top");
  });

  it("lifts the box and the pages by the keyboard's height, which the frame sets as --pf-kb", () => {
    expect(rule(frame, ".pf-main")["padding-bottom"]).toBe("var(--pf-kb, 0px)");
    expect(rule(frame, ".pf-sheet").bottom).toBe("var(--pf-kb, 0px)");
    // the Home indicator's strip is not kept once the keyboard covers it
    expect(rule(frame, ".pf")["--pf-safe-b"]).toBe("max(0px, env(safe-area-inset-bottom, 0px) - var(--pf-kb, 0px))");
    expect(rule(frame, ".pf-foot").padding).toContain("var(--pf-safe-b)");
  });

  it("takes the vertical scroll and the pinch itself and hands the page the horizontal drags, so a swipe is not cancelled", () => {
    expect(rule(frame, ".pf, .pf-scroll, .pf-drawer")["touch-action"]).toBe("pan-y pinch-zoom");
    expect(rule(frame, ".pf-sheet-grab")["touch-action"]).toBe("none");
  });
});

describe("the layout", () => {
  it("runs as tall as the screen and scrolls inside, so only the pages move", () => {
    expect(rule(frame, ".pf")).toMatchObject({ overflow: "hidden", height: "100dvh" });
    expect(rule(frame, ".pf-scroll")["overflow-y"]).toBe("auto");
  });

  it("folds a long message at the lines the model counts", () => {
    expect(rule(frame, ".pf-fold")["-webkit-line-clamp"]).toBe(String(FOLD_LINES));
    expect(rule(frame, ".pf-fold")["line-clamp"]).toBe(String(FOLD_LINES));
  });

  it("keeps the Macs list above a Mac's page on an iPad, and names the page once: the Your Mac page's own title is hidden", () => {
    expect(rule(frame, ".pf .machines-layout")).toMatchObject({ display: "flex", "flex-direction": "column" });
    expect(rule(frame, ".pf-more > h1").display).toBe("none");
  });

  it("holds the drawer open beside the page on a tablet at 300 points, and slides it over the page on a phone", () => {
    expect(rule(frame, ".pf-drawer.side")).toMatchObject({ flex: "none", width: "300px" });
    expect(rule(frame, ".pf-drawer.modal")).toMatchObject({ position: "fixed", transform: "translateX(-100%)" });
    expect(rule(frame, '.pf-drawer.modal[data-open="true"]').transform).toBe("translateX(0)");
  });

  it("draws with the kit's variables only: no colour of its own but the scrim's and the shadows' black", () => {
    const hex = frameCss.match(/#[0-9a-fA-F]{3,8}\b/g);
    expect(hex).toBeNull();
    const colours = frame.rules.flatMap((r) => r.decls.filter((d) => /^(color|background|background-color|border|border-color)$/.test(d.prop)).map((d) => d.value));
    expect(colours.filter((v) => /rgba?\(/.test(v))).toEqual(["rgba(17, 17, 16, 0.4)", "rgba(0, 0, 0, 0.55)"]);
  });
});

describe("the moves of docs/motion.md", () => {
  it("makes no move of its own: no keyframes, and no animation named in this sheet", () => {
    expect(frame.keyframes).toEqual([]);
    expect(frameCss).not.toMatch(/\banimation(-name)?:/);
  });

  it("slides the drawer and fades its scrim on the stylesheet's one panel move, which reduced motion ends", () => {
    expect(rule(frame, ".pf-drawer.modal").transition).toBe("transform var(--tr-slide)");
    expect(rule(frame, ".pf-scrim").transition).toBe("opacity var(--tr-slide)");
    expect(motionCss).toMatch(/--tr-slide: var\(--move-switch\) var\(--ease-plain\);/);
    expect(motionCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{[^}]*transition-duration: 0s !important;/);
  });

  it("fills a row and a card while it is pressed, on the hover fade", () => {
    expect(rule(frame, ".pf-row").transition).toBe("background-color var(--tr-hover)");
    expect(rule(frame, ".pf-card").transition).toBe("background-color var(--tr-hover)");
    expect(rule(frame, ".pf-row:active, .pf-row[aria-current=\"page\"]").background).toBe("var(--hov)");
  });

  it("brings the sheet in where it stands: the fade is the desktop's `.mo-fade`, Arrive with no distance, and the sheet has no travel of its own", () => {
    expect(motionCss).toMatch(/\.mo-fade \{\s*--rise-by: 0px;\s*animation: var\(--anim-arrive\);/);
    const sheet = rule(frame, ".pf-sheet");
    expect(sheet.transform).toBeUndefined();
    expect(sheet.transition).toBeUndefined();
  });
});
