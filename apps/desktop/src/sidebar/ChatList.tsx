// The sidebar's chats (item 323): every chat of the team, grouped by day as a chat app lists them (Today, Yesterday, This week,
// Earlier; chat.md "Rename, pin, share or delete a chat"), in place of the three newest Recent showed and the History page that
// listed the rest. The inbox's places stay (item 76, item 94): pinned chats sit in their own group on top, the Working group
// (when the person turned it on) under it, then the days, and the chats put away as Done for now last, small and quiet. Snoozed
// chats are away until their time and archived ones are in History's Archive, which ⌘K opens.
//
// A row is the chat's title, cut with an ellipsis and whole in its tooltip, and the row of the chat that is open is lit as a
// page's row is. A blue live dot says a member is working in it now, an amber one that it waits for the person; each dot has its
// word for a screen reader, since colour is never the only signal. On hover or keyboard focus the row fills and its "···" takes
// the dot's place, opening the row's menu (RowMenu.tsx). ⌘⌫ on a focused row that can be deleted opens the one removal question,
// as Delete… in its menu does.
//
// Hundreds of chats are drawn fifty at a time: the list draws more when its end scrolls into view, and a "Show more" button at the
// end does the same for the keyboard, handing the focus to the first chat it draws. The chats put away as Done for now are in the
// fifty too, after the days: a chat settles by itself after a few quiet days, so they are most of a shop's list once it has been
// used a while, and drawing them whole would mount every one of them at the first paint.
//
// The pinned chats are put in order by hand (item 258, pinnedDrag.ts): one is dragged onto another pinned chat and takes its place,
// or moved one place with Alt+Up and Alt+Down while it has the focus. Only a pinned chat moves and only a pinned chat takes a move.
import { useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { t, type Key } from "../i18n";
import { isMacHere } from "../app/keys";
import { composing } from "../lib/ime";
import { Icon } from "../ui/icons";
import { dragRef, type ThreadRef } from "../chat/box/threadContext";
import { askRemoval, removeEntry } from "../threads/RemoveConversation";
import { CopyChatLink } from "../chat/ChatLinkEntry";
import { shareLine } from "./ShareChat";
import type { ConversationRef } from "../threads/removeAsk";
import { chatTitleProblemWords, chatTitleToSend } from "../threads/title";
import { byChatDay, CHAT_PAGE, type ChatDay } from "./menu";
import { acceptsPinned, announce, dropPinned, keyMovePinned, startPinnedDrag } from "./pinnedDrag";
import { MoreButton, useRowMenu, type RenameLine } from "./RowMenu";
import { useRowMarks } from "./rows";
import { useRowSelect, useSelectionEscape, type RowSelect } from "./useRowSelect";

/** No pinned chats to move among: what a row that is not in the pinned group is given. */
const NO_KEYS: readonly string[] = [];

/** A chat as the list names it, and what opens it. */
export interface RecentItem {
  key: string;
  title: string;
  open: () => void;
  /** Pinned (its own group, on top) or settled (the quiet group at the end); none for a chat that sits in its day. */
  place?: "pinned" | "settled";
  /** Seconds since epoch of its last activity: the day group it sits in. None counts as now. */
  ts?: number;
  /** The row's key for its menu (rows.ts); a row without one has no menu. */
  rowKey?: string;
  /** It is the chat open in the main column: its row is lit as a page's is (item 383c4b). */
  current?: boolean;
  /** Its turn runs: the live dot, and Snooze also offers "Until it finishes" (item 94). */
  working?: boolean;
  /** It waits for the person: the amber dot. */
  needs?: boolean;
  /** Why it settled by itself, on its quiet second line ("Done after 3 quiet days"); none for a row the person settled. */
  why?: string | null;
  /** The chat it is, for a drag onto an open chat's box (item 97); none: not draggable. */
  drag?: ThreadRef;
  /** A conversation with Manut (item 102l-6): its menu ends with Delete…, which asks first. None for any other row. */
  remove?: ConversationRef;
  /** Renames this chat in place (item 366); returns the saved title or rejects on refusal. Absent when the row cannot be renamed. */
  rename?: (title: string) => Promise<string | void>;
  /** Why Rename is unavailable when `rename` is absent (e.g. a Connected task-work row). */
  renameWhy?: string;
  /** The link to it (item 331b): its menu offers Copy link. Only a chat the workspace keeps has one. */
  copyLink?: string;
}

/** Whether a key on a focused row is the delete key: ⌘⌫ on a Mac, Ctrl+Backspace or Delete elsewhere. */
export function isDeleteKey(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  if (mac) return e.metaKey && !e.ctrlKey && e.key === "Backspace";
  return (e.ctrlKey && !e.metaKey && e.key === "Backspace") || (!e.ctrlKey && !e.metaKey && e.key === "Delete");
}

/** Whether a key press on a focused chat row starts an in-place rename (item 366): bare F2 with no modifiers,
 *  not while composing in an IME, not while typing inside a field, and not while a modal dialog is open. */
export function isRenameKey(
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & {
    code?: string;
    isComposing?: boolean;
    keyCode?: number;
    nativeEvent?: { isComposing?: boolean; keyCode?: number };
    target?: EventTarget | null;
  },
): boolean {
  if (composing(e)) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (e.key !== "F2" && e.code !== "F2") return false;
  const target = e.target as HTMLElement | null | undefined;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return false;
  if (target?.closest?.('[role="dialog"], [role="alertdialog"]')) return false;
  if (typeof document !== "undefined" && document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')) return false;
  return true;
}

const DAY_WORDS: Record<ChatDay, Key> = {
  today: "menu.day.today",
  yesterday: "menu.day.yesterday",
  week: "menu.day.week",
  earlier: "menu.day.earlier",
};

/** What a chat's menu adds after its choices: Copy link for a chat that has one (item 331b), then Delete… for a conversation
 *  with Manut. None for a row with neither. */
export function rowExtra(item: RecentItem, offline: boolean): ((done: () => void) => ReactNode) | undefined {
  const remove = item.remove ? removeEntry(item.remove, { offline, running: item.working }) : null;
  const link = item.copyLink;
  if (!remove && !link) return undefined;
  return (done) => (
    <>
      {link && <CopyChatLink url={link} done={done} />}
      {remove?.(done)}
    </>
  );
}

/** One chat: the row, its dot, its "···" and the menu of what can be done to it, to it alone or to every row selected with it.
 *  `pinned` is the keys of the pinned rows as drawn, the places a pinned row can be moved among; a row that is not pinned is given none. */
export function ChatRow({ item, select, offline = false, workspace = null, arriving, pinned = NO_KEYS, titleOf }: { item: RecentItem; select: RowSelect; offline?: boolean; workspace?: string | null; arriving?: RefObject<string | null>; pinned?: readonly string[]; titleOf?: (key: string) => string | undefined }) {
  const marks = useRowMarks();
  const button = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const genRef = useRef(0);
  const mountedRef = useRef(true);
  const focusBackRef = useRef(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      genRef.current += 1;
    };
  }, []);
  // Switching workspaces or changing rows invalidates any in-flight rename and closes the inline input (Rules 1 & 5).
  useEffect(() => {
    genRef.current += 1;
    focusBackRef.current = false;
    setRenaming(false);
    setSaving(false);
    setError(null);
  }, [workspace, item.key]);
  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (focusBackRef.current) {
      focusBackRef.current = false;
      button.current?.focus();
    }
  }, [renaming]);
  // the first chat "Show more" drew while it had the focus takes the focus as it is drawn, and only then (ChatList's drawMore)
  useEffect(() => {
    if (!arriving || arriving.current !== item.key) return;
    arriving.current = null;
    button.current?.focus();
  }, [arriving, item.key]);
  const startRename = useCallback(() => {
    if (!item.rename || offline) return;
    setDraft(item.title);
    setError(null);
    setSaving(false);
    setRenaming(true);
  }, [item.rename, item.title, offline]);
  const cancelRename = useCallback((restoreFocus = true) => {
    genRef.current += 1;
    focusBackRef.current = restoreFocus;
    setRenaming(false);
    setSaving(false);
    setError(null);
  }, []);
  const commitRename = useCallback(
    async (fromBlur = false) => {
      if (saving || !item.rename) return;
      const checked = chatTitleToSend(draft);
      if (!checked.ok) {
        if (fromBlur && checked.code === "empty") {
          cancelRename(false);
          return;
        }
        const msg = chatTitleProblemWords(checked.code);
        setError(msg);
        announce(msg);
        inputRef.current?.focus();
        return;
      }
      if (checked.title === item.title) {
        cancelRename(!fromBlur);
        return;
      }
      const myGen = ++genRef.current;
      const myWorkspace = workspace;
      setSaving(true);
      setError(null);
      try {
        const saved = await item.rename(checked.title);
        if (!mountedRef.current || genRef.current !== myGen || myWorkspace !== workspace) return;
        focusBackRef.current = !fromBlur;
        setRenaming(false);
        setError(null);
        announce(t("row.renamed", { name: typeof saved === "string" && saved ? saved : checked.title }));
      } catch (err) {
        if (!mountedRef.current || genRef.current !== myGen || myWorkspace !== workspace) return;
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
    },
    [saving, item, draft, workspace, cancelRename],
  );
  const keys = item.rowKey ? select.actsOn(item.rowKey) : [];
  const many = keys.length > 1;
  const renameLine: RenameLine | undefined = item.rename
    ? offline
      ? { why: t("row.needsConnection") }
      : { open: startRename }
    : item.renameWhy
      ? { why: item.renameWhy }
      : undefined;
  const menu = useRowMenu({ rowKey: item.rowKey ?? "", kind: "chat", mark: item.rowKey ? marks[item.rowKey] : undefined, name: many ? t("row.count", { n: keys.length }) : item.title, working: item.working, keys, extra: rowExtra(item, offline), rename: renameLine, share: shareLine(item.remove, offline) });
  const selected = select.selected(item.rowKey);
  const dot = item.needs ? "wait" : item.working ? "live" : null;
  // Only a pinned row with a key moves, and only among two or more pinned rows (pinnedDrag.ts).
  const movable = item.place === "pinned" && !!item.rowKey && pinned.length > 1 ? item.rowKey : null;
  const drag = item.drag ? dragRef(item.drag) : null;
  // a move is said aloud with the chat's name and its new place, for a person who cannot see the row go
  const said = (to: number, total: number, key: string) => announce(t("row.movedTo", { name: (key === item.rowKey ? item.title : titleOf?.(key)) ?? item.title, n: to + 1, total }));
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    // bare F2 on a focused chat row starts in-place rename (item 366)
    if (item.rename && !offline && isRenameKey(e)) {
      e.preventDefault();
      startRename();
      return;
    }
    // the one removal question, as the menu's Delete… opens it; it is the menu's to refuse while offline
    if (item.remove && !offline && isDeleteKey(e, isMacHere())) {
      e.preventDefault();
      askRemoval(item.working ? { ...item.remove, running: true } : item.remove);
      return;
    }
    // Alt+Up and Alt+Down move a pinned row one place
    if (movable && keyMovePinned(e, pinned, movable, said)) {
      e.preventDefault();
      return;
    }
    select.keyDown(e, item.rowKey);
  };
  const errId = `rec-rename-err-${item.key}`;
  return (
    <li
      className={`rec-li${item.place ? ` ${item.place}` : ""}${menu.isOpen ? " menu-open" : ""}${dot ? ` has-dot` : ""}${renaming ? " renaming" : ""}`}
      data-place={item.place}
      data-flip={item.key}
      data-row-key={item.rowKey}
      data-sel={selected || undefined}
      onContextMenu={item.rowKey && !renaming ? menu.onContextMenu : undefined}
      // a move dropped here takes this row's place; anything else dragged over it (a chat on its way to a box) is left alone
      onDragOver={
        movable && !renaming
          ? (e) => {
              if (!acceptsPinned(e.dataTransfer)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
            }
          : undefined
      }
      onDrop={
        movable && !renaming
          ? (e) => {
              if (!acceptsPinned(e.dataTransfer)) return;
              e.preventDefault();
              dropPinned(e.dataTransfer, pinned, movable, said);
            }
          : undefined
      }
    >
      {renaming ? (
        <div className="rec-rename-wrap">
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
                void commitRename(false);
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelRename(true);
              }
            }}
            onBlur={() => {
              if (saving) return;
              if (error) {
                cancelRename(false);
                return;
              }
              const trimmed = draft.trim();
              if (!trimmed || trimmed === item.title) {
                cancelRename(false);
                return;
              }
              void commitRename(true);
            }}
          />
          {error && (
            <span id={errId} className="rec-rename-err" data-testid="row-rename-error">
              {error}
            </span>
          )}
        </div>
      ) : (
        <>
          <button
            ref={button}
            type="button"
            className="rec"
            title={item.title}
            aria-current={item.current ? "page" : undefined}
            onClick={(e) => select.click(e, item.rowKey, item.open)}
            onKeyDown={onKeyDown}
            // the drag that copies the chat into a box is also, from a pinned row, the one that moves it among the pinned
            {...(drag
              ? {
                  draggable: drag.draggable,
                  onDragStart: (e: ReactDragEvent<HTMLButtonElement>) => {
                    drag.onDragStart(e);
                    if (movable) startPinnedDrag(e, movable);
                  },
                }
              : {})}
            data-testid="menu-recent"
          >
            {item.place === "pinned" && (
              <span className="rec-pin" role="img" aria-label={t("row.pinned")} title={t("row.pinned")} data-testid="menu-recent-pin">
                <Icon name="pin" />
              </span>
            )}
            <span className="rec-t">{item.title}</span>
            {item.why && (
              <span className="rec-why" data-testid="menu-recent-why">
                {item.why}
              </span>
            )}
            {dot && <span className="vh">, {t(dot === "wait" ? "menu.dotWaits" : "menu.dotWorking")}</span>}
            {selected && <span className="vh">, {t("row.selected")}</span>}
          </button>
          {dot && <span className={`rec-dot ${dot}`} aria-hidden="true" data-testid={`menu-dot-${dot}`} />}
          {item.rowKey && <MoreButton name={item.title} onOpen={menu.open} className="rec-more" />}
          {menu.menu}
        </>
      )}
    </li>
  );
}

