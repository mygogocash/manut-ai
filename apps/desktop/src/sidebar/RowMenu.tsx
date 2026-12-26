// The menu of what a person can do to a row (item 76): Pin, Snooze, Done for now and Archive, in the one place a row keeps its
// choices, so no row grows a button for each. A chat (Recent, History) and a lane (the Code page's Lanes band) have all four; a
// terminal session has Pin and Done for now, since a terminal has no conversation to put away. The rules are in rows.ts.
//
// Snooze (item 94) offers an hour, tomorrow morning and next week, then "Until it finishes" for a row whose turn runs, and a time
// the person picks in a date and a time field, the design canvas's form parts (KitForms).
//
// It opens from a quiet "more" button on the row and from the right-click that a terminal's row already answers. The menu is
// placed at a point inside the window and is the same `row-menu` the sessions' own menu uses.
//
// A chat's menu has the chat-first redesign's order (item 323, chat.md "Rename, pin, share or delete a chat"): Rename, Pin and
// Share… first, then the inbox's own choices after a divider (Snooze, Done for now, Archive: no feature leaves), and Delete…
// last, in red, after another divider, through the one removal question (threads/RemoveConversation.tsx). Rename is drawn as the
// design has it but cannot be pressed yet: the runtime has no way to rename a chat, so it says so and waits for an item of its own
// (docs/decisions/323-redesign-sidebar.md). Share… opens the share dialog for a conversation with Manut the API keeps, while
// Settings › Library › Allow sharing chats by link is on and the API can be reached, and is drawn unavailable with why otherwise
// (gap-share-chat, ShareChat.tsx).
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { t, type Key } from "../i18n";
import { MenuIcon } from "../ui/MenuIcon";
import type { IconName } from "../ui/icons";
import { clearSelection } from "./selection";
import { actOnRows, dayField, pickedTime, SNOOZES, snoozeUntil, timeField, type RowAction, type RowMark } from "./rows";

export type RowKind = "chat" | "lane" | "terminal";

/** What a row's menu offers, in order, for a row of `kind` with `mark`. "snooze" opens the three plain choices. */
export type RowChoice = "pin" | "unpin" | "snooze" | "settle" | "wake" | "archive" | "restore";

export function rowChoices(kind: RowKind, mark: RowMark | undefined): RowChoice[] {
  if (mark?.archived !== undefined) return ["restore"];
  const away = mark?.snoozed !== undefined || mark?.untilDone !== undefined || mark?.settled === true;
  return [mark?.pinned !== undefined ? "unpin" : "pin", ...(kind === "terminal" ? [] : (["snooze"] as const)), away ? "wake" : "settle", ...(kind === "terminal" ? [] : (["archive"] as const))];
}

const LABEL: Record<RowChoice, Key> = {
  pin: "row.pin",
  unpin: "row.unpin",
  snooze: "row.snooze",
  settle: "row.settle",
  wake: "row.wake",
  archive: "row.archive",
  restore: "row.restore",
};

/** One line of a chat's menu: a choice, Rename, Share…, or a divider. */
export type ChatLine = RowChoice | "rename" | "share" | "sep";

/** What Rename does on a chat's row (item 366): opens in-place rename, or is drawn unavailable with why. None:
 *  "Not available yet". */
export type RenameLine = { open?: () => void; why?: string };

/** What Share… does on a chat's row (gap-share-chat, ShareChat.tsx `shareLine`): opens the dialog, or is drawn unavailable with why. None:
 *  "Not available yet". */
export type ShareLine = { open?: () => void; why?: string };

/** A chat's menu for its `choices` (`rowChoices`): Rename, then Pin or Unpin when it is offered, then Share…, then the other choices
 *  after a divider. An archived chat's one choice, Restore, sits after the divider too. Delete… is the row's `extra`, after it. */
export function chatLines(choices: readonly RowChoice[]): ChatLine[] {
  const [first, ...rest] = choices;
  const pinned = first === "pin" || first === "unpin";
  const others = pinned ? rest : [...choices];
  return ["rename", ...(pinned ? [first] : []), "share", ...(others.length ? (["sep", ...others] as const) : [])];
}

/** Each choice's icon of the set (item 122: every menu led by an icon). */
export const CHOICE_ICON: Record<RowChoice, IconName> = {
  pin: "pin",
  unpin: "pin-off",
  snooze: "clock",
  settle: "check",
  wake: "rotate-ccw",
  archive: "archive",
  restore: "rotate-ccw",
};

/** The snooze step's icons: back, the three fixed times, until it finishes and a picked time. */
export const SNOOZE_ICON: Record<"back" | "hour" | "tomorrow" | "week" | "done" | "pick", IconName> = {
  back: "chevron-left",
  hour: "clock",
  tomorrow: "calendar",
  week: "calendar",
  done: "check",
  pick: "pencil",
};

