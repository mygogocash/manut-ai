// Needs you: every approval and question waiting on the person, in any member's chat, thread or terminal session, the oldest first, so
// nothing hides in a long chat (docs/design/redesign/flows/approvals.md, "Needs you"). Each ask is its whole card, the very one its chat
// draws (chat/cards/Cards.slot.tsx) with the face and name of who asks and since when, and it is answered here (item 380d). The card settles
// it by the one way every ask is settled, so an answer given here is the answer everywhere, once. Open the chat goes to what came before it.
// With several shops, every shop's asks are here together, and each card names its shop (docs/several-shops.md).
//
// An ask that ends while the page is open stays in its place as the card's own one line until the person leaves the page, so what became of
// it is there to read, and no press lands on a card that has only just moved up under the pointer (needsHooks.ts `useStillCards`). What this
// page cannot answer is a row that opens its place: a terminal's own prompt, a workflow's step, and a request to read photos.
//
// The flow's states (item 362; the calls are in docs/decisions/362-needs-you-states.md and 380d-answer-in-place.md): while the start's reads are
// not over an empty list shows two skeleton cards and never "Nothing needs you"; when the team could not be read the page says "Couldn't load
// what's waiting" with Try again, above whatever cards it already holds, which a failed read never takes away; past twenty asks the cards are
// grouped by member with counts (needsStates.ts); a card whose chat is gone says so; J and K move between the cards (needsHooks.ts); and the page
// says how many asks the person answered today.
import "./needs.css";
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Banner, Button, Skeleton } from "@manut/ui-kit";
import { draftGen } from "../app/draftScope";
import { t } from "../i18n";
import { focusIfLost } from "../lib/focusLost";
import { createRuntime, runtimeKind, type RuntimeAdapter } from "../runtime";
import type { HelperPlace } from "../runtime/people";
import { askText, isSessionChat, selectAsks, shopName, useStore, type Actions, type ApprovalItem, type AppState, type Ask } from "../state/store";
import Cards from "../chat/cards/Cards.slot";
import { isEditingAsk, useEditingAsksRev } from "../chat/cards/AskChange";
import { GroupedReplyCard } from "../chat/cards/GroupedReplyCard";
import { planReplyGroups, type KeptBatches, type ReplyCandidate } from "../chat/cards/replyGroup";
import { useReplyGroups } from "../chat/cards/useReplyGroups";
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
import { Icon } from "../ui/icons";
import { AccessChangedNotice, type AccessChangedNoticeProps } from "./AccessChangedNotice";
import { askedIn, askerFace } from "./asker";
import {
  accessFor,
  barredWords,
  cachedHelperPlace,
  createNoticeTracker,
  deriveStoreAccessSnapshot,
  detectAccessTransition,
  forgetHelperPlace,
  isDepartedCode,
  recordNotice,
  rememberHelperPlace,
  type AccessTransition,
  type HelperAccessSnapshot,
} from "./helperAccess";
import { actClass, askLines, isPhotoReadApproval } from "./home";
import { whenText } from "./job";
import { Empty, MenuPageFrame } from "./MenuPage";
import { useAnsweredToday, useArrangement, useAsksRead, useEnded, useNeedsFocus, useNeedsKeys, useOpenGroups, useRetry, useStillCards } from "./needsHooks";
import { askRowKey, askTurn, groupByMember, isGrouped, memberKey, shownAsks, type AsksRead } from "./needsStates";
import { askerOf } from "./team";
import "../chat/cards/cardsU4.css";

