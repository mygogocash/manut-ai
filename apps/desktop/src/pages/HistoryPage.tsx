// History: every thread of the team and every job the runtime lists, newest first, grouped by day (Today, Yesterday, then
// dates), each opening its thread or its page, as the design canvas's History board lists them. Each row says which kind it
// is (Chat, Team or Code) and the chips above filter by kind. The search box finds an entry by its title, the last thing said
// in it and who it is with; history.ts holds the rules. The command palette's last row ("Search History for ...") opens this page
// with the box focused and the words in it, through the store's `ui.findSeq` and `ui.findQuery`.
// Item 101e: the Claude Code and Codex conversations of the folders brought over (src/importPast) are Code rows among them, each
// continuing as the + menu's past conversations do, and Bring over… in the top bar opens the offer again.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import { fadeOutMs, flipOffset } from "../lib/firstPaint";
import type { ShopRow } from "../lib/protocol";
import type { JobRow } from "../runtime/mission";
import { helpedShop } from "../lib/shops";
import { getStore, selectSidebarBots, useStore, type Actions, type AppState } from "../state/store";
import {
  buildRevisionDraft,
  readResultLinks,
  rememberResultLinks,
  type ResolvedResultLink,
} from "../chat/resultLink";
import { ResultLinkCard } from "../chat/ResultLinkCard";
import { rowStatus } from "../threads/ThreadTree";
import type { ThreadStatus } from "../threads/status";
import { MenuIcon, SearchGlyph } from "../sidebar/menuIcons";
import { MenuIcon as NameIcon } from "../ui/MenuIcon";
import { Avatar } from "../ui";
import { chatgptRows, GPT_FOUND, GPT_LISTED } from "../chatgpt/history";
import { openChatgpt } from "../chatgpt/open";
import { fillGptIndex, freshKeys, gptStamp } from "../chatgpt/searchIndex";
import { chatStore, useChatgptHeads, type ChatHead } from "../chatgpt/store";
import { Empty, MenuPageFrame } from "./MenuPage";
import { OwnersOnly } from "./OwnersOnly";
import { historyEntries, historyResultLinks, threadLane, type HistoryLane } from "./history";
import { useShowOlder, type OlderView } from "./older";
import { useJobList } from "./jobList";
import { ShowOlder } from "./ShowOlder";
import { MoreButton, settledWhy, useRowMenu, type RenameLine } from "../sidebar/RowMenu";
import { isRenameKey } from "../sidebar/ChatList";
import { announce } from "../sidebar/pinnedDrag";
import { composing } from "../lib/ime";
import { chatTitleProblemWords, chatTitleToSend } from "../threads/title";
import { NO_SELECT, useRowSelect, useSelectionEscape, type RowSelect } from "../sidebar/useRowSelect";
import { threadRowKey, untilWord, useRowMarks, type RowMarks } from "../sidebar/rows";
import { dragRef } from "../chat/box/threadContext";
import { removeEntry } from "../threads/RemoveConversation";
import { shareLine } from "../sidebar/ShareChat";
import { useShowingCache } from "../runtime/link";
import { canRemove, canRename } from "../threads/types";
import { getHost, type PastChat } from "../sessions/host";
import { AgentMark } from "../sessions/AgentMark";
import { HISTORY_PER_AGENT, pastNote, searchedPast, useBroughtOver, usePastForSearch } from "../importPast/broughtOver";
import { canImport } from "../importPast/ImportPast";
import { openImport } from "../importPast/offer";
import { MessageIndex, type MessageHit } from "./messageIndex";
import { fillIndex, indexKey, jobKey, jobSources, jobStamp, pastKey, pastSources } from "./historySearch";
import { historyDays, historyLanes, laneWho, NO_HITS, type HistoryDayView, type HistoryRowView } from "./historyDays";
export { historyDays, historyLanes, type HistoryDayView, type HistoryRowView };

/** The status words a row carries. An idle thread carries none: most threads are idle, and a word on every row would
 *  bury the ones that say something. */
const STATUS: Partial<Record<ThreadStatus, { word: Key; tag: string }>> = {
  running: { word: "thread.st.running", tag: "tag run" },
  needs_you: { word: "thread.st.needs", tag: "tag warn" },
  done: { word: "thread.st.done", tag: "tag ok" },
  failed: { word: "thread.st.failed", tag: "tag err" },
};

/** The words a kind goes by, on its chip and its tag: Chat is Home's word for a conversation, Team and Code are the menu's. */
const LANE_WORD: Record<HistoryLane, Key> = { chat: "home.mode.chat", team: "menu.team", code: "menu.code" };

/** The chats the person archived, newest first, as History's Archive lists them (item 76): the one place an archived chat is found, and
 *  from which it is brought back. A chat's archive stays whatever happens in it; the ask of an archived chat is still in Needs you. */
