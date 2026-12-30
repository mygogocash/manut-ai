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
import { parseCss, splitSelectors, type CssDecl, type CssRule } from "../../ui-kit/test/cssRules";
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

  it("moves with the text size setting on <html>, at the small, large and largest steps", () => {
    expect(typeScaleCss).toMatch(/:root \{\s*--ui-scale: 1;/);
    expect(typeScaleCss).toMatch(/:root\[data-text="small"\] \{\s*--ui-scale: 0\.9333;/);
    expect(typeScaleCss).toMatch(/:root\[data-text="large"\] \{\s*--ui-scale: 1\.1333;/);
    expect(typeScaleCss).toMatch(/:root\[data-text="largest"\] \{\s*--ui-scale: 1\.25;/);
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
    for (const edge of ["top", "bottom", "left", "right"]) expect(usesInset(frameCss, edge), edge).toBe(true);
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

/** Rule 0: rules are flat. The shared parser reads a nested rule's outer block only, so a `& .pf-sheet { transform: ... }` inside
 *  `.shell { }` would slip past every other rule; nesting is refused rather than half read. */
const noNesting: Check = (sheet) => {
  const bad: string[] = [];
  const open: { head: string; style: boolean }[] = [];
  let start = 0;
  for (let i = 0; i < sheet.css.length; i++) {
    const c = sheet.css[i];
    if (c === ";") start = i + 1;
    else if (c === "}") {
      open.pop();
      start = i + 1;
    } else if (c === "{") {
      const head = sheet.css.slice(start, i).replace(/\s+/g, " ").trim();
      if (open.some((o) => o.style)) bad.push(`${sheet.file}: rule 0 (flat rules), ${head} is nested inside ${open.filter((o) => o.style).at(-1)!.head}: write it as its own rule`);
      open.push({ head, style: !head.startsWith("@") });
      start = i + 1;
    }
  }
  return bad;
};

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
/** `none` or a zero time: the one literal a sheet may write, since it stops a move (rule 9) and is no duration of its own. */
const STOPS_MOVE = /^(?:none|0(?:\.0+)?m?s)(?:\s*!important)?$/;

/** Rule 3: no keyframes of its own, and a transition or animation is the kit's. */
const kitMotionOnly: Check = (sheet) => {
  const bad: string[] = [];
  const mine = definedIn(sheet.css);
  // A sheet that defines its own --tr-*, --anim-* or --move-* would pass for the kit's with a time of its own behind the name.
  for (const name of mine) if (MOTION_VAR.test(name)) bad.push(`${sheet.file}: rule 3 (the kit's motion), defines ${name}: a motion token is @manut/ui-kit/motion.css's alone`);
  for (const m of sheet.css.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/g)) bad.push(`${sheet.file}: rule 3 (the kit's motion), @keyframes ${m[1]} is its own: motion is @manut/ui-kit/motion.css's`);
  for (const r of sheet.rules) {
    for (const d of decls(r, /^(animation|transition)(-.*)?$/)) {
      const shorthand = d.prop === "animation" || d.prop === "transition";
      const vars = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!);
      const off = STOPS_MOVE.test(d.value.trim());
      const own = vars.filter((v) => !MOTION_VAR.test(v) || !KIT_TOKENS.has(v) || mine.has(v));
      const where = `${sheet.file}: rule 3 (the kit's motion), ${r.selector} { ${d.prop}: ${d.value} }`;
      if (shorthand && !off && vars.length === 0) bad.push(`${where} names no --tr-*, --anim-* or --move-* token`);
      else if (own.length > 0) bad.push(`${where} reads ${own.join(", ")}, which is not the kit's`);
      else if (!off && LITERAL_TIME.test(d.value.replace(/var\([^)]*\)/g, ""))) bad.push(`${where} has a time of its own`);
    }
  }
  return bad;
};

/** Rule 4a: the ask sheet never moves. */
const sheetNeverMoves: Check = (sheet) =>
  sheet.rules
    .filter((r) => r.selector.includes(".pf-sheet"))
    .flatMap((r) => decls(r, /^(transform|translate|transition|animation)(-.*)?$/).map((d) => `${sheet.file}: rule 4 (.pf-sheet never moves), ${r.selector} sets ${d.prop}`));

/** Rule 4b: sheets that slide and follow the finger (`.pf-modal-sheet` for Settings, `.pf-drag-sheet` for Share and
 *  Remove chat) only transition `transform` or `translate` with `var(--tr-slide)` (open/close <= 250 ms), `var(--tr-glide)`
 *  (spring back on release), or `none` (direct 1:1 drag, reduced motion, or clearing an arrival fade). Bare tokens without
 *  a property name are refused so opacity or layout properties are never animated unintentionally. */
const SLIDING_SHEET_SEL = /\.pf-(?:modal|drag)-sheet\b/;
const slidingSheetMovesCleanly: Check = (sheet) =>
  sheet.rules
    .filter((r) => SLIDING_SHEET_SEL.test(r.selector))
    .flatMap((r) =>
      decls(r, /^(transition|animation)(-.*)?$/)
        .filter((d) => !/^none$/.test(d.value) && !/^(transform|translate) var\(--tr-(?:slide|glide)\)$/.test(d.value))
        .map((d) => `${sheet.file}: rule 4 (sliding sheets move only by var(--tr-slide), var(--tr-glide), or none), ${r.selector} { ${d.prop}: ${d.value} }`),
    );
const modalSheetUsed = sheets.some((s) => s.rules.some((r) => SLIDING_SHEET_SEL.test(r.selector)));

/** The classes that are a button or a link in the markup, so a rule for them is a touch target as much as `button` is. */
const TOUCH_CLASSES = new Set([".k-btn", ".ui-ib", ".pf-row", ".pf-card", ".pf-pill", ".pf-round", ".ps-tab", ".ps-practice-exit", ".pc-composer", ".pc-input", ".pc-send", ".pc-again", ".pc-plus", ".pc-attach-btn", ".pc-field", ".pc-chip-x", ".mh-tile", ".mh-open", ".mh-more", ".mh-item", ".mh-choice", ".mh-search", ".pf-act", ".pf-act-sr", ".pf-new", ".pf-join-btn", ".pf-feed-open", ".hs-news-way", ".hs-see-all", ".hs-needs-row", ".hs-team-row", ".dk-live-line", ".dk-done-btn", ".dk-stop-btn", ".dk-close-btn", ".dk-back-btn", ".dk-step-btn"]);
const COMPOSER_CLASSES = [".pf-pill", ".pf-round", ".pf-send", ".pf-box", ".pc-composer", ".pc-input", ".pc-send", ".pc-plus"];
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
const KIT_CSS = [appCss, motionCss, typeScaleCss, controlsCss].join("\n");
/** What a touch token is worth in px, read from the sheet's own definition or else the kit's, so a name alone credits nothing. */
const tokenPx = (sheet: Sheet, value: string): number | null => {
  const name = /^var\((--[\w-]+)\)$/.exec(value.trim())?.[1];
  if (!name || !TOUCH_TOKEN.test(value.trim())) return null;
  for (const css of [sheet.css, KIT_CSS]) {
    const defined = new RegExp(`${name}\\s*:\\s*([^;}]+)`).exec(css)?.[1];
    if (defined !== undefined) return px(defined);
  }
  return null;
};
/** The height a rule gives a control, as the used height CSS 2.2 computes: `height`, raised to `min-height`, capped by `max-height`, and a
 *  minimum beats a smaller maximum. Empty when the rule sets neither height nor min-height (a lone max-height gives no size); `null`
 *  when a value is not one the check can read, so it credits nothing. */
const heightOf = (sheet: Sheet, r: CssRule): Array<number | null> => {
  // The control's own text size, so an `em` height is worth what it is drawn at and no more (CodeRabbit, 6 Dec 2026, on #511): a
  // `--fs-11` button's 3.7em is 40.7px, not 44.4. The kit's steps are read at the medium text size; a size the check cannot read
  // leaves every `em` height of the rule unreadable, and an unreadable height credits nothing.
  const fontPx = (() => {
    const v = decls(r, /^font-size$/).at(-1)?.value.replace(/\s*!important/, "").trim();
    if (v === undefined) return null;
    const step = /^var\(--fs-(\d+(?:-\d)?)\)$/.exec(v)?.[1];
    return step ? Number(step.replace("-", ".")) : px(v);
  })();
  const read = (prop: string) => {
    const d = decls(r, new RegExp(`^${prop}$`)).at(-1);
    if (!d) return undefined;
    const v = d.value.replace(/\s*!important/, "").trim();
    if (TOUCH_TOKEN.test(v)) return tokenPx(sheet, v);
    const em = /^(\d+(?:\.\d+)?)em$/.exec(v);
    if (em) return fontPx === null ? null : Number(em[1]) * fontPx;
    return px(v);
  };
  const [h, min, max] = [read("height"), read("min-height"), read("max-height")];
  if (h === undefined && min === undefined) return [];
  if (h === null || min === null) return [null];
  // A cap the check cannot read still never goes below the minimum, which beats it: the minimum is all that is credited then.
  if (max === null) return min === undefined ? [null] : [min];
  const raised = Math.max(h ?? 0, min ?? 0);
  return [max === undefined ? raised : Math.min(raised, Math.max(max, min ?? 0))];
};
/** What a selector's last compound is conditioned on besides its classes: pseudo-classes and attributes. */
const statesOf = (compound: string) => new Set(compound.match(/:{1,2}[\w-]+(?:\([^)]*\))?|\[[^\]]*\]/g) ?? []);
const contextOf = (selector: string) => selector.slice(0, selector.length - subject(selector).length).trim();
const subsetOf = <T,>(a: Iterable<T>, b: Set<T>) => [...a].every((x) => b.has(x));

/** Rule 5: touch targets are 44 points, the ask sheet's and the composer's 48. A rule for a target that sets no height of its own
 *  is covered by another rule for the same target (the same classes or fewer) that does. */
const touchTargets: Check = (sheet) => {
  const touch = sheet.rules.flatMap((r) => splitSelectors(r.selector).map((sel) => ({ r, sel, who: subject(sel) })).filter((t) => isTouchSubject(t.who)));
  // A donor covers a target only when it applies wherever the target does: the same kind, no class or state the target lacks, the
  // same ancestors (or none), and no at-rule condition the target is outside of. `.footer button` is not helped by `.toolbar button`.
  const covers = (o: (typeof touch)[number], t: (typeof touch)[number]) =>
    kindOf(o.who) === kindOf(t.who) &&
    subsetOf(classesOf(o.who), classesOf(t.who)) &&
    subsetOf(statesOf(o.who), statesOf(t.who)) &&
    (contextOf(o.sel) === "" || contextOf(o.sel) === contextOf(t.sel)) &&
    subsetOf(o.r.at, new Set(t.r.at));
  return touch.flatMap((t) => {
    const { r, sel } = t;
    const need = sel.includes(".pf-sheet") || COMPOSER_CLASSES.some((c) => sel.includes(c)) ? 48 : 44;
    const own = heightOf(sheet, r);
    if (own.length > 0) return own.every((h) => h !== null && h >= need) ? [] : [`${sheet.file}: rule 5 (touch targets), ${sel} sets a height under ${need}px`];
    // The donor's height and this rule's own declarations apply together when the target is pressed or focused, so they are read as one
    // rule: a `:active { max-height: 20px }` caps the base's 44px, and a sufficient min-height still beats a smaller maximum
    // (CodeRabbit, 6 Dec 2026, on #501).
    const covered = touch.some((o) => {
      if (!covers(o, t) || !heightOf(sheet, o.r).some((h) => h !== null && h >= need)) return false;
      const together = heightOf(sheet, { ...o.r, decls: [...o.r.decls, ...r.decls] });
      return together.length > 0 && together.every((h) => h !== null && h >= need);
    });
    return covered ? [] : [`${sheet.file}: rule 5 (touch targets), ${sel} sets no height or min-height of at least ${need}px`];
  });
};

/** Rule 6: the four safe areas are each used, across the package's sheets (a leaf stylesheet is not where the frame meets an edge). */
const EDGES = ["top", "right", "bottom", "left"] as const;
/** Whether a stylesheet reads one safe-area inset: the whole first argument of `env()` is the name, so `safe-area-inset-right-extra`
 *  (which CSS does not know, and so falls back to its 0px) is not the right edge (CodeRabbit, 6 Dec 2026, on #501). */
const usesInset = (css: string, edge: string) => new RegExp(`env\\(\\s*safe-area-inset-${edge}\\s*[,)]`).test(css);
const safeAreas = (all: Sheet[]): string[] =>
  EDGES.filter((edge) => !all.some((s) => usesInset(s.css, edge))).map((edge) => `rule 6 (safe areas), no stylesheet uses env(safe-area-inset-${edge}) where the frame meets that edge`);

/** The values of a shorthand, split on whitespace outside parentheses, so `calc(8px + var(--pf-kb))` stays one value. */
const splitValues = (value: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= value.length; i++) {
    const c = value[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if ((i === value.length || (depth === 0 && /\s/.test(c!)))) {
      if (i > start) out.push(value.slice(start, i));
      start = i + 1;
    }
  }
  return out;
};

/** The top and bottom an `inset` shorthand sets: one value is all four edges, two are block then inline, three and four have the bottom third. */
const insetEnds = (value: string) => {
  const v = splitValues(value);
  return { top: v[0]!, bottom: v[2] ?? v[0]! };
};

/** Rule 7: what is pinned to the bottom edge alone reads --pf-kb. A box that also sets a top, or an `inset` that spans the page, holds
 *  no input (the drawer, the scrims). The declarations of one selector are read together, wherever they are in the sheet, since
 *  `position` and `bottom` are often written apart. They are read together only where their conditions apply together: a `top` that
 *  only a wide-screen media query sets does not exempt the box at phone width, where the keyboard is (CodeRabbit, 6 Dec 2026, on
 *  #501). Each rule's conditions are checked with the rules for the same selector whose conditions it is also under. */
const readsKeyboard: Check = (sheet) => {
  const groups = new Map<string, CssDecl[]>();
  for (const r of sheet.rules) {
    const together = sheet.rules.filter((o) => o.selector === r.selector && o.at.every((a) => r.at.includes(a)));
    groups.set(`${r.at.join(" ")}\u0000${r.selector}`, together.flatMap((o) => o.decls));
  }
  const found = [...groups].flatMap(([key, all]) => {
    const selector = key.slice(key.indexOf("\u0000") + 1);
    if (!all.some((d) => d.prop === "position" && /^(fixed|absolute|sticky)$/.test(d.value))) return [];
    let top: string | undefined;
    let bottom: { prop: string; value: string } | undefined;
    for (const d of all) {
      if (d.prop === "top" || d.prop === "inset-block-start") top = d.value;
      else if (d.prop === "bottom" || d.prop === "inset-block-end") bottom = { prop: d.prop, value: d.value };
      else if (d.prop === "inset") {
        const ends = insetEnds(d.value);
        top = ends.top;
        bottom = { prop: d.prop, value: ends.bottom };
      }
    }
    if (top !== undefined && top !== "auto") return [];
    if (!bottom || bottom.value === "auto" || bottom.value.includes("--pf-kb")) return [];
    return [`${sheet.file}: rule 7 (the keyboard), ${selector} { ${bottom.prop}: ${bottom.value} } sits on the bottom edge and does not read --pf-kb`];
  });
  return [...new Set(found)];
};

/** Rule 8: the type scale, and Thai's tall marks. */
const typeRules: Check = (sheet) =>
  sheet.rules.flatMap((r) => [
    ...decls(r, /^font-size$/).flatMap((d) => {
      const size = px(d.value);
      return size !== null && size >= 9 && size <= 17 ? [`${sheet.file}: rule 8 (type), ${r.selector} { font-size: ${d.value} } is a literal: use var(--fs-*)`] : [];
    }),
    // The shorthand sets a size and a line height in one value that the two checks below never see: the longhands are required.
    ...decls(r, /^font$/).flatMap((d) => (/^(?:inherit|initial|unset|revert)$/.test(d.value.trim()) ? [] : [`${sheet.file}: rule 8 (type), ${r.selector} { font: ${d.value} } hides its size and line height: write font-size and line-height`])),
    ...decls(r, /^line-height$/).flatMap((d) => {
      const v = d.value.trim();
      const n = /^\d*\.?\d+$/.test(v) ? Number(v) : /^(\d*\.?\d+)em$/.test(v) ? Number(v.slice(0, -2)) : /^(\d*\.?\d+)%$/.test(v) ? Number(v.slice(0, -1)) / 100 : v === "inherit" ? Infinity : 0;
      return n >= 1.45 ? [] : [`${sheet.file}: rule 8 (type), ${r.selector} { line-height: ${v} } is under 1.45: Thai's vowels and tone marks are cut`];
    }),
  ]);

const REDUCED_TRANSPARENCY = /prefers-reduced-transparency:\s*reduce/;
const REDUCED_MOTION = /prefers-reduced-motion:\s*reduce/;
/** An opaque ground is a surface token that is not a glass one; `none`, `transparent` and a colour function are not known to be. */
const OPAQUE = (value: string) => /^var\(--(?!glass)[\w-]+\)$/.test(value.trim());
const KIT_STOPS_MOTION = (css: string) => {
  const block = /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{([^}]*)\}/.exec(css)?.[1] ?? "";
  // A repeating animation under a shorter duration still repeats, so the count is held to one as well.
  return /transition-duration: 0s !important/.test(block) && /animation-duration: 0\.01ms !important/.test(block) && /animation-iteration-count: 1 !important/.test(block);
};

