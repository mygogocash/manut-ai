import { useEffect, useRef } from "react";
import { useApi, type RoutinesView, type Shop, type Team } from "../../api";
import { formatIsoDate } from "../../format";
import { useLoad } from "../useLoad";
import { isAuthError } from "../words";
import { withDeadline } from "./deadline";
import { healthOf, type Health } from "./health";
import { heldReplies } from "./redact";

// The reads, the focus and the derivations of one shop's page, moved out of `OneShop` as they were, in the same order. The page
// keeps the pause's own state, which its effects and its answer depend on.

/// What a pause that went through left behind on the page.
export type Done = {
  /// The reason that was typed, which is shown back and never sent.
  reason: string;
  /// The team as the pause answered, or null when it did not say.
  team: Team | null;
  /// The routines read that was on screen when the pause answered: it says nothing about the pause, so only another read, made after it,
  /// may outdate the confirmation. A read is told from another by being a different object, not by its time, which two reads may share
  /// and a clock may take back.
  readBefore: RoutinesView | null;
  /// When the pause answered, in epoch milliseconds: the time of the team the page shows until a read made after it has come back.
  at: number;
  /// A read made after the pause has come back well. From then on the page is told what it read, and the pause's own answer is never
  /// asked again, even when a later read fails: it would bring back a team that the read after the pause had already corrected.
  superseded: boolean;
};

/// The page's three reads. Held while offline, as the table's reads are: an answer that lands after the browser went offline does not
/// move a page that says it is frozen, and the page reads again when the browser is back. Each read is given up on at the deadline, as
/// the table's are: a request that never comes back is a fact that could not be read, with the way to read again, and not a bar for
/// ever, and Pause is not kept off for ever by the read that checks a failed pause.
export function useShopReads(shop: Shop, online: boolean, now: number) {
  const api = useApi();
  const routines = useLoad(
    () => withDeadline((options) => api.getRoutines(shop.tenant, options)),
    `one:routines:${shop.tenant}`,
    { hold: !online },
  );
  // "Spend this month" is one Bangkok month's figure, so its read is keyed by the month: a page left open past midnight on the 1st
  // clears the old month's total, which would otherwise be called this month's until someone pressed Refresh, and reads again. The month
  // comes from the page's clock, which stands still while the browser is offline (`useNow`), so a frozen page keeps what it had; the
  // API still decides which month it answers for.
  const month = formatIsoDate(new Date(now).toISOString()).slice(0, 7);
  const usage = useLoad(
    () => withDeadline((options) => api.getModelUsage(shop.tenant, undefined, options)),
    `one:usage:${shop.tenant}:${month}`,
    { hold: !online },
  );
  // The only read that carries a reply's words, and the only way to count the approvals waiting and list them: the API has no route
  // that counts them (docs/decisions/332-redesign-console.md). Each reply is kept as its id, state, time and card alone as the answer
  // arrives (`heldReplies`), so what the page holds, and what its rows are drawn from, is states and times.
  const actions = useLoad(
    () => withDeadline(() => api.listActions(shop.tenant).then(heldReplies)),
    `one:actions:${shop.tenant}`,
    { hold: !online },
  );
  return { routines, usage, actions };
}

/// False once the page is gone, whether it was left or the key was forgotten. A pause that was on its way then is not applied to
/// the console, which may by now hold another key: a refusal of the old one must not turn the new session into Not staff.
export function useLive() {
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return live;
}

/// Where focus goes on this page: to the shop's name when it opens, back to the button that opened the ask when the ask closes
/// without pausing, and to the confirmation when the team is paused.
export function usePageFocus(asking: boolean, confirmed: boolean) {
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const doneBox = useRef<HTMLDivElement>(null);
  const askBox = useRef<HTMLDivElement>(null);
  const focusOpener = useRef(false);

  // The page opened on a click or a key, so a screen reader is taken to what it opened on.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  // When the ask closes without pausing, focus goes back to the button that opened it, and to the answer when it is paused. Offline that
  // button is off and cannot take focus, so focus goes to the shop's name, as it did when the page opened.
  useEffect(() => {
    if (asking || !focusOpener.current) return;
    focusOpener.current = false;
    const button = opener.current;
    if (button && !button.disabled) button.focus();
    else heading.current?.focus();
  }, [asking]);
  // The confirmation takes focus when it appears, and only then. `done` is replaced by a copy when a read made after the pause comes
  // back (`superseded`), and that must not pull focus back from wherever the operator has moved it since.
  useEffect(() => {
    if (confirmed) doneBox.current?.focus();
  }, [confirmed]);
  return { heading, opener, doneBox, askBox, focusOpener };
}

/// The team as the page shows it, from the routines read and the pause's answer.
export function shownTeamOf(done: Done | null, read: RoutinesView | null): {
  acknowledged: Team | null;
  view: RoutinesView | null;
  team: Team | null;
  health: Health;
  acknowledgedAt: number | null;
} {
  // What the pause answered with stands for the team until a read made after it has come back: while the read on screen is the one from
  // before the pause, and also while there is none, because the routines had not been read when the pause was made or could not be since.
  // The confirmation and the team do not disagree for as long as the read is slow, or fails; and once a newer read has come back, a
  // later one that fails leaves the team unread, and does not bring the pause's answer back.
  const acknowledged = done !== null && done.team !== null && !done.superseded && (read === null || read === done.readBefore) ? done.team : null;
  // The routines, which carry the failed runs, are only ever what was read; only their team is the acknowledged one.
  const view: RoutinesView | null = read !== null && acknowledged !== null ? { ...read, team: acknowledged } : read;
  const team: Team | null = view?.team ?? acknowledged;
  // A paused team is said before anything else about the shop, so it needs no read of the routines to be said.
  const health: Health = view === null && acknowledged?.paused ? { kind: "paused", since: acknowledged.since } : healthOf(view);
  // The team on screen is the pause's answer for as long as that stands, and the page says when it was read like any other fact.
  const acknowledgedAt = acknowledged !== null && done !== null ? done.at : null;
  return { acknowledged, view, team, health, acknowledgedAt };
}

/// Whether a read was refused the key, and whether another could not be read. A refusal is the console's to answer, not a page's.
export function failuresOf(errors: readonly unknown[]): { refused: boolean; couldntRead: boolean } {
  const refused = errors.some(isAuthError);
  return { refused, couldntRead: !refused && errors.some(Boolean) };
}
