// Needs you: every approval and question waiting on the person, in any member's chat, thread or terminal session,
// newest first. It is the sidebar's old Needs-you strip made a page, built from the strip's own pieces
// (src/sidebar/Needs.tsx). Each ask is one card, as the design canvas's Needs you draws a decision (Approvals.dc.html):
// who asks, what they do and since when it waits, with its amber mark (the colour of waiting for a person) saying which
// kind it is; then what is asked as the kit's 17px line, with the exact action under it, whole; then Look first, which
// opens that chat with the ask scrolled into view and focused, as the strip did and ⌘J still does. So does the card
// itself. With several shops, every shop's asks are here together, and each card names its shop (docs/several-shops.md).
// Nothing is approved from this list: an ask settles on its card in the chat, its one place (Home alone offers Approve,
// for a plain command, through the same path). The board draws Approve on each card here; the app keeps the decision of
// 24 Nov 2026 (docs/decisions.md) that an owner reads the card before approving, so Look first is the card's one action.
//
// The flow's states (item 362, docs/design/redesign/flows/approvals.md, "Needs you"; the calls are in docs/decisions/362-needs-you-states.md):
// while the start's reads are not over an empty list shows two skeleton cards and never "Nothing needs you"; when the team could not be read
// the page says "Couldn't load what's waiting" with Try again, above whatever cards it already holds, which a failed read never takes away;
// past twenty asks the cards are grouped by member with counts (needsStates.ts); a card whose chat is gone says so; J and K move between
// the cards (needsHooks.ts); and with nothing waiting the page says how many asks the person answered today.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Banner, Button, Skeleton } from "@manut/ui-kit";
import { draftGen } from "../app/draftScope";
import { t } from "../i18n";
import { focusIfLost } from "../lib/focusLost";
import { createRuntime, runtimeKind, type RuntimeAdapter } from "../runtime";
import type { HelperPlace } from "../runtime/people";
import { askFrom, askText, chatTarget, getStore, isSessionChat, selectAsks, shopName, useStore, type Actions, type ApprovalItem, type AppState, type Ask } from "../state/store";
import { ReviewDialog } from "../chat/cards/ReviewDialog";
import { hasUncertainOperation, operationLedgerVersion, subscribeOperationLedger } from "../chat/cards/reconcileOp";
import { checkApprovalStatus } from "../chat/cards/respond";
import { useNow } from "../elsewhere/useNow";
import { AskLine, age } from "../sidebar/Needs";
import { MenuIcon } from "../sidebar/menuIcons";
import { SessionFace } from "../sessions/SessionFace";
import { getSessions, useSessions } from "../sessions/sessions";
import { useWorkflows, type LiveRun } from "../workflows/runner";
import type { RunRec } from "../workflows/history";
import { agentDef, isTerminalRec, termFallbackName, type AgentInfo, type SessionRec } from "../sessions/agents";
import { pickTitle } from "../sessions/titles";
import { terminalMark } from "../sessions/terminalState";
import { TermRowMark } from "../sessions/TermRowMark";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import { AccessChangedNotice, type AccessChangedNoticeProps } from "./AccessChangedNotice";
import {
  cachedHelperPlace,
  canActOnApproval,
  createNoticeTracker,
  denialMessage,
  deriveStoreAccessSnapshot,
  detectAccessTransition,
  forgetHelperPlace,
  isDepartedCode,
  recordNotice,
  rememberHelperPlace,
  type AccessTransition,
  type HelperAccessSnapshot,
} from "./helperAccess";
import { actClass, askLines } from "./home";
import { whenText } from "./job";
import { Empty, MenuPageFrame } from "./MenuPage";
import { useAnsweredToday, useAsksRead, useNeedsFocus, useNeedsKeys, useOpenGroups, useRetry } from "./needsHooks";
import { groupByMember, isGrouped, memberKey, type AsksRead } from "./needsStates";
import "./needs.css";