export function historyArchive(s: AppState & Actions, marks: RowMarks): HistoryRowView[] {
  const members = selectSidebarBots(s).map((b) => b.name);
  const names = new Map(s.bots.map((b) => [b.name, b.display_name]));
  const untitled = t("thread.untitled");
  const who = laneWho(s);
  return historyEntries(s.threads, members)
    .filter((e) => marks[threadRowKey(e.bot, e.row.thread)]?.archived !== undefined)
    .map((e) => ({
      key: `${e.bot}:${e.row.thread}`,
      rowKey: threadRowKey(e.bot, e.row.thread),
      mark: marks[threadRowKey(e.bot, e.row.thread)],
      place: "archived" as const,
      bot: e.bot,
      title: e.row.title || untitled,
      who: names.get(e.bot) ?? e.bot,
      status: rowStatus(s, e.bot, e.row),
      time: hhmm(new Date(e.ts * 1000)),
      open: () => void s.openThread(e.bot, e.row.thread),
      lane: threadLane(e.bot, who),
      ...(canRemove(e.row) ? { remove: { bot: e.bot, thread: e.row.thread, title: e.row.title || untitled } } : {}),
      ...(canRename(e.row) ? { rename: (title: string) => s.renameThread(e.bot, e.row.thread, title) } : { renameWhy: t("row.renameTask") }),
    }));
}

/** The words of a chat's mark on its row: Pinned, Snoozed until a time, Done for now; nothing for a plain row. */
function markWord(r: HistoryRowView, nowMs: number): { text: string; tip?: string } | null {
  if (r.place === "pinned") return { text: t("row.pinned") };
  if (r.place === "snoozed" && r.mark?.snoozed !== undefined) return { text: t("row.snoozed", { when: untilWord(r.mark.snoozed, nowMs) }), tip: t("row.snoozedTip") };
  if (r.place === "snoozed" && r.mark?.untilDone !== undefined) return { text: t("row.snoozedDone"), tip: t("row.snooze.doneTip") };
  if (r.place === "settled") return { text: settledWhy(r.mark) ?? t("row.settled") };
  return null;
}

/** A chat's menu on its History row: the same Rename, Pin, Share…, Snooze, Done for now and Archive (or Bring back) as
 *  everywhere, and for a conversation with Buddy a last entry, Remove, which asks first. */
function HistoryMore({ row, keys = [], onRename }: { row: HistoryRowView; keys?: readonly string[]; onRename?: () => void }) {
  const marks = useRowMarks();
  const offline = useShowingCache();
  // the rows selected with it (item 94), when it is one of two or more: the menu acts on all of them
  const many = keys.length > 1;
  const renameLine: RenameLine | undefined =
    row.rename && onRename
      ? offline
        ? { why: t("row.needsConnection") }
        : { open: onRename }
      : row.renameWhy
        ? { why: row.renameWhy }
        : undefined;
  const menu = useRowMenu({ rowKey: row.rowKey ?? "", kind: "chat", mark: marks[row.rowKey ?? ""], name: many ? t("row.count", { n: keys.length }) : row.title, working: row.status === "running", keys, extra: row.remove ? removeEntry(row.remove) : undefined, rename: renameLine, share: shareLine(row.remove, offline) });
  return (
    <>
      <MoreButton name={row.title} onOpen={menu.open} className="hist-more" />
      {menu.menu}
    </>
  );
}

