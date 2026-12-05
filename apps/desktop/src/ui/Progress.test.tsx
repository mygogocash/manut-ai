import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseCss } from "../theme/cssRules";
import { Progress, progressShare } from "./Progress";
import { Modes } from "./Modes";

const read = (f: string) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), "utf8");

describe("progressShare", () => {
  it("is done over total, held between 0 and 1", () => {
    expect(progressShare(1, 4)).toBe(0.25);
    expect(progressShare(9, 4)).toBe(1);
    expect(progressShare(-2, 4)).toBe(0);
  });
  it("is 0 when there is nothing to count or the numbers are not numbers", () => {
    expect(progressShare(1, 0)).toBe(0);
    expect(progressShare(Number.NaN, 3)).toBe(0);
    expect(progressShare(1, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("Progress", () => {
  it("is a progressbar with its label and counts, and a fill of the share done", () => {
    const html = renderToString(<Progress done={1} total={4} label="Helpers back" testId="p" />);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="Helpers back"');
    expect(html).toContain('aria-valuenow="1"');
    expect(html).toContain('aria-valuemax="4"');
    expect(html).toContain("width:25%");
  });
  it("is not drawn when there is nothing to count", () => {
    expect(renderToString(<Progress done={0} total={0} label="x" />)).toBe("");
  });
  it("fills once and never loops, and Reduce Motion's global rule covers it", () => {
    const ui = parseCss(read("ui/ui.css")).rules;
    const fill = ui.find((r) => r.selector === ".ui-progress > i");
    const d = (p: string) => fill?.decls.find((x) => x.prop === p)?.value;
    expect(d("animation")).toBe("var(--anim-fill)");
    expect(d("transform-origin")).toBe("left center");
    expect(d("animation")).not.toMatch(/infinite/);
    // The rule lives in the shared kit now (item 335a); the desktop's motion.css only imports it.
    const motion = readFileSync(fileURLToPath(new URL("../../../../packages/ui-kit/motion.css", import.meta.url)), "utf8");
    expect(motion).toMatch(/@media \(prefers-reduced-motion: reduce\)[^]*animation-duration: 0\.01ms !important/);
    expect(motion).toMatch(/transition-duration: 0s !important/);
  });
  it("is one element for every value, so a new value does not restart the fill (the fill has no key)", () => {
    expect(read("ui/Progress.tsx")).not.toMatch(/key=/);
  });
});

describe("the one switch is the only one", () => {
  it("the model menu and Automations draw Modes, and the old Seg and .mseg are gone", () => {
    for (const f of ["chat/model/ModelPicker.slot.tsx", "pages/Automations.tsx"]) {
      expect(read(f), f).toContain("<Modes");
      expect(read(f), f).not.toMatch(/<Seg\b|model\/Seg/);
    }
    for (const f of ["chat/model/model.css", "pages/pages.css"]) expect(read(f), f).not.toContain("mseg");
    expect(() => read("chat/model/Seg.tsx")).toThrow();
  });
  it("draws the 28px pill's radios, the chosen one checked, disabled passed through", () => {
    const html = renderToString(<Modes label="Reasoning" value="high" disabled options={[{ value: "low", label: "Low" }, { value: "high", label: "High" }]} onChange={() => {}} />);
    expect(html).toContain('class="ui-modes"');
    expect(html).toMatch(/aria-checked="true" class="ui-mode" disabled=""[^>]*>High</);
  });
});

describe("the job card", () => {
  it("shows the bar only for a round of more than one helper, counting those back", () => {
    const src = read("jobs/HelperRunCard.tsx");
    expect(src).toContain("rows.length > 1 && <Progress done={back} total={rows.length}");
  });
});
