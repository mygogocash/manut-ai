// The on/off switch (the design system's Switch; the board's "Switch" row): 44 by 28, the track the strong edge when
// off and the primary when on, the thumb sliding on the Switch move. It changes a setting at once, with nothing else to
// save, and its label names the thing that is on ("Faces move"), not the action. A switch that spends money or reaches
// customers is not a switch: it is an approval, through packages/approval-core.
//
// While the change saves (`busy`) a ring turns beside it and a press waits; with a reason it cannot change (`why`) it
// stays focusable and says the reason, as the kit's Button does.
import { useId } from "react";
import { Spinner } from "./Spinner";

export interface SwitchProps {
  on: boolean;
  onChange: (on: boolean) => void;
  /** The thing that is on or off, shown beside it and read as its name. */
  label: string;
  /** The row around it already shows the name: read it, don't show it twice. */
  hideLabel?: boolean | undefined;
  disabled?: boolean | undefined;
  /** It can't change now, and the reason is not plain. */
  why?: string | undefined;
  /** The change is saving. */
  busy?: boolean | undefined;
  testId?: string | undefined;
}

export function Switch(p: SwitchProps) {
  const id = useId();
  const held = Boolean(p.busy) || p.why !== undefined;
  return (
    <span className="k-switch-row" data-disabled={p.disabled || p.why !== undefined ? "" : undefined}>
      {p.busy ? <Spinner size={12} tone="current" /> : null}
      <button
        id={id}
        type="button"
        role="switch"
        className="k-switch"
        aria-checked={p.on}
        aria-label={p.hideLabel ? p.label : undefined}
        aria-disabled={held || undefined}
        aria-busy={p.busy || undefined}
        aria-describedby={p.why !== undefined ? `${id}-why` : undefined}
        title={p.why}
        disabled={p.disabled && !held ? true : undefined}
        onClick={() => {
          if (!held) p.onChange(!p.on);
        }}
        data-testid={p.testId}
      />
      {p.hideLabel ? null : (
        <label htmlFor={id} className="k-switch-label">
          {p.label}
        </label>
      )}
      {p.why !== undefined ? (
        <span id={`${id}-why`} className="k-vh">
          {p.why}
        </span>
      ) : null}
    </span>
  );
}
