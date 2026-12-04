// The one segmented switch: Home's 28px pill (the design canvas's .modes and .mode, app.css), drawn by controls.css's
// .ui-modes and .ui-mode. Moved here from apps/desktop/src/ui/Modes.tsx in item 321 (the desktop's file passes it on), so
// the kit's Segmented is this switch and not a second one. Settings' choices use it as radios in a radiogroup, so a
// screen reader says which of how many is chosen; Home's ask box draws the same classes on its pressed buttons. It
// replaced Settings' own 22px rectangles (`Seg`) in item 85h.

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

export function Modes({ value, options, onChange, label, disabled, testId, className }: ModesProps) {
  return (
    <div className={className ? `ui-modes ${className}` : "ui-modes"} role="radiogroup" aria-label={label} data-testid={testId}>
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
