// What the app knows of Pause everyone, shared by the places that draw it (item 327): the banner over every page, and My team,
// which asks the question and reads the team's state itself. Whoever reads the team's state, or changes it, puts it here, so the
// banner is up the moment the team is paused and gone the moment it resumes, whichever page did it. Null while it is not known:
// no banner is drawn for a state nobody has read.
import { useSyncExternalStore } from "react";
import type { TeamState } from "../runtime/mission";

let current: TeamState | null = null;
const listeners = new Set<() => void>();

export const sharedPause = {
  get: (): TeamState | null => current,
  set(next: TeamState | null): void {
    // the same paused state read twice is no change: the banner's words do not run again
    if (next === current) return;
    current = next;
    listeners.forEach((l) => l());
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export function useSharedPause(): TeamState | null {
  return useSyncExternalStore(sharedPause.subscribe, sharedPause.get, sharedPause.get);
}
