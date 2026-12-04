import { useEffect, useRef, useState } from "react";
import { useApi, type RoutinesView, type Shop, type WorkerMember } from "../../api";
import { formatStamp } from "../../format";
import { useLoad } from "../useLoad";
import { isAuthError, memberName, routinesErrorText, runText, shopsWords } from "../words";
import { Pending, SpendCell, StateCell, Unreadable } from "./cells";
import { ageText, failedRunsOf, waitingOf } from "./health";
import { ArrowLeftIcon } from "./icons";
import { OPEN_ORDER, type ShopPage } from "./pages";
import { PauseAsk } from "./PauseAsk";
import { readingOf, spendOf, stateOf } from "./rows";
import { OfflineBanner, ReadBanner } from "./screens";
import { consoleStrings } from "./strings";
import "./console.css";

const W = consoleStrings;

const MEMBERS: readonly WorkerMember[] = ["nam", "pim", "ton"];

/// A member's state as the team has it: off when its shop turned it off, paused with the whole team, on otherwise.
function memberState(view: RoutinesView, member: WorkerMember): { label: string; className: string } {
  if (!view.team.members.includes(member)) return { label: W.oneShop.teamOff, className: "tag" };
  return view.team.paused ? { label: W.shops.state.paused, className: "tag warn" } : { label: W.oneShop.teamOn, className: "tag ok" };
}

/// One shop, in the redesign's words: how its team is, what failed last and why, the approvals waiting by how long they have
/// waited, and this month's spend, then the one thing an operator may do to it, pause its team, with a reason. Everything is
/// counts, states and reasons: no message, no customer's name and no file is read onto this page, and there is no button to
/// approve, send or spend for the shop. Each fact is read by itself, so a slow or failed one never hides another, and a fact is
/// a bar while it is read and "Could not be read" when it could not be, never a zero or an OK that nobody said.
export function OneShop({ shop, online, offlineNote, onBack, onOpen, onRefused }: {
  shop: Shop;
  online: boolean;
  /// What the offline banner says, while the browser is offline.
  offlineNote: string;
  onBack: () => void;
  /// Opens another of the console's pages on this shop.
  onOpen: (page: ShopPage) => void;
  /// The API refused the key: the console draws nothing more.
  onRefused: () => void;
}) {
  const api = useApi();
  const routines = useLoad(() => api.getRoutines(shop.tenant), `one:routines:${shop.tenant}`);
  const usage = useLoad(() => api.getModelUsage(shop.tenant), `one:usage:${shop.tenant}`);
  const actions = useLoad(() => api.listActions(shop.tenant), `one:actions:${shop.tenant}`);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pauseError, setPauseError] = useState<string | null>(null);
  /// The reason that was typed, once the team is paused.
  const [done, setDone] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const doneBox = useRef<HTMLDivElement>(null);
  const focusOpener = useRef(false);

  // The page opened on a click or a key, so a screen reader is taken to what it opened on.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  // When the ask closes without pausing, focus goes back to the button that opened it, and to the answer when it is paused.
  useEffect(() => {
    if (asking || !focusOpener.current) return;
    focusOpener.current = false;
    opener.current?.focus();
  }, [asking]);
  useEffect(() => {
    if (done !== null) doneBox.current?.focus();
  }, [done]);
  useEffect(() => {
    if ([routines.error, usage.error, actions.error].some(isAuthError)) onRefused();
  }, [routines.error, usage.error, actions.error, onRefused]);

  const routinesRead = readingOf(routines);
  const usageRead = readingOf(usage);
  const actionsRead = readingOf(actions);
  const view = routinesRead.status === "ok" ? routinesRead.value : null;
  const health = stateOf(routinesRead);
  const failedRuns = view ? failedRunsOf(view) : [];
  const waiting = actionsRead.status === "ok" ? waitingOf(actionsRead.value, Date.now()) : null;
  const refused = [routines.error, usage.error, actions.error].some(isAuthError);
  const couldntRead = !refused && [routines.error, usage.error, actions.error].some(Boolean);

  function refresh() {
    routines.reload();
    usage.reload();
    actions.reload();
  }

  async function pause(reason: string) {
    setBusy(true);
    setPauseError(null);
    try {
      await api.pauseTeam({ tenant: shop.tenant });
      setDone(reason);
      setAsking(false);
      routines.reload();
    } catch (error) {
      if (isAuthError(error)) onRefused();
      else setPauseError(routinesErrorText(error, "change"));
    } finally {
      setBusy(false);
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
        {online ? null : <OfflineBanner>{offlineNote}</OfflineBanner>}
        {couldntRead ? (
          <ReadBanner tone="warn" tryAgain={W.oneShop.tryAgain} onTryAgain={refresh} disabled={!online}>
            {W.oneShop.couldntLoad}
          </ReadBanner>
        ) : null}

        <dl className="con-list">
          <div>
            <dt>{W.oneShop.team}</dt>
            <dd>
              {routinesRead.status === "pending" ? (
                <Pending />
              ) : view === null ? (
                <Unreadable />
              ) : (
                <>
                  <span className={view.team.paused ? "tag warn" : "tag ok"}>
                    {view.team.paused ? W.shops.state.paused : W.oneShop.teamOn}
                  </span>
                  {view.team.paused && view.team.since ? W.oneShop.since(formatStamp(view.team.since)) : null}
                  <ul className="con-members">
                    {MEMBERS.map((member) => {
                      const state = memberState(view, member);
                      return (
                        <li key={member}>
                          {memberName(member)} <span className={state.className}>{state.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </dd>
          </div>

          {failedRuns.length > 0 ? (
            failedRuns.map((failed) => (
              <div key={failed.routineId}>
                <dt>{failed.name}</dt>
                <dd>
                  {W.oneShop.failedAt(formatStamp(failed.run.at))}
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
                W.oneShop.approvalsValue(waiting.count, ageText(waiting.oldestMs ?? 0))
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
            <p>{W.pause.yourReason(done)}</p>
            <p>{W.pause.ownerNotTold}</p>
            <p>{W.pause.resumeWhere}</p>
          </div>
        ) : health.kind === "paused" ? (
          <div className="con-done">
            <p>{W.pause.alreadyPaused}</p>
            <p className="mut">{W.pause.resumeWhere}</p>
          </div>
        ) : asking ? (
          <PauseAsk shop={shop.name} busy={busy} error={pauseError} offline={!online} onPause={(reason) => void pause(reason)} onCancel={closeAsk} />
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