/** An ask that waits here, or that ended while the page was open. */
export interface NeedRow {
  key: string;
  /** Milliseconds for ordering terminal observations together with chat asks. */
  at?: number;
  /** who asks: the member's name, or a terminal session's folder and agent */
  who: string;
  /** the asking member as the team lists them, since two can have one name; none for a terminal or a workflow */
  by?: string;
  kind: "approval" | "clarify" | "terminal" | "workflow";
  /** the ask in one line, `code` in backticks */
  text: string;
  /** how long it has waited ("now", "3m") */
  age: string;
  /** the face of who asks, as a row or a group's heading has it; none for a workflow whose chat is gone */
  face: ReactNode;
  open: () => void;
  /** the shop the ask comes from, when the runtime shows several */
  shop?: string;
  /** what the member who asks does ("Customer messages"), on a row that only opens its place, as the three after it are */
  role?: string;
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
  /** The ask itself, drawn as its whole card and answered here, with the face as the card has it (item 380d). A row without one only opens
   *  its place. */
  ask?: Pick<Ask, "bot" | "item"> & { face: ReactNode };
  /** The access `restricted` was read from, which the card's open Change editor or Review goes by. */
  access?: HelperAccessSnapshot;
  /** The ask ended while the page was open, and stays as its card's one line. */
  ended?: boolean;
}

/** The side of the face on a card, and on a row or a group's heading, in px. */
const CARD_FACE = 44;
const ROW_FACE = 32;

/** The rows for the asks in the store, the oldest first: those that wait and, of `ended` (needsHooks.ts `useEnded`), those that were over
 *  before the person left the page. `viewed` is the person's access to the workspace in view as the page read it, given where they help there or
 *  it could not be checked (#1134). An ask of another workspace goes by what is kept of the person's access to that one. */
export function needRows(s: AppState & Actions, nowMs: number, viewed?: HelperAccessSnapshot | null, ended: readonly string[] = []): NeedRow[] {
  const inView = viewed?.shop ?? s.shops.current;
  return shownAsks(s, ended).map(({ ask: a, ended: over }) => {
    const asker = askerOf(a);
    let access: HelperAccessSnapshot | null = null;
    let restricted: string | null = null;
    if (!over && a.item.kind === "approval") {
      access = (a.item.shop && a.item.shop.id !== inView ? accessFor(s.shops, a.item, nowMs) : viewed) ?? null;
      restricted = barredWords(access, a.item);
    }
    // a request to read photos has a card of its own kind (computer/PhotoReadCard.tsx), which stays in its chat until it is over
    const card = over || !(a.item.kind === "approval" && isPhotoReadApproval(a.item));
    return {
      key: askRowKey(a),
      at: a.ts * 1000,
      who: askedIn(s, a),
      by: isSessionChat(a.bot) ? a.bot : asker,
      kind: a.item.kind,
      text: askText(a.item),
      age: age(a.ts, nowMs),
      face: askerFace(s, a, ROW_FACE),
      open: () => void s.jumpToAsk(a.bot, a.item.id),
      ...(a.item.kind === "approval" && a.item.shop ? { shop: shopName(s, a.item.shop) } : {}),
      asked: whenText(a.ts, nowMs),
      ...(card
        ? { ask: { bot: a.bot, item: a.item, face: askerFace(s, a, CARD_FACE) } }
        : { ...askLines(a.item), role: s.bots.find((b) => b.name === asker)?.description }),
      ...(over ? { ended: true } : {}),
      ...(restricted !== null && access ? { restricted, access } : {}),
    };
  });
}

