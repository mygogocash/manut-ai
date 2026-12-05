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
import type { Load } from "./load";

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
const memberOps = new Map<string, { issued: number; settled: number }>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

function keep(next: TeamState, shop: PauseShop): void {
  answered.set(keyOf(shop), (answered.get(keyOf(shop)) ?? 0) + 1);
  sharedPause.set(next, shop);
}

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
    // A whole-team answer (Resume everyone, Add, Remove) is newer than every member operation issued before it answered, so a member
    // answer still on its way is a team without this change and is dropped (CodeRabbit, 5 Dec 2026).
    const o = memberOps.get(keyOf(shop));
    if (o) o.settled = o.issued;
    keep(next, shop);
  },
  /** A member Pause or Resume of `shop` is about to be sent: its place in the order the operations were issued, for `settleMember`. */
  issueMember(shop: PauseShop): number {
    const o = memberOps.get(keyOf(shop)) ?? { issued: 0, settled: 0 };
    o.issued += 1;
    memberOps.set(keyOf(shop), o);
    return o.issued;
  },
  /** What a member operation found, unless an operation issued after it has already answered: the bridge can answer out of order, and the
   *  older answer is a team without the newer hold. True when it was kept (CodeRabbit, 5 Dec 2026). */
  settleMember(next: TeamState, shop: PauseShop, order: number): boolean {
    const o = memberOps.get(keyOf(shop));
    if (o && order <= o.settled) return false;
    if (o) o.settled = order;
    keep(next, shop);
    return true;
  },
  /** Forgets every shop's team, as a test starts from nothing. */
  clear(): void {
    memberOps.clear();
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

/** What My team keeps once a read of its own answers, or null to keep what it has. Its own answer, while it worked and no operation has
 *  answered for the shop since it began (`fresh`). The shared team, when an operation answered meanwhile, whose answer is the team; or when the
 *  read failed and another place (the banner) put the shop's team in the shared place while it was out (`seen` is what was there as it began),
 *  so a "could not read" is not drawn over a team that was just read. Its own failure otherwise: a shared team that was there before the read
 *  began is no answer to it, and taking it would hide that the read failed behind an older team (CodeRabbit, 5 Dec 2026). */
export function pageRead(r: Load<TeamState>, i: { fresh: boolean; seen: TeamState | null; latest: TeamState | null }): Load<TeamState> | null {
  if (i.fresh && r.kind === "ready") return r;
  if (i.latest && (!i.fresh || i.latest !== i.seen)) return { kind: "ready", value: i.latest };
  return i.fresh ? r : null;
}

/** A read of My team as it answers: what the page keeps (`pageRead`), and its team put in the shared place for the banner, in the one step
 *  that finds no operation has answered for the shop since the read began. The page once put whatever it drew there from an effect after the
 *  draw, which no `since` held, so a Resume that answered between the read being taken and that effect could have the older paused team put
 *  back over it, and the banner offer Resume again (CodeRabbit, 5 Dec 2026). */
export function pageReadDone(r: Load<TeamState>, at: PauseMark, seen: TeamState | null): Load<TeamState> | null {
  const fresh = sharedPause.since(at);
  const next = pageRead(r, { fresh, seen, latest: sharedPause.get(at.shop) });
  if (fresh && r.kind === "ready") sharedPause.set(r.value, at.shop);
  return next;
}

/** The shared team My team takes in place of its own when the shared place changes, or null to keep its own. A page that could not read takes
 *  it, as one that holds an older team does; a page still loading waits for its own read, which follows at once (CodeRabbit, 5 Dec 2026). */
export function adoptShared(state: Load<TeamState>, latest: TeamState | null): TeamState | null {
  if (!latest || state.kind === "loading") return null;
  return state.kind === "ready" && state.value === latest ? null : latest;
}

/** The team's state for the shop a place is drawing, and null for a shop whose team nobody has read, whatever another shop's holds. */
export function useSharedPause(shop: PauseShop): TeamState | null {
  return useSyncExternalStore(
    sharedPause.subscribe,
    () => sharedPause.get(shop),
    () => sharedPause.get(shop),
  );
}
