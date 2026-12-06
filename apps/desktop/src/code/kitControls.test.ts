// The Code room draws its buttons with the kit (item 328; packages/ui-kit), so no component of the room carries the old canvas's `btn`
// class any more and no stylesheet of the room keeps a second copy of that button's look. The design rule is "tokens and controls come
// from packages/ui-kit, no second copy of a control" (docs/design/redesign/flows/code.md); this holds it, so a button added later
// cannot quietly bring the old one back.
//
// One file still has the old buttons, on purpose: designFrame.tsx, the Design panel that the lane's own window draws too. That window's
// import graph is pinned to a short list that does not name the kit (windows/secondary.test.ts), so the panel keeps the old buttons,
// drawn from the same tokens in lanepane.css, until the window takes the kit's controls. The test names them so that it is plain
// they are left and why, and fails if they move or grow.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "..");
const SHARED_WITH_THE_LANE_WINDOW = { component: "code/designFrame.tsx", sheet: "code/lanepane.css" };

const filesIn = (dir: string, ext: RegExp) => readdirSync(resolve(SRC, dir)).filter((f) => ext.test(f) && !/\.test\./.test(f)).map((f) => `${dir}/${f}`);
const read = (file: string) => readFileSync(resolve(SRC, file), "utf8");

/** Every component of the room: the Code page, the code folder, and the two bands under it (what keeps running, the phone simulators). */
const components = () => [...filesIn("code", /\.tsx$/), ...filesIn("running", /\.tsx$/), ...filesIn("simulators", /\.tsx$/), "pages/CodePage.tsx"];
/** Every stylesheet the room owns. */
const sheets = () => [...filesIn("code", /\.css$/), ...filesIn("running", /\.css$/), ...filesIn("simulators", /\.css$/)];

/** What each `className` in a source says, its string or what is inside its braces. */
const classNames = (source: string) => [...source.matchAll(/className=(?:"([^"]*)"|\{([^}]*)\})/g)].map((m) => m[1] ?? m[2] ?? "");
const oldButton = (source: string) => classNames(source).some((v) => /(^|[\s"'`])btn($|[\s"'`])/.test(v));

describe("the Code room's buttons are the kit's (item 328)", () => {
  it("lists the room's own files, so the guard never passes over an empty list", () => {
    expect(components()).toEqual(expect.arrayContaining(["code/KitPanel.tsx", "code/Review.tsx", "code/NextStep.tsx", "code/FirstVisit.tsx", "running/RunningPanel.tsx", "simulators/SimulatorsBand.tsx", "pages/CodePage.tsx"]));
    expect(sheets()).toEqual(expect.arrayContaining(["code/kit.css", "code/review.css", "code/lanepane.css", "running/running.css", "simulators/sims.css"]));
  });

  it("carries no old `btn` button in a component, but the Design panel the lane's own window shares", () => {
    const old = components().filter((f) => oldButton(read(f)));
    expect(old).toEqual([SHARED_WITH_THE_LANE_WINDOW.component]);
  });

  it("keeps no second copy of the old button's look in a stylesheet, but the one the Design panel is drawn from", () => {
    const old = sheets().filter((f) => /(^|[\s,}])[^{}]*\.btn\b[^{}]*\{/m.test(read(f).replace(/\/\*[\s\S]*?\*\//g, "")));
    expect(old).toEqual([SHARED_WITH_THE_LANE_WINDOW.sheet]);
  });

  it("draws its buttons from the kit where it draws them at all", () => {
    // a component that draws `<Button` imports it from the kit and not from a copy of its own
    for (const f of components()) {
      const source = read(f);
      if (!/<Button[\s>]/.test(source)) continue;
      expect(source, f).toMatch(/import \{[^}]*\bButton\b[^}]*\} from "@manut\/ui-kit"/);
    }
  });
});
