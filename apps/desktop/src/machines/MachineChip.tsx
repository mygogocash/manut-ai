// The machine chip in the + menu (item 108e, docs/multi-machine.md, parts 5 and 12): where a new Chat with Kit goes. "This
// Mac" is what the menu has always done and what it says until the person picks otherwise; "Freest machine" or a machine by
// name sends the next Chat with Kit to New thread on a machine (NewMachineThread.tsx), where the pick is named again before
// Start. It is shown only while a machine is connected and this desktop holds Work there, and it is never changed by
// anything but the person's press: a machine that goes away while the menu is open leaves the chip saying "This Mac" again,
// so a thread is never sent where it was not shown.
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { Icon } from "../ui/icons";

export interface ChipTarget {
  readonly id: string;
  readonly name: string;
}

/** The chip's words for a choice: "This Mac", "Freest machine", or the machine's name. A choice whose machine is gone reads as
 *  "This Mac", which is also what `chipTarget` then sends. */
export function chipLabel(value: string, targets: readonly ChipTarget[]): string {
  if (value === "freest") return t("machines.chip.freest");
  const named = targets.find((x) => x.id === value);
  return named ? named.name || t("machines.unnamed") : t("machines.chip.this");
}

/** Where the next Chat with Kit goes: the chip's choice if it is still a machine this desktop may start on, else this Mac. */
export function chipTarget(value: string, targets: readonly ChipTarget[]): string {
  if (value === "freest") return targets.length > 0 ? "freest" : "this";
  return targets.some((x) => x.id === value) ? value : "this";
}

export function MachineChip({ targets, value, onChange }: { targets: readonly ChipTarget[]; value: string; onChange(value: string): void }) {
  const [open, setOpen] = useState(false);
  const shown = chipTarget(value, targets);
  // A machine that went away takes its choice with it.
  useEffect(() => {
    if (shown !== value) onChange(shown);
  }, [shown, value, onChange]);
  if (targets.length === 0) return null;
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <>
      <button type="button" role="menuitem" className="ss-item ss-at" aria-expanded={open} title={t("machines.chip.tip")} onClick={() => setOpen((v) => !v)} data-testid="session-machine" data-target={shown}>
        <span className="ss-ic" aria-hidden="true">
          <Icon name="monitor" />
        </span>
        <span className="ss-n" data-testid="session-machine-label">
          {chipLabel(shown, targets)}
        </span>
        <span className="ss-path">{t("machines.chip.on")}</span>
      </button>
      {open && (
        <div className="ss-folders" data-testid="session-machines">
          <button type="button" role="menuitem" className={`ss-item${shown === "this" ? " on" : ""}`} onClick={() => pick("this")} data-testid="session-machine-this">
            <span className="ss-n">{t("machines.chip.this")}</span>
          </button>
          {targets.length > 1 && (
            <button type="button" role="menuitem" className={`ss-item${shown === "freest" ? " on" : ""}`} onClick={() => pick("freest")} data-testid="session-machine-freest">
              <span className="ss-n">{t("machines.chip.freest")}</span>
            </button>
          )}
          {targets.map((x) => (
            <button key={x.id} type="button" role="menuitem" className={`ss-item${shown === x.id ? " on" : ""}`} onClick={() => pick(x.id)} data-testid="session-machine-pick" data-machine={x.id}>
              <span className="ss-n">{x.name || t("machines.unnamed")}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
