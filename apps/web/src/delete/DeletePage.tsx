import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiError, useApiSetup, type DeletionLifetimeHours, type DeletionRequester, type DeletionView } from "../api";
import { formatClock } from "../format";
import { ActionButton, LinkActions, LinkCard, LinkPage, LinkSkeleton } from "../ui/link";
import { linkLocale } from "../ui/locale";
import { CheckIcon } from "../ui/marks";
import { useOnline } from "../ui/online";
import { whenText } from "../ui/owner";
import { namesMatch } from "./confirm";
import { deleteStrings, type DeleteStrings } from "./strings";

/// The owner's deletion page, opened from a link in LINE, built like the approval page. It asks one thing: may
/// Manut AI delete everything it stores for the shop. It says what goes and that it can't be undone, and takes one
/// answer. The yes is the last step of something that can't be undone, so it is a `btn danger solid`, beside "Keep it", and
/// it turns on only once the shop's name has been typed (item 331, docs/design/redesign/flows/weblinks.md, "Confirm a delete
/// from a link"): a pause in front of the one call the page already made, never a second way to delete.
///
/// Every state is one centred card with one heading. The page keeps no power of its own: the link is the capability, so the
/// page never knows who is reading it, and there is no "not the owner" state to show.
///
/// After a yes the backend deletes at once, so the page usually lands straight on "deleted". If the deletion is
/// still under way it reads the request again every two seconds, for a while: a deletion that stopped part way is
/// finished by the Manut AI team, and the page says so, so it never needs to stay open.

const POLL_MS = 2000;
/// About a minute of reads. The page stops after these and its words already say that Manut AI finishes the job.
const MAX_POLLS = 30;

type Phase = "loading" | "loadError" | "invalid" | "linkExpired" | "ready";
type Busy = null | "delete" | "keep";

