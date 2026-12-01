import { useEffect, useRef, useSyncExternalStore } from "react";
import { t, type Key } from "../i18n";
import type { Screen } from "./secondaryModel";
import type { Phase, TerminalDisplay } from "./terminalDisplay";
import type { Surface } from "./terminalSurface";
import { whyWords } from "./terminalWords";

/** The words of a display the owner ended: a title and a note, by why. A refusal's note is the reason in plain words. */
function ending(phase: Extract<Phase, { kind: "end" }>): [string, string] {
  switch (phase.why) {
    case "returned":
      return [t("second.termReturnedTitle"), t("second.termReturnedNote")];
    case "removed":
      return [t("second.termRemovedTitle"), t("second.termRemovedNote")];
    case "refused":
      return [t("second.termRefusedTitle"), whyWords(phase.reason)];
    case "lost":
      return [t("second.termRefusedTitle"), t("second.termLostNote")];
  }
}

const SCREEN_WORDS = {
  disconnected: ["second.disconnectedTitle", "second.disconnectedNote"],
  failed: ["second.failedTitle", "second.failedNote"],
} as const satisfies Record<string, readonly [Key, Key]>;

/** One session terminal in the second window (item 163j): the terminal where the page gives it a box, and over it, in words, what the
 *  person needs to know: the screen is being copied, the program has ended, the window cannot reach the main window, or the main window
 *  took the terminal back. The terminal itself is drawn by xterm; everything else here is text from the dictionaries. Its one button
 *  asks the main window for the terminal back, and goes once the main window has taken it. */
export function TerminalView({ display, surface, screen }: { display: TerminalDisplay; surface: Surface; screen: Screen }) {
  const phase = useSyncExternalStore(display.subscribe, display.getSnapshot, display.getSnapshot);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    surface.setBox(box.current);
    return () => surface.setBox(null);
  }, [surface]);
  const over = phase.kind === "end" ? ending(phase) : phase.kind === "unreadable" ? [t("second.termBadTitle"), t("second.termBadNote")] : null;
  const away = screen.kind === "disconnected" || screen.kind === "failed" ? SCREEN_WORDS[screen.kind] : null;
  const status = phase.kind === "syncing" ? t("second.termSyncing") : phase.kind === "live" && !phase.input ? t("second.termEnded") : "";
  return (
    <main className="second second-term" data-testid="second-window" data-screen="terminal" data-phase={phase.kind} aria-busy={phase.kind === "syncing"}>
      <header className="second-term-bar">
        <p className="second-term-status" role="status" data-testid="second-term-status">
          {status}
        </p>
        {phase.kind === "end" ? null : (
          <button type="button" className="second-term-return" data-testid="second-term-return" onClick={() => display.giveBack()}>
            {t("second.termReturn")}
          </button>
        )}
      </header>
      {over ? (
        <div className="second-term-note" role="alert" data-testid="second-term-note">
          <strong className="second-title">{over[0]}</strong>
          <span className="second-note">{over[1]}</span>
        </div>
      ) : away ? (
        <div className="second-term-note" role="status" data-testid="second-term-note">
          <strong className="second-title">{t(away[0])}</strong>
          <span className="second-note">{t(away[1])}</span>
        </div>
      ) : null}
      <div className="term-wrap" role="group" aria-label={t("second.termLabel")}>
        <div className="term-box" ref={box} data-testid="second-term" />
      </div>
    </main>
  );
}