/** A terminal wait opens the terminal only. Its permission prompt stays the CLI's own decision. */
export function terminalNeedRows(list: readonly SessionRec[], agents: AgentInfo[] | null, nowMs: number, open: (id: string) => void): NeedRow[] {
  return list.filter((r) => isTerminalRec(agents, r) && terminalMark(r)?.status === "needs_you")
    .sort((a, b) => a.terminalState!.at - b.terminalState!.at)
    .map((r) => ({
      key: `terminal:${r.id}`, at: r.terminalState!.at, who: pickTitle(r, termFallbackName(r, agents)).title,
      kind: "terminal", text: t("needs.terminal", { agent: agentDef(r.agent).label }),
      age: age(r.terminalState!.at / 1000, nowMs), asked: whenText(r.terminalState!.at / 1000, nowMs),
      face: <TermRowMark agent={r.agent} size={ROW_FACE} />, open: () => open(r.id),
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
      age: age(at, nowMs), asked: whenText(at, nowMs), face: key ? <SessionFace chatKey={key} size={ROW_FACE} /> : null,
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
  /** The order of the groups the cards are under, or null for one flat list. Left out, how many wait says which (`isGrouped`). */
  groups?: readonly string[] | null;
  /** The groups whose cards are shown, by `NeedGroup.key`, once the asks are grouped. */
  open?: ReadonlySet<string>;
  onToggle?: (group: string) => void;
  /** The column the cards are in, for J and K. */
  listRef?: Ref<HTMLDivElement>;
  /** Holds off a press on a card that has only just moved (needsHooks.ts). */
  still?: ReturnType<typeof useStillCards>;
  /** Told when the person steps into a card, after which the cards are not arranged another way (needsHooks.ts). */
  step?: ReturnType<typeof useArrangement>["step"];
  /** Helper access-change or honest refresh-failure notice (item #1134); omitted for unchanged owner views. */
  access?: AccessChangedNoticeProps;
  /** Latched reply batches kept mounted across settlement so partial results stay visible (item 383d). */
  keptBatches?: KeptBatches;
}

const NONE: ReadonlySet<string> = new Set();

const needReplyCandidate = (r: NeedRow): ReplyCandidate | null =>
  r.ask?.item.kind === "approval"
    ? { key: r.key, bot: r.ask.bot, item: r.ask.item, open: !r.ended, barred: r.restricted !== undefined, editing: isEditingAsk(r.ask.bot, r.ask.item.id) }
    : null;

export function NeedsView({ rows, read = "ready", onRetry, retrying, attempt = 0, focus, answered = 0, groups: order, open = NONE, onToggle, listRef, still, step, access, keptBatches }: NeedsViewProps) {
  // The cards are drawn by plain functions, not components, so this view stays a function of its props that a test can call and read.
  const place = new Map(rows.map((r, i) => [r, i] as const));
  const card = (r: NeedRow) => {
    // The ask's whole card, answered here. One that is over is the same card in the same place, so it closes as it does in its chat.
    if (r.ask) {
      const line = [r.who, r.shop, r.ended ? "" : waited(r)].filter(Boolean).join(" · ");
      return (
        <li key={r.key} data-ask={r.key} data-member={memberKey(r)}>
          <div className="need-ask" data-testid={r.ended ? "needs-ended" : "needs-row"}>
            <Cards bot={r.ask.bot} item={r.ask.item} place={{ face: r.ask.face, who: r.who, line, open: r.open, barred: r.restricted, access: r.access }} />
          </div>
        </li>
      );
    }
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
              </button>
              <div className="need-acts">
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
  const renderList = (list: readonly NeedRow[]) =>
    planReplyGroups(list, needReplyCandidate, keptBatches).slots.map((slot) => {
      if (slot.kind === "single") return card(slot.entry);
      const first = slot.entries[0];
      const anyOpen = slot.entries.some((r) => !r.ended);
      const barred = slot.entries.map((r) => r.restricted).find((x) => x !== undefined);
      const itemAccess = slot.entries.map((r) => r.access).find((x) => x !== undefined);
      const line = [first.who, first.shop, anyOpen ? waited(first) : ""].filter(Boolean).join(" · ");
      return (
        <li key={slot.batchKey} data-ask={slot.batchKey} data-member={memberKey(first)}>
          <div className="need-ask" data-testid={anyOpen ? "needs-row" : "needs-ended"}>
            <GroupedReplyCard
              bot={first.ask!.bot}
              items={slot.entries.map((r) => r.ask!.item as ApprovalItem)}
              place={{ face: first.ask!.face, who: first.who, line, open: first.open, barred, access: itemAccess }}
            />
          </div>
        </li>
      );
    });
  const failed = read === "failed";
  const count = (list: readonly NeedRow[]) => list.filter((r) => !r.ended).length;
  const waiting = count(rows);
  // Past twenty the cards are grouped by member, with how many each has waiting; a group's cards show when it is opened.
  const groups = order === null || (order === undefined && !isGrouped(waiting)) ? null : groupByMember(rows, order);
  // How many wait is known only once every member's chat was read: while it is not, the skeleton or the banner says how things stand.
  const counted = read === "ready" && waiting > 0;
  return (
    <MenuPageFrame page="needs" title={t("menu.needs")}>
      <div className="col needs-col" ref={listRef} {...focus} {...still} {...step} tabIndex={-1} data-ask-list data-testid="needs-col">
        {/* One polite region, there before anything is said in it, so each answer says how many are left and the last one "Nothing needs you".
            It is the line under the page's name that everyone reads, and hidden only where the page already says the same. */}
        <p className={counted ? "needs-count" : "vh"} role="status" data-testid="needs-live">
          {failed && attempt > 0 && !retrying ? <span key={attempt}>{t("needs.loadError")}</span> : null}
          {counted ? t(waiting > 1 && !groups ? "needs.waitingOldest" : "needs.waiting", { n: waiting }) : read === "ready" ? t("needs.emptyTitle") : ""}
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
            <ul className="needs needs-groups" aria-label={waiting ? t("needs.list") : undefined} data-arrive="needs" data-arrive-rows=":scope > li">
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
                      aria-label={t("needs.groupName", { who: g.who, n: count(g.rows) })}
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
                      {g.rows[0].face}
                      <span className="need-group-who">{g.who}</span>
                      <span className="need-group-n">{t("needs.waiting", { n: count(g.rows) })}</span>
                    </button>
                    {shown && (
                      <ul className="needs" id={list} aria-label={g.who}>
                        {renderList(g.rows)}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className="needs" aria-label={waiting ? t("needs.list") : undefined} data-arrive="needs" data-arrive-rows=":scope > li">
              {renderList(rows)}
            </ul>
          )
        ) : null}
        {waiting ? (
          read === "ready" &&
          answered > 0 && (
            <p className="needs-foot" data-testid="needs-answered">
              {t("needs.answeredToday", { n: answered })}
            </p>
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
    prevAccessRef.current = null;
    setAccessNotice(null);
    setRetryingAccess(false);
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

  const helperAccess = accessSnap && (accessSnap.role !== "owner" || accessSnap.refreshFailed) ? accessSnap : null;
  const ended = useEnded(workspace, selectAsks(s));
  const rows = [
    ...terminalNeedRows(ss.list, ss.agents, now, (id) => s.openSession(id)),
    ...workflowNeedRows(wf.live, wf.runs, now, (id) => s.openSession(id)),
    ...needRows(s, now, helperAccess, ended),
  ].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  useEditingAsksRev();
  const replyPlan = useReplyGroups(workspace, rows, needReplyCandidate);
  const { groups, step } = useArrangement(workspace, rows, read);
  const answered = useAnsweredToday(s.shops);
  const { open, toggle } = useOpenGroups(workspace);
  const col = useRef<HTMLDivElement>(null);
  useNeedsKeys(col);
  const focus = useNeedsFocus(col, rows, read, toggle);
  const waitingTurns = new Map<string, string>();
  for (const slot of replyPlan.slots) {
    if (slot.kind === "single") {
      if (!slot.entry.ended) waitingTurns.set(slot.entry.key, slot.entry.ask ? askTurn(slot.entry.ask.item) : "");
    } else if (slot.entries.some((r) => !r.ended)) {
      waitingTurns.set(
        slot.batchKey,
        slot.entries.map((r) => (r.ended ? "ended" : r.ask ? askTurn(r.ask.item) : "")).join("|"),
      );
    }
  }
  const still = useStillCards(col, waitingTurns, workspace);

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
    <NeedsView rows={rows} read={read} onRetry={retry} retrying={retrying} attempt={attempt} answered={answered} groups={groups} open={open} onToggle={toggle} listRef={col} focus={focus} still={still} step={step} access={accessProps} keptBatches={replyPlan.nextKept} />
  );
}
