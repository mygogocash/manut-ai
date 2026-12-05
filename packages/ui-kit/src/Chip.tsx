// The chip (the board's "Chip" and "Chip, selected" rows): a choice, a filter or a suggestion in a 28px pill. A chip
// that is a choice or a filter says whether it is on (aria-pressed) and is filled with the primary when it is, so it is
// never shown by colour alone; one that only acts ("Try …") leaves `on` out and is a plain button.
import type { ButtonHTMLAttributes, ReactNode } from "react";

/** What a chip may carry beside its look, so a screen never needs a button of its own to say them: a tooltip, a name for a
 *  chip with no words of its own, the key that does the same (item 328: the Code pane's chips have keys), and the host's
 *  own `data-*` marks. Nothing here changes how the chip looks or what it does. */
export type ChipExtra = Pick<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "aria-label" | "aria-keyshortcuts"> & {
  [K in `data-${string}`]?: string | undefined;
};

export interface ChipProps extends ChipExtra {
  children: ReactNode;
  /** On or off, for a chip that is a choice or a filter. */
  on?: boolean | undefined;
  onClick: () => void;
  disabled?: boolean | undefined;
  testId?: string | undefined;
}

export function Chip({ children, on, onClick, disabled, testId, ...extra }: ChipProps) {
  return (
    <button type="button" {...extra} className="k-chip" aria-pressed={on} disabled={disabled} onClick={onClick} data-testid={testId}>
      {children}
    </button>
  );
}
