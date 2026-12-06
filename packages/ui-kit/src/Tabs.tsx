// Tabs (the board's "Tab" row): an underline under the chosen one, which is also bold, so it is never shown by colour
// alone. The keys are a tab list's (WAI-ARIA, choosing as the focus moves): the chosen tab is the list's one stop for
// Tab, the arrows move between the tabs that can be chosen and choose, and Home and End go to the ends. The panel under
// them is TabPanel, named by the chosen tab.
import type { KeyboardEvent, ReactNode } from "react";

export interface TabOption {
  value: string;
  label: string;
  disabled?: boolean | undefined;
}

export interface TabsProps {
  /** What the tabs choose between, read as the list's name. */
  label: string;
  value: string;
  options: TabOption[];
  onChange: (value: string) => void;
  /** The tabs' and the panel's ids are made from it, so TabPanel with the same base is the one they control. */
  idBase: string;
  testId?: string | undefined;
}

const tabId = (base: string, value: string) => `${base}-tab-${value}`;
const panelId = (base: string) => `${base}-panel`;

export function Tabs({ label, value, options, onChange, idBase, testId }: TabsProps) {
  const open = options.filter((o) => !o.disabled);
  // the one stop for Tab: the chosen tab, or the first that can be chosen when none is
  const stop = options.some((o) => o.value === value && !o.disabled) ? value : open[0]?.value;
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const focused = e.currentTarget.ownerDocument.activeElement;
    const from = open.findIndex((o) => tabId(idBase, o.value) === focused?.id);
    const at = from === -1 ? open.findIndex((o) => o.value === stop) : from;
    const n = open.length;
    const next =
      e.key === "ArrowRight" ? (at + 1) % n : e.key === "ArrowLeft" ? (at - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    const o = open[next];
    if (!o) return;
    e.preventDefault();
    onChange(o.value);
    e.currentTarget.ownerDocument.getElementById(tabId(idBase, o.value))?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="k-tabs" onKeyDown={move} data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          id={tabId(idBase, o.value)}
          type="button"
          role="tab"
          className="k-tab"
          aria-selected={o.value === value}
          aria-controls={panelId(idBase)}
          tabIndex={o.value === stop ? 0 : -1}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The panel under Tabs with the same `idBase`, named by its chosen tab. */
export function TabPanel({ idBase, value, children }: { idBase: string; value: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={panelId(idBase)} aria-labelledby={tabId(idBase, value)} tabIndex={0}>
      {children}
    </div>
  );
}
