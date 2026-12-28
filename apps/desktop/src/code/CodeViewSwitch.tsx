// The Code room's switch between its two views (item 328; docs/design/redesign/flows/code.md, "Choose your view"; UX G05 #1113):
// Simple and Developer, a two-option radio group at the right of the Code page's top bar and in the main window's open lane header.
// It sets the one choice of view items 251a and 251b keep (`setCodeView`, codeView.ts), the same that Settings' "Show the code" and
// the first visit's fourth card set, on this Mac for the person at it. Simple is the owner's view and Developer the developer's: the
// names are the redesign's, the values the ones `manut.code.view` has always kept. A press redraws every screen that draws either view
// at once, and changes what is drawn and never what may be done or who decides.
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
// The page or an open lane can hold the switch (`why`, CodeRabbit on #476; UX G05 #1113). A held switch says why the way the kit's
// controls do (`why` on packages/ui-kit's Button, which these options are not: they are the segmented control's): each option stays in
// the tab order and is marked aria-disabled, the reason is its tooltip and, from beside the group, its description, and a press or a key
// chooses nothing and moves nothing. The kit's stylesheet draws a held option as a disabled one (controls.css `.k-seg .ui-mode`).
//
// Inside an open lane (`LaneViewSwitch`), the segmented control sits in the header at full width (1024px and 1440px) and collapses to an
// accessible overflow menu (`Popover`, `role="menu"`) on narrow headers (`@container lanehead (max-width: 679px)`), explaining that the
// preference applies to this Mac user account and offering retry recovery if localStorage refuses to save the choice.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { t, type Key } from "../i18n";
import { Popover } from "../ui";
import { Icon } from "../ui/icons";
import { codeViewUnkept, retrySaveCodeView, setCodeView, useCodeView, useCodeViewUnkept, type CodeView } from "./codeView";
import { useLaneViewHold } from "./laneViewHold";
import "./codeU8.css";

const OPTIONS: readonly { view: CodeView; word: Key; tip: Key; laneTip: Key; id: string }[] = [
  { view: "owner", word: "room.view.simple", tip: "room.view.simpleTip", laneTip: "lane.viewSwitch.simpleTip", id: "simple" },
  { view: "developer", word: "room.view.developer", tip: "room.view.developerTip", laneTip: "lane.viewSwitch.developerTip", id: "developer" },
];

const STEP: Readonly<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
const OVERFLOW_OPEN_KEYS = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

/** Where a key moves the focus from option `i` of `n`, as the kit's segmented control moves it (Modes.tsx): the arrows step round, Home
 *  and End go to the ends. -1 for any other key, and for a key held with ⌘, ⌃ or ⌥, which stay the browser's and the app's. */
function stepTo(i: number, n: number, e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): number {
  if (e.altKey || e.ctrlKey || e.metaKey) return -1;
  if (e.key === "Home") return 0;
  if (e.key === "End") return n - 1;
  const step = STEP[e.key];
  return step === undefined ? -1 : (i + step + n) % n;
}

/** The id the options of a held switch are described by. The page draws one switch, so one id is enough, and the view stays a plain
 *  function of its props with no hook, which a test draws as it is. */
const HOLD_ID = "code-view-hold";
const SCOPE_ID = "code-view-scope";

export interface CodeViewSwitchViewProps {
  view: CodeView;
  onPick: (view: CodeView) => void;
  why?: string | undefined;
  /** Optional per-option tooltip override (e.g. lane header tooltips that state the Mac user account scope). */
  tips?: Readonly<Record<CodeView, string>> | undefined;
  /** Optional screen-reader scope description when the switch is not held. */
  scopeNote?: string | undefined;
  /** Called when the user attempts to switch while `why` is active so the caller can announce the reason. */
  onBlocked?: ((why: string) => void) | undefined;
}