/** A group of rows under its quiet heading. `pinned`: the keys of the rows to put in order, for the Pinned group alone. */
function Group({ id, words, rows, select, offline, workspace, className, testId, arriving, pinned }: { id: string; words: string; rows: readonly RecentItem[]; select: RowSelect; offline: boolean; workspace?: string | null; className?: string; testId?: string; arriving?: RefObject<string | null>; pinned?: readonly string[] }) {
  return (
    <>
      <div className="sb-h" id={id}>
        {words}
      </div>
      <ul className={`sb-recent${className ? ` ${className}` : ""}`} aria-labelledby={id} data-testid={testId} data-arrive="sidebar" data-arrive-rows=".rec-li" data-flip-list>
        {rows.map((r) => (
          <ChatRow key={r.key} item={r} select={select} offline={offline} workspace={workspace} arriving={arriving} pinned={pinned} titleOf={(k) => rows.find((x) => x.rowKey === k)?.title} />
        ))}
      </ul>
    </>
  );
}

/** The parts of the list, in the order they are drawn: what the keyboard's selection moves through, and what the groups show.
 *  `limit` counts the chats drawn under the pinned and the working rows (which are few, and put there by the person or by a turn
 *  that runs): the days' first, then the settled group's. The settled are the long tail of a shop used for a while, since a chat
 *  settles by itself after 3 quiet days, so they are paged on the same budget and never mounted whole. */
