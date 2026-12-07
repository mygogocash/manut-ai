import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApi, type Shop } from "../../api";
import { isAuthError, routinesErrorText } from "../words";
import { failedRunsOf, waitingOf, waitingRepliesOf } from "./health";
import { offlineText } from "./offline";
import type { ShopPage } from "./pages";
import { OneShopFacts, OneShopHeader, OneShopLinks, PauseSection } from "./OneShopParts";
import type { HeldReply } from "./redact";
import { readingOf, type Reading } from "./rows";
import { OfflineBanner, ReadBanner } from "./screens";
import { consoleStrings } from "./strings";
import { failuresOf, shownTeamOf, useLive, usePageFocus, useShopReads, type Done } from "./oneShopState";
import { useNow } from "./useNow";
import "./console.css";

const W = consoleStrings;


/// How often the age of the oldest waiting approval is drawn again while the page is open and online: often enough that "under 1 min"
/// is not still there ten minutes later, and no request is made for it.
const AGE_TICK_MS = 15_000;

/// When a read came in, if it still supplies what the page shows. A read that failed after a good one hides its figures, so its old
/// time is not the time of anything on screen and does not go into the offline note.
function shownAt(read: Reading<unknown>): number | null {
  return read.status === "ok" ? read.at : null;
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
  const { routines, usage, actions } = useShopReads(shop, online, now);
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
  const live = useLive();
  const confirmed = done !== null;
  const { heading, opener, doneBox, askBox, focusOpener } = usePageFocus(asking, confirmed);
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
  const { view, team, health, acknowledgedAt } = shownTeamOf(done, read);
  const failedRuns = view ? failedRunsOf(view) : [];
  const waiting = actionsRead.status === "ok" ? waitingOf(actionsRead.value, now) : null;
  const waitingReplies = actionsRead.status === "ok" ? waitingRepliesOf(actionsRead.value) : [];
  // A card a send answered with is on screen while the read it was kept against is the one the rows are drawn from, so the offline
  // note counts its time as it counts a pause's answer. Once a newer read has come back, or the list could not be read again and its
  // rows are hidden, it is not, and its time is not the time of anything shown.
  const cardAnsweredAt =
    cardAnswer !== null && actionsRead.status === "ok" && actionsRead.value.includes(cardAnswer.on) ? cardAnswer.at : null;
  const { couldntRead } = failuresOf([routines.error, usage.error, actions.error]);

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
  }, [teamIsPaused, askBox, focusOpener]);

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
      <OneShopHeader name={shop.name} health={health} online={online} headingRef={heading} onBack={onBack} onRefresh={refresh} />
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

        <OneShopFacts
          shop={shop}
          online={online}
          now={now}
          team={team}
          routinesPending={routinesRead.status === "pending"}
          hasView={view !== null}
          failedRuns={failedRuns}
          actionsPending={actionsRead.status === "pending"}
          waiting={waiting}
          waitingReplies={waitingReplies}
          usageRead={usageRead}
          onCardAnswered={(on, at) => setCardAnswer({ on, at })}
          onRefused={onRefused}
        />

        <OneShopLinks shop={shop} onOpen={onOpen} />

        <PauseSection
          shop={shop}
          online={online}
          done={done}
          asking={asking}
          busy={busy}
          checking={checking !== null}
          pauseError={pauseError}
          paused={health.kind === "paused"}
          doneRef={doneBox}
          askRef={askBox}
          openerRef={opener}
          onAsk={() => setAsking(true)}
          onPause={(reason) => void pause(reason)}
          onCancel={closeAsk}
        />
      </div>
    </>
  );
}