/** One ask as its row shows it. */
export interface NeedRow {
  key: string;
  /** Milliseconds for ordering terminal observations together with chat asks. */
  at?: number;
  /** who asks: the member's name, or a terminal session's folder and agent */
  who: string;
  kind: "approval" | "clarify" | "terminal" | "workflow";
  /** the ask in one line, `code` in backticks */
  text: string;
  /** how long it has waited ("now", "3m") */
  age: string;
  face: ReactNode;
  open: () => void;
  /** what the member who asks does ("Customer messages"); none for a terminal session */
  role?: string;
  /** the shop the ask comes from, when the runtime shows several */
  shop?: string;
  /** the ask in its card's words (an approval's title, or the question) */
  title?: string;
  /** the exact action an approval names, as its card shows it */
  action?: string | null;
  /** the action is shown whole, as its card shows it: a browser write's sentence, never cut or scrolled away */
  whole?: boolean;
  /** when it was asked ("09:14", "Yesterday 18:40"), beside how long ago */
  asked?: string;
  /** The chat it came from is gone, and the ask still waits (a workflow's ask whose lane was closed): the card says so, and has nothing to
   *  open, since the place it would open is not there. Set only where that is known, never from the absence of a face. */
  gone?: boolean;
  /** Set when helper access restrictions or an unconfirmed refresh make this approval read-only (#1134). */
  restricted?: string;
  /** Set when a prior approval attempt lost its acknowledgment and requires read-only Check status (#1153, UX B02). */
  uncertain?: string;
  /** Opens the focused accessible review dialog directly from Needs you (#1152, UX B01). */
  review?: (trigger: HTMLElement | null) => void;
  /** Reconciles an uncertain lost-ack operation read-only without resending (#1153, UX B02). */
  checkStatus?: () => void;
  /** True while a Check status lookup is in flight for this row (#1153). */
  checkingStatus?: boolean;
}

/** Newest first; asks of the same moment keep their order. The store lists them oldest first, for ⌘J. */
export function newestFirst(asks: readonly Ask[]): Ask[] {
  return [...asks].sort((a, b) => b.ts - a.ts);
}

/** The rows for every open ask in the store, newest first, each opening its chat on the ask.
 *  When `access` is provided for a helper workspace (or failed access refresh), approval actions are recomputed fail-closed (#1134). */
