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
//
// The page can hold the switch (`why`, CodeRabbit on #476). The Simple view draws no New project, so a change of view takes that panel
// away, and it cannot safely go while its GitHub ask is opening (the request's id is not known yet, so nothing could take it back) or an
// answer to it is settling (a Yes runs once, and its result is shown in that panel only). A held switch says why the way the kit's controls
// do (`why` on packages/ui-kit's Button, which these options are not: they are the segmented control's): each option stays in the tab
// order and is marked aria-disabled, the reason is its tooltip and, from beside the group, its description, and a press or a key chooses
// nothing and moves nothing. The kit's stylesheet draws a held option as a disabled one (controls.css `.k-seg .ui-mode`).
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

/** The id the options of a held switch are described by. The page draws one switch, so one id is enough, and the view stays a plain
 *  function of its props with no hook, which a test draws as it is. */
const HOLD_ID = "code-view-hold";

/** The switch drawn from the view it shows, held for `why` when there is one. No store: a test draws it as it is and presses it. */
export function CodeViewSwitchView({ view, onPick, why }: { view: CodeView; onPick: (view: CodeView) => void; why?: string | undefined }) {
  const held = why !== undefined;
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
            // never the browser's own `disabled`, which would take the option the person is on out of the tab order
            aria-disabled={held || undefined}
            aria-describedby={held ? HOLD_ID : undefined}
            tabIndex={on ? 0 : -1}
            title={why ?? t(o.tip)}
            onClick={(e) => {
              if (on || held) return;
              const button = e.currentTarget;
              const kept = typeof document !== "undefined" && document.activeElement === button;
              flushSync(() => onPick(o.view));
              if (kept) button.focus();
            }}
            onKeyDown={(e) => {
              const to = stepTo(i, OPTIONS.length, e);
              if (to < 0) return;
              e.preventDefault();
              // Home on the first and End on the last: the focus is there and the view is chosen already. A held switch chooses nothing
              // and moves nothing, but the keys stay its own, so an arrow does not scroll the page under it.
              if (to === i || held) return;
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
      {/* read as the options' description, from beside them: inside an option it would be read as part of its name too */}
      {held && (
        <span id={HOLD_ID} className="k-vh">
          {why}
        </span>
      )}
    </div>
  );
}

/** The switch on the Code page, following the choice wherever it is made. `why` holds it: the page gives one while a panel that a change
 *  of view would take away cannot safely go. */
export function CodeViewSwitch({ why }: { why?: string | undefined }) {
  return <CodeViewSwitchView view={useCodeView()} onPick={setCodeView} why={why} />;
}
