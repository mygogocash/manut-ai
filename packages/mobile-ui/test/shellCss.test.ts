// What the frame's stylesheet (src/frame/frame.css, item 330) promises, read as text, since jsdom draws nothing: the type
// scale the kit's controls need from a host, in step with the desktop's; touch targets of 44 points; the safe areas and the
// keyboard; the moves of docs/motion.md and no move of its own. The screenshots (the report) are what show how it looks; this
// is what keeps a later edit from breaking what they showed.
// The gate every stylesheet of this package passes (items 330 and 335d). Today that is src/frame/frame.css; any .css file added
// under src/ later (item 336's shell) is found by walking the folder, not by name, so it is held to the same rules the day it
// lands. Stylesheets are read as text, since jsdom draws nothing: the screenshots (the report) show how it looks, and this is
// what keeps a later edit from breaking what they showed. Each rule of packages/mobile-ui/README.md ("The stylesheet rules")
// is one `it` below, and a failure names the file and the rule it broke. Each check is also run on a small bad stylesheet, so a
// rule that today's sheet passes only because it has nothing to catch is still shown to catch.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import appCss from "../../ui-kit/app.css?raw";
import motionCss from "../../ui-kit/motion.css?raw";
import typeScaleCss from "../../ui-kit/type-scale.css?raw";
import tokensCss from "../../../apps/desktop/src/theme/tokens.css?raw";
import controlsCss from "../../ui-kit/controls.css?raw";
import { parseCss, splitSelectors, type CssRule } from "../../ui-kit/test/cssRules";
import frameCss from "../src/frame/frame.css?raw";
import { FOLD_LINES } from "../src/frame/model";

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const frame = { rules: parseCss(frameCss), keyframes: strip(frameCss).match(/@(?:-webkit-)?keyframes[^{]*/g) ?? [] };

/** The declarations of every rule whose selector is `selector`, merged (a later one wins, as in a stylesheet). */
function rule(sheet: { rules: CssRule[] }, selector: string): Record<string, string> {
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

  it("makes every row and card at least 44 high, and the sheet's buttons and the composer's 48", () => {
    expect(rule(frame, ".pf-row")["min-height"]).toBe("44px");
    expect(rule(frame, ".pf-card")["min-height"]).toBe("44px");
    expect(rule(frame, ".pf-sheet-buttons .k-btn")["min-height"]).toBe("48px");
    // the composer's own controls are 48 (item 335d)
    expect(rule(frame, ".pf-pill")["min-height"]).toBe("48px");
    expect(rule(frame, ".pf .ui-ib.k-icon.pf-round, .pf .ui-ib.k-icon.pf-round:hover")).toMatchObject({ width: "48px", height: "48px" });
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

  it("draws the scrims and the shadows with the kit's tokens: --glass-scrim, in both themes, and --sh", () => {
    expect(rule(frame, ".pf-scrim").background).toBe("var(--glass-scrim)");
    expect(rule(frame, ".pf-drawer.modal[data-open=\"true\"]")["box-shadow"]).toBe("var(--sh)");
    expect(appCss).toMatch(/--glass-scrim:rgba\(17, 17, 16, 0\.4\)/);
    expect(appCss).toMatch(/--glass-scrim:rgba\(0, 0, 0, 0\.55\)/);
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

// ---- the gate: every stylesheet under src/, rule by rule ------------------------------------------------------------------

interface Sheet {
  /** The path from the package, for a failure to name: `src/frame/frame.css`. */
  file: string;
  css: string;
  rules: CssRule[];
}

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Every .css file under src/, found by walking the folder, so a stylesheet added later is held to the rules unasked. */
function sheetsUnder(dir: string): Sheet[] {
  const out: Sheet[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sheetsUnder(path));
    else if (entry.name.endsWith(".css")) {
      const css = strip(readFileSync(path, "utf8"));
      out.push({ file: relative(PACKAGE, path), css, rules: parseCss(css) });
    }
  }
  return out;
}

const sheetOf = (css: string, file = "fixture.css"): Sheet => ({ file, css: strip(css), rules: parseCss(css) });
const sheets = sheetsUnder(join(PACKAGE, "src"));

/** A check reads one stylesheet and returns what it broke, each as `file: rule N, what`. */
type Check = (sheet: Sheet) => string[];
const decls = (r: CssRule, ...props: RegExp[]) => r.decls.filter((d) => props.some((p) => p.test(d.prop)));
const px = (value: string) => {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(value.trim());
  return m ? Number(m[1]) : null;
};

/** The custom properties a stylesheet defines: every `--name:` left of a colon. */
const definedIn = (css: string) => new Set([...strip(css).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));
const KIT_TOKENS = new Set([appCss, motionCss, typeScaleCss, controlsCss].flatMap((css) => [...definedIn(css)]));
/** Set at run time, as an inline style on the frame, by src/frame/hooks.ts: no stylesheet defines it. */
const RUNTIME_TOKENS = new Set(["--pf-kb"]);

const NAMED_COLOURS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan " +
    "darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey " +
    "darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink " +
    "indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen " +
    "lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue " +
    "mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise " +
    "palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray " +
    "slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
  ).split(" "),
);
/** The properties a colour can be written in; a word in `content` or `font-family` is not one. */
const COLOUR_PROPS = /^(color|background(-.*)?|border(-.*)?|outline(-.*)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration(-.*)?|column-rule(-.*)?|--.*)$/;

/** Rule 1: colours come from tokens. */
const noColourLiteral: Check = (sheet) =>
  sheet.rules.flatMap((r) =>
    r.decls.flatMap((d) => {
      const bad: string[] = [];
      if (/#[0-9a-fA-F]{3,8}\b/.test(d.value)) bad.push("a hex colour");
      if (/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i.test(d.value)) bad.push("a colour function");
      if (COLOUR_PROPS.test(d.prop)) {
        const words = d.value.replace(/--[\w-]+/g, "").toLowerCase().match(/[a-z]+/g) ?? [];
        const named = words.filter((w) => NAMED_COLOURS.has(w));
        if (named.length > 0) bad.push(`the named colour ${named.join(", ")}`);
      }
      return bad.map((what) => `${sheet.file}: rule 1 (no colour literal), ${r.selector} { ${d.prop}: ${d.value} } is ${what}`);
    }),
  );

/** Rule 2: every var(--x) is a kit token or one of the sheet's own. */
const onlyKnownTokens =
  (kit: Set<string>): Check =>
  (sheet) => {
    const own = definedIn(sheet.css);
    return sheet.rules.flatMap((r) =>
      r.decls.flatMap((d) =>
        [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)]
          .map((m) => m[1]!)
          .filter((name) => !kit.has(name) && !own.has(name) && !RUNTIME_TOKENS.has(name))
          .map((name) => `${sheet.file}: rule 2 (only tokens that exist), ${r.selector} reads ${name}, which neither @manut/ui-kit nor this sheet defines`),
      ),
    );
  };

const MOTION_VAR = /^--(?:tr|anim|move)-/;
const LITERAL_TIME = /(?<![\w.-])\d*\.?\d+m?s\b/;

/** Rule 3: no keyframes of its own, and a transition or animation is the kit's. */
const kitMotionOnly: Check = (sheet) => {
  const bad: string[] = [];
  for (const m of sheet.css.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/g)) bad.push(`${sheet.file}: rule 3 (the kit's motion), @keyframes ${m[1]} is its own: motion is @manut/ui-kit/motion.css's`);
  for (const r of sheet.rules) {
    for (const d of decls(r, /^(animation|transition)(-.*)?$/)) {
      const shorthand = d.prop === "animation" || d.prop === "transition";
      const vars = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!);
      const off = /^(none|0s)$/.test(d.value.trim());
      const own = vars.filter((v) => !MOTION_VAR.test(v));
      const where = `${sheet.file}: rule 3 (the kit's motion), ${r.selector} { ${d.prop}: ${d.value} }`;
      if (shorthand && !off && vars.length === 0) bad.push(`${where} names no --tr-*, --anim-* or --move-* token`);
      else if (own.length > 0) bad.push(`${where} reads ${own.join(", ")}, which is not the kit's`);
      else if (LITERAL_TIME.test(d.value.replace(/var\([^)]*\)/g, ""))) bad.push(`${where} has a time of its own`);
    }
  }
  return bad;
};