const ACTION: Partial<Record<RowChoice, RowAction>> = {
  pin: { do: "pin" },
  unpin: { do: "unpin" },
  settle: { do: "settle" },
  wake: { do: "wake" },
  archive: { do: "archive" },
  restore: { do: "restore" },
};

/** The menu's size, to keep it inside the window: 168 wide, or the widest word (an editor's name) up to about 260, 34 per row
 *  (the canvas's menu row, item 122) plus its padding. */
const W = 260;
const height = (rows: number) => rows * 34 + 10;

/** Where a menu of `rows` rows opens for a pointer or a button at (`x`, `y`): inside the window. */
function menuAt(x: number, y: number, rows = 5): { x: number; y: number } {
  return { x: Math.max(6, Math.min(x, window.innerWidth - W - 6)), y: Math.max(6, Math.min(y, window.innerHeight - height(rows) - 6)) };
}

/** Why a row settled by itself, in the words its quiet second line shows ("Done after 3 quiet days", "Done: its pull request
 *  merged"), or null for a row the person settled or one not settled (item 94). */
export function settledWhy(mark: RowMark | undefined): string | null {
  if (!mark?.settled || !mark.why) return null;
  if (mark.why === "merged") return t("row.why.merged");
  return mark.days === 1 ? t("row.why.quiet1") : t("row.why.quiet", { n: mark.days ?? 0 });
}

/** The snooze step's choices after the three fixed times: until the turn ends (only for a row whose turn runs) and a picked time. */
export function snoozeChoices(working: boolean): ("done" | "pick")[] {
  return working ? ["done", "pick"] : ["pick"];
}

/** The date and time a picked snooze starts at: the next whole hour from `now`, on this computer's clock. */
export function pickStart(now: number): { date: string; time: string } {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return { date: dayField(d), time: timeField(d) };
}

/** `onDismiss(back)`: the menu closes; `back` when it closed by a choice or Escape, so the focus goes back to the row (where ⌘Z undoes
 *  what was just done), and not when the person clicked somewhere else. `working`: the row's turn runs, so Snooze also offers
 *  "Until it finishes". `extra`: more rows after the choices, given a function that closes the menu. `keys`: several selected rows the menu acts on at once (item 94), which `name` then counts. */
