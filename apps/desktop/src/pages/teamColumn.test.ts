// QA round 2, problem 6: My team's column sat at the left of a wide window. It is now the redesign's reading width, centred,
// like the other menu pages' (menuPages.css, .col). The browser spec for the screen is e2e/team-page.spec.ts.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("./teamTiles.css", import.meta.url)), "utf8");
// Escape backslashes along with every regex metacharacter before matching a literal CSS selector.
const body = (sel: string) =>
  css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

describe("My team's column", () => {
  it("is 736px at most and centred", () => {
    const pane = body('.mpage[data-testid="page-team"] .pane');
    expect(pane).toMatch(/max-width:\s*736px/);
    expect(pane).toMatch(/margin-inline:\s*auto/);
  });

  it("holds the tiles and the paused card to that column", () => {
    const inner = css.match(/\.mpage\[data-testid="page-team"\] \.tgrid,\s*\.mpage\[data-testid="page-team"\] \.teamp \.tp-paused\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(inner).toMatch(/max-width:\s*100%/);
  });
});
