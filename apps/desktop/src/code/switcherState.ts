// One held switcher outside React, so keydown and keyup cannot race a render.
import { useSyncExternalStore } from "react";
import { matches, type Chord } from "../app/keys";
import { changes } from "../lib/changes";
import { composing } from "../lib/ime";
import { restoreFocus } from "../palette/state";
import { laneRowsFrom, laneStoresNow, openLane } from "./Lanes";
import { bucketLanes, moveLaneCycle, startLaneCycle, type CycleEvent, type LaneBucketGroup, type LaneCycle } from "./switcherCycle";

interface Held { cycle: LaneCycle; groups: LaneBucketGroup[]; chord: Chord | null }
const listeners = changes();
let held: Held | null = null;
let from: HTMLElement | null = null;
export const laneSwitcherNow = () => held;
export const useLaneSwitcher = () => useSyncExternalStore(listeners.subscribe, laneSwitcherNow, laneSwitcherNow);

/** A palette opening has no held chord, so only an explicit pick commits it. */
export function openLaneSwitcher(chord: Chord | null = null, back = false): boolean {
  if (held) return false;
  const stores = laneStoresNow();
  const groups = bucketLanes(laneRowsFrom(stores, () => true));
  const cycle = startLaneCycle(groups.flatMap((g) => g.rows.map((r) => r.id)), stores.app.ui.view === "session" ? stores.app.ui.session : null, back);
  if (!cycle) return false;
  from = typeof document === "undefined" ? null : document.activeElement as HTMLElement | null;
  held = { cycle, groups, chord };
  listeners.emitSnapshot();
  return true;
}

export function changeLaneSwitcher(event: CycleEvent): void {
  if (!held) return;
  const next = moveLaneCycle(held.cycle, event);
  held = next.state ? { ...held, cycle: next.state } : null;
  if (!held) {
    const back = from;
    from = null;
    restoreFocus(back);
  }
  listeners.emitSnapshot();
  // The same press as Answer Kit. In particular, never replay a send or settle a card.
  if (next.open && laneRowsFrom(laneStoresNow(), () => true).some((r) => r.id === next.open)) openLane(next.open);
}

export const cancelLaneSwitcher = () => changeLaneSwitcher({ kind: "cancel" });

export function pickLaneSwitcher(id: string): void {
  if (!held?.cycle.ids.includes(id)) return;
  held = { ...held, cycle: { ...held.cycle, selected: id } };
  changeLaneSwitcher({ kind: "release" });
}

/** Modal while held: Esc cancels; only a fresh press advances, Shift reverses. */
export function onLaneSwitcherKey(e: KeyboardEvent): void {
  if (!held) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat || composing(e)) return;
  if (e.key === "Escape") cancelLaneSwitcher();
  // A person may bind Enter or an arrow itself. Its repeated chord cycles before convenience keys act.
  else if (held.chord && matches({ ...held.chord, shift: e.shiftKey }, e)) changeLaneSwitcher({ kind: "step", back: e.shiftKey && !held.chord.shift });
  else if (e.key === "Enter") changeLaneSwitcher({ kind: "release" });
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") changeLaneSwitcher({ kind: "step", back: e.key === "ArrowUp" });
}

/** Release of a required modifier commits, even if Shift or another modifier is still held. */
export function onLaneSwitcherRelease(e: KeyboardEvent): void {
  if (!held) return;
  const c = held.chord;
  // The Enter keyup after choosing the palette command must leave the list open.
  if (!c) return;
  const released = (c.meta && !e.metaKey) || (c.ctrl && !e.ctrlKey) || (c.alt && !e.altKey);
  const noModifier = !c.meta && !c.ctrl && !c.alt;
  if (released || (noModifier && e.code === c.code)) changeLaneSwitcher({ kind: "release" });
}
