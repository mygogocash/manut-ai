// The Code room's switch between its two views (item 328; docs/design/redesign/flows/code.md, "Choose your view"): Simple and Developer,
// a two-option radio group at the right of the page's top bar. It sets the one choice of view items 251a and 251b keep (`setCodeView`,
// codeView.ts), the same that Settings' "Show the code" and the first visit's fourth card set, on this Mac for the person at it. Simple is
// the owner's view and Developer the developer's: the names are the redesign's, the values the ones `manut.code.view` has always kept.
// A press redraws every screen that draws either view at once, and changes what is drawn and never what may be done or who decides.
//
// It is drawn by the kit's segmented control (packages/ui-kit, item 321): the classes of Modes and Segmented, `ui-modes k-seg` and
// `ui-mode`, so its look is the kit's one copy in controls.css, as Home's ask box draws Modes' classes on its own buttons. Its keys are
// the radio group's the flow names: one Tab stop for the pair, and the arrows move between the two and choose, with Home and End to the
// ends as the kit's Segmented has them (the lane header's Chat and Terminal pair, SessionView.tsx, keeps one stop too). The kit's
// Segmented makes each choice a Tab stop of its own, which its item kept for Settings' switches; this one only changes a view. The flow's
// ⌘⇧D is not given to it: on a Mac that key is the terminal's split down (app/keys.ts, item 99), and a key the person set for it would
// be taken from a terminal.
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

const STEP: Readonly<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Where a key moves the focus from option `i` of `n`, as the kit's segmented control moves it (Modes.tsx): the arrows step round, Home
 *  and End go to the ends. -1 for any other key, and for a key held with ⌘, ⌃ or ⌥, which stay the browser's and the app's. */
export function stepTo(i: number, n: number, e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): number {
  if (e.altKey || e.ctrlKey || e.metaKey) return -1;
  if (e.key === "Home") return 0;
  if (e.key === "End") return n - 1;
  const step = STEP[e.key];
  return step === undefined ? -1 : (i + step + n) % n;
}

/** The switch drawn from the view it shows. No store: a test draws it as it is and presses it. */
export function CodeViewSwitchView({ view, onPick }: { view: CodeView; onPick: (view: CodeView) => void }) {
  return (
    <div className="ui-modes k-seg" role="radiogroup" aria-label={t("room.view")} data-testid="code-view-switch" data-view={view}>
      {OPTIONS.map((o, i) => {
        const on = o.view === view;
        return (
          <button
            key={o.view}
            type="button"
            role="radio"
            className="ui-mode"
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
              const to = stepTo(i, OPTIONS.length, e);
              if (to < 0) return;
              e.preventDefault();
              // Home on the first and End on the last: the focus is there and the view is chosen already
              if (to === i) return;
              const next = OPTIONS[to]!;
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
