// The second window's own terminal, made and opened in the page (item 163j). Everything a display's xterm needs from the page lives
// here, so `terminalDisplay.ts` has no DOM and a test replaces this with an unopened terminal.
//
// The terminal is made with the options the main window's terminals are made with (`termOptions`, from the settings both windows read
// from the same storage): the same scrollback, grapheme widths and Kitty keyboard setting, since a copy that wraps, trims or encodes
// a key differently from the terminal it copies would drift from it. It loads no add-on that reaches outside the page (no link
// opener, no clipboard writer, no image decoder, no GPU renderer) and installs none of the main window's `afterOpen` wiring, so
// nothing it parses rings, opens, copies, remembers or answers: those are the owner's, once.
//
// What it adds for the person typing: input methods (engine-ime.ts, which commits composed text once) and the multi-line paste
// confirm (paste-guard.ts, on by the same setting as in the main window). Neither writes a setting. The main window's other terminal
// keys (font size, find, the macOS line-editing keys) write settings or reach other owners, so they stay in the main window.
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import "@xterm/xterm/css/xterm.css";
import { attachIme } from "../sessions/term/engine-ime";
import { applyLook, termOptions } from "../sessions/term/look";
import { attachPasteGuard } from "../sessions/term/paste-guard";
import { readTermSettings } from "../sessions/term/settings";
import { termTheme } from "../sessions/term/themes";
import type { PresentationOptions } from "./terminalPresentation";

export interface Surface extends Required<PresentationOptions> {
  /** The box the terminal fills: the page gives it once drawn and takes it back when the terminal is not on the page. The terminal
   *  keeps its own element across both, so a screen is never lost to a redraw of the page. */
  setBox(box: HTMLElement | null): void;
  /** Hears the size, in cells, the box can hold: whenever the box or the terminal changes, once measurable. */
  onFit(listener: (cols: number, rows: number) => void): void;
}

export function createSurface(look: () => "dark" | "light"): Surface {
  let box: HTMLElement | null = null;
  let observer: ResizeObserver | null = null;
  let shown: { host: HTMLDivElement; fit: FitAddon; term: Terminal } | null = null;
  let heard: ((cols: number, rows: number) => void) | null = null;

  /** The size the box could hold. It is only proposed: the terminal's own size is the owner's, and changes with the screen it sends. */
  const propose = () => {
    if (!shown || !box || box.clientWidth === 0) return;
    let dims: { cols: number; rows: number } | undefined;
    try {
      dims = shown.fit.proposeDimensions();
    } catch {
      return; // not measurable yet
    }
    if (dims && Number.isFinite(dims.cols) && Number.isFinite(dims.rows) && dims.cols >= 2 && dims.rows >= 1) heard?.(dims.cols, dims.rows);
  };

  const place = () => {
    if (!shown) return;
    if (box) {
      box.appendChild(shown.host);
      // The terminal is made when a screen arrives, which can be before the page has drawn the box it goes in (the first screen is
      // taken in while the minimal screens are still up): it takes the keyboard when it is put on the page, or the person's first
      // keys would go to the body.
      shown.term.focus();
    } else shown.host.remove();
    propose();
  };

  return {
    make(cols, rows) {
      const settings = readTermSettings();
      // A hyperlink in the program's output (OSC 8) would otherwise be opened by xterm itself, with `window.open`. Opening a link is the
      // main window's (it checks where it goes, engine-links.ts), so here a click on one does nothing.
      const term = new Terminal({ ...termOptions(termTheme(look(), settings), settings), cols, rows, linkHandler: { activate: () => undefined } });
      // the grapheme widths the main window's terminals use, active before the first byte is parsed
      term.loadAddon(new UnicodeGraphemesAddon());
      return term;
    },
    attach(term) {
      const settings = readTermSettings();
      const host = document.createElement("div");
      host.className = "term-host";
      const fit = new FitAddon();
      term.loadAddon(fit);
      shown = { host, fit, term };
      place();
      term.open(host);
      applyLook(term, termTheme(look(), settings), settings);
      const offIme = attachIme(term, host);
      const offPaste = attachPasteGuard(term, host);
      // opened inside the box (or waiting for it): the keyboard is given again here, as `place` gives it once it is open
      if (box) term.focus();
      propose();
      return () => {
        offIme();
        offPaste();
        host.remove();
        if (shown?.host === host) shown = null;
      };
    },
    setBox(next) {
      box = next;
      observer?.disconnect();
      observer = null;
      if (next && typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(propose);
        observer.observe(next);
      }
      place();
    },
    onFit(listener) {
      heard = listener;
    },
  };
}
