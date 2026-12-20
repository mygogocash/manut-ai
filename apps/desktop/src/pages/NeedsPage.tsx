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
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { Banner, Button, Skeleton } from "@manut/ui-kit";
import { t } from "../i18n";
import { askFrom, askText, chatTarget, isSessionChat, selectAsks, shopName, useStore, type Actions, type AppState, type Ask } from "../state/store";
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
import { actClass, askLines } from "./home";
import { whenText } from "./job";
import { Empty, MenuPageFrame } from "./MenuPage";
import { useAnsweredToday, useAsksRead, useNeedsKeys, useOpenGroups, useRetry } from "./needsHooks";
import { groupByMember, isGrouped, type AsksRead } from "./needsStates";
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
}

/** Newest first; asks of the same moment keep their order. The store lists them oldest first, for ⌘J. */
export function newestFirst(asks: readonly Ask[]): Ask[] {
  return [...asks].sort((a, b) => b.ts - a.ts);
}

/** The rows for every open ask in the store, newest first, each opening its chat on the ask. */
export function needRows(s: AppState & Actions, nowMs: number): NeedRow[] {
  return newestFirst(selectAsks(s)).map((a) => {
    const { title, action, whole } = askLines(a.item);
    const role = isSessionChat(a.bot) ? "" : (s.bots.find((b) => b.name === chatTarget(a.bot).bot)?.description ?? "");
    return {
      key: `${a.bot}:${a.item.id}`,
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
  /** How many asks the person answered today; none, or 0, says nothing. */
  answered?: number;
  /** The groups whose cards are shown, by `NeedGroup.key`, once the asks are grouped. */
  open?: ReadonlySet<string>;
  onToggle?: (group: string) => void;
  /** The column the cards are in, for J and K. */
  listRef?: Ref<HTMLDivElement>;
}

const NONE: ReadonlySet<string> = new Set();

export function NeedsView({ rows, read = "ready", onRetry, retrying, answered = 0, open = NONE, onToggle, listRef }: NeedsViewProps) {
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
      <li key={r.key} data-ask>
        <article className="need" data-testid="needs-row">
          {r.gone ? (
            // Nothing to open: the chat is gone. The card can still be reached by J and K, and read.
            <div className="need-open" tabIndex={-1} aria-describedby={id} data-need-stop data-testid="needs-gone">
              {head}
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
  const failed = read === "failed";
  // Past twenty the cards are grouped by member, with how many each has waiting; a group's cards show when it is opened.
  const groups = isGrouped(rows.length) ? groupByMember(rows) : null;
  return (
    <MenuPageFrame page="needs" title={t("menu.needs")}>
      <div className="col" ref={listRef} tabIndex={-1} data-testid="needs-col">
        {/* One polite region, there before anything is said in it, so that when the last ask goes the page says "Nothing needs you". */}
        <p className="vh" role="status" data-testid="needs-live">
          {read === "ready" && rows.length === 0 ? t("needs.emptyTitle") : ""}
        </p>
        {failed && (
          // A read that failed is not an empty list, and it never takes away the cards already here (below).
          <Banner
            tone="bad"
            icon={<Icon name="circle-alert" />}
            say={t("needs.loadError")}
            action={
              onRetry && (
                <Button kind="secondary" onClick={onRetry} busy={!!retrying} busyLabel={t("needs.retrying")} testId="needs-retry">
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
                      onClick={() => onToggle?.(g.key)}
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
  // The ages move on while asks wait.
  const now = useNow(selectAsks(s).length > 0 || ss.list.some((r) => terminalMark(r)?.status === "needs_you") || Object.values(wf.live).some((l) => l.waiting?.kind === "ask"), 5_000);
  const rows = [...terminalNeedRows(ss.list, ss.agents, now, (id) => s.openSession(id)), ...workflowNeedRows(wf.live, wf.runs, now, (id) => s.openSession(id)), ...needRows(s, now)].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  // The answers, the open groups and the asks all belong to one workspace (rule 5), so each is read for the one that is current.
  const workspace = s.shops.current ?? "";
  const read = useAsksRead(s);
  const { retrying, retry } = useRetry(workspace);
  const answered = useAnsweredToday(workspace);
  const { open, toggle } = useOpenGroups(workspace);
  const col = useRef<HTMLDivElement>(null);
  useNeedsKeys(col);
  // Try again that worked takes its banner away, and the button the focus was on with it: the focus would fall to the top of the page. It
  // goes to the first card instead (or to the column, when nothing waits), unless the person has already gone somewhere else.
  const before = useRef(read);
  useEffect(() => {
    const was = before.current;
    before.current = read;
    if (was !== "failed" || read !== "ready") return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    (col.current?.querySelector<HTMLElement>("[data-need-stop]") ?? col.current)?.focus();
  }, [read]);
  return <NeedsView rows={rows} read={read} onRetry={retry} retrying={retrying} answered={answered} open={open} onToggle={toggle} listRef={col} />;
}
