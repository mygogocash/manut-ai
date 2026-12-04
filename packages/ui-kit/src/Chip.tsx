// The chip (the board's "Chip" and "Chip, selected" rows): a choice, a filter or a suggestion in a 28px pill. A chip
// that is a choice or a filter says whether it is on (aria-pressed) and is filled with the primary when it is, so it is
// never shown by colour alone; one that only acts ("Try …") leaves `on` out and is a plain button.
import type { ReactNode } from "react";

export interface ChipProps {
  children: ReactNode;
  /** On or off, for a chip that is a choice or a filter. */
  on?: boolean | undefined;
  onClick: () => void;
  disabled?: boolean | undefined;
  testId?: string | undefined;
}

export function Chip(p: ChipProps) {
  return (
    <button type="button" className="k-chip" aria-pressed={p.on} disabled={p.disabled} onClick={p.onClick} data-testid={p.testId}>
      {p.children}
    </button>
  );
}