export function needRows(
  s: AppState & Actions,
  nowMs: number,
  access?: HelperAccessSnapshot | null,
  onReview?: (bot: string, item: ApprovalItem, trigger: HTMLElement | null) => void,
  onCheckStatus?: (bot: string, item: ApprovalItem) => void,
  checkMeta?: { readonly checkingKey: string | null; readonly notes: Readonly<Record<string, string>> },
): NeedRow[] {
  return newestFirst(selectAsks(s)).map((a) => {
    const { title, action, whole } = askLines(a.item);
    const role = isSessionChat(a.bot) ? "" : (s.bots.find((b) => b.name === chatTarget(a.bot).bot)?.description ?? "");
    const rowKey = `${a.bot}:${a.item.id}`;
    let restricted: string | undefined;
    if (
      access &&
      a.item.kind === "approval" &&
      (access.role !== "owner" || access.refreshFailed) &&
      (!a.item.shop || a.item.shop.id === access.shop)
    ) {
      const decision = canActOnApproval(access, a.item);
      if (!decision.allowed) restricted = denialMessage(decision.reason, access);
    }
    const uncertain =
      a.item.kind === "approval" && hasUncertainOperation(a.bot, a.item.request_id, a.item.shop?.id);
    const uncertainNote = uncertain ? (checkMeta?.notes[rowKey] ?? t("card.stage.unconfirmed")) : undefined;
    const canOpenReview =
      onReview !== undefined &&
      !restricted &&
      !uncertain &&
      a.item.kind === "approval" &&
      !a.item.outdated &&
      a.item.choices.includes("once");
    const runCheckStatus =
      uncertain && !restricted && a.item.kind === "approval"
        ? () => {
            if (onCheckStatus) {
              onCheckStatus(a.bot, a.item as ApprovalItem);
              return;
            }
            let liveStore: Pick<ReturnType<typeof getStore>, "getState"> & {
              actions: Partial<Pick<Actions, "rereadAsks" | "reloadBots">>;
            };
            try {
              liveStore = getStore();
            } catch {
              liveStore = { getState: () => s, actions: s };
            }
            void checkApprovalStatus(liveStore, a.bot, a.item as ApprovalItem);
          }
        : undefined;
    return {
      key: rowKey,
      at: a.ts * 1000,
      who: askFrom(s, a.bot),
      kind: a.item.kind,
      text: askText(a.item),
      age: age(a.ts, nowMs),
      face: isSessionChat(a.bot) ? <SessionFace chatKey={a.bot} size={32} /> : <Avatar bot={a.bot} size={32} live />,
      open: () => void s.jumpToAsk(a.bot, a.item.id),
      ...(role ? { role } : {}),
      ...(a.item.kind === "approval" && a.item.shop ? { shop: shopName(s, a.item.shop) } : {}),
      title,
      action,
      ...(whole ? { whole: true } : {}),
      asked: whenText(a.ts, nowMs),
      ...(restricted ? { restricted } : {}),
      ...(uncertainNote && !restricted ? { uncertain: uncertainNote } : {}),
      ...(canOpenReview ? { review: (trigger: HTMLElement | null) => onReview(a.bot, a.item as ApprovalItem, trigger) } : {}),
      ...(runCheckStatus ? { checkStatus: runCheckStatus } : {}),
      ...(checkMeta?.checkingKey === rowKey ? { checkingStatus: true } : {}),
    };
  });
}

/** A terminal wait opens the terminal only. Its permission prompt stays the CLI's own decision. */
export function terminalNeedRows(list: readonly SessionRec[], agents: AgentInfo[] | null, nowMs: number, open: (id: string) => void): NeedRow[] {
  return list.filter((r) => isTerminalRec(agents, r) && terminalMark(r)?.status === "needs_you")
    .sort((a, b) => b.terminalState!.at - a.terminalState!.at)
    .map((r) => ({
      key: `terminal:${r.id}`, at: r.terminalState!.at, who: pickTitle(r, termFallbackName(r, agents)).title,
      kind: "terminal", text: t("needs.terminal", { agent: agentDef(r.agent).label }),
      age: age(r.terminalState!.at / 1000, nowMs), asked: whenText(r.terminalState!.at / 1000, nowMs),
      face: <TermRowMark agent={r.agent} size={32} />, open: () => open(r.id),
    }));
}

/** Item 273b: a workflow run waiting on an `ask` step, listed beside the approvals. It is a row to look at only: Go on and End the
 *  run stay on the workflow's card (`answerAsk`), so nothing here settles it and no second way round is added. A run that waits
 *  on a `wait` step asks nothing of the person and is not listed. */
export function workflowNeedRows(live: Readonly<Record<string, LiveRun>>, runs: readonly RunRec[], nowMs: number, open: (session: string) => void): NeedRow[] {
  return Object.entries(live).flatMap(([file, l]) => {
    const step = l.steps[l.step];
    // A lane is made before any step runs, so a waiting ask without one is not a run to open.
    if (l.waiting?.kind !== "ask" || step?.kind !== "ask" || !l.session) return [];
    const session = l.session;
    const at = l.waiting.at / 1000;
    // The lane's chat key is gone once its session is, and a row with no chat to show has no face to draw.
    const key = getSessions().chatKey(session);
    return [{
      key: `workflow:${file}:${l.run}:${l.step}`, at: l.waiting.at,
      who: runs.find((r) => r.id === l.run)?.name ?? file, kind: "workflow" as const,
      text: t("needs.workflowAsk", { step: l.step + 1, steps: l.steps.length, text: step.text }),
      age: age(at, nowMs), asked: whenText(at, nowMs), face: key ? <SessionFace chatKey={key} size={32} /> : null,
      open: () => open(session),
      // The run still waits, but its lane's chat is gone with its session (the line above): the card is kept, and says where it was from.
      ...(key ? {} : { gone: true }),
    }];
  });
}

