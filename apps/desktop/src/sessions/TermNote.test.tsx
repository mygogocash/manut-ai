// The refusal of Back to chat (CodeRabbit on #615): its note is stored on the session, and the terminal view must show it, since the
// chat composer that reads it elsewhere is not mounted there.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { TermNote } from "./SessionView";

describe("the terminal view's note", () => {
  it("says the refusal and what to do, in one status region, and nothing when there is no note", () => {
    setLang("en");
    const html = renderToString(createElement(TermNote, { text: t("ss.termCloseRefused") }));
    expect(html).toContain('role="status"');
    expect(html).toContain('data-testid="session-term-note"');
    expect(html).toContain("Close it there, then go back to the chat.");
    expect(renderToString(createElement(TermNote, { text: null }))).toBe("");
    expect(renderToString(createElement(TermNote, { text: undefined }))).toBe("");
  });

  it("is drawn by SessionView in the terminal view from the session's own note", () => {
    const src = readFileSync(new URL("./SessionView.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/rec\.view === "terminal" && canToggle && <TermNote text=\{ss\.notes\[rec\.id\]\} \/>/);
  });
});