/** The conditions a rule is under besides reduced transparency itself: its other at-rules, and the other parts of a combined query. */
const conditionsOf = (r: CssRule) =>
  r.at.flatMap((a) =>
    REDUCED_TRANSPARENCY.test(a)
      ? a.replace(/^@media\s*/, "").replace(/\(prefers-reduced-transparency:\s*reduce\)/, "").split(/\s+and\s+/).map((c) => c.trim()).filter(Boolean)
      : [a],
  );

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
      // A twin helps only where the glass rule applies: a fallback behind a condition the glass rule is not behind leaves it uncovered.
      const base = r.at.join(" ");
      const twin = reducedT.filter((t) => t.selector === r.selector && conditionsOf(t).every((c) => base.includes(c)));
      // With reduced transparency on, the glass rule, the twin and any other plain rule of the selector match together, and the cascade
      // picks: an important declaration, else the last (selectors are equal). A twin written before the glass rule, or a later
      // `background: transparent` in it, loses, so what counts is the winner, not that an opaque value exists (CodeRabbit, 6 Dec
      // 2026, on #501). `background` and `background-color` are one property here: the shorthand resets the longhand.
      const applying = sheet.rules.filter((o) => o.selector === r.selector && (twin.includes(o) || (!reducedT.includes(o) && o.at.every((a) => r.at.includes(a)))));
      const winner = (props: RegExp) => {
        const all = applying.flatMap((o) => decls(o, props));
        const important = all.filter((d) => /!important/.test(d.value));
        return (important.length > 0 ? important : all).at(-1)?.value.replace(/\s*!important/, "").trim();
      };
      const ground = twin.length > 0 && OPAQUE(winner(/^background(-color)?$/) ?? "");
      if (!ground) out.push(`${sheet.file}: rule 9 (fallbacks), ${r.selector} uses glass and has no @media (prefers-reduced-transparency: reduce) rule giving it an opaque background`);
      for (const prop of new Set(r.decls.filter((d) => d.prop.endsWith("backdrop-filter")).map((d) => d.prop))) {
        if (twin.length === 0 || winner(new RegExp(`^${prop}$`)) !== "none") out.push(`${sheet.file}: rule 9 (fallbacks), ${r.selector} blurs and its reduced-transparency rule does not set ${prop}: none`);
      }
    }
    // An important move on a class beats the kit's important universal reset (more specific, same importance), so even with the kit's
    // block a sheet may not force one: only an important stop is allowed.
    for (const r of sheet.rules.filter((r) => !r.at.some((a) => REDUCED_MOTION.test(a)))) {
      for (const d of decls(r, /^(animation|transition)(-.*)?$/).filter((d) => /!important/.test(d.value) && !STOPS_MOVE.test(d.value.trim()))) {
        out.push(`${sheet.file}: rule 9 (fallbacks), ${r.selector} { ${d.prop} } is !important, which beats the kit's reduced-motion reset`);
      }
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
  // Two sheets moved here whole from apps/web (item rfd2) and break one rule each, as they did there: the terminal's screen is
  // near-black in light and dark alike, with no token for it (rule 1), and the command box's fade is a sticky edge of a
  // scrolling box, not a fixed one the keyboard can cover (rule 7). Each is named with its rule, so any other break in them,
  // and any break in a new sheet, still fails. docs/decisions/rfd2-phone-off-web.md has the reason and the way back.
  const MOVED = ["src/mac/machines.css: rule 1 ", "src/asks/command.css: rule 7 "];
  const all = (check: Check) => sheets.flatMap(check).filter((found) => !MOVED.some((prefix) => found.startsWith(prefix)));

  it("finds frame.css by walking the folder, and reads it whole", () => {
    expect(sheets.map((s) => s.file)).toContain(join("src", "frame", "frame.css"));
    for (const s of sheets) expect(s.rules.length, s.file).toBeGreaterThan(0);
  });

  it("rule 0: no rule is nested in another, since the reader would not see what is inside it", () => {
    expect(all(noNesting)).toEqual([]);
    expect(noNesting(sheetOf(".shell { color: var(--fg); & .pf-sheet { transform: translateX(20px) } }"))).toHaveLength(1);
    expect(noNesting(sheetOf(".shell { .a { color: var(--fg) } } .b { @media (min-width: 1px) { color: var(--fg) } }"))).toHaveLength(2);
    // the flat form, an at-rule round a rule, and keyframes stops are not nesting
    expect(noNesting(sheetOf(".shell .pf-sheet { color: var(--fg) } @media (min-width: 1px) { .a { color: var(--fg) } } @keyframes k { to { opacity: 1 } }"))).toEqual([]);
    // and the flat rule is the one rule 4 reads
    expect(sheetNeverMoves(sheetOf(".shell .pf-sheet { transform: translateX(20px) }"))).toHaveLength(1);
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
    // a local token with a kit's name is the sheet's own time behind it, whether it is defined here or read from nowhere
    expect(kitMotionOnly(sheetOf(".a { --tr-tab: 600ms ease; transition: opacity var(--tr-tab) }"))).toHaveLength(2);
    expect(kitMotionOnly(sheetOf(".a { --tr-private: .2s; transition: opacity var(--tr-private) }"))).not.toEqual([]);
    expect(kitMotionOnly(sheetOf(".a { transition: opacity var(--tr-hover) }"))).toEqual([]);
    // zero stops a move and is allowed; a time of its own is not
    expect(kitMotionOnly(sheetOf("@media (prefers-reduced-motion: reduce) { .a { transition-duration: 0s } .b { animation-duration: 0ms !important } }"))).toEqual([]);
    expect(kitMotionOnly(sheetOf("@media (prefers-reduced-motion: reduce) { .a { transition-duration: 300ms } }"))).toHaveLength(1);
    expect(kitMotionOnly(sheetOf("@keyframes spin2 { to { opacity: 1 } } .a { transition: opacity .2s; animation: var(--mine) } .b { transition: opacity var(--tr-hover); animation: none }"))).toHaveLength(3);
  });

  it("rule 4: .pf-sheet (the ask sheet) never moves: no transform, transition, animation or translate on a rule that names it", () => {
    expect(all(sheetNeverMoves)).toEqual([]);
    expect(sheetNeverMoves(sheetOf(".pf-sheet { transform: none } .pf-sheet-buttons .k-btn { transition: x var(--tr-hover) } .pf-sheet.open { translate: 0 }"))).toHaveLength(3);
    // AskSheet itself stays stationary and never opts into sliding/dragging sheet classes or useSheetDrag.
    const askSheetSrc = readFileSync(join(PACKAGE, "src/frame/AskSheet.tsx"), "utf8");
    expect(askSheetSrc).not.toMatch(/pf-drag-sheet|pf-modal-sheet|useSheetDrag|useSheetExit/);
  });

  it(`rule 4: sliding sheets (.pf-modal-sheet, .pf-drag-sheet) move only on transform/translate by var(--tr-slide), var(--tr-glide) or none (${modalSheetUsed ? "rules use them" : "no rule uses them yet"})`, () => {
    expect(all(slidingSheetMovesCleanly)).toEqual([]);
    // the bare token names no property, so it would fade the sheet as well as slide it
    expect(slidingSheetMovesCleanly(sheetOf(".pf-modal-sheet { transition: var(--tr-slide) }"))).toHaveLength(1);
    expect(slidingSheetMovesCleanly(sheetOf(".pf-modal-sheet { transition: var(--tr-glide) }"))).toHaveLength(1);
    expect(slidingSheetMovesCleanly(sheetOf(".pf-modal-sheet { transition: translate var(--tr-slide) } .pf-modal-sheet[data-motion='return'] { transition: transform var(--tr-glide) }"))).toEqual([]);
    expect(slidingSheetMovesCleanly(sheetOf(".pf-drag-sheet[data-motion='drag'] { animation: none; transition: none } .pf-drag-sheet[data-motion='return'] { transition: transform var(--tr-glide) } .pf-drag-sheet[data-motion='close'] { transition: transform var(--tr-slide) }"))).toEqual([]);
    expect(slidingSheetMovesCleanly(sheetOf(".pf-modal-sheet { transition: transform var(--tr-hover) } .pf-drag-sheet { transition: opacity var(--tr-slide) } .pf-modal-sheet.in { transition: transform var(--tr-slide) }"))).toHaveLength(2);
    // frame.css wires Glide return and Slide close using M0 tokens with zero hand-typed linear() or cubic-bezier().
    expect(frameCss).not.toMatch(/linear\(|cubic-bezier\(/);
    expect(rule(frame, '.pf-modal-sheet[data-open][data-motion="return"]').transition).toBe("transform var(--tr-glide)");
    expect(rule(frame, '.pf-modal-sheet[data-motion="close"]').transition).toBe("transform var(--tr-slide)");
    expect(rule(frame, '.pf-drag-sheet[data-motion="return"]').transition).toBe("transform var(--tr-glide)");
    expect(rule(frame, '.pf-drag-sheet[data-motion="close"]').transition).toBe("transform var(--tr-slide)");
    expect(rule(frame, '.pf-drawer.modal[data-motion="return"]').transition).toBe("transform var(--tr-glide)");
  });

  it("rule 5: a button, link, input or [role=button] is at least 44px high, the ask sheet's buttons and the composer's at least 48px", () => {
    expect(all(touchTargets)).toEqual([]);
    const bad = sheetOf(".pf button { min-height: 40px } .pf .tap { color: red } .pf-sheet .k-btn { min-height: 44px } .pf-pill { min-height: 44px } a { height: 44px } [role=\"button\"] { padding: 0 }");
    expect(touchTargets(bad)).toHaveLength(4);
    // a touch token is worth what it is defined as, not what its name says
    expect(touchTargets(sheetOf(":root { --touch-small: 24px } .pf button { min-height: var(--touch-small) }"))).toHaveLength(1);
    expect(touchTargets(sheetOf(":root { --touch: 44px } .pf button { min-height: var(--touch) }"))).toEqual([]);
    expect(touchTargets(sheetOf(".pf button { min-height: var(--touch-undefined) }"))).toHaveLength(1);
    // a height counts only where it applies: another section's rule, or one behind a media query, does not cover this one
    expect(touchTargets(sheetOf(".toolbar button { min-height: 44px } .footer button { padding: 0 }"))).toHaveLength(1);
    expect(touchTargets(sheetOf(".a button { color: red } .b button { min-height: 44px }"))).toHaveLength(1);
    expect(touchTargets(sheetOf("@media (min-width: 600px) { button { min-height: 44px } } .pf button { padding: 0 }"))).toHaveLength(1);
    // the used height is what counts: a max-height can shrink a tall height, and a sufficient min-height beats a smaller height or max
    expect(touchTargets(sheetOf("button { height: 44px; max-height: 20px; padding: 0; border: 0 }"))).toHaveLength(1);
    expect(touchTargets(sheetOf("button { height: 44px; max-height: 60px }"))).toEqual([]);
    expect(touchTargets(sheetOf("button { min-height: 44px; max-height: 20px }"))).toEqual([]);
    expect(touchTargets(sheetOf(".pf-pill { height: 44px; min-height: 48px }"))).toEqual([]);
    expect(touchTargets(sheetOf(".pf-pill { height: 44px }"))).toHaveLength(1);
    // the shell's own native buttons are held to it too
    expect(touchTargets(sheetOf(".ps-tab { height: 30px }"))).toHaveLength(1);
    expect(touchTargets(sheetOf(".ps-practice-exit { height: 30px }"))).toHaveLength(1);
    expect(touchTargets(sheetOf("button { height: 44px; min-height: 30px }"))).toEqual([]);
    expect(touchTargets(sheetOf(".footer button { min-height: 44px } .footer button:active { padding: 0 }"))).toEqual([]);
    expect(touchTargets(sheetOf("button { min-height: 44px } .footer button:active { padding: 0 }"))).toEqual([]);
    // a pressed state's cap shrinks the base's height; a sufficient min-height still beats it (CodeRabbit on #501)
    expect(touchTargets(sheetOf("button { height: 44px; padding: 0; border: 0 } button:active { max-height: 20px }"))).toHaveLength(1);
    expect(touchTargets(sheetOf("button { min-height: 44px; padding: 0 } button:active { max-height: 20px }"))).toEqual([]);
    // an em height is worth the control's own text size: --fs-11 at 3.7em is 40.7px, and a size nobody can read credits nothing (#511)
    expect(touchTargets(sheetOf("button { font-size: var(--fs-11); min-height: 3.7em; padding: 0; border: 0 }"))).toHaveLength(1);
    expect(touchTargets(sheetOf("button { font-size: var(--fs-14); min-height: 3.2em }"))).toEqual([]);
    expect(touchTargets(sheetOf("button { min-height: 3.7em }"))).toHaveLength(1);
    expect(touchTargets(sheetOf("button { font-size: var(--fs-11); height: 48px; max-height: 3.7em }"))).toHaveLength(1);
    // the existing cap: a px minimum beats a cap in em whose text size is not known
    expect(touchTargets(sheetOf(".pc-input { min-height: 48px; max-height: 9.5em }"))).toEqual([]);
  });

  it("rule 6: env(safe-area-inset-top, right, bottom and left) are each used where the frame meets that edge", () => {
    expect(safeAreas(sheets)).toEqual([]);
    expect(safeAreas([sheetOf(".a { padding-top: env(safe-area-inset-top, 0px) }")])).toHaveLength(3);
    // the whole name counts: an unknown inset that begins with a known one is not that edge (CodeRabbit on #501)
    expect(usesInset(".a { padding-right: env(safe-area-inset-right-extra, 0px) }", "right")).toBe(false);
    expect(usesInset(".a { padding-right: env(safe-area-inset-right, 0px) }", "right")).toBe(true);
    expect(usesInset(".a { padding-right: env( safe-area-inset-right ) }", "right")).toBe(true);
  });

  it("rule 7: what sits on the bottom edge reads --pf-kb", () => {
    expect(all(readsKeyboard)).toEqual([]);
    expect(readsKeyboard(sheetOf(".a { position: fixed; bottom: 0 } .b { position: fixed; bottom: var(--pf-kb, 0px) } .c { position: fixed; top: 0; bottom: 0 }"))).toHaveLength(1);
    // position and bottom written apart are read together
    expect(readsKeyboard(sheetOf(".d { position: fixed } .d { bottom: 0 }"))).toHaveLength(1);
    // an inset that leaves the top unset sits on the bottom; one that spans the page does not
    expect(readsKeyboard(sheetOf(".e { position: fixed; inset: auto 0 0 }"))).toHaveLength(1);
    expect(readsKeyboard(sheetOf(".f { position: fixed; inset: 0 } .g { position: fixed; inset: 0 0 var(--pf-kb, 0px) }"))).toEqual([]);
    // a function stays one value, so the keyboard inside calc() is seen; the same inset without it is still refused (#501)
    expect(readsKeyboard(sheetOf(".h { position: fixed; inset: auto 0 calc(8px + var(--pf-kb)) }"))).toEqual([]);
    expect(readsKeyboard(sheetOf(".h { position: fixed; inset: auto 0 0 }"))).toHaveLength(1);
    // a top set only at a wider screen does not exempt the box at phone width; one set everywhere does (#501)
    expect(readsKeyboard(sheetOf(".composer { position: fixed; bottom: 0 } @media (min-width: 900px) { .composer { top: 0 } }"))).toHaveLength(1);
    expect(readsKeyboard(sheetOf(".drawer { position: fixed; top: 0; bottom: 0 } @media (min-width: 900px) { .drawer { width: 300px } }"))).toEqual([]);
    expect(readsKeyboard(sheetOf(".bar { position: fixed; bottom: 0 } @media (min-width: 900px) { .bar { bottom: var(--pf-kb, 0px) } }"))).toHaveLength(1);
  });

  it("rule 8: no literal font size from 9px to 17px, and every line-height is at least 1.45", () => {
    expect(all(typeRules)).toEqual([]);
    expect(typeRules(sheetOf(".a { font-size: 14px; line-height: 1.3 } .b { font-size: 20px; line-height: 1.5 } .c { line-height: 1 } .d { font-size: var(--fs-14) }"))).toHaveLength(3);
    // the shorthand is held to the same rules by being refused
    expect(typeRules(sheetOf(".e { font: 14px/1.2 sans-serif }"))).toHaveLength(1);
    expect(typeRules(sheetOf(".e { font: inherit }"))).toEqual([]);
  });

  it("rule 9: glass has an opaque twin under prefers-reduced-transparency, and motion ends under prefers-reduced-motion", () => {
    expect(KIT_STOPS).toBe(true);
    expect(all(fallbacks(KIT_STOPS))).toEqual([]);
    const glass = ".bar { background: var(--glass-bg); backdrop-filter: blur(20px) }";
    expect(fallbacks(true)(sheetOf(glass))).toHaveLength(2);
    expect(fallbacks(true)(sheetOf(`${glass} @media (prefers-reduced-transparency: reduce) { .bar { background: var(--aui-overlay); backdrop-filter: none } }`))).toEqual([]);
    expect(fallbacks(true)(sheetOf(`${glass} @media (prefers-reduced-transparency: reduce) { .bar { background: var(--glass-bg); backdrop-filter: none } }`))).toHaveLength(1);
    // no background is not an opaque one, and neither is a colour function
    expect(fallbacks(true)(sheetOf(`${glass} @media (prefers-reduced-transparency: reduce) { .bar { background: none; backdrop-filter: none } }`))).toHaveLength(1);
    // the fallback has to win the cascade, not only exist (CodeRabbit on #501): before the glass rule it loses, and a later background
    // of its own, or a transparent one after the opaque, wins; the same fallback after the glass rule, or an opaque-only one, is fine
    const reduced = (body: string) => `@media (prefers-reduced-transparency: reduce) { .bar { ${body} } }`;
    expect(fallbacks(true)(sheetOf(`${reduced("background: var(--aui-overlay); backdrop-filter: none")} ${glass}`))).toHaveLength(2);
    expect(fallbacks(true)(sheetOf(`${glass} ${reduced("background: var(--aui-overlay); background: transparent; backdrop-filter: none")}`))).toHaveLength(1);
    expect(fallbacks(true)(sheetOf(`${glass} ${reduced("background-color: transparent; background: var(--aui-overlay); backdrop-filter: none")}`))).toEqual([]);
    expect(fallbacks(true)(sheetOf(`${glass} ${reduced("background: var(--aui-overlay); background-color: transparent; backdrop-filter: none")}`))).toHaveLength(1);
    expect(fallbacks(true)(sheetOf(`${reduced("background: var(--aui-overlay) !important; backdrop-filter: none !important")} ${glass}`))).toEqual([]);
    // the fallback has to apply wherever the glass does
    const narrow = "@media (prefers-reduced-transparency: reduce) and (min-width: 900px) { .bar { background: var(--aui-overlay); backdrop-filter: none } }";
    expect(fallbacks(true)(sheetOf(`${glass} ${narrow}`))).toHaveLength(2);
    expect(fallbacks(true)(sheetOf(`@media (min-width: 900px) { ${glass} } @media (prefers-reduced-transparency: reduce) { .bar { background: var(--aui-overlay); backdrop-filter: none } }`))).toEqual([]);
    // the kit's block also holds repeating animations to one turn
    expect(KIT_STOPS_MOTION(motionCss.replace("animation-iteration-count: 1 !important;", ""))).toBe(false);
    // an important animation outruns the kit's reset; the same one without it, or an important stop, is fine
    expect(fallbacks(true)(sheetOf(".busy { animation: var(--anim-spin) !important }"))).toHaveLength(1);
    expect(fallbacks(true)(sheetOf(".busy { animation: var(--anim-spin) }"))).toEqual([]);
    expect(fallbacks(true)(sheetOf(".busy { animation: none !important }"))).toEqual([]);
    // with no kit block to lean on, a sheet's own transition has to be switched off by its own
    const moves = ".a { transition: opacity var(--tr-hover) }";
    expect(fallbacks(false)(sheetOf(moves))).toHaveLength(1);
    expect(fallbacks(false)(sheetOf(`${moves} @media (prefers-reduced-motion: reduce) { .a { transition: none } }`))).toEqual([]);
  });

  it("keeps the tab bar inside the screen: the list is capped and its tabs shrink no lower than 44 points and labels truncate", () => {
    const css = readFileSync(join(PACKAGE, "src/shell/shell.css"), "utf8");
    // Escape backslashes along with every regex metacharacter before matching a literal CSS selector.
    const block = (sel: string) =>
      new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(block(".ps-tab-list")).toMatch(/max-width:\s*100%/);
    expect(block(".ps-tab-item")).toMatch(/min-width:\s*44px/);
    expect(block(".ps-tab")).toMatch(/min-width:\s*44px/);
    expect(block(".ps-tab-word")).toMatch(/min-width:\s*0/);
  });
});

describe("the drawer's swipe actions", () => {
  it("hides Pin while the row is closed, since the row over it is transparent", () => {
    expect(rule(frame, ".pf-swipe:not([data-open]) .pf-swipe-acts")["visibility"]).toBe("hidden");
  });

  it("unclips the keyboard Actions button and draws its focus ring on :focus-visible", () => {
    const focused = rule(frame, ".pf-act-sr.k-vh:focus-visible");
    expect(focused["clip-path"]).toBe("none");
    expect(focused["overflow"]).toBe("visible");
    expect(focused["outline"]).toBe("2px solid var(--aui-focus)");
  });
});

describe("the phone-only shell rules of qaios2", () => {
  const shell = readFileSync(join(PACKAGE, "src/shell/shell.css"), "utf8");
  const selectors = parseCss(strip(shell)).map((r) => r.selector);

  it("clamps the Practice row's title and drops the empty end slot on a phone only, so the iPad's layout does not move", () => {
    expect(selectors).toContain(".pf-shell:not([data-wide]) .ps-row:has(.ps-slot-practice) .pc-head-pill");
    expect(selectors).toContain(".pf-shell:not([data-wide]) .ps-slot-end[data-empty]");
    expect(selectors).not.toContain(".ps-row:has(.ps-slot-practice) .pc-head-pill");
    expect(selectors).not.toContain(".ps-slot-end[data-empty]");
  });
});
