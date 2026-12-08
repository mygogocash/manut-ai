// QA round 2, problem 3: at the Large text size the workspace's name read "Your sh…". The name now wraps to two lines (the
// flow's "rows wrap rather than cut"), and the button still carries the whole name as its accessible name and title.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { WorkspaceMenu } from "./WorkspaceMenu";

const css = readFileSync(fileURLToPath(new URL("./menu.css", import.meta.url)), "utf8");
// Escape backslashes along with every regex metacharacter before matching a literal CSS selector.
const rule = (sel: string) =>
  css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

describe("the workspace's name in the sidebar", () => {
  it("wraps to two lines and is not forced onto one", () => {
    const body = rule(".sb .sb-ws-n");
    expect(body).not.toMatch(/white-space:\s*nowrap/);
    expect(body).not.toMatch(/text-overflow:\s*ellipsis/);
    expect(body).toMatch(/line-clamp:\s*2/);
  });

  it("keeps its whole text as the button's accessible name and title", () => {
    setLang("en");
    const name = "Northlight Studio Thai Silk and Cotton Studio";
    const html = renderToString(<WorkspaceMenu name={name} list={[]} current={null} onSwitch={() => {}} onNew={() => {}} />);
    expect(html).toContain(`title="${name}"`);
    expect(html).toMatch(new RegExp(`aria-label="[^"]*${name}`));
  });
});