/** Rule 4a: the ask sheet never moves. */
const sheetNeverMoves: Check = (sheet) =>
  sheet.rules
    .filter((r) => r.selector.includes(".pf-sheet"))
    .flatMap((r) => decls(r, /^(transform|translate|transition|animation)(-.*)?$/).map((d) => `${sheet.file}: rule 4 (.pf-sheet never moves), ${r.selector} sets ${d.prop}`));

/** Rule 4b: a sheet that slides, `.pf-modal-sheet`, slides by var(--tr-slide) and nothing else. */
const modalSheetSlidesByTrSlide: Check = (sheet) =>
  sheet.rules
    .filter((r) => r.selector.includes(".pf-modal-sheet"))
    .flatMap((r) =>
      decls(r, /^(transition|animation)(-.*)?$/)
        .filter((d) => !/^none$/.test(d.value) && !/^var\(--tr-slide\)$|^(transform|translate) var\(--tr-slide\)$/.test(d.value))
        .map((d) => `${sheet.file}: rule 4 (.pf-modal-sheet slides only by var(--tr-slide)), ${r.selector} { ${d.prop}: ${d.value} }`),
    );
const modalSheetUsed = sheets.some((s) => s.rules.some((r) => r.selector.includes(".pf-modal-sheet")));

/** The classes that are a button or a link in the markup, so a rule for them is a touch target as much as `button` is. */
const TOUCH_CLASSES = new Set([".k-btn", ".ui-ib", ".pf-row", ".pf-card", ".pf-pill", ".pf-round", ".mh-tile", ".mh-open", ".mh-more", ".mh-item", ".mh-choice", ".mh-search", ".pf-act", ".pf-act-sr", ".pf-new", ".pf-join-btn"]);
const COMPOSER_CLASSES = [".pf-pill", ".pf-round", ".pf-send", ".pf-box"];
const TOUCH_TOKEN = /^var\(--touch(?:-[\w-]+)?\)$/;