export function chatGroups(recent: readonly RecentItem[], working: readonly RecentItem[], nowMs: number, limit: number) {
  const pinned = recent.filter((r) => r.place === "pinned");
  const settled = recent.filter((r) => r.place === "settled");
  const normal = recent.filter((r) => !r.place);
  const shown = normal.slice(0, limit);
  const days = byChatDay(
    shown.map((r) => ({ r, ts: r.ts ?? nowMs / 1000 })),
    nowMs,
  ).map((d) => ({ day: d.day, rows: d.rows.map((x) => x.r) }));
  // the quiet group sits after every day, so it starts once the days are all drawn and takes what the days leave of the page
  const quiet = settled.slice(0, Math.max(0, limit - normal.length));
  // `next`: the chat the next page begins with, which takes the focus when the page is drawn from "Show more" (ChatList)
  const next = (normal[shown.length] ?? settled[quiet.length])?.key ?? null;
  return { pinned, working: [...working], days, settled: quiet, more: normal.length - shown.length + settled.length - quiet.length, next, order: [...pinned, ...working, ...days.flatMap((d) => d.rows), ...quiet] };
}

export interface ChatListProps {
  recent: readonly RecentItem[];
  working: readonly RecentItem[];
  /** The team's chats are still being read: three quiet bars in the list's place. */
  loading?: boolean;
  /** The API cannot be reached: Rename and Delete… wait for the connection. */
  offline?: boolean;
  /** Active workspace id: a switch cancels any in-place rename (Rule 5). */
  workspace?: string | null;
  /** For tests: the time the day groups are counted from. */
  now?: number;
}

