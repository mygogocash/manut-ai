import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "../../theme/cssRules";

describe("the older model menu in the box (CodeRabbit on #939)", () => {
  it("is bounded to the room above the composer and scrolls inside, so its search field stays in the window", () => {
    const sheet = parseCss(readFileSync(join(__dirname, "box.css"), "utf8"));
    const rule = sheet.rules.find((one) => one.selector === ".mp-pop.bx-pop:not(.ef-pop)");
    expect(rule).toBeDefined();
    const decl = (prop: string) => rule!.decls.find((d) => d.prop === prop)?.value;
    expect(decl("max-height")).toMatch(/vh/);
    expect(decl("overflow-y")).toBe("auto");
    // the fitted menu is the box's own and sizes itself: a rule on it moved it below its chip (e2e/chat-type.spec.ts)
    expect(sheet.rules.some((one) => one.selector === ".mp-pop.bx-pop")).toBe(false);
  });
});
