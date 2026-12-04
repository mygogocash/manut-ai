// The one segmented switch: Home's 28px pill (the design canvas's .modes and .mode, app.css), drawn by controls.css's
// .ui-modes and .ui-mode. Moved here from apps/desktop/src/ui/Modes.tsx in item 321 (the desktop's file passes it on), so
// the kit's Segmented is this switch and not a second one. Settings' choices use it as radios in a radiogroup, so a
// screen reader says which of how many is chosen; Home's ask box draws the same classes on its pressed buttons. It
// replaced Settings' own 22px rectangles (`Seg`) in item 85h.
//
// The arrow keys move between the choices and choose, as a radio group's do (item 321); Home and End go to the ends.
// Each choice stays a stop of its own for Tab, as it always was.
import type { KeyboardEvent } from "react";

export interface ModesProps {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  /** what is being chosen, read out for the group */
  label: string;
  disabled?: boolean;
  testId?: string;
  /** More classes for the group: the kit's Segmented adds the board's hover, focus and disabled states with one. */
  className?: string;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function Modes({ value, options, onChange, label, disabled, testId, className }: ModesProps) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || e.altKey || e.ctrlKey || e.metaKey) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".ui-mode")];
    const from = buttons.findIndex((b) => b === document.activeElement);
    const at = from >= 0 ? from : options.findIndex((o) => o.value === value);
    const n = options.length;
    const step = STEP[e.key];
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : step !== undefined ? (at + step + n) % n : -1;
    const o = options[next];
    if (!o) return;
    e.preventDefault();
    buttons[next]?.focus();
    if (o.value !== value) onChange(o.value);
  };
  return (
    <div className={className ? `ui-modes ${className}` : "ui-modes"} role="radiogroup" aria-label={label} data-testid={testId} onKeyDown={move}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            className="ui-mode"
            disabled={disabled}
            onClick={() => !on && onChange(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