/** The one time a card shows: when it was asked ("Waiting since 09:14"), or how long ago when that is not known. */
function waited(r: NeedRow): string {
  return r.asked ? t("needs.since", { when: r.asked }) : r.age;
}

/** The two skeleton cards of the loading state, in the shape of a card: a head line, the ask, the action's panel. The widths are the flow's
 *  ("Loading: Skeleton cards in the same shape"). They are the kit's own blocks, so they share its timing: nothing for the first 0.2s, so
 *  a fast read shows no skeleton, then the blocks, and a screen reader hears what is loading once it has taken a second. */
const SKELETON_CARDS: readonly (readonly [number, number, number])[] = [
  [40, 90, 30],
  [35, 75, 30],
];

export interface NeedsViewProps {
  rows: NeedRow[];
  /** Where the read of what is waiting stands (needsStates.ts `asksRead`). Left out, it is read: the list is what there is. */
  read?: AsksRead;
  /** Try again, when the read failed. */
  onRetry?: () => void;
  /** A read is on its way from Try again. */
  retrying?: boolean;
  attempt?: number;
  focus?: ReturnType<typeof useNeedsFocus>;
  /** How many asks the person answered today; none, or 0, says nothing. */
  answered?: number;
  /** The groups whose cards are shown, by `NeedGroup.key`, once the asks are grouped. */
  open?: ReadonlySet<string>;
  onToggle?: (group: string) => void;
  /** The column the cards are in, for J and K. */
  listRef?: Ref<HTMLDivElement>;
  /** Helper access-change or honest refresh-failure notice (item #1134); omitted for unchanged owner views. */
  access?: AccessChangedNoticeProps;
}

const NONE: ReadonlySet<string> = new Set();