/** The switch drawn from the view it shows, held for `why` when there is one. No store: a test draws it as it is and presses it. */
export function CodeViewSwitchView({ view, onPick, why, tips, scopeNote, onBlocked }: CodeViewSwitchViewProps) {
  const held = why !== undefined;
  const describedBy = held ? HOLD_ID : scopeNote ? SCOPE_ID : undefined;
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
            aria-describedby={describedBy}
            tabIndex={on ? 0 : -1}
            title={why ?? tips?.[o.view] ?? t(o.tip)}
            onClick={(e) => {
              if (on) return;
              if (held) {
                onBlocked?.(why);
                return;
              }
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
              if (to === i) return;
              if (held) {
                onBlocked?.(why);
                return;
              }
              const next = OPTIONS[to];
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
      {held ? (
        <span id={HOLD_ID} className="k-vh">
          {why}
        </span>
      ) : scopeNote ? (
        <span id={SCOPE_ID} className="k-vh">
          {scopeNote}
        </span>
      ) : null}
    </div>
  );
}

/** The switch on the Code page, following the choice wherever it is made. `why` holds it: the page gives one while a panel that a change
 *  of view would take away cannot safely go. */
export function CodeViewSwitch({ why }: { why?: string | undefined }) {
  return <CodeViewSwitchView view={useCodeView()} onPick={setCodeView} why={why} />;
}

export interface LaneViewSwitchViewProps {
  view: CodeView;
  onPick: (view: CodeView) => void;
  why?: string | undefined;
  unkept?: boolean | undefined;
  onRetrySave?: (() => boolean | void) | undefined;
  liveMessage?: string | undefined;
  onBlocked?: ((why: string) => void) | undefined;
}

/** Overflow menu for narrow lane headers (`@container lanehead (max-width: 679px)`), offering Simple / Developer radio items,
 *  the Mac user account scope note, any active hold reason, and persistence retry recovery. */
function LaneViewOverflow({
  view,
  onPick,
  why,
  unkept = false,
  onRetrySave,
  onBlocked,
}: Omit<LaneViewSwitchViewProps, "liveMessage">) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const landRef = useRef<"checked" | "first" | "last">("checked");
  const menuId = useId();
  const holdId = useId();
  const scopeId = useId();
  const errId = useId();
  const held = why !== undefined;

  const items = () => [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    const all = items();
    if (!all.length) return;
    if (landRef.current === "last") all[all.length - 1]?.focus();
    else if (landRef.current === "first") all[0]?.focus();
    else (all.find((el) => el.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
  }, [open]);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  const pick = (next: CodeView) => {
    if (next === view) {
      close(true);
      return;
    }
    if (held) {
      onBlocked?.(why);
      return;
    }
    flushSync(() => {
      onPick(next);
      setOpen(false);
    });
    triggerRef.current?.focus();
  };

  const retryFromOverflow = () => {
    let saved = false;
    flushSync(() => {
      saved = Boolean(onRetrySave?.());
      if (saved) setOpen(false);
    });
    if (saved) triggerRef.current?.focus();
  };

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open || !OVERFLOW_OPEN_KEYS.has(e.key)) return;
    e.preventDefault();
    landRef.current = e.key === "ArrowUp" ? "last" : e.key === "ArrowDown" ? "first" : "checked";
    setOpen(true);
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    const all = items();
    if (!all.length) return;
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (idx: number) => {
      e.preventDefault();
      all[(idx + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at < 0 ? 0 : at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? all.length - 1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <span className="k-menu-wrap lane-view-overflow">
      <button
        ref={triggerRef}
        type="button"
        className="ui-ib k-icon"
        aria-label={t("lane.viewSwitch.overflow")}
        title={why ?? t("lane.viewSwitch.overflowTip")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="lane-view-overflow"
        data-view={view}
        data-held={held ? "true" : undefined}
        onClick={() => {
          landRef.current = "checked";
          setOpen((v) => !v);
        }}
        onKeyDown={onTriggerKey}
      >
        <Icon name="dots" />
      </button>
      <Popover
        open={open}
        onClose={(reason) => close(reason === "escape")}
        role="menu"
        label={t("lane.viewSwitch.overflow")}
        id={menuId}
        side="bottom"
        align="right"
        width={256}
        fit
        className="k-menu lane-view-menu"
        onKeyDown={onMenuKey}
        testId="lane-view-overflow-menu"
      >
        <div ref={listRef} className="k-menu-list">
          <div className="lane-view-menu-h" role="presentation">
            {t("room.view")}
          </div>
          {OPTIONS.map((o) => {
            const on = o.view === view;
            return (
              <button
                key={o.view}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                className="k-mi lane-view-mi"
                aria-checked={on}
                aria-disabled={held || undefined}
                aria-describedby={held ? holdId : scopeId}
                title={why ?? t(o.laneTip)}
                onClick={() => pick(o.view)}
                data-testid={`lane-view-overflow-${o.id}`}
              >
                <span className="lane-view-mi-check" aria-hidden="true">
                  {on && <Icon name="check" size={14} />}
                </span>
                <span>{t(o.word)}</span>
              </button>
            );
          })}
          {held && (
            <p id={holdId} className="lane-view-menu-hold" role="note" data-testid="lane-view-overflow-hold">
              {why}
            </p>
          )}
          <hr className="k-menu-line" />
          <p id={scopeId} className="lane-view-menu-note" data-testid="lane-view-overflow-scope">
            {t("lane.viewSwitch.scope")}
          </p>
          {unkept && (
            <div className="lane-view-menu-err" data-testid="lane-view-overflow-unkept">
              <span id={errId}>{t("lane.viewSwitch.saveFailed")}</span>
              {onRetrySave && (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-describedby={errId}
                  className="lk"
                  onClick={retryFromOverflow}
                  data-testid="lane-view-overflow-retry"
                >
                  {t("lane.viewSwitch.retry")}
                </button>
              )}
            </div>
          )}
        </div>
      </Popover>
    </span>
  );
}

/** Presentational open-lane view switch: inline segmented control at full width, overflow menu on narrow headers,
 *  persistence error recovery, and one persistent polite live region for screen-reader announcements. */
export function LaneViewSwitchView({
  view,
  onPick,
  why,
  unkept = false,
  onRetrySave,
  liveMessage = "",
  onBlocked,
}: LaneViewSwitchViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const unkeptId = useId();
  const tips: Readonly<Record<CodeView, string>> = {
    owner: t("lane.viewSwitch.simpleTip"),
    developer: t("lane.viewSwitch.developerTip"),
  };
  const scope = t("lane.viewSwitch.scope");
  const retryInline = () => {
    let saved = false;
    flushSync(() => {
      saved = Boolean(onRetrySave?.());
    });
    if (saved) {
      wrapRef.current?.querySelector<HTMLButtonElement>('.lane-view-inline [role="radio"][aria-checked="true"]')?.focus();
    }
  };
  return (
    <div ref={wrapRef} className="lane-view-wrap" data-testid="lane-view-switch" data-view={view} data-held={why !== undefined ? "true" : undefined}>
      <div className="lane-view-inline">
        <CodeViewSwitchView view={view} onPick={onPick} why={why} tips={tips} scopeNote={scope} onBlocked={onBlocked} />
      </div>
      <LaneViewOverflow view={view} onPick={onPick} why={why} unkept={unkept} onRetrySave={onRetrySave} onBlocked={onBlocked} />
      {unkept && (
        <span className="lane-view-unkept" data-testid="lane-view-unkept" title={t("lane.viewSwitch.saveFailed")}>
          <span id={unkeptId} className="k-vh">
            {t("lane.viewSwitch.saveFailed")}
          </span>
          {onRetrySave && (
            <button type="button" className="lk lane-view-retry" aria-describedby={unkeptId} onClick={retryInline} data-testid="lane-view-retry">
              {t("lane.viewSwitch.retry")}
            </button>
          )}
        </span>
      )}
      <span className="k-vh" role="status" aria-live="polite" data-testid="lane-view-live">
        {liveMessage}
      </span>
    </div>
  );
}

/** Live Simple / Developer view switch for the main window's open lane header (UX G05, #1113). */
export function LaneViewSwitch({
  laneId,
  chatKey,
  laneDir,
}: {
  laneId: string;
  chatKey: string;
  laneDir: string | null;
}) {
  const view = useCodeView();
  const unkept = useCodeViewUnkept();
  const why = useLaneViewHold(laneId, chatKey, laneDir, view);
  const [liveMessage, setLiveMessage] = useState("");

  const announce = (msg: string) => {
    // Append a non-breaking space on repeated identical announcements so the live region always re-fires.
    setLiveMessage((prev) => (prev === msg ? `${msg}\u00a0` : msg));
  };

  const handlePick = (next: CodeView) => {
    setCodeView(next);
    if (codeViewUnkept()) announce(t("lane.viewSwitch.saveFailed"));
    else announce(t(next === "developer" ? "lane.viewSwitch.switchedDeveloper" : "lane.viewSwitch.switchedSimple"));
  };

  const handleRetrySave = (): boolean => {
    const ok = retrySaveCodeView();
    announce(t(ok ? "lane.viewSwitch.saved" : "lane.viewSwitch.saveFailed"));
    return ok;
  };

  return (
    <LaneViewSwitchView
      view={view}
      onPick={handlePick}
      why={why}
      unkept={unkept}
      onRetrySave={handleRetrySave}
      liveMessage={liveMessage}
      onBlocked={announce}
    />
  );
}