export function DeletePage({
  token,
  pollMs = POLL_MS,
  maxPolls = MAX_POLLS,
}: {
  token: string;
  pollMs?: number;
  maxPolls?: number;
}) {
  const { api, mode } = useApiSetup();
  const locale = linkLocale();
  const s = deleteStrings(locale);
  const online = useOnline();
  const [phase, setPhase] = useState<Phase>("loading");
  const [view, setView] = useState<DeletionView | null>(null);
  const [expiredBy, setExpiredBy] = useState<DeletionRequester | undefined>(undefined);
  const [expiredLifetimeHours, setExpiredLifetimeHours] = useState<DeletionLifetimeHours | undefined>(undefined);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [alreadyAnswered, setAlreadyAnswered] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [polls, setPolls] = useState(0);
  // The first press wins. State updates land after a render, so a second tap in the same moment would still see
  // enabled buttons; this ref closes that gap synchronously.
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    setExpiredBy(undefined);
    setExpiredLifetimeHours(undefined);
    api.getDeletion(token).then(
      (next) => {
        if (cancelled) return;
        setView(next);
        setPhase("ready");
      },
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 410) {
          setExpiredBy(err.deletionRequestedBy);
          setExpiredLifetimeHours(err.deletionLifetimeHours);
        }
        setPhase(phaseOf(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, token, loadAttempt]);

  // While the deletion is under way, read the request again until it is done or the reads run out. A failed read
  // counts as one; the words on the card hold either way.
  useEffect(() => {
    if (phase !== "ready" || view?.state !== "deleting" || polls >= maxPolls) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api.getDeletion(token).then(
        (next) => {
          if (cancelled) return;
          setView(next);
          setPolls((n) => n + 1);
        },
        () => {
          if (!cancelled) setPolls((n) => n + 1);
        },
      );
    }, pollMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, token, phase, view, polls, pollMs, maxPolls]);

  async function recoverFromDecisionError(err: unknown): Promise<void> {
    if (err instanceof ApiError) {
      if (err.status === 409) {
        const decided = err.deletionView ?? (await api.getDeletion(token).catch(() => null));
        if (decided) {
          setView(decided);
          setAlreadyAnswered(true);
          return;
        }
      }
      if (err.status === 410) {
        setExpiredBy(err.deletionRequestedBy ?? view?.requestedBy);
        setExpiredLifetimeHours(err.deletionLifetimeHours ?? view?.lifetimeHours);
        return setPhase("linkExpired");
      }
      if (err.status === 404) return setPhase("invalid");
    }
    // The answer may or may not have landed. Ask before letting the owner press again; a second press is safe
    // anyway, because the backend settles a decision once.
    try {
      const current = await api.getDeletion(token);
      setView(current);
      // Still waiting, but an answer may still be on its way: the call failed, not necessarily the request. The words say
      // only that the answer could not be confirmed, for a Delete forever and for a Keep it alike, and never what was or was
      // not deleted, not even "not yet" or, after a Keep it, "nothing was removed": the line stays on screen, the deletion
      // could run a moment after this read and cannot be undone, and an earlier lost Delete forever can run after a later
      // Keep it fails too, since the first valid decision wins and an earlier call is not cancelled.
      if (current.state === "awaiting_owner") setError(s.decisionFailed);
    } catch {
      setError(s.decisionUnclear);
    }
  }

  async function answer(approve: boolean): Promise<void> {
    if (inFlight.current || !view) return;
    inFlight.current = true;
    setBusy(approve ? "delete" : "keep");
    setError(null);
    try {
      setView(await api.decideDeletion(token, approve));
    } catch (err) {
      await recoverFromDecisionError(err);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  // The card, and the title of the tab it is in: the page's own until there is an answer, and each ending's heading.
  let title: string = s.documentTitle;
  let card: ReactNode;
  if (phase === "loading") card = <LinkSkeleton key="loading" label={s.loading} />;
  else if (phase === "loadError") {
    title = s.loadErrorTitle;
    card = (
      <LinkCard key="load-error" title={s.loadErrorTitle}>
        <p>{s.loadErrorBody}</p>
        <LinkActions>
          <ActionButton kind="primary" autoFocus onClick={() => setLoadAttempt((n) => n + 1)}>
            {s.tryAgain}
          </ActionButton>
        </LinkActions>
      </LinkCard>
    );
  } else if (phase === "invalid") {
    title = s.linkInvalidTitle;
    card = (
      <LinkCard key="invalid" title={s.linkInvalidTitle}>
        <p>{s.linkInvalidBody}</p>
      </LinkCard>
    );
  } else if (phase === "linkExpired") {
    title = s.linkExpiredTitle;
    card = (
      <LinkCard key="link-expired" title={s.linkExpiredTitle}>
        <p>{expiredLinkCopy(s, expiredBy, expiredLifetimeHours)}</p>
      </LinkCard>
    );
  } else if (view) {
    const shown = viewCard(s, view, { busy, error, offline: !online, onAnswer: (approve) => void answer(approve) });
    title = shown.title;
    card = (
      <>
        {alreadyAnswered && view.state !== "awaiting_owner" && (
          <div className="banner info" role="status">
            <span className="grow">{s.alreadyAnswered(view.decidedAt ? formatClock(view.decidedAt, s.locale) : null)}</span>
          </div>
        )}
        {shown.card}
      </>
    );
  }

  return (
    <LinkPage title={title} locale={locale} practice={mode === "fake" ? s.practiceMode : null}>
      {card}
    </LinkPage>
  );
}

/// Replacement wording for a 410 link_expired response. Only an operator-originated confirmation points solely to the
/// Manut AI team; for owner-originated or unattributed links, the page holds no session and cannot verify that the visitor
/// still has a linked owner account and verified email for Settings (for example, when the console reused a pending
/// owner confirmation after an owner unlink), so it keeps the Manut AI team route available alongside Settings.
function expiredLinkCopy(
  s: DeleteStrings,
  who: DeletionRequester | undefined,
  lifetimeHours: DeletionLifetimeHours | undefined,
): string {
  if (who === "operator") {
    if (lifetimeHours === 24) return s.operatorLinkExpiredBody;
    return s.operatorLinkExpiredBodyUnknown;
  }
  if (lifetimeHours === 1) return s.linkExpiredBody;
  if (lifetimeHours === 24) return s.linkExpiredBody24;
  return s.linkExpiredBodyUnknown;
}

function phaseOf(err: unknown): Phase {
  if (err instanceof ApiError && err.status === 404) return "invalid";
  if (err instanceof ApiError && err.status === 410) return "linkExpired";
  return "loadError";
}

/// What goes, naming only what the shop has: its details always, each count above zero, and the LINE connection
/// when there is one.
function goesList(s: DeleteStrings, view: DeletionView): string[] {
  const { goes } = view;
  return [
    s.goesDetails,
    ...(goes.messages > 0 ? [s.goesMessages(goes.messages)] : []),
    ...(goes.replies > 0 ? [s.goesReplies(goes.replies)] : []),
    ...(goes.payments > 0 ? [s.goesPayments(goes.payments)] : []),
    ...(goes.lineConnected ? [s.goesLine] : []),
  ];
}

/// A request's state as a card: its heading, which is also its tab's title, and the card that says it.
function viewCard(
  s: DeleteStrings,
  view: DeletionView,
  ask: { busy: Busy; error: string | null; offline: boolean; onAnswer: (approve: boolean) => void },
): { title: string; card: ReactNode } {
  const answeredAt = view.decidedAt ? <p className="hint">{s.answeredAt(formatClock(view.decidedAt, s.locale))}</p> : null;

  switch (view.state) {
    case "awaiting_owner":
      return {
        title: s.documentTitle,
        card: <AskCard key="ask" s={s} view={view} busy={ask.busy} error={ask.error} offline={ask.offline} onAnswer={ask.onAnswer} />,
      };
    case "deleting": {
      const title = s.deletingTitle(view.shopName);
      return {
        title,
        card: (
          <LinkCard key="deleting" title={title} ring>
            <p className="hint">{s.deletingHint}</p>
          </LinkCard>
        ),
      };
    }
    case "deleted": {
      const title = s.deletedTitle(view.shopName);
      return {
        title,
        card: (
          <LinkCard
            key="deleted"
            title={title}
            tag={
              <span className="tag ok">
                <CheckIcon />
                {s.deletedTag}
              </span>
            }
          >
            <p>{s.deletedBody}</p>
            {answeredAt}
          </LinkCard>
        ),
      };
    }
    case "declined": {
      const byOperator = view.requestedBy === "operator";
      return {
        title: s.keptTitle,
        card: (
          <LinkCard key="kept" title={s.keptTitle} tag={<span className="tag">{s.keptTag}</span>}>
            <p className="hint">{byOperator ? s.operatorKeptHint : s.keptHint}</p>
            {answeredAt}
          </LinkCard>
        ),
      };
    }
    case "expired": {
      const title = view.lifetimeHours === 1
        ? s.expiredTitle
        : view.lifetimeHours === 24
          ? s.expiredTitle24
          : s.unknownExpiredTitle;
      const hint = view.requestedBy === "operator" ? s.operatorExpiredHint : s.expiredHint;
      return {
        title,
        card: (
          <LinkCard key="expired" title={title} tag={<span className="tag">{s.expiredTag}</span>}>
            <p className="hint">{hint}</p>
          </LinkCard>
        ),
      };
    }
  }
}

/// The ask: what goes, that it can't be undone, the shop's name to type, and the two answers. The typed name is this card's
/// own and goes with it; it is never sent anywhere. Delete forever is off until it matches and while the phone is offline,
/// and both buttons are off while an answer is on its way, so the first press is the only one.
function AskCard({
  s,
  view,
  busy,
  error,
  offline,
  onAnswer,
}: {
  s: DeleteStrings;
  view: DeletionView;
  busy: Busy;
  error: string | null;
  offline: boolean;
  onAnswer: (approve: boolean) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const matches = namesMatch(typed, view.shopName);
  const working = busy !== null;
  const nameId = `${id}-name`;
  const helpId = `${id}-help`;
  const offlineId = `${id}-offline`;
  const intro = view.requestedBy === "owner"
    ? s.intro
    : view.requestedBy === "operator"
      ? s.operatorIntro
      : s.unknownIntro;
  return (
    <LinkCard title={s.title(view.shopName)} tag={<span className="tag">{s.kindTag}</span>}>
      <p>{intro}</p>
      <div>
        <p className="lc-strong">{s.whatGoes}</p>
        <ul>
          {goesList(s, view).map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <p className="lc-strong">{s.cantUndo}</p>
      {error && (
        <div className="banner err" role="alert">
          <span className="grow">{error}</span>
        </div>
      )}
      {offline && (
        <div className="banner warn" role="status" id={offlineId}>
          <span className="grow">{s.offline}</span>
        </div>
      )}
      <div className="field">
        <label htmlFor={nameId}>{s.nameLabel}</label>
        <input
          id={nameId}
          className="input"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          // The focus starts in the name field, as the flow says, so a keyboard or a screen reader starts where the
          // person types.
          autoFocus
          value={typed}
          // Read-only rather than disabled while an answer is on its way, so the field keeps its focus.
          readOnly={working}
          aria-describedby={helpId}
          onChange={(event) => setTyped(event.target.value)}
          // 16px keeps a phone from zooming in on the field.
          style={{ fontSize: 16 }}
        />
        <span id={helpId} className="help">
          {matches ? s.nameMatches : s.typeToEnable}
        </span>
      </div>
      <LinkActions>
        <ActionButton
          kind="danger"
          busy={busy === "delete"}
          busyLabel={s.deleting}
          disabled={working || offline || !matches}
          // A disabled button says why it is off: the connection when that is it, and the name when that is.
          aria-describedby={offline ? offlineId : helpId}
          onClick={() => onAnswer(true)}
        >
          {s.deleteAll}
        </ActionButton>
        <ActionButton kind="quiet" busy={busy === "keep"} busyLabel={s.keeping} disabled={working || offline} onClick={() => onAnswer(false)}>
          {s.keep}
        </ActionButton>
      </LinkActions>
      <p className="hint">{s.expiresHint(whenText(s, view.expiresAt))}</p>
    </LinkCard>
  );
}