export function RowMenu({ rowKey, kind, mark, name, at, onDismiss, extra, working = false, keys, rename, share }: { rowKey: string; kind: RowKind; mark: RowMark | undefined; name: string; at: { x: number; y: number }; onDismiss: (back?: boolean) => void; extra?: ReactNode | ((done: () => void) => ReactNode); working?: boolean; keys?: readonly string[]; rename?: RenameLine; share?: ShareLine }) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<"main" | "snooze" | "pick">("main");
  const [pick, setPick] = useState(() => pickStart(Date.now()));
  const [late, setLate] = useState(false);
  useEffect(() => {
    const onDown = (e: globalThis.MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onDismiss();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onDismiss]);
  // the first item that can be pressed takes focus again when the menu changes step (the date field, when picking a time): an
  // unavailable item (such as Share… when sharing is off, or Rename on a task row) is passed over
  useEffect(() => ref.current?.querySelector<HTMLElement>(step === "pick" ? "input" : 'button:not([aria-disabled="true"])')?.focus(), [step]);
  const many = keys && keys.length > 1 ? keys : null;
  const done = (a: RowAction) => {
    actOnRows(many ?? [rowKey], a, name);
    // the rows acted on have moved: the selection has done its work
    if (many) clearSelection();
    onDismiss(true);
  };
  const choices: RowChoice[] = many ? ["pin", "snooze", "settle", "archive"] : rowChoices(kind, mark);
  return (
    <div
      ref={ref}
      className={`row-menu${step === "pick" ? " picking" : ""}`}
      style={{ left: at.x, top: at.y }}
      role="menu"
      aria-label={t("row.more", { name })}
      data-testid="row-menu"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onDismiss(true);
          return;
        }
        // a date or time field moves its own value with the arrows
        if ((e.target as HTMLElement).tagName === "INPUT") return;
        const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 + btns.length : e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : null;
        if (to === null) return;
        e.preventDefault();
        btns[to % btns.length]?.focus();
      }}
    >
      {step === "pick" ? (
        <form
          className="row-pick"
          data-testid="row-pick"
          // the app says why a time is refused, in its own words, rather than the browser's bubble
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const at = pickedTime(pick.date, pick.time, Date.now());
            if (at === null) setLate(true);
            else done({ do: "snooze", until: at });
          }}
        >
          <label htmlFor="row-pick-date">{t("row.pick.date")}</label>
          <input id="row-pick-date" type="date" value={pick.date} min={dayField(new Date())} onChange={(e) => (setPick({ ...pick, date: e.target.value }), setLate(false))} data-testid="row-pick-date" />
          <label htmlFor="row-pick-time">{t("row.pick.time")}</label>
          <input id="row-pick-time" type="time" value={pick.time} onChange={(e) => (setPick({ ...pick, time: e.target.value }), setLate(false))} data-testid="row-pick-time" />
          {late && (
            <span className="row-pick-err" role="alert" data-testid="row-pick-late">
              {t("row.pick.late")}
            </span>
          )}
          <button type="submit" role="menuitem" className="row-mi" data-testid="row-pick-go">
            <MenuIcon name={CHOICE_ICON.snooze} />
            {t("row.snooze")}
          </button>
          <button type="button" role="menuitem" className="row-mi" onClick={() => setStep("snooze")} data-testid="row-pick-back">
            <MenuIcon name={SNOOZE_ICON.back} />
            {t("row.snooze.back")}
          </button>
        </form>
      ) : step === "snooze" ? (
        <>
          <button type="button" role="menuitem" className="row-mi" onClick={() => setStep("main")} data-testid="row-snooze-back">
            <MenuIcon name={SNOOZE_ICON.back} />
            {t("row.snooze.back")}
          </button>
          {SNOOZES.map((id) => (
            <button key={id} type="button" role="menuitem" className="row-mi" onClick={() => done({ do: "snooze", until: snoozeUntil(id, Date.now()) })} data-testid={`row-snooze-${id}`}>
              <MenuIcon name={SNOOZE_ICON[id]} />
              {t(`row.snooze.${id}` as Key)}
            </button>
          ))}
          {snoozeChoices(working && !many).map((c) =>
            c === "done" ? (
              <button key={c} type="button" role="menuitem" className="row-mi" title={t("row.snooze.doneTip")} onClick={() => done({ do: "snoozeTurn" })} data-testid="row-snooze-done">
                <MenuIcon name={SNOOZE_ICON.done} />
                {t("row.snooze.done")}
              </button>
            ) : (
              <button key={c} type="button" role="menuitem" className="row-mi" onClick={() => setStep("pick")} data-testid="row-snooze-pick">
                <MenuIcon name={SNOOZE_ICON.pick} />
                {t("row.snooze.pick")}
              </button>
            ),
          )}
        </>
      ) : (
        <>
          {(kind === "chat" && !many ? chatLines(choices) : choices).map((c, i) =>
            c === "sep" ? (
              <div key={`sep-${i}`} className="row-sep" role="separator" />
            ) : c === "rename" && rename?.open ? (
              // Rename in place (item 366): closes the menu without returning focus to More, because the inline input takes focus.
              <button key={c} type="button" role="menuitem" className="row-mi" onClick={() => (onDismiss(false), rename.open!())} data-testid="row-rename">
                <MenuIcon name="pencil" />
                {t("row.rename")}
              </button>
            ) : c === "share" && share?.open ? (
              // Share… on a conversation the API keeps, with sharing chats on and a connection (gap-share-chat, ShareChat.tsx): it closes
              // the menu and opens the dialog, which shows what will be shared and asks first
              <button key={c} type="button" role="menuitem" className="row-mi" aria-haspopup="dialog" onClick={() => (onDismiss(true), share.open!())} data-testid="row-share">
                <MenuIcon name="link" />
                {t("row.share")}
              </button>
            ) : c === "rename" || c === "share" ? (
              // unavailable with why (e.g. offline, task row, or sharing turned off in Settings › Library)
              <button key={c} type="button" role="menuitem" className="row-mi soon" aria-disabled="true" title={(c === "rename" ? rename?.why : share?.why) || t("row.soon")} aria-description={(c === "rename" ? rename?.why : share?.why) || t("row.soon")} data-testid={`row-${c}`}>
                <MenuIcon name={c === "rename" ? "pencil" : "link"} />
                {t(c === "rename" ? "row.rename" : "row.share")}
              </button>
            ) : (
              <button key={c} type="button" role="menuitem" className="row-mi" onClick={() => (c === "snooze" ? setStep("snooze") : done(ACTION[c]!))} data-testid={`row-${c}`}>
                <MenuIcon name={CHOICE_ICON[c]} />
                {t(LABEL[c])}
              </button>
            ),
          )}
          {!many && (typeof extra === "function" ? extra(() => onDismiss(true)) : extra)}
        </>
      )}
    </div>
  );
}