/** Inline rename field for a History chat row (item 366), mirroring the sidebar's in-place rename. */
function HistoryRenameInput({ row, onClose }: { row: HistoryRowView; onClose: (restoreFocus: boolean) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const genRef = useRef(0);
  const mountedRef = useRef(true);
  const [draft, setDraft] = useState(row.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);
  const commit = async (fromBlur: boolean) => {
    if (saving || !row.rename) return;
    const checked = chatTitleToSend(draft);
    if (!checked.ok) {
      if (fromBlur && checked.code === "empty") {
        onClose(false);
        return;
      }
      const msg = chatTitleProblemWords(checked.code);
      setError(msg);
      announce(msg);
      inputRef.current?.focus();
      return;
    }
    if (checked.title === row.title) {
      onClose(!fromBlur);
      return;
    }
    const myGen = ++genRef.current;
    setSaving(true);
    setError(null);
    try {
      const saved = await row.rename(checked.title);
      if (!mountedRef.current || genRef.current !== myGen) return;
      announce(t("row.renamed", { name: typeof saved === "string" && saved ? saved : checked.title }));
      onClose(!fromBlur);
    } catch (err) {
      if (!mountedRef.current || genRef.current !== myGen) return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : typeof err === "object" && err && "message" in err && typeof (err).message === "string" && (err as { message: string }).message
            ? (err as { message: string }).message
            : t("row.renameInvalid");
      setError(msg);
      announce(msg);
      inputRef.current?.focus();
    } finally {
      if (mountedRef.current && genRef.current === myGen) setSaving(false);
    }
  };
  const errId = `hist-rename-err-${row.key}`;
  return (
    <div className="rec-rename-wrap grow">
      <input
        ref={inputRef}
        type="text"
        className="rec-rename"
        value={draft}
        readOnly={saving}
        aria-busy={saving || undefined}
        aria-label={t("row.renameLabel")}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? errId : undefined}
        spellCheck={false}
        data-testid="row-rename-input"
        onChange={(e) => {
          if (saving) return;
          setDraft(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (composing(e)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            void commit(false);
          } else if (e.key === "Escape") {
            e.preventDefault();
            genRef.current += 1;
            onClose(true);
          }
        }}
        onBlur={() => {
          if (saving) return;
          if (error) {
            onClose(false);
            return;
          }
          const trimmed = draft.trim();
          if (!trimmed || trimmed === row.title) {
            onClose(false);
            return;
          }
          void commit(true);
        }}
      />
      {error && (
        <span id={errId} className="rec-rename-err" data-testid="row-rename-error">
          {error}
        </span>
      )}
    </div>
  );
}

/** The Archive: the chats put away, under the days, opened by its heading. Each has its menu, including Rename and Bring back. */
function HistoryArchive({
  rows,
  offline = false,
  renamingKey = null,
  onRenameStart,
  onRenameClose,
}: {
  rows: HistoryRowView[];
  offline?: boolean;
  renamingKey?: string | null;
  onRenameStart?: (key: string) => void;
  onRenameClose?: (rowKey: string | undefined, restoreFocus: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return null;
  return (
    <section className="day archive" aria-label={t("history.archive")} data-testid="history-archive">
      <div className="band">
        <button type="button" className="lk" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="history-archive-toggle">
          {t("history.archiveN", { n: rows.length })}
        </button>
      </div>
      {open && (
        <ul className="rows">
          {rows.map((r) => {
            const isRenaming = renamingKey === r.key && !!r.rename;
            return (
              <li key={r.key} className="hist-li" data-row-key={r.rowKey}>
                {isRenaming ? (
                  <HistoryRenameInput
                    row={r}
                    onClose={(restoreFocus) => {
                      onRenameClose?.(r.rowKey, restoreFocus);
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="rowl"
                      onClick={r.open}
                      onKeyDown={(e) => {
                        if (r.rename && onRenameStart && !offline && isRenameKey(e)) {
                          e.preventDefault();
                          onRenameStart(r.key);
                        }
                      }}
                      data-testid="history-archive-row"
                    >
                      <Avatar bot={r.bot} size={24} />
                      <span className="grow">{r.title}</span>
                      <span className="when">{r.who}</span>
                      <span className="when">{r.time}</span>
                    </button>
                    <HistoryMore row={r} onRename={r.rename && onRenameStart ? () => onRenameStart(r.key) : undefined} />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface LeavingHistoryRow {
  id: number;
  row: HistoryRowView;
  rect: { top: number; left: number; width: number; height: number };
}

/** Upper bound on simultaneously fading History rows so a bulk archive never mounts unbounded ghosts. */
export const MAX_LEAVING_HISTORY_ROWS = 32;

/** Measures `li`'s resting layout geometry relative to `pane` without any running FLIP transform. */
function measureRowRect(li: HTMLElement, pane: HTMLElement): { top: number; left: number; width: number; height: number } {
  let top = 0;
  let left = 0;
  let cur: HTMLElement | null = li;
  while (cur && cur !== pane) {
    top += cur.offsetTop;
    left += cur.offsetLeft;
    cur = cur.offsetParent as HTMLElement | null;
  }
  if (cur === pane && (li.offsetWidth > 0 || li.offsetHeight > 0)) {
    return { top, left, width: li.offsetWidth, height: li.offsetHeight };
  }
  const pr = pane.getBoundingClientRect();
  const r = li.getBoundingClientRect();
  return { top: r.top - pr.top, left: r.left - pr.left, width: r.width, height: r.height };
}

/** Keeps removed History rows fading in place for `--move-fade-out` (150 ms), out of layout and inert, while the rows below
 *  close in with Move. Drops ghosts immediately on undo, filter/search/workspace switch, or reduced motion. */
export function useLeavingHistoryRows(
  days: readonly HistoryDayView[],
  scope: string,
  paneRef: RefObject<HTMLDivElement | null>,
): readonly LeavingHistoryRow[] {
  const [leaving, setLeaving] = useState<LeavingHistoryRow[]>([]);
  const leavingRef = useRef<LeavingHistoryRow[]>([]);
  const prevRef = useRef<{ scope: string; rows: Map<string, HistoryRowView> } | null>(null);
  const rectsRef = useRef<Map<string, { top: number; left: number; width: number; height: number }>>(new Map());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const seqRef = useRef(0);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const h of timers.values()) clearTimeout(h);
      timers.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const curr = new Map<string, HistoryRowView>();
    for (const d of days) for (const r of d.rows) curr.set(r.key, r);
    const prev = prevRef.current;
    prevRef.current = { scope, rows: curr };

    const clearAllTimers = () => {
      for (const h of timersRef.current.values()) clearTimeout(h);
      timersRef.current.clear();
    };

    const measureCurrent = () => {
      const pane = paneRef.current;
      const nextRects = new Map<string, { top: number; left: number; width: number; height: number }>();
      if (pane) {
        for (const li of pane.querySelectorAll<HTMLElement>("li[data-flip]")) {
          const k = li.dataset.flip;
          if (!k || !curr.has(k)) continue;
          nextRects.set(k, measureRowRect(li, pane));
        }
      }
      rectsRef.current = nextRects;
    };

    if (!prev || prev.scope !== scope) {
      clearAllTimers();
      if (leavingRef.current.length > 0) {
        leavingRef.current = [];
        setLeaving([]);
      }
      measureCurrent();
      return;
    }

    // Cancel timers for any row that came back (e.g. Undo while its fade was still running).
    for (const [k, h] of timersRef.current) {
      if (!curr.has(k)) continue;
      clearTimeout(h);
      timersRef.current.delete(k);
    }

    const removed: HistoryRowView[] = [];
    for (const [k, row] of prev.rows) {
      if (!curr.has(k)) removed.push(row);
    }

    const dur = fadeOutMs();
    if (dur <= 0) {
      clearAllTimers();
      if (leavingRef.current.length > 0) {
        leavingRef.current = [];
        setLeaving([]);
      }
    } else if (removed.length > 0) {
      const pane = paneRef.current;
      const removedKeys = new Set<string>();
      const added: LeavingHistoryRow[] = [];
      for (const row of removed) {
        removedKeys.add(row.key);
        const base = rectsRef.current.get(row.key) ?? { top: 0, left: 0, width: 0, height: 0 };
        const dy = flipOffset(pane, row.key);
        const id = ++seqRef.current;
        added.push({ id, row, rect: { ...base, top: base.top + dy } });
      }
      const kept = leavingRef.current.filter((x) => !curr.has(x.row.key) && !removedKeys.has(x.row.key));
      const merged = [...kept, ...added];
      const overflow = merged.length > MAX_LEAVING_HISTORY_ROWS ? merged.slice(0, merged.length - MAX_LEAVING_HISTORY_ROWS) : [];
      const next = merged.length > MAX_LEAVING_HISTORY_ROWS ? merged.slice(-MAX_LEAVING_HISTORY_ROWS) : merged;
      const nextIds = new Set(next.map((x) => x.id));
      for (const item of overflow) {
        const h = timersRef.current.get(item.row.key);
        if (h !== undefined) {
          clearTimeout(h);
          timersRef.current.delete(item.row.key);
        }
      }
      for (const item of added) {
        if (!nextIds.has(item.id)) continue;
        const prior = timersRef.current.get(item.row.key);
        if (prior !== undefined) clearTimeout(prior);
        timersRef.current.set(
          item.row.key,
          setTimeout(() => {
            timersRef.current.delete(item.row.key);
            const remaining = leavingRef.current.filter((x) => x.id !== item.id);
            leavingRef.current = remaining;
            setLeaving(remaining);
          }, dur),
        );
      }
      leavingRef.current = next;
      setLeaving(next);
    } else {
      const next = leavingRef.current.filter((x) => !curr.has(x.row.key));
      if (next.length !== leavingRef.current.length) {
        leavingRef.current = next;
        setLeaving(next);
      }
    }

    measureCurrent();
  }, [days, scope, paneRef]);

  return leaving;
}

/** Shared visual contents of a History row (live button and inert leaving ghost alike, with no hooks). */
function HistoryRowBody({
  row: r,
  laneVaries,
  jobVaries,
  nowMs,
  selected = false,
  leaving = false,
}: {
  row: HistoryRowView;
  laneVaries: boolean;
  jobVaries: boolean;
  nowMs: number;
  selected?: boolean;
  leaving?: boolean;
}) {
  const st = r.tag ? { word: r.tag.word, tag: r.tag.cls } : STATUS[r.status];
  const m = markWord(r, nowMs);
  return (
    <>
      {r.lane && laneVaries && (
        <span className="tag kind" data-testid={leaving ? undefined : "history-kind"}>
          {t(LANE_WORD[r.lane])}
        </span>
      )}
      {r.kind === "past" && r.agent ? (
        <span className="hist-agent" aria-hidden="true">
          <AgentMark agent={r.agent} size={18} />
        </span>
      ) : r.kind === "chatgpt" ? (
        <span className="hist-gpt" aria-hidden="true">
          <MenuIcon row="history" />
        </span>
      ) : (
        <Avatar bot={r.bot} size={24} />
      )}
      <span className="grow hist-title">
        {r.title}
        {r.line && (
          <span className="hist-line" data-testid={leaving ? undefined : "history-line"}>
            {r.line}
          </span>
        )}
      </span>
      {r.kind === "job" && jobVaries && <span className="tag">{t("history.kind.job")}</span>}
      {r.kind === "past" && r.folder && (
        <span className="tag" data-testid={leaving ? undefined : "history-folder"}>
          {r.folder}
        </span>
      )}
      {r.kind === "chatgpt" && (
        <span className="tag" data-testid={leaving ? undefined : "history-from-chatgpt"}>
          {t("gpt.from")}
        </span>
      )}
      <span className="when">{r.who}</span>
      {st && <span className={st.tag}>{t(st.word)}</span>}
      {m && (
        <span className="tag" title={m.tip} data-testid={leaving ? undefined : "history-mark"}>
          {m.text}
        </span>
      )}
      <span className="when">{r.time}</span>
      {!leaving && selected && <span className="vh">, {t("row.selected")}</span>}
    </>
  );
}

export function HistoryView({
  days,
  query,
  hasThreads,
  onQuery,
  inputRef,
  onActivity,
  lanes,
  lane = "all",
  onLane,
  older,
  archive,
  nowMs = Date.now(),
  helped = null,
  gptMore = false,
  gptFoundMore = false,
  gptCapped = false,
  onNeeds,
  select = NO_SELECT,
  onImport,
  pastMore = "none",
  reading = false,
  offline = false,
  renamingKey = null,
  onRenameStart,
  onRenameClose,
  resultLinks,
  onOpenResult,
  onReviseResult,
  paneRef,
  flipScope,
  leaving,
}: {
  /** Ref on the list container so HistoryPage measures resting row geometry relative to `.pane`. */
  paneRef?: RefObject<HTMLDivElement | null>;
  /** Scope for FLIP slides (defaults to `${query}|${lane}`; includes workspace id when mounted from HistoryPage). */
  flipScope?: string;
  /** Recently removed rows fading out in place, inert and out of layout (held in HistoryPage so HistoryView stays hook-free). */
  leaving?: readonly LeavingHistoryRow[];
  /** Older chats are still being read for the search: a quiet line says the list may grow (item 302). */
  reading?: boolean;
  /** Showing cached data offline: disables F2 inline rename. */
  offline?: boolean;
  /** Row currently open for inline rename (held in HistoryPage so HistoryView stays a hook-free function of its props). */
  renamingKey?: string | null;
  onRenameStart?: (key: string) => void;
  onRenameClose?: (rowKey: string | undefined, restoreFocus: boolean) => void;
  /** Bring over… (item 101e): opens the offer of Claude Code and Codex work; not drawn without it */
  onImport?: () => void;
  /** History lists fewer past conversations of an agent than the folders brought over hold: a line under the list says so */
  pastMore?: "none" | "newest" | "partial";
  /** The shop shown, when the person only helps there: its past work and its activity log are its owner's, so the page says
   *  whose they are in place of the list, the search and the log's button. */
  helped?: Pick<ShopRow, "name" | "owner"> | null;
  /** More chats were brought over from ChatGPT than the list shows with nothing typed (item 311): a line says the search finds them */
  gptMore?: boolean;
  /** A search matched more imported chats than the list shows (item 311): a line asks for more words to narrow it */
  gptFoundMore?: boolean;
  /** The search of imported chats' messages left some chats out of it to keep memory down (item 311b): a line says they are found by title only */
  gptCapped?: boolean;
  /** opens Needs you, from the words a helper's shop shows */
  onNeeds?: () => void;
  /** Several chats selected at once (item 94, sidebar/useRowSelect.ts); none: a click opens its row. */
  select?: RowSelect;
  days: HistoryDayView[];
  /** The chats the person archived (`historyArchive`): drawn as the Archive under the days, with a way to bring each back. */
  archive?: HistoryRowView[];
  /** The time now, for a snooze's end. */
  nowMs?: number;
  query: string;
  /** whether the team has any thread or job at all, so an empty list can say why it is empty */
  hasThreads: boolean;
  onQuery: (query: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** opens the activity log, History's second view; the button is not drawn without it */
  onActivity?: () => void;
  /** the kinds there are entries of; the chips are drawn only for two or more, and not without `onLane` */
  lanes?: readonly HistoryLane[];
  /** the kind pressed, or "all" */
  lane?: HistoryLane | "all";
  onLane?: (lane: HistoryLane | "all") => void;
  /** the runtime has older work than the list holds, or Show older has shown all of it (older.ts): the line and the button under the list */
  older?: OlderView;
  /** Inline result links for reopening drafts, artifacts, or builds from their originating conversations (UX X01, #1125). */
  resultLinks?: readonly ResolvedResultLink[];
  onOpenResult?: (id: string, versionId: string | null) => void;
  onReviseResult?: (resolved: ResolvedResultLink) => void;
}) {
  if (helped)
    return (
      <MenuPageFrame page="history" title={t("menu.history")}>
        <div className="pane">
          <OwnersOnly shop={helped} screen="history" icon={<MenuIcon row="history" />} onNeeds={onNeeds} />
        </div>
      </MenuPageFrame>
    );
  const find = (
    <div className="find" role="search">
      <SearchGlyph />
      <label className="vh" htmlFor="history-find">
        {t("history.find")}
      </label>
      <input
        ref={inputRef}
        id="history-find"
        type="search"
        placeholder={t("history.findPh")}
        value={query}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          // Esc empties the box first, and an empty box leaves Esc to whatever else wants it.
          if (e.key !== "Escape" || !query) return;
          e.preventDefault();
          onQuery("");
        }}
        data-testid="history-find"
      />
    </div>
  );
  const acts = (
    <>
      {onImport && (
        <button type="button" className="btn" onClick={onImport} title={t("imp.openTip")} data-testid="history-import">
          {t("imp.open")}
        </button>
      )}
      {onActivity && (
        <button type="button" className="btn" onClick={onActivity} data-testid="history-activity">
          {t("act.title")}
        </button>
      )}
      {find}
    </>
  );
  // A chip that is the same on every row says nothing (item 307): the kind shows only where the listed rows differ in it, so a
  // History of nothing but jobs, or of one lane, carries no "Job" or "Team" on each line.
  const laneVaries = new Set(days.flatMap((d) => d.rows.map((r) => r.lane ?? ""))).size > 1;
  const jobVaries = new Set(days.flatMap((d) => d.rows.map((r) => r.kind ?? ""))).size > 1;
  // The canvas's chips: All and each kind there are entries of. One kind has nothing to filter.
  const chips =
    lanes && lanes.length > 1 && onLane ? (
      <div className="chipset" role="group" aria-label={t("history.show")}>
        {(["all", ...lanes] as const).map((l) => (
          <button key={l} type="button" className="fchip" aria-pressed={lane === l} onClick={() => onLane(l)} data-testid={`history-lane-${l}`}>
            {l === "all" ? t("history.lane.all") : t(LANE_WORD[l])}
          </button>
        ))}
      </div>
    ) : undefined;
  return (
    <MenuPageFrame page="history" title={t("menu.history")} middle={chips} acts={acts}>
      <div
        ref={paneRef}
        className="pane"
        style={{ position: "relative" }}
        data-arrive="history"
        data-arrive-rows=".hist-li"
        data-flip-list
        data-flip-scope={flipScope ?? `${query}|${lane}`}
        data-select-scope="history"
      >
        {resultLinks && resultLinks.length > 0 && onOpenResult && (
          <section className="rl-section" aria-labelledby="history-res-h" data-testid="history-result-links">
            <div className="band" id="history-res-h">
              <span>{t("history.res.band")}</span>
            </div>
            <ul className="rl-list">
              {resultLinks.map((resolved) => (
                <li key={resolved.record.id}>
                  <ResultLinkCard
                    resolved={resolved}
                    nowMs={nowMs}
                    onOpen={onOpenResult}
                    onRequestRevision={onReviseResult}
                    onOpenActivity={onActivity}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        {days.length ? (
          days.map((d) => (
            <section key={d.key} className="day" aria-label={d.label}>
              <div className="band">
                <span>{d.label}</span>
                {d.date && <span>{d.date}</span>}
              </div>
              <ul className="rows">
                {d.rows.map((r) => {
                  const isRenaming = renamingKey === r.key && !!r.rename;
                  return (
                    <li key={r.key} className="hist-li" data-flip={r.key} data-place={r.place} data-row-key={r.rowKey} data-sel={select.selected(r.rowKey) || undefined}>
                      {isRenaming ? (
                        <HistoryRenameInput
                          row={r}
                          onClose={(restoreFocus) => {
                            onRenameClose?.(r.rowKey, restoreFocus);
                          }}
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            className="rowl"
                            onClick={(e) => select.click(e, r.rowKey, r.open)}
                            onKeyDown={(e) => {
                              if (r.rename && onRenameStart && !offline && isRenameKey(e)) {
                                e.preventDefault();
                                onRenameStart(r.key);
                                return;
                              }
                              select.keyDown(e, r.rowKey);
                            }}
                            // a chat's row dragged onto an open chat's box brings its context (item 97); a job has no chat to bring
                            {...(r.rowKey && !r.kind ? dragRef({ kind: "thread", bot: r.bot, thread: r.key.slice(r.bot.length + 1) }) : {})}
                            data-testid="history-row"
                            data-kind={r.kind}
                          >
                            <HistoryRowBody
                              row={r}
                              laneVaries={laneVaries}
                              jobVaries={jobVaries}
                              nowMs={nowMs}
                              selected={select.selected(r.rowKey)}
                            />
                          </button>
                          {r.rowKey && <HistoryMore row={r} keys={select.actsOn(r.rowKey)} onRename={r.rename && onRenameStart ? () => onRenameStart(r.key) : undefined} />}
                          {r.gptRemove && (
                            <button
                              type="button"
                              className="hist-more"
                              aria-label={t("gpt.removeRow", { name: r.gptRemove.title })}
                              title={t("gpt.removeRow", { name: r.gptRemove.title })}
                              aria-haspopup="dialog"
                              onClick={() => r.gptRemove && openChatgpt({ kind: "remove", ids: [r.gptRemove.id], title: r.gptRemove.title })}
                              data-testid="history-gpt-remove"
                            >
                              <NameIcon name="trash" />
                            </button>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ) : hasThreads ? null : (
          <Empty icon={<MenuIcon row="history" />} title={t("history.emptyTitle")} text={t("history.emptyText")} testId="history-empty" />
        )}
        {/* One polite region that stays mounted, so the move from "reading" to "partial" to "no match" is announced
            once, and a search with no match and a partial note never uses two live regions. */}
        <div role="status" aria-live="polite" data-testid="history-search-status">
          {!days.length && hasThreads && (
            <p className="none" data-testid="history-none">
              {t("history.none", { q: query.trim() })}
            </p>
          )}
          {reading && (
            <p className="none" data-testid="history-reading">
              {t("history.reading")}
            </p>
          )}
          {pastMore !== "none" && (
            <p className="none" data-testid="history-past-more">
              {pastMore === "partial" ? t("history.pastPartial") : t("history.pastMore", { n: HISTORY_PER_AGENT })}
            </p>
          )}
        </div>
        {gptMore && (
          <p className="none" data-testid="history-gpt-more">
            {t("gpt.more", { n: GPT_LISTED })}
          </p>
        )}
        {gptFoundMore && (
          <p className="none" data-testid="history-gpt-found-more">
            {t("gpt.moreFound", { n: GPT_FOUND })}
          </p>
        )}
        {/* always mounted, so the note's arrival is announced once, politely */}
        <div role="status" data-testid="history-gpt-status">
          {gptCapped && (
            <p className="none" data-testid="history-gpt-capped">
              {t("gpt.searchCapped")}
            </p>
          )}
        </div>
        {archive && archive.length > 0 && (
          <HistoryArchive
            rows={archive}
            offline={offline}
            renamingKey={renamingKey}
            onRenameStart={onRenameStart}
            onRenameClose={onRenameClose}
          />
        )}
        {older && <ShowOlder view={older} />}
        {leaving && leaving.length > 0 && (
          <div
            className="day"
            aria-hidden="true"
            inert={true}
            style={{ position: "absolute", inset: 0, pointerEvents: "none", margin: 0, gap: 0 }}
          >
            {leaving.map((item) => (
              <div
                key={item.id}
                className="hist-leaving"
                data-leaving=""
                data-leaving-key={item.row.key}
                data-place={item.row.place}
                data-testid="history-row-leaving"
                inert={true}
                aria-hidden="true"
                style={{
                  position: "absolute",
                  top: `${item.rect.top}px`,
                  left: `${item.rect.left}px`,
                  width: `${item.rect.width}px`,
                  height: `${item.rect.height}px`,
                  pointerEvents: "none",
                  background: "var(--aui-surface)",
                  animation: "var(--anim-leave)",
                }}
              >
                <div
                  className="rowl"
                  style={{
                    pointerEvents: "none",
                    opacity: item.row.place === "settled" ? 0.7 : undefined,
                  }}
                >
                  <HistoryRowBody row={item.row} laneVaries={laneVaries} jobVaries={jobVaries} nowMs={nowMs} leaving />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </MenuPageFrame>
  );
}

/** The last Search press whose focus was given. A History page opened later from its menu row, with no new press,
 *  leaves the focus where it is. */
let focusedFind = 0;

/** The one index of every kept message, for the page's life and beyond: built on the first search of a session and kept up to date by
 *  the stamps of the thread rows (historySearch.ts), so closing History and opening it again searches at once. */
const messageIndex = new MessageIndex();

/** What the typed words find in the messages of every chat, and whether older chats are still being read. Nothing is read until the
 *  person types: an empty box costs nothing. */
function useMessageHits(s: AppState & Actions, query: string, jobs: readonly JobRow[], past: readonly PastChat[]): { hits: ReadonlyMap<string, MessageHit>; reading: boolean } {
  const [, setRev] = useState(0);
  const [reading, setReading] = useState(false);
  const typed = query.trim() !== "";
  const members = selectSidebarBots(s).map((b) => b.name);
  const entries = historyEntries(s.threads, members);
  // the rows change as threads come, go or see activity; their stamps say which chats must be read again
  const sig = entries.map((e) => `${e.bot}:${e.row.thread}:${e.row.last ?? e.row.started_at}:${e.row.message_count}`).join("|");
  // past conversations and jobs are read too (item 302b); what each looked like says when it is read again
  const sources = `${past.map((c) => `${pastKey(c)}@${c.at}`).join("|")}#${jobs.map((j) => `${j.id}@${jobStamp(j)}`).join("|")}`;
  const latest = useRef({ s, entries, past, jobs });
  latest.current = { s, entries, past, jobs };
  useEffect(() => {
    if (!typed) return;
    let stopped = false;
    setReading(true);
    const { s: store, entries: rows, past: pastNow, jobs: jobsNow } = latest.current;
    const extra = [...pastSources(pastNow, (c) => getHost().pastMessages(c.agent, c.id, c.cwd)), ...jobSources(jobsNow, (id) => store.missionJob(id))];
    void fillIndex(messageIndex, rows, store.chats, (b, th) => store.readThread(b, th), () => !stopped && setRev((n) => n + 1), () => stopped, extra).finally(() => {
      if (!stopped) setReading(false);
    });
    return () => {
      stopped = true;
    };
  }, [typed, sig, sources]);
  const keys = [...entries.map((e) => indexKey(e.bot, e.row.thread)), ...past.map(pastKey), ...jobs.map((j) => jobKey(j.id))];
  const hits = typed ? messageIndex.search(query, keys) : NO_HITS;
  return { hits, reading: reading && typed };
}

/** The one index of every imported message (item 311b), apart from the runtime's: its fill forgets what is not a runtime thread. */
const gptIndex = new MessageIndex();

/** What the typed words find in the messages of the imported chats, and whether the budget left some chats out. Nothing is read from
 *  the store until the person types. */
function useGptHits(query: string, heads: readonly ChatHead[]): { hits: ReadonlyMap<string, MessageHit>; capped: boolean } {
  const [, setRev] = useState(0);
  const [capped, setCapped] = useState(false);
  const typed = query.trim() !== "";
  // the heads change on an import or a removal; their stamps say which chats must be read again
  const sig = heads.map((h) => `${h.id}:${gptStamp(h)}`).join("|");
  const latest = useRef(heads);
  latest.current = heads;
  useEffect(() => {
    if (!typed) return;
    let stopped = false;
    void fillGptIndex(gptIndex, latest.current, (id) => chatStore().get(id), () => !stopped && setRev((n) => n + 1), () => stopped).then((r) => {
      if (!stopped) setCapped(r.capped);
    });
    return () => {
      stopped = true;
    };
  }, [typed, sig]);
  // Only documents read for the chat's current stamp are searched: after a re-import the old text is gone from the results at once,
  // even when the new read has not finished or failed.
  const hits = typed ? gptIndex.search(query, freshKeys(gptIndex, heads)) : NO_HITS;
  return { hits, capped: capped && typed };
}

export function HistoryPage() {
  const s = useStore();
  const [query, setQuery] = useState("");
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const offline = useShowingCache();
  const box = useRef<HTMLInputElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setRenamingKey(null);
  }, [s.shops.current]);
  const find = s.ui.findSeq;
  const findQuery = s.ui.findQuery;
  useEffect(() => {
    // a new search from the palette is a new `find`; its words alone changing brings nothing here
    if (find <= focusedFind) return;
    focusedFind = find;
    // the palette's "Search History for ..." brings its words
    setQuery(findQuery);
    box.current?.focus();
    box.current?.select();
  }, [find, findQuery]);
  const { jobs, older, reload } = useJobList();
  const more = useShowOlder(reload);
  // the conversations of the folders brought over from Claude Code and Codex (item 101e)
  const past = useBroughtOver();
  // the chats brought over from ChatGPT (item 311); `historyDays` reads the same list, and this draws the page again when it changes
  const gptHeads = useChatgptHeads();
  const hasThreads = jobs.length > 0 || past.chats.length > 0 || gptHeads.length > 0 || selectSidebarBots(s).some((b) => (s.threads[b.name]?.length ?? 0) > 0);
  // A kind that has no entry any more (its last one went) gives way to All, rather than leaving an empty list under a chip
  // that is gone.
  const [picked, setPicked] = useState<HistoryLane | "all">("all");
  const marks = useRowMarks();
  const lanes = historyLanes(s, jobs, past.chats);
  const lane = picked !== "all" && !lanes.includes(picked) ? "all" : picked;
  // with words typed, the search lists more past conversations than the page shows (item 302b), and shows the ones it finds
  const typed = query.trim() !== "";
  const pastFound = usePastForSearch(typed);
  const searched = typed ? searchedPast(past.chats, pastFound) : past.chats;
  const hitsNow = useMessageHits(s, query, jobs, searched);
  const { hits } = hitsNow;
  // the search is still reading while the larger list of past conversations has not landed, even when the indexing has caught up
  const reading = hitsNow.reading || (typed && pastFound.loading);
  const gpt = useGptHits(query, gptHeads);
  const days = historyDays(s, query, Date.now(), jobs, lane, marks, searched, undefined, hits, gpt.hits);
  const currentShopId = s.shops.current ?? "local";
  const helped = helpedShop(s.shops);
  const flipScope = `${currentShopId}|${helped ? "1" : "0"}|${query}|${lane}`;
  const leaving = useLeavingHistoryRows(helped ? [] : days, flipScope, paneRef);
  const botNames = useMemo(() => new Map(s.bots.map((b) => [b.name, b.display_name])), [s.bots]);
  const existingChatKeys = useMemo(() => {
    const keys = new Set<string>(Object.keys(s.chats));
    for (const bot of s.bots) keys.add(bot.name);
    for (const [bot, rows] of Object.entries(s.threads)) {
      for (const row of rows ?? []) keys.add(`fold:${bot}:${row.thread}`);
    }
    return keys;
  }, [s.chats, s.bots, s.threads]);
  const resultLinks = useMemo(() => {
    const remembered = readResultLinks(currentShopId);
    const all = historyResultLinks({
      shopId: currentShopId,
      authorized: !helped,
      jobs,
      remembered,
      existingChatKeys,
      nameOf: (bot) => botNames.get(bot) ?? bot,
    });
    const q = query.trim().toLowerCase();
    return q ? all.filter((r) => r.record.title.toLowerCase().includes(q) || r.record.owner.toLowerCase().includes(q)) : all.slice(0, 6);
  }, [currentShopId, helped, jobs, existingChatKeys, botNames, query]);
  // Persist lightweight result-link metadata outside render so links can reopen cleanly after reload (#1125).
  useEffect(() => {
    const liveRecords = resultLinks.filter((r) => r.availability === "available" || r.availability === "edited_later").map((r) => r.record);
    if (liveRecords.length > 0) rememberResultLinks(currentShopId, liveRecords);
  }, [currentShopId, resultLinks]);
  // the chats of the days, in the order drawn, are one list to select several in (item 94); a job has no marks
  const select = useRowSelect("history", days.flatMap((d) => d.rows.flatMap((r) => (r.rowKey ? [r.rowKey] : []))));
  useSelectionEscape();
  return (
    <HistoryView
      select={select}
      gptMore={!query.trim() && (lane === "all" || lane === "chat") && gptHeads.length > GPT_LISTED}
      gptFoundMore={!!query.trim() && chatgptRows(gptHeads, query, lane, t("thread.untitled"), () => {}, gpt.hits).more}
      gptCapped={gpt.capped}
      days={days}
      archive={historyArchive(s, marks)}
      query={query}
      hasThreads={hasThreads}
      onQuery={setQuery}
      inputRef={box}
      onActivity={() => s.openActivity()}
      lanes={lanes}
      lane={lane}
      onLane={setPicked}
      older={older ? { state: older, ui: more.ui, onShow: more.show } : undefined}
      helped={helped}
      onNeeds={() => s.openPage("needs")}
      onImport={canImport() ? () => openImport() : undefined}
      pastMore={pastNote(past.more, typed, pastFound)}
      reading={reading}
      offline={offline}
      renamingKey={renamingKey}
      onRenameStart={setRenamingKey}
      onRenameClose={(rowKey, restoreFocus) => {
        setRenamingKey(null);
        if (restoreFocus && rowKey) {
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(
                `[data-row-key="${CSS.escape(rowKey)}"] [data-testid="history-row"], [data-row-key="${CSS.escape(rowKey)}"] [data-testid="history-archive-row"]`,
              )
              ?.focus(),
          );
        }
      }}
      resultLinks={resultLinks}
      paneRef={paneRef}
      flipScope={flipScope}
      leaving={leaving}
      onOpenResult={(id) => s.openJob(id)}
      onReviseResult={(resolved) => {
        const draft = buildRevisionDraft(resolved.record);
        const chatKey = resolved.record.source.chatKey;
        getStore().dispatch({ type: "ui.draft", bot: chatKey, text: draft });
        void s.selectBot(chatKey);
      }}
    />
  );
}