export function NeedsView({ rows, read = "ready", onRetry, retrying, attempt = 0, focus, answered = 0, open = NONE, onToggle, listRef, access }: NeedsViewProps) {
  // The cards are drawn by plain functions, not components, so this view stays a function of its props that a test can call and read.
  const place = new Map(rows.map((r, i) => [r, i] as const));
  const card = (r: NeedRow) => {
    const id = `needs-ask-${place.get(r)}`;
    const head = (
      <>
        <span className="need-h">
          {r.face}
          <span className="need-who">{[r.who, r.shop, r.role, waited(r), r.gone ? t("needs.deletedChat") : ""].filter(Boolean).join(" · ")}</span>
          <span className="tag warn">{r.kind === "terminal" ? t("ss.needsYou") : r.kind === "workflow" ? t("needs.workflow") : r.kind === "approval" ? t("needs.approve") : t("needs.question")}</span>
        </span>
        <span className="l1" id={id}>
          <AskLine text={r.title ?? r.text} />
        </span>
        {r.action && <code className={actClass(r.action, r.whole)}>{r.action}</code>}
      </>
    );
    return (
      <li key={r.key} data-ask={r.key} data-member={memberKey(r)}>
        <article className="need" data-testid="needs-row">
          {r.gone ? (
            // Nothing to open: the chat is gone. The card can still be reached by J and K, and read.
            <div className="need-open need-gone" tabIndex={-1} role="group" aria-labelledby={id} data-need-stop data-testid="needs-gone">
              {head}
            </div>
          ) : r.restricted ? (
            // Helper access changed, outside usual hours, or refresh failed: read-only, no submit path (#1134).
            <div className="need-open need-gone" tabIndex={-1} role="group" aria-labelledby={id} data-need-stop data-testid="needs-restricted">
              {head}
              <span className="need-who" data-testid="needs-restricted-note">
                {r.restricted}
              </span>
            </div>
          ) : (
            <>
              {/* The card opens the ask, as the row did: this button reaches over the whole card (needs.css). */}
              <button type="button" className="need-open" onClick={r.open} aria-describedby={id} data-need-stop data-testid="needs-open">
                {head}
                {r.uncertain && (
                  <span className="need-who" role="status" data-testid="needs-uncertain-note">
                    {r.uncertain}
                  </span>
                )}
              </button>
              <div className="need-acts">
                {r.checkStatus && (
                  <button
                    type="button"
                    className="btn look"
                    disabled={r.checkingStatus}
                    aria-busy={r.checkingStatus || undefined}
                    onClick={r.checkStatus}
                    aria-describedby={id}
                    data-testid="needs-check-status"
                  >
                    {r.checkingStatus ? t("card.checkingStatus") : t("card.checkStatus")}
                  </button>
                )}
                {r.review && (
                  <button
                    type="button"
                    className="btn look"
                    onClick={(e) => r.review?.(e.currentTarget)}
                    aria-describedby={id}
                    data-testid="needs-review"
                  >
                    {t("card.review")}
                  </button>
                )}
                <button type="button" className="btn look" onClick={r.open} aria-describedby={id} data-testid="needs-look">
                  {t("home.look")}
                </button>
              </div>
            </>
          )}
        </article>
      </li>
    );
  };
  const failed = read === "failed";
  // Past twenty the cards are grouped by member, with how many each has waiting; a group's cards show when it is opened.
  const groups = isGrouped(rows.length) ? groupByMember(rows) : null;
  return (
    <MenuPageFrame page="needs" title={t("menu.needs")}>
      <div className="col needs-col" ref={listRef} {...focus} tabIndex={-1} data-testid="needs-col">
        {/* One polite region, there before anything is said in it, so that when the last ask goes the page says "Nothing needs you". */}
        <p className="vh" role="status" data-testid="needs-live">
          {failed && attempt > 0 && !retrying ? <span key={attempt}>{t("needs.loadError")}</span> : null}
          {read === "ready" && rows.length === 0 ? t("needs.emptyTitle") : ""}
        </p>
        {access && <AccessChangedNotice {...access} />}
        {failed && (
          // A read that failed is not an empty list, and it never takes away the cards already here (below).
          <Banner
            tone="bad"
            icon={<Icon name="circle-alert" />}
            say={t("needs.loadError")}
            action={
              onRetry && (
                <Button kind="secondary" data-retry onClick={onRetry} busy={!!retrying} busyLabel={t("needs.retrying")} testId="needs-retry">
                  {t("failed.retry")}
                </Button>
              )
            }
            testId="needs-load-error"
          >
            {t("needs.loadError")}
          </Banner>
        )}
        {rows.length ? (
          groups ? (
            <ul className="needs needs-groups" aria-label={t("needs.list")} data-arrive="needs" data-arrive-rows=":scope > li">
              {groups.map((g, gi) => {
                const shown = open.has(g.key);
                const list = `needs-group-${gi}`;
                return (
                  <li key={g.key} className="need-group" data-testid="needs-group-item">
                    <button
                      type="button"
                      className="need-group-h"
                      aria-expanded={shown}
                      aria-controls={shown ? list : undefined}
                      aria-label={t("needs.groupName", { who: g.who, n: g.rows.length })}
                      data-member={g.key}
                      onClick={(event) => {
                        // WebKit can leave focus on the card when the person clicks the heading that hides it.
                        const header = event.currentTarget;
                        if (shown && header.parentElement?.contains(document.activeElement)) header.focus();
                        onToggle?.(g.key);
                      }}
                      data-need-stop
                      data-testid="needs-group"
                    >
                      {g.rows[0]!.face}
                      <span className="need-group-who">{g.who}</span>
                      <span className="need-group-n">{t("needs.waiting", { n: g.rows.length })}</span>
                    </button>
                    {shown && (
                      <ul className="needs" id={list} aria-label={g.who}>
                        {g.rows.map(card)}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className="needs" aria-label={t("needs.list")} data-arrive="needs" data-arrive-rows=":scope > li">
              {rows.map(card)}
            </ul>
          )
        ) : read === "loading" ? (
          <div className="needs-skel">
            <Skeleton label={t("needs.loading")} slow={t("ui.stillLoading")} testId="needs-loading">
              {SKELETON_CARDS.map((widths, i) => (
                <div className="need need-skel" key={i}>
                  {widths.map((w, j) => (
                    <span className="k-skel" style={{ width: `${w}%` }} key={j} />
                  ))}
                </div>
              ))}
            </Skeleton>
          </div>
        ) : failed ? null : (
          <Empty
            icon={<MenuIcon row="needs" />}
            title={t("needs.emptyTitle")}
            text={t("needs.emptyText")}
            testId="needs-empty"
            action={
              answered > 0 ? (
                <p className="empty-note" data-testid="needs-answered">
                  {t("needs.answeredToday", { n: answered })}
                </p>
              ) : undefined
            }
          />
        )}
      </div>
    </MenuPageFrame>
  );
}

export function NeedsPage() {
  const s = useStore();
  const ss = useSessions();
  const wf = useWorkflows();
  const workspace = s.shops.current ?? "";
  const currentRow = s.shops.list.find((r) => r.id === workspace) ?? null;
  const read = useAsksRead(s);
  const { retrying, retry, attempt } = useRetry(workspace, read);

  // Live helper access tracking for the current workspace (#1134): never touches owner-only views.
  const [helperPlace, setHelperPlace] = useState<{ shop: string; place: HelperPlace | null; failed: boolean; removed: boolean }>(() => ({
    shop: workspace,
    place: workspace && currentRow?.role === "helper" ? cachedHelperPlace(workspace) : null,
    failed: false,
    removed: false,
  }));
  // The ages move on while asks wait, and helper hours boundaries tick while usual hours are configured.
  const hasHelperHours = currentRow?.role === "helper" && helperPlace.shop === workspace && helperPlace.place?.hours != null;
  const now = useNow(
    selectAsks(s).length > 0 || ss.list.some((r) => terminalMark(r)?.status === "needs_you") || Object.values(wf.live).some((l) => l.waiting?.kind === "ask") || hasHelperHours,
    5_000,
  );
  const [retryingAccess, setRetryingAccess] = useState(false);
  const [accessNotice, setAccessNotice] = useState<AccessTransition | null>(null);
  const prevAccessRef = useRef<HelperAccessSnapshot | null>(null);
  const trackerRef = useRef(createNoticeTracker());
  const accessFocusRef = useRef<HTMLDivElement>(null);
  const accessSeq = useRef(0);
  const [reviewing, setReviewing] = useState<{ bot: string; item: ApprovalItem; trigger: HTMLElement | null } | null>(null);
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [statusNotes, setStatusNotes] = useState<Record<string, string>>({});
  const checkGen = useRef(0);
  // If a helper is removed from their only workspace, `shops.current` becomes null while `shops.left` records the departure;
  // keep tracking that departed shop id so the removal transition still notifies once instead of resetting.
  const departedOnlyShop = !workspace && prevAccessRef.current ? (s.shops.left.find((l) => l.id === prevAccessRef.current!.shop)?.id ?? "") : "";
  const trackedShop = workspace || departedOnlyShop;

  const readHelperPlace = useCallback(
    (targetShop: string, isRetry = false) => {
      if (!targetShop || runtimeKind() === "websocket") return;
      const seq = (accessSeq.current += 1);
      const startedGen = draftGen();
      if (isRetry) setRetryingAccess(true);
      let own: RuntimeAdapter | null = null;
      try {
        own = createRuntime();
      } catch {
        if (accessSeq.current === seq && draftGen() === startedGen) {
          setHelperPlace((prev) => ({ shop: targetShop, place: prev.shop === targetShop ? prev.place : null, failed: true, removed: false }));
          setRetryingAccess(false);
        }
        return;
      }
      const client = own;
      const run = async () => {
        try {
          if (client.status !== "open") {
            await Promise.race([client.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
          }
          const place = await client.request("people.mine", {});
          if (accessSeq.current === seq && draftGen() === startedGen) {
            rememberHelperPlace(place, startedGen);
            setHelperPlace({ shop: targetShop, place, failed: false, removed: false });
          }
        } catch (e: unknown) {
          if (accessSeq.current !== seq || draftGen() !== startedGen) return;
          const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code?: unknown }).code) : "";
          if (isDepartedCode(code)) {
            forgetHelperPlace(targetShop);
            setHelperPlace({ shop: targetShop, place: null, failed: false, removed: true });
          } else if (code !== "helper_only") {
            setHelperPlace((prev) => ({ shop: targetShop, place: prev.shop === targetShop ? prev.place : null, failed: true, removed: false }));
          }
        } finally {
          if (accessSeq.current === seq) setRetryingAccess(false);
          client.close();
        }
      };
      void run();
    },
    [],
  );

  // Reset transition state ONLY on switching to a different workspace (not when the only workspace departs or role changes).
  useEffect(() => {
    accessSeq.current += 1;
    checkGen.current += 1;
    prevAccessRef.current = null;
    setAccessNotice(null);
    setRetryingAccess(false);
    setCheckingKey(null);
    setStatusNotes({});
    setHelperPlace({
      shop: trackedShop,
      place: trackedShop ? cachedHelperPlace(trackedShop) : null,
      failed: false,
      removed: false,
    });
  }, [trackedShop]);

  // Re-check helper access quietly when returning to the window or tab, and cancel in-flight reads on unmount/role change.
  useEffect(() => {
    if (!workspace || currentRow?.role !== "helper") {
      return () => {
        accessSeq.current += 1;
      };
    }
    const onRefresh = () => readHelperPlace(workspace);
    const onVisible = () => {
      if (document.visibilityState === "visible") readHelperPlace(workspace);
    };
    window.addEventListener("focus", onRefresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      accessSeq.current += 1;
      window.removeEventListener("focus", onRefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [workspace, currentRow?.role, readHelperPlace]);

  const placeForShop = helperPlace.shop === trackedShop ? helperPlace : { shop: trackedShop, place: cachedHelperPlace(trackedShop), failed: false, removed: false };
  const isHelperContext = currentRow?.role === "helper" || placeForShop.removed || s.shops.left.some((l) => l.id === trackedShop);
  const accessSnap = trackedShop
    ? deriveStoreAccessSnapshot(
        placeForShop.removed
          ? {
              ...s.shops,
              list: s.shops.list.filter((r) => r.id !== trackedShop),
              left: [
                ...s.shops.left.filter((l) => l.id !== trackedShop),
                { id: trackedShop, name: currentRow?.name ?? "", owner: currentRow?.owner ?? "", why: "removed", at: null },
              ],
            }
          : s.shops,
        trackedShop,
        {
          place: placeForShop.place,
          refreshFailed: placeForShop.failed || (isHelperContext && read === "failed"),
          nowMs: now,
        },
      )
    : null;

  useEffect(() => {
    if (!accessSnap) return;
    const tr = detectAccessTransition(prevAccessRef.current, accessSnap);
    const out = recordNotice(trackerRef.current, tr, accessSnap);
    trackerRef.current = out.tracker;
    // Keep the last confirmed snapshot across a failed refresh so a subsequent retry still detects changes.
    if (!accessSnap.refreshFailed) {
      prevAccessRef.current = accessSnap;
    }
    if (out.notify) {
      setAccessNotice(out.notify);
    } else if (!accessSnap.refreshFailed) {
      setAccessNotice((cur) => {
        if (!cur) return null;
        if (accessSnap.role === "owner") return null;
        if (cur.kind === "hours_outside" && !accessSnap.outsideHours) return null;
        if (cur.kind === "hours_grant_revoked" && accessSnap.mayHours) return null;
        if (cur.kind === "removed" && accessSnap.role !== null && !accessSnap.left) return null;
        return cur;
      });
    }
  }, [accessSnap]);

  // Move focus safely to the committed access-change notice if a revoked card or control dropped focus.
  useEffect(() => {
    if (!accessNotice) return;
    const target = accessFocusRef.current?.querySelector<HTMLElement>('[data-testid="access-changed-return"]') ?? accessFocusRef.current;
    focusIfLost(target);
  }, [accessNotice]);

  useEffect(() => {
    const gen = checkGen;
    return () => {
      gen.current += 1;
    };
  }, []);
  const handleCheckStatus = useCallback(async (bot: string, item: ApprovalItem) => {
    const rowKey = `${bot}:${item.id}`;
    const mine = ++checkGen.current;
    setCheckingKey(rowKey);
    try {
      const res = await checkApprovalStatus(getStore(), bot, item);
      if (checkGen.current === mine) {
        setStatusNotes((prev) => ({ ...prev, [rowKey]: res.text }));
      }
    } finally {
      if (checkGen.current === mine) setCheckingKey(null);
    }
  }, []);
  // Subscribe to operation ledger changes so lost-ack approvals swap Review for Check status reactively (#1153).
  useSyncExternalStore(subscribeOperationLedger, operationLedgerVersion, () => 0);
  const helperAccess = accessSnap && (accessSnap.role !== "owner" || accessSnap.refreshFailed) ? accessSnap : null;
  const rows = [
    ...terminalNeedRows(ss.list, ss.agents, now, (id) => s.openSession(id)),
    ...workflowNeedRows(wf.live, wf.runs, now, (id) => s.openSession(id)),
    ...needRows(
      s,
      now,
      helperAccess,
      (bot, item, trigger) => setReviewing({ bot, item, trigger }),
      (bot, item) => void handleCheckStatus(bot, item),
      { checkingKey, notes: statusNotes },
    ),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const answered = useAnsweredToday(s.shops);
  const { open, toggle } = useOpenGroups(workspace);
  const col = useRef<HTMLDivElement>(null);
  useNeedsKeys(col);
  const focus = useNeedsFocus(col, rows, read, toggle);

  const otherShop = s.shops.list.find((r) => r.id !== workspace) ?? null;
  const accessProps: AccessChangedNoticeProps | undefined =
    placeForShop.failed
      ? {
          transition: null,
          refreshFailed: true,
          retrying: retryingAccess,
          onRetry: () => {
            readHelperPlace(workspace, true);
            retry();
          },
          focusRef: accessFocusRef,
        }
      : accessNotice
        ? {
            transition: accessNotice,
            returnLabel: accessNotice.kind === "removed" && otherShop ? t("people.access.switchWorkspace") : t("people.access.returnHome"),
            onReturn: () => {
              if (accessNotice.kind === "removed" && otherShop) {
                void s.switchShop(otherShop.id);
              } else {
                s.openPage("home");
              }
            },
            focusRef: accessFocusRef,
          }
        : undefined;

  return (
    <>
      <NeedsView rows={rows} read={read} onRetry={retry} retrying={retrying} attempt={attempt} answered={answered} open={open} onToggle={toggle} listRef={col} focus={focus} access={accessProps} />
      {reviewing && (
        <ReviewDialog
          bot={reviewing.bot}
          item={reviewing.item}
          returnFocusTo={reviewing.trigger}
          onClose={() => setReviewing(null)}
        />
      )}
    </>
  );
}
