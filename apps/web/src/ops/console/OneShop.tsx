import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApi, type RoutinesView, type Shop, type Team, type WorkerMember } from "../../api";
import { formatIsoDate, formatStamp } from "../../format";
import { useLoad } from "../useLoad";
import { isAuthError, memberName, routinesErrorText, runText, shopsWords } from "../words";
import { Pending, SpendCell, StateCell, Unreadable } from "./cells";
import { withDeadline } from "./deadline";
import { ageText, failedRunsOf, healthOf, waitingOf, waitingRepliesOf, type Health } from "./health";
import { ArrowLeftIcon } from "./icons";
import { offlineText } from "./offline";
import { OPEN_ORDER, type ShopPage } from "./pages";
import { PauseAsk } from "./PauseAsk";
import { heldReplies, type HeldReply } from "./redact";
import { readingOf, spendOf, type Reading } from "./rows";
import { OfflineBanner, ReadBanner } from "./screens";
import { consoleStrings } from "./strings";
import { useNow } from "./useNow";
import { WaitingReplies } from "./WaitingReplies";
import "./console.css";

const W = consoleStrings;

const MEMBERS: readonly WorkerMember[] = ["nam", "pim", "ton"];

/// What a pause that went through left behind on the page.
type Done = {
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

/// How often the age of the oldest waiting approval is drawn again while the page is open and online: often enough that "under 1 min"
/// is not still there ten minutes later, and no request is made for it.
const AGE_TICK_MS = 15_000;

/// When a read came in, if it still supplies what the page shows. A read that failed after a good one hides its figures, so its old
/// time is not the time of anything on screen and does not go into the offline note.
function shownAt(read: Reading<unknown>): number | null {
  return read.status === "ok" ? read.at : null;
}

/// A member's state as the team has it: off when its shop turned it off, paused with the whole team, on otherwise.
function memberState(team: Team, member: WorkerMember): { label: string; className: string } {
  if (!team.members.includes(member)) return { label: W.oneShop.teamOff, className: "tag" };
  return team.paused ? { label: W.shops.state.paused, className: "tag warn" } : { label: W.oneShop.teamOn, className: "tag ok" };
}

/// One shop, in the redesign's words: how its team is, what failed last and why, the approvals waiting by how long they have
/// waited, and this month's spend, then the one thing an operator may do to the shop, pause its team, with a reason. Everything is
/// counts, states and reasons: no message, no customer's name and no file is read onto this page, and there is no button to
/// approve, send or spend for the shop. The one send here is not the shop's: each approval waiting may offer to send its owner's
/// own card again, to the owner, where it may not have arrived (`WaitingReplies`, the owner's choice of 5 Dec 2026). Each fact is
/// read by itself, so a slow or failed one never hides another, and a fact is a bar while it is read and "Could not be read" when it
/// could not be, never a zero or an OK that nobody said.
export function OneShop({ shop, online, onBack, onOpen, onRefused, onReloadShop, recordStale }: {
  shop: Shop;
  online: boolean;
  onBack: () => void;
  /// Opens another of the console's pages on this shop.
  onOpen: (page: ShopPage) => void;
  /// The API refused the key: the console draws nothing more.
  /// Reads the shop record again. Refresh asks for it with the rest because the owner may have linked LINE while this page was open,
  /// and the first send of a card is offered only for an owner linked on the record this page was given.
  onReloadShop?: () => void;
  /// That read failed: the record shown is the one from before.
  recordStale?: boolean;
  onRefused: () => void;
}) {
  const api = useApi();
  const now = useNow(AGE_TICK_MS, online);
  // Held while offline, as the table's reads are: an answer that lands after the browser went offline does not move a page that
  // says it is frozen, and the page reads again when the browser is back. Each read is given up on at the deadline, as the table's are:
  // a request that never comes back is a fact that could not be read, with the way to read again, and not a bar for ever, and Pause is
  // not kept off for ever by the read that checks a failed pause.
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
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pauseError, setPauseError] = useState<string | null>(null);
  /// Set once the team is paused (see `Done`, and below).
  const [done, setDone] = useState<Done | null>(null);
  /// The newest card an approval's send answered with: when it came, and the reply of the read it was kept against (`WaitingReplies`).
  /// The newest is enough: a row shows the card it was answered with until a newer read of the list replaces every reply, so while the
  /// newest answer is shown no other is newer, and once it is not, none answered before it is shown either.
  const [cardAnswer, setCardAnswer] = useState<{ on: HeldReply; at: number } | null>(null);
  const routinesOnScreen = useRef(routines.data);
  routinesOnScreen.current = routines.data;
  /// A pause that failed is being checked: the team is read again, and Pause is not offered until that read has answered, so a
  /// pause that was made but whose answer was lost is not asked for a second time on the strength of a page that still says On.
  /// It holds how many routines reads had come back when the pause failed, or null when nothing is being checked.
  const [checking, setChecking] = useState<number | null>(null);
  const routinesReads = useRef(routines.reads);
  routinesReads.current = routines.reads;
  /// What became of a failed pause is not known until the team has been read well since, and the banner for a read that failed does
  /// not say that nothing was changed while it is not.
  const [unsure, setUnsure] = useState(false);
  /// False once the page is gone, whether it was left or the key was forgotten. A pause that was on its way then is not applied to
  /// the console, which may by now hold another key: a refusal of the old one must not turn the new session into Not staff.
  const live = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const doneBox = useRef<HTMLDivElement>(null);
  const askBox = useRef<HTMLDivElement>(null);
  const focusOpener = useRef(false);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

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
  const confirmed = done !== null;
  useEffect(() => {
    if (confirmed) doneBox.current?.focus();
  }, [confirmed]);
  useEffect(() => {
    if ([routines.error, usage.error, actions.error].some(isAuthError)) onRefused();
  }, [routines.error, usage.error, actions.error, onRefused]);

  const routinesRead = readingOf(routines);
  const usageRead = readingOf(usage);
  const actionsRead = readingOf(actions);
  const read = routinesRead.status === "ok" ? routinesRead.value : null;
  // A read made after the pause has come back well: the pause's own answer has done its work and is not asked again (`Done.superseded`).
  // Set in the render, so that no drawing of the page can show the old answer after the read that corrected it.
  if (done !== null && !done.superseded && read !== null && read !== done.readBefore) setDone({ ...done, superseded: true });
  // What the pause answered with stands for the team until a read made after it has come back: while the read on screen is the one from
  // before the pause, and also while there is none, because the routines had not been read when the pause was made or could not be since.
  // The confirmation and the team do not disagree for as long as the read is slow, or fails; and once a newer read has come back, a
  // later one that fails leaves the team unread, and does not bring the pause's answer back.
  const acknowledged = done !== null && done.team !== null && !done.superseded && (read === null || read === done.readBefore) ? done.team : null;
  // The team on screen is the pause's answer for as long as that stands, and the page says when it was read like any other fact.
  const acknowledgedAt = acknowledged !== null && done !== null ? done.at : null;
  // The routines, which carry the failed runs, are only ever what was read; only their team is the acknowledged one.
  const view: RoutinesView | null = read !== null && acknowledged !== null ? { ...read, team: acknowledged } : read;
  const team: Team | null = view?.team ?? acknowledged;
  // A paused team is said before anything else about the shop, so it needs no read of the routines to be said.
  const health: Health = view === null && acknowledged?.paused ? { kind: "paused", since: acknowledged.since } : healthOf(view);
  const failedRuns = view ? failedRunsOf(view) : [];
  const waiting = actionsRead.status === "ok" ? waitingOf(actionsRead.value, now) : null;
  const waitingReplies = actionsRead.status === "ok" ? waitingRepliesOf(actionsRead.value) : [];
  // A card a send answered with is on screen while the read it was kept against is the one the rows are drawn from, so the offline
  // note counts its time as it counts a pause's answer. Once a newer read has come back, or the list could not be read again and its
  // rows are hidden, it is not, and its time is not the time of anything shown.
  const cardAnsweredAt =
    cardAnswer !== null && actionsRead.status === "ok" && actionsRead.value.includes(cardAnswer.on) ? cardAnswer.at : null;
  const refused = [routines.error, usage.error, actions.error].some(isAuthError);
  const couldntRead = !refused && [routines.error, usage.error, actions.error].some(Boolean);

  // The confirmation is about one pause. A read made after it that shows the team on again (the owner resumed it, and Refresh was
  // pressed) has outdated it, so it goes and the pause button comes back, rather than staying hidden behind a note that is no
  // longer true. The read that was on screen when the pause was acknowledged, and a read that failed, change nothing here.
  const readPaused = read ? read.team.paused : null;
  useEffect(() => {
    if (done === null || read === done.readBefore || readPaused !== false) return;
    setDone(null);
  }, [done, read, readPaused]);

  // The read after a failed pause has answered or failed, and Pause may be asked for again. It is told by another read having come
  // back, not by what it says, which may be what the read before it said.
  useEffect(() => {
    if (checking !== null && routines.reads > checking) setChecking(null);
  }, [checking, routines.reads]);

  // The team has been read well since the pause failed, so what became of it is known, whichever way it went.
  useEffect(() => {
    if (unsure && checking === null && read !== null) setUnsure(false);
  }, [unsure, checking, read]);

  // A team found paused, by the read after a failed pause or because another operator paused it, has nothing to ask: the ask and its
  // error are put away, so they do not come back with the team when it is on again.
  const teamIsPaused = health.kind === "paused";
  // A layout effect, so it runs while the ask is still on screen and before the browser paints: if the keyboard is in the ask (on Cancel,
  // while the read was on its way), focus goes to the shop's name and not to nothing, and focus that the operator had already moved
  // elsewhere is left where it is.
  useLayoutEffect(() => {
    if (!teamIsPaused) return;
    if (askBox.current?.contains(document.activeElement)) focusOpener.current = true;
    setAsking(false);
    setPauseError(null);
  }, [teamIsPaused]);

  function refresh() {
    onReloadShop?.();
    routines.reload();
    usage.reload();
    actions.reload();
  }

  async function pause(reason: string) {
    setBusy(true);
    setPauseError(null);
    try {
      const team = await api.pauseTeam({ tenant: shop.tenant });
      if (!live.current) return;
      setDone({ reason, team: team ?? null, readBefore: routinesOnScreen.current, at: Date.now(), superseded: false });
      setUnsure(false);
      setAsking(false);
      routines.reload();
    } catch (error) {
      if (!live.current) return;
      if (isAuthError(error)) {
        onRefused();
      } else {
        setPauseError(routinesErrorText(error, "change"));
        // The answer may have been lost on its way back, with the pause made: the team is read again, and Pause waits for that read,
        // so the page shows what is true (paused, and nothing to ask) before anyone tries again.
        setChecking(routinesReads.current);
        setUnsure(true);
        routines.reload();
      }
    } finally {
      if (live.current) setBusy(false);
    }
  }

  function closeAsk() {
    focusOpener.current = true;
    setPauseError(null);
    setAsking(false);
  }

  return (
    <>
      <div className="top">
        <button type="button" className="btn ghost" onClick={onBack}>
          <ArrowLeftIcon />
          {W.oneShop.back}
        </button>
        <h1 ref={heading} tabIndex={-1}>
          {shop.name}
        </h1>
        <StateCell state={health} />
        <div className="acts">
          <button type="button" className="btn ghost" disabled={!online} onClick={refresh}>
            {W.shops.refresh}
          </button>
        </div>
      </div>
      <div className="con-one">
        {online ? null : (
          <OfflineBanner>
            {offlineText(shownAt(routinesRead), shownAt(usageRead), shownAt(actionsRead), acknowledgedAt, cardAnsweredAt)}
          </OfflineBanner>
        )}
        {couldntRead ? (
          <ReadBanner tone="warn" tryAgain={W.oneShop.tryAgain} onTryAgain={refresh} disabled={!online}>
            {unsure || done !== null || teamIsPaused ? W.oneShop.couldntLoadNeutral : W.oneShop.couldntLoad}
          </ReadBanner>
        ) : null}
        {recordStale ? (
          <ReadBanner tone="warn" tryAgain={W.oneShop.tryAgain} onTryAgain={() => onReloadShop?.()} disabled={!online}>
            {W.oneShop.recordStale}
          </ReadBanner>
        ) : null}

        <dl className="con-list">
          <div>
            <dt>{W.oneShop.team}</dt>
            <dd>
              {team !== null ? (
                <>
                  <span className={team.paused ? "tag warn" : "tag ok"}>{team.paused ? W.shops.state.paused : W.oneShop.teamOn}</span>
                  {team.paused && team.since ? W.oneShop.since(formatStamp(team.since, now)) : null}
                  <ul className="con-members">
                    {MEMBERS.map((member) => {
                      const state = memberState(team, member);
                      return (
                        <li key={member}>
                          {memberName(member)} <span className={state.className}>{state.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : routinesRead.status === "pending" ? (
                <Pending />
              ) : (
                <Unreadable />
              )}
            </dd>
          </div>

          {failedRuns.length > 0 ? (
            failedRuns.map((failed) => (
              <div key={failed.routineId}>
                <dt>{failed.name}</dt>
                <dd>
                  {W.oneShop.failedAt(formatStamp(failed.run.at, now))}
                  {runText(failed.run) ? ` · ${runText(failed.run)}` : ""}
                </dd>
              </div>
            ))
          ) : (
            <div>
              <dt>{W.oneShop.failedRuns}</dt>
              <dd>
                {routinesRead.status === "pending" ? <Pending /> : view === null ? <Unreadable /> : W.oneShop.noFailedRuns}
              </dd>
            </div>
          )}

          <div>
            <dt>{W.oneShop.approvals}</dt>
            <dd>
              {actionsRead.status === "pending" ? (
                <Pending />
              ) : waiting === null ? (
                <Unreadable />
              ) : waiting.count === 0 ? (
                W.oneShop.noApprovals
              ) : (
                <>
                  {W.oneShop.approvalsValue(waiting.count, ageText(waiting.oldestMs ?? 0))}
                  <WaitingReplies
                    replies={waitingReplies}
                    shop={shop}
                    online={online}
                    now={now}
                    onCardAnswered={(on, at) => setCardAnswer({ on, at })}
                    onRefused={onRefused}
                  />
                </>
              )}
            </dd>
          </div>

          <div>
            <dt>{W.oneShop.spend}</dt>
            <dd>
              <SpendCell spend={spendOf(usageRead)} full />
            </dd>
          </div>
        </dl>

        <div className="con-links" role="group" aria-label={W.oneShop.pages}>
          {OPEN_ORDER.map((page) => (
            <button
              key={page}
              type="button"
              className="lk"
              aria-label={shopsWords.openLabel(shopsWords.open[page], shop.name)}
              onClick={() => onOpen(page)}
            >
              {shopsWords.open[page]}
            </button>
          ))}
        </div>

        {done !== null ? (
          <div ref={doneBox} className="banner ok con-done" role="status" tabIndex={-1}>
            <p>{W.pause.done(shop.name)}</p>
            <p>{W.pause.yourReason(done.reason)}</p>
            <p>{W.pause.ownerNotTold}</p>
            <p>{W.pause.resumeWhere}</p>
          </div>
        ) : asking ? (
          // Before the paused note, so that the ask is still there for the one frame in which the team is found paused and the page
          // puts it away (above), and can tell where the keyboard is.
          <PauseAsk
            ref={askBox}
            shop={shop.name}
            busy={busy}
            checking={checking !== null}
            error={pauseError}
            offline={!online}
            onPause={(reason) => void pause(reason)}
            onCancel={closeAsk}
          />
        ) : health.kind === "paused" ? (
          <div className="con-done">
            <p>{W.pause.alreadyPaused}</p>
            <p className="mut">{W.pause.resumeWhere}</p>
          </div>
        ) : (
          <div className="con-acts">
            <button
              ref={opener}
              type="button"
              className="btn danger solid"
              disabled={!online}
              aria-describedby={online ? undefined : "con-offline-why"}
              onClick={() => setAsking(true)}
            >
              {W.pause.button}
            </button>
            {online ? null : (
              <span id="con-offline-why" className="mut">
                {W.offline.actionsOff}
              </span>
            )}
          </div>
        )}
      </div>
    </>
  );
}
