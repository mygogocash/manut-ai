// The one segmented switch: Home's 28px pill (the design canvas's .modes and .mode, app.css), drawn by controls.css's
// .ui-modes and .ui-mode. Moved here from apps/desktop/src/ui/Modes.tsx in item 321 (the desktop's file passes it on), so
// the kit's Segmented is this switch and not a second one. Settings' choices use it as radios in a radiogroup, so a
// screen reader says which of how many is chosen; Home's ask box draws the same classes on its pressed buttons. It
// replaced Settings' own 22px rectangles (`Seg`) in item 85h.
//
// With `arrows` (the kit's Segmented), the arrow keys move between the choices and choose, as a radio group's do, and
// Home and End go to the ends (item 321). Without it, as on every page before item 321, each choice is a stop of its own
// for Tab and is chosen with a click, Enter or Space. The keys stay off there because some of these switches set a
// policy: an arrow on Settings' machine role would change the role as focus moved, and leaving "These projects only"
// empties its list. A page that moves to Segmented decides that per switch.
//
// One choice can be off on its own, with the reason (item 324: the new chat's "Make with Kit" needs a connection). It keeps
// its place in the Tab order and says why, as the kit's Button does with `why` (aria-disabled, not native disabled, so a
// keyboard or screen-reader user can still reach it and learn the reason); a press or an arrow key never chooses it.
import type { KeyboardEvent } from "react";

export interface ModesOption {
  value: string;
  label: string;
  /** This choice cannot be taken now; the others still can. */
  disabled?: boolean;
  /** Why it cannot: read with it by a screen reader and shown to the pointer. */
  why?: string;
}

export interface ModesProps {
  value: string;
  options: ModesOption[];
  onChange: (value: string) => void;
  /** what is being chosen, read out for the group */
  label: string;
  /** Optional element id describing the radio group (such as a live sample sentence under the row). */
  describedBy?: string;
  disabled?: boolean;
  testId?: string;
  /** More classes for the group: the kit's Segmented adds the board's hover, focus and disabled states with one. */
  className?: string;
  /** The arrow keys, Home and End move between the choices and choose. Off unless asked for, since choosing must not
   *  follow focus on a switch that sets a policy. */
  arrows?: boolean | undefined;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function Modes({ value, options, onChange, label, describedBy, disabled, testId, className, arrows }: ModesProps) {
  const off = (o: ModesOption | undefined) => !o || !!disabled || !!o.disabled;
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || e.altKey || e.ctrlKey || e.metaKey) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".ui-mode")];
    const from = buttons.findIndex((b) => b === document.activeElement);
    const at = from >= 0 ? from : options.findIndex((o) => o.value === value);
    const n = options.length;
    const step = STEP[e.key];
    // Home and End go to the first and last choice that can be taken; an arrow steps over a choice that is off, as a radio
    // group steps over a disabled radio
    let next = -1;
    if (e.key === "Home") next = options.findIndex((o) => !off(o));
    else if (e.key === "End") next = options.length - 1 - [...options].reverse().findIndex((o) => !off(o));
    else if (step !== undefined) {
      for (let i = 1; i <= n; i++) {
        const k = (at + step * i + n * i) % n;
        if (!off(options[k])) {
          next = k;
          break;
        }
      }
    }
    const o = options[next];
    if (!o || off(o)) return;
    e.preventDefault();
    buttons[next]?.focus();
    if (o.value !== value) onChange(o.value);
  };
  return (
    <div className={className ? `ui-modes ${className}` : "ui-modes"} role="radiogroup" aria-label={label} aria-describedby={describedBy} data-testid={testId} onKeyDown={arrows ? move : undefined}>
      {options.map((o) => {
        const on = o.value === value;
        // only this choice is off: it stays reachable and says why (the group's own `disabled` still turns every choice off)
        const alone = !disabled && !!o.disabled;
        const whyId = alone && o.why && testId ? `${testId}-${o.value}-why` : undefined;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            className="ui-mode"
            disabled={disabled}
            aria-disabled={alone || undefined}
            aria-describedby={whyId}
            title={alone ? o.why : undefined}
            onClick={() => !on && !off(o) && onChange(o.value)}
          >
            {/* the label alone unless a reason is read with it, so a choice that is not off is drawn as it always was */}
            {whyId ? (
              <>
                {o.label}
                <span id={whyId} className="k-vh">
                  {o.why}
                </span>
              </>
            ) : (
              o.label
            )}
          </button>
        );
      })}
    </div>
  );
}
