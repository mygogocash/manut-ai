// The Code room's switch between its two views (item 328; docs/design/redesign/flows/code.md, "Choose your view"): Simple and Developer,
// a two-option radio group at the right of the page's top bar. It sets the one choice of view items 251a and 251b keep (`setCodeView`,
// codeView.ts), the same that Settings' "Show the code" and the first visit's fourth card set, on this Mac for the person at it. Simple is
// the owner's view and Developer the developer's: the names are the redesign's, the values the ones `manut.code.view` has always kept.
// A press redraws every screen that draws either view at once, and changes what is drawn and never what may be done or who decides.
//
// One Tab stop for the pair, and the arrow keys move between the two and choose, as in any radio group (the lane header's Chat and
// Terminal pair, SessionView.tsx, does the same). The flow's ⌘⇧D is not given to it: on a Mac that key is the terminal's split down
// (app/keys.ts, item 99), and a key the person set for it would be taken from a terminal.
//
// The focus stays on the switch when the view changes under it. Each view draws the box that starts a lane under a parent of its own, so
// a switch draws a new box, and the box's chat field takes the focus as it is drawn (Composer.tsx `autoFocus`). So the change is drawn at
// once (`flushSync`) and the focus is then put back on the option chosen: always after an arrow, and after a press when the press had
// put the focus on the option (a browser that does not focus a pressed button leaves the focus where it was).
import { flushSync } from "react-dom";
import { t, type Key } from "../i18n";
import { setCodeView, useCodeView, type CodeView } from "./codeView";

const OPTIONS: readonly { view: CodeView; word: Key; tip: Key; id: string }[] = [
  { view: "owner", word: "room.view.simple", tip: "room.view.simpleTip", id: "simple" },
  { view: "developer", word: "room.view.developer", tip: "room.view.developerTip", id: "developer" },
];

const ARROWS: Readonly<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The switch drawn from the view it shows. No store: a test draws it as it is and presses it. */
export function CodeViewSwitchView({ view, onPick }: { view: CodeView; onPick: (view: CodeView) => void }) {
  return (
    <div className="room-view" role="radiogroup" aria-label={t("room.view")} data-testid="code-view-switch" data-view={view}>
      {OPTIONS.map((o, i) => {
        const on = o.view === view;
        return (
          <button
            key={o.view}
            type="button"
            role="radio"
            className="room-view-o"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            title={t(o.tip)}
            onClick={(e) => {
              if (on) return;
              const button = e.currentTarget;
              const kept = typeof document !== "undefined" && document.activeElement === button;
              flushSync(() => onPick(o.view));
              if (kept) button.focus();
            }}
            onKeyDown={(e) => {
              const step = ARROWS[e.key];
              if (!step) return;
              e.preventDefault();
              const next = OPTIONS[(i + step + OPTIONS.length) % OPTIONS.length]!;
              const group = e.currentTarget.parentElement;
              flushSync(() => onPick(next.view));
              // the focus goes with the choice, so the next arrow starts from the option now chosen
              group?.querySelector<HTMLButtonElement>(`[data-testid="code-view-${next.id}"]`)?.focus();
            }}
            data-testid={`code-view-${o.id}`}
          >
            {t(o.word)}
          </button>
        );
      })}
    </div>
  );
}

/** The switch on the Code page, following the choice wherever it is made. */
export function CodeViewSwitch() {
  return <CodeViewSwitchView view={useCodeView()} onPick={setCodeView} />;
}
