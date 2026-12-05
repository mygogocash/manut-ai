// What the app knows of Pause everyone, shared by the places that draw it (item 327): the banner over every page, and My team,
// which asks the question and reads the team's state itself. Whoever reads the team's state, or changes it, puts it here, so the
// banner is up the moment the team is paused and gone the moment it resumes, whichever page did it. Null while it is not known:
// no banner is drawn for a state nobody has read.
//
// A team is a shop's. A person who owns more than one shop switches between them, and the runtime's team ops (`team.state`,
// `team.pause`, `team.resume`, `team.add`, `team.remove`) name no shop: each acts on the shop the runtime shows when it takes the request. The
// runtime shows a shop before the app does, so until the app has seen a switch end the store refuses a team read or write, and a switch waits
// for the writes on their way (state/createStore.ts `whileShown`). So
// what is kept here is kept for the shop it was read for (`shops.current`, null where the runtime shows no shops), and a place asks
// for the shop it is drawing: the banner of one shop is never drawn over another, and a late answer for the shop that was left
// cannot take the place of the one now shown (CodeRabbit, 5 Dec 2026).
//
// An answer can arrive after a newer one. A read of the team that was sent before a Resume, or before an add, can be answered after
// it (the bridge pairs each answer with its own request, not with the order they were sent in), and its older "paused" would then
// put the banner back over a team that has resumed. So an operation (Pause, Resume, Add, Remove) says it has answered with `settle`,
// and a read, which takes the count with `mark` as it begins, is kept only while `since` says no operation has answered for that
// shop in between (CodeRabbit, 5 Dec 2026). A read an operation outran is not asked again: the operation's answer is the team as the
// runtime has it.
import { useSyncExternalStore } from "react";
import type { TeamState } from "../runtime/mission";

/** The shop a team is of: the one the switcher shows (`shops.current`), or null where the runtime shows no shops. */
export type PauseShop = string | null;

/** What a read takes as it begins: the shop it is for, and how many operations of that shop had answered. */
export interface PauseMark {
  shop: PauseShop;
  answered: number;
}

// A shop id is never empty, so the empty key is the runtime that shows no shops.
const keyOf = (shop: PauseShop): string => shop ?? "";

const teams = new Map<string, TeamState>();
const answered = new Map<string, number>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export const sharedPause = {
  /** The team's state as last read for `shop`, or null while nobody has read it. */
  get: (shop: PauseShop): TeamState | null => teams.get(keyOf(shop)) ?? null,
  set(next: TeamState | null, shop: PauseShop): void {
    const key = keyOf(shop);
    // the same state read twice is no change: the banner's words do not run again
    if ((teams.get(key) ?? null) === next) return;
    if (next === null) teams.delete(key);
    else teams.set(key, next);
    tell();
  },
  /** A read of `shop`'s team is about to begin: the count it will be held against when it answers. */
  mark: (shop: PauseShop): PauseMark => ({ shop, answered: answered.get(keyOf(shop)) ?? 0 }),
  /** Whether no operation has answered for the mark's shop since the mark, so that a read which began then is still the newest word on it. */
  since: (mark: PauseMark): boolean => (answered.get(keyOf(mark.shop)) ?? 0) === mark.answered,
  /** What an operation found: `shop`'s team as the runtime has it after the change. Every read of that shop that began before it is now older. */
  settle(next: TeamState, shop: PauseShop): void {
    answered.set(keyOf(shop), (answered.get(keyOf(shop)) ?? 0) + 1);
    sharedPause.set(next, shop);
  },
  /** Forgets every shop's team, as a test starts from nothing. */
  clear(): void {
    if (teams.size === 0 && answered.size === 0) return;
    teams.clear();
    answered.clear();
    tell();
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

/** The team's state for the shop a place is drawing, and null for a shop whose team nobody has read, whatever another shop's holds. */
export function useSharedPause(shop: PauseShop): TeamState | null {
  return useSyncExternalStore(
    sharedPause.subscribe,
    () => sharedPause.get(shop),
    () => sharedPause.get(shop),
  );
}
