// What Needs you reads and does beyond its rows (item 362): whether the start's reads are over, Try again, "You answered N today", which
// groups are open, and J and K. Each is a hook so NeedsPage.tsx stays a view; the rules they apply are in needsStates.ts.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { answeredToday, answersVersion, nextDayStartIn, subscribeAnswers } from "../app/answers";
import { workspaceZone } from "../lib/zone";
import { getStore, type AppState } from "../state/store";
import { asksRead, keysAreTheirs, movedTo, stepOf, type AsksRead } from "./needsStates";

/** Where the read of what is waiting stands: the store's own state, and whether the start's reads are over (`resumed`, which the store
 *  settles once whether they worked or not). Until then an empty list is not "Nothing needs you". */
export function useAsksRead(s: AppState): AsksRead {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    // A late answer changes nothing (rule 1): a page that closed before the start ended is not written to.
    let live = true;
    void getStore().resumed.then(() => {
      if (live) setStarted(true);
    });
    return () => {
      live = false;
    };
  }, []);
  return asksRead(s, started);
}

/** Try again: reads what the page could not read (the store's `rereadAsks`) and says so while it does. A press while a read is on its
 *  way does nothing, so two presses make one read; a read that ends after the page closed, after a workspace switch, or after another
 *  read began changes nothing (CodeRabbit rules 1, 2 and 5). */
export function useRetry(workspace: string): { retrying: boolean; retry: () => void } {
  const [retrying, setRetrying] = useState(false);
  const turn = useRef(0);
  const busy = useRef(false);
  useEffect(() => {
    turn.current += 1;
    busy.current = false;
    setRetrying(false);
    return () => {
      turn.current += 1;
      busy.current = false;
    };
  }, [workspace]);
  const retry = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    const mine = (turn.current += 1);
    setRetrying(true);
    getStore()
      .actions.rereadAsks()
      .catch(() => false)
      .finally(() => {
        // Cleared whatever happened, in finally (rule 2); only the active retry clears busy and the view, so a slow retry from
        // an earlier workspace can neither unlock nor clear the current workspace's retry (rules 1 and 5).
        if (turn.current === mine) {
          busy.current = false;
          setRetrying(false);
        }
      });
  }, []);
  return { retrying, retry };
}

/** How many answers the person gave in `workspace` today, in the workspace's own zone (lib/zone.ts `workspaceZone`), read again when an
 *  answer is recorded or forgotten and at the next midnight there, so a page left open past midnight does not call yesterday's answers today's. */
export function useAnsweredToday(workspace: string): number {
  useSyncExternalStore(subscribeAnswers, answersVersion, answersVersion);
  const zone = workspaceZone(workspace || null);
  // How many midnights this page has seen: each one re-reads the count and arms the timer for the next.
  const [days, setDays] = useState(0);
  useEffect(() => {
    // The longest a timer may wait is about 24.8 days; a day is far under it.
    const wait = nextDayStartIn(zone, Date.now()) - Date.now();
    const h = setTimeout(() => setDays((n) => n + 1), Math.max(1_000, wait + 1_000));
    return () => clearTimeout(h);
  }, [zone, days]);
  return answeredToday(workspace, Date.now(), zone);
}

/** The groups the person opened, kept for one workspace: a switch of workspace starts them all closed again (rule 5). */
export function useOpenGroups(workspace: string): { open: ReadonlySet<string>; toggle: (key: string) => void } {
  const [held, setHeld] = useState<{ workspace: string; keys: ReadonlySet<string> }>({ workspace, keys: new Set() });
  const keys = held.workspace === workspace ? held.keys : new Set<string>();
  const toggle = useCallback(
    (key: string) =>
      setHeld((now) => {
        const was = now.workspace === workspace ? now.keys : new Set<string>();
        const next = new Set(was);
        if (!next.delete(key)) next.add(key);
        return { workspace, keys: next };
      }),
    [workspace],
  );
  return { open: keys, toggle };
}

/** What a step lands on: a card's open button, or a group's heading, in the order the page draws them. */
const STOP = "[data-need-stop]";

/** J and K move the focus from one card to the next and back, wherever the focus is on the page, and never while the person is typing in
 *  a field or working in a dialog or menu. `root` holds the cards. The key is taken only when something was moved to, and the focus goes
 *  to the card's own button, so its ring shows (a press of a key is keyboard use, which is when a focus ring is drawn). */
export function useNeedsKeys(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const step = stepOf(e);
      if (step === null || keysAreTheirs(e.target) || keysAreTheirs(document.activeElement)) return;
      const host = root.current;
      // a page that is not in front (inert, hidden) has no keys
      if (!host || host.closest("[inert], [hidden], [aria-hidden='true']")) return;
      const stops = [...host.querySelectorAll<HTMLElement>(STOP)];
      const active = document.activeElement;
      // the focus may be on a card's other button (Look first): that card is the one it is on
      const at = stops.findIndex((s) => s === active || s.closest("li[data-ask]")?.contains(active));
      const to = movedTo(stops.length, at, step);
      if (to < 0) return;
      e.preventDefault();
      stops[to]?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root]);
}