/** A row's menu state: `open(x, y)` shows it, `menu` is the element to draw inside the row, `onContextMenu` opens it at the pointer. */
export function useRowMenu(props: { rowKey: string; kind: RowKind; mark: RowMark | undefined; name: string; working?: boolean; keys?: readonly string[]; extra?: ReactNode | ((done: () => void) => ReactNode); rename?: RenameLine; share?: ShareLine }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // what had the focus when the menu opened (its "more" button), or the row a right-click opened it on: where the focus goes back
  const opener = useRef<HTMLElement | null>(null);
  const { rowKey } = props;
  const close = useCallback(
    (back?: boolean) => {
      setAt(null);
      const el = opener.current;
      opener.current = null;
      if (!back || !el?.isConnected) return;
      const focusIn = (target: HTMLElement) => (target.matches("button, [tabindex]") ? target : target.querySelector<HTMLElement>("button"))?.focus();
      // a row moves as it is pinned or settled; within its list it is the same element, and focusing it keeps ⌘Z on it
      focusIn(el);
      // Into another of the sidebar's groups (Pinned, a day, Done for now: item 323) it is drawn anew, when the choice is applied,
      // which may be a moment later. Once the old row has gone, the focus goes to the same place in the new one, found by the row's
      // key in the same list, so ⌘Z still acts on it; but only if the focus went with the old row, never from where the person
      // has put it since. A row that stays in its list ends the watch after a while.
      if (!rowKey || typeof MutationObserver === "undefined") return;
      const own = el.closest<HTMLElement>("[data-select-scope]");
      const scope: HTMLElement = own ?? document.body;
      const testId = el.dataset.testid;
      // The rows drawn around it now, nearest first (those after it, then those before), in its list: where the focus goes when
      // the choice leaves the row drawn nowhere (Archive and Snooze take it out of the list, and Done for now puts it in a group a
      // long list has not drawn yet), so the keyboard keeps its place and ⌘Z still reaches the side menu. Rows the choice took
      // away too, as a selection's, are drawn nowhere either and are passed over.
      const list = own ?? el.closest<HTMLElement>("[data-row-key]")?.parentElement ?? null;
      const drawn = list ? [...list.querySelectorAll<HTMLElement>("[data-row-key]")].map((r) => r.dataset.rowKey ?? "") : [];
      const at = drawn.indexOf(rowKey);
      const nearby = at < 0 ? [] : [...drawn.slice(at + 1), ...drawn.slice(0, at).reverse()].filter(Boolean);
      const watch = new MutationObserver(() => {
        if (el.isConnected) return;
        watch.disconnect();
        const now = document.activeElement;
        if (now && now !== document.body) return;
        const row = scope.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(rowKey)}"]`);
        const again = row
          ? ((testId ? row.querySelector<HTMLElement>(`[data-testid="${CSS.escape(testId)}"]`) : null) ?? row)
          : nearby.map((k) => list?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(k)}"]`) ?? null).find((r) => r?.isConnected);
        if (again) focusIn(again);
      });
      watch.observe(scope, { childList: true, subtree: true });
      setTimeout(() => watch.disconnect(), 3000);
    },
    [rowKey],
  );
  const open = (x: number, y: number, from?: HTMLElement | null) => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    opener.current = from ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    // the snooze step is the longest of the others: Back, three times, until it finishes and a picked time. A chat's own menu is
    // longer (Rename, Share… and the dividers, chatLines), and a divider is counted as a row, which keeps the room generous.
    const choices = rowChoices(props.kind, props.mark);
    const lines = props.kind === "chat" ? chatLines(choices).length : choices.length;
    setAt(menuAt(x, y, Math.max(lines + (props.extra ? 2 : 0), 6)));
  };
  const menu = at ? <RowMenu {...props} at={at} onDismiss={close} /> : null;
  const onContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
    e.preventDefault();
    open(e.clientX, e.clientY, e.currentTarget);
  };
  return { open, menu, onContextMenu, isOpen: at !== null };
}

/** The quiet "more" button a row or chat header ends with: it opens the row's menu under it and takes focus back on dismiss. */
export function MoreButton({
  name,
  onOpen,
  className = "row-more",
  testId = "row-more",
  buttonRef,
}: {
  name: string;
  onOpen: (x: number, y: number, from?: HTMLElement) => void;
  className?: string;
  testId?: string;
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={className}
      aria-label={t("row.more", { name })}
      title={t("row.more", { name })}
      aria-haspopup="menu"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        // the button itself is where the focus goes back (a click does not focus a button in WebKit)
        onOpen(r.left, r.bottom + 2, e.currentTarget);
      }}
      data-testid={testId}
    >
      <span aria-hidden="true">⋯</span>
    </button>
  );
}
