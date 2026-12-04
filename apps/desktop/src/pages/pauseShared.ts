// What the app knows of Pause everyone, shared by the places that draw it (item 327): the banner over every page, and My team,
// which asks the question and reads the team's state itself. Whoever reads the team's state, or changes it, puts it here, so the
// banner is up the moment the team is paused and gone the moment it resumes, whichever page did it. Null while it is not known:
// no banner is drawn for a state nobody has read.
//
// An answer can arrive after a newer one. A read of the team that was sent before a Resume, or before an add, can be answered after
// it (the bridge pairs each answer with its own request, not with the order they were sent in), and its older "paused" would then
// put the banner back over a team that has resumed. So an operation (Pause, Resume, Add, Remove) says it has answered with `settle`,
// and a read, which takes the count with `mark` as it begins, is kept only while `since` says no operation has answered in between
// (CodeRabbit, 5 Dec 2026). A read an operation outran is not asked again: the operation's answer is the team as the runtime has it.
import { useSyncExternalStore } from "react";
import type { TeamState } from "../runtime/mission";

let current: TeamState | null = null;
let answered = 0;
const listeners = new Set<() => void>();

export const sharedPause = {
  get: (): TeamState | null => current,
  set(next: TeamState | null): void {
    // the same paused state read twice is no change: the banner's words do not run again
    if (next === current) return;
    current = next;
    listeners.forEach((l) => l());
  },
  /** A read is about to begin: the count it will be held against when it answers. */
  mark: (): number => answered,
  /** Whether no operation has answered since `mark`, so that a read which began then is still the newest word on the team. */
  since: (mark: number): boolean => answered === mark,
  /** What an operation found: the team as the runtime has it after the change. Every read that began before it is now older. */
  settle(next: TeamState): void {
    answered += 1;
    sharedPause.set(next);
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export function useSharedPause(): TeamState | null {
  return useSyncExternalStore(sharedPause.subscribe, sharedPause.get, sharedPause.get);
}
