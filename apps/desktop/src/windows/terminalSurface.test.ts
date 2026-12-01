// windows/terminalSurface.ts (item 163j): the terminal the second window makes is made as the main window's are, and is inert where
// the main window's is not: a link in the program's output opens nothing from here.
import { afterEach, describe, expect, it } from "vitest";
import { readTermSettings } from "../sessions/term/settings";
import { createSurface } from "./terminalSurface";

const made: { dispose(): void }[] = [];
afterEach(() => {
  for (const t of made.splice(0)) t.dispose();
});

describe("the terminal the window makes", () => {
  it("has the options the main window's terminals have, at the screen's size, with the grapheme widths active before a byte is parsed", () => {
    const term = createSurface(() => "dark").make(77, 19);
    made.push(term);
    const settings = readTermSettings();
    expect([term.cols, term.rows]).toEqual([77, 19]);
    // the same scrollback, or the copy would trim its history at another line than the terminal it copies
    expect(term.options.scrollback).toBe(settings.scrollback);
    expect(term.options.vtExtensions?.kittyKeyboard).toBe(settings.kittyKeys);
    expect(term.options.allowProposedApi).toBe(true);
    expect(term.unicode.activeVersion).toBe("15-graphemes");
  });

  it("opens no link: a hyperlink in its output does nothing when it is clicked", () => {
    const term = createSurface(() => "light").make(60, 12);
    made.push(term);
    const handler = term.options.linkHandler;
    expect(handler).toBeTruthy();
    const opened: string[] = [];
    const before = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { open: (url: string) => void opened.push(url) };
    try {
      handler!.activate(new Event("click") as MouseEvent, "https://example.com/", { start: { x: 1, y: 1 }, end: { x: 5, y: 1 } });
    } finally {
      (globalThis as { window?: unknown }).window = before;
    }
    expect(opened).toEqual([]);
  });
});