/** The last compound of a selector, split on whitespace and combinators outside brackets and parentheses. */
function subject(selector: string): string {
  let depth = 0;
  let cut = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (depth === 0 && /[\s>+~]/.test(c!)) cut = i + 1;
  }
  return selector.slice(cut);
}
const classesOf = (compound: string) => new Set(compound.match(/\.[\w-]+/g) ?? []);
/** What kind of element a compound is, so an `a` rule never stands in for a `button` one. */
const kindOf = (compound: string) => `${/^[a-z]+/.exec(compound)?.[0] ?? ""}${/\[role=/.test(compound) ? "[role]" : ""}`;
const isTouchSubject = (compound: string) =>
  !compound.includes("::") && (/^(?:button|a|input|select|textarea)(?![\w-])/.test(compound) || /\[role=["']?button["']?\]/.test(compound) || [...classesOf(compound)].some((c) => TOUCH_CLASSES.has(c)));
const heightOf = (r: CssRule) => decls(r, /^(height|min-height)$/).map((d) => (TOUCH_TOKEN.test(d.value) ? 44 : px(d.value)));

/** Rule 5: touch targets are 44 points, the ask sheet's and the composer's 48. A rule for a target that sets no height of its own
 *  is covered by another rule for the same target (the same classes or fewer) that does. */
const touchTargets: Check = (sheet) => {
  const touch = sheet.rules.flatMap((r) => splitSelectors(r.selector).map((sel) => ({ r, sel, who: subject(sel) })).filter((t) => isTouchSubject(t.who)));
  return touch.flatMap(({ r, sel, who }) => {
    const need = sel.includes(".pf-sheet") || COMPOSER_CLASSES.some((c) => sel.includes(c)) ? 48 : 44;
    const own = heightOf(r);
    if (own.length > 0) return own.every((h) => h !== null && h >= need) ? [] : [`${sheet.file}: rule 5 (touch targets), ${sel} sets a height under ${need}px`];
    const mine = classesOf(who);
    const covered = touch.some((o) => kindOf(o.who) === kindOf(who) && [...classesOf(o.who)].every((c) => mine.has(c)) && heightOf(o.r).some((h) => h !== null && h >= need));
    return covered ? [] : [`${sheet.file}: rule 5 (touch targets), ${sel} sets no height or min-height of at least ${need}px`];
  });
};

/** Rule 6: the four safe areas are each used, across the package's sheets (a leaf stylesheet is not where the frame meets an edge). */
const EDGES = ["top", "right", "bottom", "left"] as const;
const safeAreas = (all: Sheet[]): string[] =>
  EDGES.filter((edge) => !all.some((s) => s.css.includes(`env(safe-area-inset-${edge}`))).map((edge) => `rule 6 (safe areas), no stylesheet uses env(safe-area-inset-${edge}) where the frame meets that edge`);

/** Rule 7: what is pinned to the bottom edge alone reads --pf-kb. A box that also sets `top` or `inset` spans the page and holds no
 *  input (the drawer, the scrims). */
const readsKeyboard: Check = (sheet) =>
  sheet.rules
    .filter((r) => r.decls.some((d) => d.prop === "position" && /^(fixed|absolute|sticky)$/.test(d.value)))
    .filter((r) => !r.decls.some((d) => d.prop === "top" || d.prop === "inset"))
    .flatMap((r) => decls(r, /^(bottom|inset-block-end)$/).filter((d) => d.value !== "auto" && !d.value.includes("--pf-kb")).map((d) => `${sheet.file}: rule 7 (the keyboard), ${r.selector} { ${d.prop}: ${d.value} } sits on the bottom edge and does not read --pf-kb`));

/** Rule 8: the type scale, and Thai's tall marks. */
const typeRules: Check = (sheet) =>
  sheet.rules.flatMap((r) => [
    ...decls(r, /^font-size$/).flatMap((d) => {
      const size = px(d.value);
      return size !== null && size >= 9 && size <= 17 ? [`${sheet.file}: rule 8 (type), ${r.selector} { font-size: ${d.value} } is a literal: use var(--fs-*)`] : [];
    }),
    ...decls(r, /^line-height$/).flatMap((d) => {
      const v = d.value.trim();
      const n = /^\d*\.?\d+$/.test(v) ? Number(v) : /^(\d*\.?\d+)em$/.test(v) ? Number(v.slice(0, -2)) : /^(\d*\.?\d+)%$/.test(v) ? Number(v.slice(0, -1)) / 100 : v === "inherit" ? Infinity : 0;
      return n >= 1.45 ? [] : [`${sheet.file}: rule 8 (type), ${r.selector} { line-height: ${v} } is under 1.45: Thai's vowels and tone marks are cut`];
    }),
  ]);

const REDUCED_TRANSPARENCY = /prefers-reduced-transparency:\s*reduce/;
const REDUCED_MOTION = /prefers-reduced-motion:\s*reduce/;
const OPAQUE = (value: string) => !/--glass|rgba?\(|transparent/.test(value);
const KIT_STOPS_MOTION = (css: string) => {
  const block = /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{([^}]*)\}/.exec(css)?.[1] ?? "";
  return /transition-duration: 0s !important/.test(block) && /animation-duration: 0\.01ms !important/.test(block);
};

/** Rule 9: a glass rule (a backdrop-filter, or the --glass-bg and --glass-border surface tokens; --glass-scrim is a dimming veil, which
 *  has to stay see-through) has an opaque twin under reduced transparency; motion ends under reduced motion. */
const fallbacks =
  (kitStopsMotion: boolean): Check =>
  (sheet) => {
    const out: string[] = [];
    const reducedT = sheet.rules.filter((r) => r.at.some((a) => REDUCED_TRANSPARENCY.test(a)));
    for (const r of sheet.rules.filter((r) => !r.at.some((a) => REDUCED_TRANSPARENCY.test(a)))) {
      const glass = r.decls.some((d) => /^(-webkit-)?backdrop-filter$/.test(d.prop) || /--glass-(?:bg|border)\b/.test(d.value));
      if (!glass) continue;
      const twin = reducedT.filter((t) => t.selector === r.selector);
      const ground = twin.some((t) => decls(t, /^background(-color)?$/).some((d) => OPAQUE(d.value)));
      if (!ground) out.push(`${sheet.file}: rule 9 (fallbacks), ${r.selector} uses glass and has no @media (prefers-reduced-transparency: reduce) rule giving it an opaque background`);
      const blurs = r.decls.some((d) => d.prop.endsWith("backdrop-filter"));
      if (blurs && !twin.some((t) => decls(t, /backdrop-filter$/).some((d) => d.value === "none"))) out.push(`${sheet.file}: rule 9 (fallbacks), ${r.selector} blurs and its reduced-transparency rule does not set backdrop-filter: none`);
    }
    if (!kitStopsMotion) {
      const stopped = sheet.rules.filter((r) => r.at.some((a) => REDUCED_MOTION.test(a)));
      for (const r of sheet.rules.filter((r) => !r.at.some((a) => REDUCED_MOTION.test(a)))) {
        for (const d of decls(r, /^(animation|transition)$/).filter((d) => d.value !== "none")) {
          const off = stopped.some((t) => t.selector === r.selector && decls(t, new RegExp(`^${d.prop}(-duration)?$`)).some((o) => /^(none|0s)$/.test(o.value.replace(/\s*!important/, ""))));
          if (!off) out.push(`${sheet.file}: rule 9 (fallbacks), ${r.selector} { ${d.prop} } is not turned off under @media (prefers-reduced-motion: reduce)`);
        }
      }
    }
    return out;
  };

const KIT_STOPS = KIT_STOPS_MOTION(motionCss);

describe("every stylesheet under src/, as item 336's will be", () => {
  const all = (check: Check) => sheets.flatMap(check);

  it("finds frame.css by walking the folder, and reads it whole", () => {
    expect(sheets.map((s) => s.file)).toContain(join("src", "frame", "frame.css"));
    for (const s of sheets) expect(s.rules.length, s.file).toBeGreaterThan(0);
  });

  it("rule 1: no hex, rgb(), rgba(), hsl() or named colour but transparent and currentColor: colours come from tokens", () => {
    expect(all(noColourLiteral)).toEqual([]);
    const bad = sheetOf(".a { color: #fff; background: rgba(0, 0, 0, .5); border-color: tomato; outline: 1px solid hsl(0 0% 0%); box-shadow: 0 0 1px black }");
    expect(noColourLiteral(bad)).toHaveLength(5);
    expect(noColourLiteral(sheetOf(".a { color: currentColor; background: transparent; border: 1px solid var(--line); content: \"red\"; font-family: Tan }"))).toEqual([]);
  });

  it("rule 2: every var(--x) is defined in @manut/ui-kit (app.css, motion.css, type-scale.css, controls.css) or in the same stylesheet", () => {
    expect(KIT_TOKENS.has("--fs-14") && KIT_TOKENS.has("--tr-slide") && KIT_TOKENS.has("--glass-scrim") && KIT_TOKENS.has("--line")).toBe(true);
    expect(all(onlyKnownTokens(KIT_TOKENS))).toEqual([]);
    expect(onlyKnownTokens(KIT_TOKENS)(sheetOf(".a { color: var(--nope); margin: var(--mine); --mine: 1px }"))).toHaveLength(1);
    // a renamed kit token fails here: the same sheet against a kit that no longer has --hov
    const renamed = new Set(KIT_TOKENS);
    renamed.delete("--hov");
    expect(all(onlyKnownTokens(renamed)).some((m) => m.includes("--hov"))).toBe(true);
    expect(readFileSync(join(PACKAGE, "src/frame/hooks.ts"), "utf8")).toContain("--pf-kb");
  });

  it("rule 3: no @keyframes of its own, and every animation and transition is the kit's --tr-*, --anim-* or --move-*", () => {
    expect(all(kitMotionOnly)).toEqual([]);
    expect(kitMotionOnly(sheetOf("@keyframes spin2 { to { opacity: 1 } } .a { transition: opacity .2s; animation: var(--mine) } .b { transition: opacity var(--tr-hover); animation: none }"))).toHaveLength(3);
  });

  it("rule 4: .pf-sheet (the ask sheet) never moves: no transform, transition, animation or translate on a rule that names it", () => {
    expect(all(sheetNeverMoves)).toEqual([]);
    expect(sheetNeverMoves(sheetOf(".pf-sheet { transform: none } .pf-sheet-buttons .k-btn { transition: x var(--tr-hover) } .pf-sheet.open { translate: 0 }"))).toHaveLength(3);
  });

  it(`rule 4: a sheet that slides is .pf-modal-sheet, and only by var(--tr-slide) (${modalSheetUsed ? "a rule uses it" : "no rule uses it yet, so this holds nothing today and holds the rule once one does"})`, () => {
    expect(all(modalSheetSlidesByTrSlide)).toEqual([]);
    expect(modalSheetSlidesByTrSlide(sheetOf(".pf-modal-sheet { transition: transform var(--tr-hover) } .pf-modal-sheet.in { transition: transform var(--tr-slide) }"))).toHaveLength(1);
  });

  it("rule 5: a button, link, input or [role=button] is at least 44px high, the ask sheet's buttons and the composer's at least 48px", () => {
    expect(all(touchTargets)).toEqual([]);
    const bad = sheetOf(".pf button { min-height: 40px } .pf .tap { color: red } .pf-sheet .k-btn { min-height: 44px } .pf-pill { min-height: 44px } a { height: 44px } [role=\"button\"] { padding: 0 }");
    expect(touchTargets(bad)).toHaveLength(4);
  });

  it("rule 6: env(safe-area-inset-top, right, bottom and left) are each used where the frame meets that edge", () => {
    expect(safeAreas(sheets)).toEqual([]);
    expect(safeAreas([sheetOf(".a { padding-top: env(safe-area-inset-top, 0px) }")])).toHaveLength(3);
  });

  it("rule 7: what sits on the bottom edge reads --pf-kb", () => {
    expect(all(readsKeyboard)).toEqual([]);
    expect(readsKeyboard(sheetOf(".a { position: fixed; bottom: 0 } .b { position: fixed; bottom: var(--pf-kb, 0px) } .c { position: fixed; top: 0; bottom: 0 }"))).toHaveLength(1);
  });

  it("rule 8: no literal font size from 9px to 17px, and every line-height is at least 1.45", () => {
    expect(all(typeRules)).toEqual([]);
    expect(typeRules(sheetOf(".a { font-size: 14px; line-height: 1.3 } .b { font-size: 20px; line-height: 1.5 } .c { line-height: 1 } .d { font-size: var(--fs-14) }"))).toHaveLength(3);
  });

  it("rule 9: glass has an opaque twin under prefers-reduced-transparency, and motion ends under prefers-reduced-motion", () => {
    expect(KIT_STOPS).toBe(true);
    expect(all(fallbacks(KIT_STOPS))).toEqual([]);
    const glass = ".bar { background: var(--glass-bg); backdrop-filter: blur(20px) }";
    expect(fallbacks(true)(sheetOf(glass))).toHaveLength(2);
    expect(fallbacks(true)(sheetOf(`${glass} @media (prefers-reduced-transparency: reduce) { .bar { background: var(--aui-overlay); backdrop-filter: none } }`))).toEqual([]);
    expect(fallbacks(true)(sheetOf(`${glass} @media (prefers-reduced-transparency: reduce) { .bar { background: var(--glass-bg); backdrop-filter: none } }`))).toHaveLength(1);
    // with no kit block to lean on, a sheet's own transition has to be switched off by its own
    const moves = ".a { transition: opacity var(--tr-hover) }";
    expect(fallbacks(false)(sheetOf(moves))).toHaveLength(1);
    expect(fallbacks(false)(sheetOf(`${moves} @media (prefers-reduced-motion: reduce) { .a { transition: none } }`))).toEqual([]);
  });
});
