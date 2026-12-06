// The checkbox (the board's "Checkbox" row): 18px, the strong edge, filled with the primary and a tick in its own ink
// when checked, so it is never shown by colour alone. It is the browser's own checkbox drawn by controls.css, so
// Space, the label's click and a screen reader's "checkbox, checked" all come with it.
export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean | undefined;
  testId?: string | undefined;
}

export function Checkbox(p: CheckboxProps) {
  return (
    <label className="k-check-row" data-disabled={p.disabled ? "" : undefined}>
      <input type="checkbox" className="k-check" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange(e.target.checked)} data-testid={p.testId} />
      <span>{p.label}</span>
    </label>
  );
}