export function ChatList({ recent, working, loading = false, offline = false, workspace = null, now }: ChatListProps) {
  const [limit, setLimit] = useState(CHAT_PAGE);
  const end = useRef<HTMLLIElement>(null);
  // the chat that takes the focus as it is drawn (ChatRow), once
  const arriving = useRef<string | null>(null);
  const g = chatGroups(recent, working, now ?? Date.now(), limit);
  // the rows are one list to select in (item 94), in the order they are drawn
  const select = useRowSelect("recent", g.order.flatMap((r) => (r.rowKey ? [r.rowKey] : [])));
  useSelectionEscape();
  // the pinned rows as drawn: the places a pinned row can be moved among
  const pinnedKeys = g.pinned.flatMap((r) => (r.rowKey ? [r.rowKey] : []));
  const more = g.more > 0;
  const next = g.next;
  // Draws the next fifty. With the focus on "Show more" (pressed from the keyboard, or reached by Tab, which scrolls the list's
  // end into view), the first of them takes it: the person was going on down the list, and after the last page the button is
  // gone, which would leave the focus nowhere.
  const drawMore = useCallback(() => {
    const button = end.current?.querySelector("button");
    if (next && button && document.activeElement === button) arriving.current = next;
    setLimit((n) => n + CHAT_PAGE);
  }, [next]);
  // the list's end, scrolled into view, draws the next fifty
  useEffect(() => {
    const el = end.current;
    if (!more || !el || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) drawMore();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [more, limit, drawMore]);
  if (loading && recent.length === 0 && working.length === 0) {
    return (
      <div className="sb-skel-list" aria-busy="true" aria-label={t("menu.chatsLoading")} data-testid="menu-chats-loading">
        {[0, 1, 2].map((i) => (
          <span key={i} className="sb-skel mo-loading" />
        ))}
      </div>
    );
  }
  if (recent.length === 0 && working.length === 0) {
    return (
      <p className="sb-none" data-testid="menu-chats-empty">
        {t("menu.noChats")}
      </p>
    );
  }
  return (
    <>
      {g.pinned.length > 0 && <Group id="menu-pinned-h" words={t("row.pinned")} rows={g.pinned} select={select} offline={offline} workspace={workspace} testId="menu-pinned" pinned={pinnedKeys} />}
      {g.working.length > 0 && <Group id="menu-working-h" words={t("menu.working")} rows={g.working} select={select} offline={offline} workspace={workspace} className="sb-working" testId="menu-working" />}
      {g.days.map((d) => (
        <Group key={d.day} id={`menu-day-${d.day}-h`} words={t(DAY_WORDS[d.day])} rows={d.rows} select={select} offline={offline} workspace={workspace} testId={`menu-day-${d.day}`} arriving={arriving} />
      ))}
      {g.settled.length > 0 && <Group id="menu-settled-h" words={t("row.settle")} rows={g.settled} select={select} offline={offline} workspace={workspace} className="sb-settled" testId="menu-settled" arriving={arriving} />}
      {/* last: what it draws is the days' next chats, or the settled group's, which comes after them */}
      {more && (
        <ul className="sb-recent" aria-label={t("menu.moreChats")}>
          <li ref={end} className="sb-more-li">
            <button type="button" className="sb-more-chats" onClick={drawMore} data-testid="menu-more-chats">
              {t("menu.showMore", { n: Math.min(CHAT_PAGE, g.more) })}
            </button>
          </li>
        </ul>
      )}
    </>
  );
}
