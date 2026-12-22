// What Needs you reads and does beyond its rows (item 362): whether the start's reads are over, Try again, "You answered N today", which
// groups are open, and J and K. Each is a hook so NeedsPage.tsx stays a view; the rules they apply are in needsStates.ts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { answeredToday, answersVersion, nextDayStartIn, subscribeAnswers } from "../app/answers";
import { workspaceZone } from "../lib/zone";
import { getStore, type AppState } from "../state/store";
import { asksRead, keysAreTheirs, memberKey, movedTo, stepOf, type AsksRead } from "./needsStates";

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
export function useRetry(workspace: string, read: AsksRead) {
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const turn = useRef(0);
  const busy = useRef(false);
  useLayoutEffect(() => {
    if (attempt && read !== "failed") setAttempt(0);
  }, [read, attempt]);
  useLayoutEffect(() => {
    setAttempt(0);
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
          setAttempt((n) => n + 1);
        }
      });
  }, []);
  return { retrying, retry, attempt };
}

/** The list covers every workspace. Include the local log once and use the selection while the list is unavailable.
 *  Refresh at the earliest midnight among the clocks in use, then arm the next one. */
export function useAnsweredToday({ list, current }: AppState["shops"]): number {
  useSyncExternalStore(subscribeAnswers, answersVersion, answersVersion);
  const local = workspaceZone(null);
  const clocks = useMemo(() => {
    const ids = new Set(list.length ? list.map((shop) => shop.id) : [current ?? ""]);
    ids.add("");
    return [...ids].map((id) => ({ id, zone: id ? workspaceZone(id) : local }));
  }, [list, current, local]);
  const [days, setDays] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const zones = new Set(clocks.map(({ zone }) => zone));
    const midnight = Math.min(...[...zones].map((zone) => nextDayStartIn(zone, now)));
    const h = setTimeout(() => setDays((n) => n + 1), midnight - now + 1_000);
    return () => clearTimeout(h);
  }, [clocks, days]);
  const now = Date.now();
  return clocks.reduce((sum, { id, zone }) => sum + answeredToday(id, now, zone), 0);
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

/** A regroup replaces the focused DOM node. Keep its identity until the new list is committed, including the extra
 *  render when the card needs its group opened. A normal blur (including leaving Try again) cancels restoration. */
export function useNeedsFocus(
  root: RefObject<HTMLElement | null>,
  rows: readonly { key: string; who: string; shop?: string }[],
  read: AsksRead,
  toggle: (key: string) => void,
) {
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    focused.current = null;
  }, [toggle]);
  useLayoutEffect(() => {
    const old = focused.current;
    const host = root.current;
    if (!old || old.isConnected || !host) return;
    focused.current = null;
    if (document.activeElement !== document.body || host.closest("[inert], [hidden], [aria-hidden='true']")) return;
    if (old.hasAttribute("data-retry") && read !== "ready") return;
    const stops = [...host.querySelectorAll<HTMLElement>(STOP)];
    const card = rows.find((r) => r.key === old.dataset.ask);
    const member = card ? memberKey(card) : old.dataset.member;
    const header = stops.find((stop) => stop.dataset.member === member && stop.hasAttribute("aria-expanded"));
    if (card && header?.getAttribute("aria-expanded") === "false") {
      focused.current = old;
      toggle(memberKey(card));
      return;
    }
    const same = card && stops.find((stop) => stop.closest<HTMLElement>("[data-ask]")?.dataset.ask === card.key);
    (same ?? header ?? stops.find((stop) => stop.closest<HTMLElement>("[data-member]")?.dataset.member === member) ?? stops[0] ?? host).focus();
  });
  return {
    onFocusCapture: (event: React.FocusEvent<HTMLElement>) => {
      focused.current = event.target.closest<HTMLElement>("[data-ask], [data-member], [data-retry]");
    },
    onBlurCapture: () => {
      focused.current = null;
    },
  };
}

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
      if (to < 0 || to === at) return;
      e.preventDefault();
      stops[to]?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [root]);
}
