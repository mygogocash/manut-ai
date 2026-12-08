// The QA lows of 7 Dec 2026 that live in a stylesheet or a sample: each is read from its source, since jsdom draws no CSS. The
// ones that need a drawn page (the name's fit in the sidebar, the ring on the width handle) are also in e2e/qalow-7dec.spec.ts.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BOT_SEED, PROVIDERS } from "./runtime/mock/seed";
import { setLang } from "./i18n";
import { statusText } from "./settings/Settings.slot";

const css = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
// Escape backslashes along with every regex metacharacter before matching a literal CSS selector.
const rule = (sheet: string, sel: string) =>
  sheet.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

describe("the side menu's width handle", () => {
  it("shows the app's keyboard ring when it has the focus, and no longer turns the outline off", () => {
    const body = rule(css("./app/app.css"), ".side-resizer:focus-visible");
    expect(body).not.toMatch(/outline:\s*none/);
    expect(body).toMatch(/outline:\s*2px solid var\(--focus\)/);
  });
});

describe("the workspace's name in the sidebar", () => {
  it("has room for the default name's longest word, and breaks a word only when it is longer than the line", () => {
    const sheet = css("./sidebar/menu.css");
    expect(rule(sheet, ".sb .sb-ws-n")).toMatch(/overflow-wrap:\s*break-word/);
    expect(rule(sheet, ".sb .sb-ws-n")).not.toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(sheet, ".sb .sb-ws")).toMatch(/padding:\s*0 6px/);
    expect(rule(sheet, ".sb .sb-ws")).toMatch(/gap:\s*6px/);
  });
});

describe("the on switch of a page row", () => {
  it("is the primary's ink in light and dark, as Customize's switches are, never grey", () => {
    const sheet = css("./pages/pages.css");
    expect(rule(sheet, '.pg-tog[aria-checked="true"]')).toMatch(/background:\s*var\(--aui-primary\)/);
    expect(sheet).not.toMatch(/\[data-theme="light"\] \.pg-tog\[aria-checked="true"\]\s*\{/);
  });
});

describe("Practice's sample team", () => {
  it("answers with one real model name per member, and names no demo model or provider", () => {
    const members = BOT_SEED.filter((b) => b.name !== "buddy");
    expect(members.map((b) => b.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-5-5"]);
    expect(PROVIDERS).toEqual([{ slug: "anthropic", name: "Anthropic", models: ["claude-sonnet-5-5", "claude-opus-5-5"] }]);
    expect(JSON.stringify([BOT_SEED, PROVIDERS])).not.toMatch(/demo|mock/i);
    for (const b of members) expect(PROVIDERS[0]!.models).toContain(b.model);
  });
});

describe("a member's status in Settings", () => {
  it("says Practice, not Connected, for a sample member that is online", () => {
    setLang("en");
    expect(statusText("online")).toBe("Practice");
    expect(statusText("offline")).toBe("Not connected");
  });
});
