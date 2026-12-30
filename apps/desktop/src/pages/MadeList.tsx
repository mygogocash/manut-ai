// Library's list of what the team made (item 237q; flows/more.md "Artifacts", the page's name before item 381b): filter chips for who
// made it and for its kind, the list newest first, and the item opened in a canvas beside it with Open chat, Copy and Share….
// `MadeView` draws a given state so a test can draw each one; the page (ArtifactsPage.tsx) reads and acts.
//
// Nothing here publishes: Share… hands the item to the page, which opens the publish ask (src/runtime/artifactAsks.ts) showing
// exactly what would be published. Copy copies what the canvas shows. An HTML page is shown as its code, never drawn, so
// nothing a member wrote runs in the app.
//
// The open item's menu (item 237q2; the board's row menu) holds Rename, Download and Delete…. It sits on the open item, not on
// the row: a row is an option of a listbox, which holds no button of its own. Rename and Delete… are offered only for an item the
// person may change (`changeable`); Delete… shows the removal ask in the canvas (madeChanges.ts does the work).
import { Button, Tag, TextLink } from "@manut/ui-kit";
import type { Role } from "@manut/approval-core";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { dayText } from "../app/time";
import { t, type Key } from "../i18n";
import type { ArtifactLink } from "../runtime/artifacts";
import { MADE_HELD_MAX, MADE_KINDS, type MadeItem, type PromoAudience, type PromoChannel } from "../runtime/made";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import { MenuIcon } from "../ui/MenuIcon";
import { sizeText } from "./artifacts";
import { useFocusBack } from "./focusBack";
import { cardPreviewOf, filterMade, latestEvent, makersOf, type MadeChip, type MadeState } from "./made";
import "./libraryCards.css";
import type { ChangeNote, ChangeState } from "./madeChanges";
import { changedSince, linksOf, linkWhenText, markText, unsourcedLinks, type LinkNotice, type LinkStopState, type MadeLinksState } from "./madeLinks";
import { ResultRevisionCompare, type ResultRevisionNotice } from "./ResultRevisionCompare";
import type { MenuPriceReviewState } from "./menuPriceCheck";
import { versionLabelOf, type ResultRevisionThread } from "./resultRevisions";
import { buildSalesReportViewModel, type SalesReportSnapshot } from "./salesExplain";
import { SalesReportView } from "./SalesReportView";
import type { PromoDraftState } from "./promoPublish";
import { PromoPublishReview } from "./PromoPublishReview";

const CHIPS: readonly MadeChip[] = ["all", ...MADE_KINDS];
/** How many rows keep the list's shape while it is read (the board's "Five skeleton rows"). */
const SKELETON_ROWS = 5;

export const chipText = (c: MadeChip): string => t(`made.chip.${c}` as Key);

export interface MadeViewProps {
  state: MadeState;
  chip: MadeChip;
  /** whose work the list shows, by bot name, or null for everyone's (item 381b) */
  who: string | null;
  /** the team's bot names in My team's order, which the people's chips keep */
  team: readonly string[];
  /** the id of the item open in the canvas, or null */
  open: string | null;
  /** optional "Find something" search query narrowing the cards (item 381c) */
  query?: string;
  nowMs: number;
  /** whether Copy just worked for the open item */
  copied: boolean;
  /** the canvas's own message: a copy that failed, or why Share… cannot be used */
  note: string | null;
  /** whether Share… can be pressed now (no ask open, nothing busy) */
  canShare: boolean;
  /** a member's name as the person reads it */
  nameOf: (bot: string) => string;
  onChip: (c: MadeChip) => void;
  onWho: (who: string | null) => void;
  /** Show all, where the chips leave nothing: every kind, by everyone */
  onShowAll: () => void;
  onOpen: (id: string | null) => void;
  onRetry: () => void;
  onMore: () => void;
  onChat: (item: MadeItem) => void;
  onCopy: (item: MadeItem) => void;
  onShare: (item: MadeItem) => void;
  onAsk: () => void;
  /** the open item's Rename, Download and Delete (item 237q2); absent draws no menu */
  changes?: ChangeProps;
  /** live artifact links on made items and their inline Stop sharing ask (item 1132b); absent draws no sharing marks */
  links?: MadeLinksProps;
  /** Keyed unread result ids for the current workspace (UX C01, #1155); opening a result clears its unread state only. */
  unreadIds?: ReadonlySet<string>;
  /** Revision comparison and acceptance wiring for Artifacts items (UX D01, #1158); absent draws no revisions panel. */
  revisions?: MadeRevisionsProps;
  /** Sales total receipt breakdown wiring for sales summary artifacts (UX D03, #1160); absent draws no report panel. */
  salesReport?: MadeSalesReportProps;
  /** Private promotional draft acceptance and separate `public_post` publish review wiring (UX B03, #1154). */
  promo?: MadePromoProps;
}

export interface MadePromoProps {
  readonly role: Role;
  readonly authorized: boolean;
  readonly busy?: boolean;
  readonly stateFor: (item: MadeItem) => PromoDraftState | null;
  readonly onAcceptPrivate: (item: MadeItem) => void;
  readonly onReviseDraft: (item: MadeItem, text: string, imageVersion: string) => void;
  readonly onOpenPublish: (item: MadeItem, channel: PromoChannel, audience: PromoAudience) => void;
  readonly onConfirmPublish: (
    item: MadeItem,
    seen: { readonly seenRevision: number; readonly seenDraftRevision: number; readonly seenText: string; readonly seenImageVersion: string },
  ) => void | Promise<void>;
  readonly onDeclinePublish: (
    item: MadeItem,
    seen: { readonly seenRevision: number; readonly seenDraftRevision: number; readonly seenText: string; readonly seenImageVersion: string },
  ) => void;
  readonly onReconcileUncertain?: (item: MadeItem, opId: string) => void;
}

export interface MadeSalesReportProps {
  reportFor: (item: MadeItem) => SalesReportSnapshot | null;
  onRefresh?: (item: MadeItem) => void;
}

export interface MadeRevisionsProps {
  threadFor: (item: MadeItem) => ResultRevisionThread | null;
  notice: ResultRevisionNotice | null;
  comparePair: { readonly itemId: string; readonly leftRev: number; readonly rightRev: number } | null;
  authorized: boolean;
  menuPriceStateFor?: (item: MadeItem) => MenuPriceReviewState | null;
  onRequestChange: (item: MadeItem, note: string) => void;
  onAccept: (item: MadeItem, targetRev: number, seenLatestRev: number) => void;
  onCompare: (item: MadeItem, leftRev: number, rightRev: number) => void;
  onCloseCompare: () => void;
  onReturnSource: (item: MadeItem) => void;
}

export interface MadeLinksProps {
  state: MadeLinksState;
  offline: boolean;
  /** true when another ask on the page is open, so two asks never open at once */
  otherAskOpen: boolean;
  stop: LinkStopState | null;
  copiedLink: string | null;
  notice: LinkNotice;
  onRetryLinks: () => void;
  onOpenSharing: () => void;
  onOpenLink: (link: ArtifactLink) => void;
  onCopyLink: (link: ArtifactLink) => void;
  onStartStop: (item: MadeItem, link: ArtifactLink) => void;
  onConfirmStop: () => void;
  onCancelStop: () => void;
}

export interface ChangeProps {
  state: ChangeState;
  note: ChangeNote;
  onRename: (item: MadeItem) => void;
  onType: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
  onDownload: (item: MadeItem) => void;
  onDelete: (item: MadeItem) => void;
  onConfirm: () => void;
}

type MenuLine = "rename" | "download" | "delete";

/** What the open item's menu offers: Rename and Delete… for an item the person may change, Download for one with something in it. */
export function menuLines(item: MadeItem): MenuLine[] {
  return [...(item.changeable ? (["rename"] as const) : []), ...(item.body ? (["download"] as const) : []), ...(item.changeable ? (["delete"] as const) : [])];
}

const LINE_ICON = { rename: "pencil", download: "arrow-down-to-line", delete: "trash" } as const;

/** The open item's menu button and its menu. Esc, a choice and Tab close it; Esc gives focus back to the button. */
function ItemMenu({
  item,
  c,
  button,
  held = false,
}: {
  item: MadeItem;
  c: ChangeProps;
  button: React.RefObject<HTMLButtonElement | null>;
  held?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const lines = menuLines(item);
  useEffect(() => {
    if (held) setOpen(false);
  }, [held]);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("button")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, button]);
  if (lines.length === 0) return null;
  const busy = c.state.kind !== "idle" || held;
  const pick = (line: MenuLine) => {
    if (busy) return;
    setOpen(false);
    if (line === "rename") c.onRename(item);
    else if (line === "download") {
      button.current?.focus();
      c.onDownload(item);
    } else c.onDelete(item);
  };
  return (
    <span className="made-menu-at">
      <button ref={button} type="button" className="btn ghost made-menu-btn" aria-haspopup="menu" aria-expanded={open} disabled={busy}
        aria-label={t("made.menu", { title: item.title })} onClick={() => setOpen((o) => !o)} data-testid="made-menu-btn">
        <Icon name="dots" />
      </button>
      {open && (
        <div ref={menu} className="row-menu made-menu" role="menu" aria-label={t("made.menu", { title: item.title })} data-testid="made-menu"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              button.current?.focus();
              return;
            }
            if (e.key === "Tab") return setOpen(false);
            const btns = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
            const i = btns.indexOf(document.activeElement as HTMLButtonElement);
            const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 + btns.length : e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : null;
            if (to === null) return;
            e.preventDefault();
            btns[to % btns.length]?.focus();
          }}>
          {lines.map((line) => (
            <button key={line} type="button" role="menuitem" className={`row-mi${line === "delete" ? " danger" : ""}`}
              {...(line === "delete" ? { "aria-haspopup": "dialog" as const } : {})} onClick={() => pick(line)} data-testid={`made-menu-${line}`}>
              <MenuIcon name={LINE_ICON[line]} />
              {t(`made.menu.${line}` as Key)}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/** When a request ends (`busy` goes from true to false) and the form is still open, focus goes to `target`: the control that had
 *  it was disabled while the request ran, so a failure would otherwise leave focus on the page. */
function useFocusAfterBusy(busy: boolean, target: RefObject<HTMLElement | null>): void {
  const was = useRef(busy);
  useEffect(() => {
    if (was.current && !busy) target.current?.focus();
    was.current = busy;
  }, [busy, target]);
}

/** The rename form: the name, Save and Cancel. Enter saves and Esc cancels. Focus moves to the form itself before Save disables
 *  the field, and goes back to the field when a refused or failed save leaves the form open. */
function RenameForm({ s, c }: { s: Extract<ChangeState, { kind: "renaming" }>; c: ChangeProps }) {
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useFocusAfterBusy(s.busy, field);
  // A name refused here, before any request, never goes busy, so the focus the submit moved to the form would stay there and typing
  // would edit nothing: the field takes it back when an error appears with no request running (CodeRabbit on #943).
  // The same refusal twice changes neither the error nor busy, so each submit counts too, and the effect runs again for it (CodeRabbit on #962).
  const [submits, setSubmits] = useState(0);
  useEffect(() => {
    if (s.error && !s.busy) field.current?.focus();
  }, [s.error, s.busy, submits]);
  return (
    <form ref={form} tabIndex={-1} className="made-rename" data-testid="made-rename" noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.current?.focus();
        setSubmits((n) => n + 1);
        c.onSave();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        c.onCancel();
      }}>
      <label htmlFor="made-rename-name">{t("made.rename.label")}</label>
      {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- the form opens from the menu's Rename, so the field it is for takes focus */}
      <input ref={field} id="made-rename-name" autoFocus value={s.draft} disabled={s.busy} aria-invalid={s.error !== null}
        aria-describedby={s.error ? "made-rename-err" : undefined} onChange={(e) => c.onType(e.target.value)} data-testid="made-rename-name" />
      <div className="art-btns">
        <button type="submit" className="btn dark" disabled={s.busy} data-testid="made-rename-save">{s.busy ? t("made.rename.saving") : t("made.rename.save")}</button>
        <button type="button" className="btn ghost" disabled={s.busy} onClick={() => {
          form.current?.focus();
          c.onCancel();
        }} data-testid="made-rename-cancel">{t("made.rename.cancel")}</button>
      </div>
      {s.error && <p id="made-rename-err" className="art-msg err" role="alert" data-testid="made-rename-err">{s.error}</p>}
    </form>
  );
}

/** The removal ask: it names the item, says what Delete does to it (a post or a page that went out stays where it went), and
 *  only its Delete settles yes. Keep, and Esc, settle no. Focus starts on Keep, the choice that changes nothing. */
function DeleteAsk({ s, c, practice }: { s: Extract<ChangeState, { kind: "deleting" }>; c: ChangeProps; practice: boolean }) {
  const keep = useRef<HTMLButtonElement>(null);
  const ask = useRef<HTMLDivElement>(null);
  useEffect(() => keep.current?.focus(), []);
  // Delete and Keep disable themselves while they work, so focus moves to the ask first, and back to Keep when it stays open.
  useFocusAfterBusy(s.busy, keep);
  const title = t("made.ask.delete", { name: s.name });
  return (
    <div ref={ask} tabIndex={-1} className="art-ask" role="alertdialog" aria-modal="false" aria-label={title} aria-describedby="made-ask-what" data-testid="made-ask"
      data-live={s.live ? "1" : "0"}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        c.onCancel();
      }}>
      <b>{title}</b>
      <p className="art-warn" id="made-ask-what" data-testid="made-ask-what">{s.live ? t("made.ask.deleteLive") : t("made.ask.deleteKept")}</p>
      {practice && <p className="l2" data-testid="made-ask-practice">{t("made.ask.practice")}</p>}
      <div className="art-btns">
        <button type="button" className="btn danger" disabled={s.busy} onClick={() => {
          ask.current?.focus();
          c.onConfirm();
        }} data-testid="made-ask-yes">
          {s.busy ? t("made.ask.deleting") : t("made.ask.yes")}
        </button>
        <button ref={keep} type="button" className="btn ghost" disabled={s.busy} onClick={() => {
          ask.current?.focus();
          c.onCancel();
        }} data-testid="made-ask-no">{t("made.ask.no")}</button>
      </div>
      {s.error && <p className="art-msg err" role="alert" data-testid="made-ask-err">{s.error}</p>}
    </div>
  );
}

interface ChipRowProps<T extends string | null> {
  label: string;
  /** the row's test id, each chip's, and the attribute that holds a chip's value ("" for null) */
  ids: { row: string; chip: string; value: "data-chip" | "data-who" };
  choices: readonly { value: T; words: string; mark?: ReactNode }[];
  chosen: T;
  onChoose: (value: T) => void;
}

/** A row of filter chips: one is always chosen, and the arrow keys move the choice and the focus together, round both ends. */
function ChipRow<T extends string | null>({ label, ids, choices, chosen, onChoose }: ChipRowProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (i + step + choices.length) % choices.length;
    onChoose(choices[to].value);
    refs.current[to]?.focus();
  };
  return (
    <div className="made-chips" role="radiogroup" aria-label={label} data-testid={ids.row}>
      {choices.map(({ value, words, mark }, i) => (
        <button key={value ?? ""} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={chosen === value} tabIndex={chosen === value ? 0 : -1}
          className={`chip${chosen === value ? " on" : ""}${mark ? " marked" : ""}`} onClick={() => onChoose(value)} onKeyDown={(e) => onKey(e, i)}
          data-testid={ids.chip} {...{ [ids.value]: value ?? "" }}>
          {mark}
          {words}
        </button>
      ))}
    </div>
  );
}

/** The two filters over the list: who made it (item 381b), drawn as Activity's Who row draws people, and its kind. */
function Filters({ makers, p }: { makers: readonly string[]; p: MadeViewProps }) {
  return (
    <>
      {makers.length > 0 && (
        <ChipRow label={t("made.who")} ids={{ row: "made-people", chip: "made-person", value: "data-who" }} chosen={p.who} onChoose={p.onWho}
          choices={[
            { value: null, words: t("act.everyone"), mark: <Icon name="users" /> },
            ...makers.map((bot) => ({ value: bot, words: p.nameOf(bot), mark: <Avatar bot={bot} size={20} /> })),
          ]} />
      )}
      <ChipRow label={t("made.chips")} ids={{ row: "made-chips", chip: "made-chip", value: "data-chip" }} chosen={p.chip} onChoose={p.onChip}
        choices={CHIPS.map((c) => ({ value: c, words: chipText(c) }))} />
    </>
  );
}

/** Why the list is empty while there is work in it: the query or chips that are chosen leave none, said in their own words. */
function nothingHere(p: Pick<MadeViewProps, "chip" | "who" | "nameOf" | "query">): string {
  const q = p.query?.trim() ?? "";
  if (q) return t("libui.find.noMatch", { query: q });
  if (p.who === null) return t("made.noMatch", { chip: chipText(p.chip) });
  if (p.chip === "all") return t("made.noMatchWho", { who: p.nameOf(p.who) });
  return t("made.noMatchBoth", { chip: chipText(p.chip), who: p.nameOf(p.who) });
}

function Body({ item }: { item: MadeItem }) {
  const b = item.body;
  if (!b) return null;
  if (b.format === "rows") {
    const [head = [], ...rest] = b.rows;
    return (
      <div className="made-sheet">
        <table data-testid="made-body" data-format="rows">
          <thead>
            <tr>{head.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>
            {rest.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <>
      {b.format === "html" && <p className="art-warn">{t("made.htmlNote")}</p>}
      <pre className="made-text" data-testid="made-body" data-format={b.format}>{b.text}</pre>
    </>
  );
}

/** Where focus goes when the control that held it is removed and its own place is gone too: the first row listed, else the filter chip
 *  that is chosen, which is always there while the list is. A filter can hide the row an opened item came from (CodeRabbit on #863). */
export const madeFocusFallback = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-testid="made-item"]') ?? document.querySelector<HTMLElement>('[data-testid="made-chip"][aria-checked="true"]');

/** Where focus goes after a delete took the focused control with it: the row that takes the Tab stop, else the empty state's action, Show
 *  all when the chosen chip now matches nothing, Show more when older items are still to read, the chosen chip, and last the list's own
 *  section, which is there even while the list is read again (CodeRabbit on #900). */
export const madeFocusAfterDelete = (): HTMLElement | null => {
  const at = (selector: string) => document.querySelector<HTMLElement>(selector);
  return at('[data-testid="made-item"][tabindex="0"]') ?? at('[data-testid="made-empty"] button') ?? at('[data-testid="made-showall"]') ??
    at('[data-testid="made-more"]:not([disabled])') ?? at('[data-testid="made-chip"][aria-checked="true"]') ?? at('[data-testid="made"]');
};

/** The inline removal ask for one live link of a made item (item 1132b): names the item and when the link was shared,
 *  states that the item itself is kept, starts focus on Keep it, moves focus to Try again on refusal/error, and handles Esc
 *  without closing the canvas behind it. */
function LinkStopAsk({
  stop,
  when,
  offline,
  onConfirm,
  onCancel,
}: {
  stop: LinkStopState;
  when: string;
  offline: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const askRef = useRef<HTMLDivElement>(null);
  const title = t("made.links.stopAskTitle", { title: stop.madeTitle, when });
  const bodyId = `made-link-stop-body-${stop.link.id}`;
  useEffect(() => {
    askRef.current?.querySelector<HTMLButtonElement>('[data-testid="made-link-stop-no"]')?.focus();
  }, []);
  useEffect(() => {
    if (stop.phase === "error") {
      askRef.current?.querySelector<HTMLButtonElement>('[data-testid="made-link-stop-retry"]')?.focus();
    }
  }, [stop.phase, stop.errorCount]);
  const busy = stop.phase === "busy";
  return (
    <div
      ref={askRef}
      tabIndex={-1}
      className="art-ask made-link-ask"
      role="alertdialog"
      aria-modal="false"
      aria-label={title}
      aria-describedby={bodyId}
      data-testid="made-link-ask"
      data-link-id={stop.link.id}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onCancel();
      }}
    >
      <b>{title}</b>
      <p className="art-warn" id={bodyId} data-testid="made-link-ask-body">
        {t("made.links.stopAskBody")}
      </p>
      <div className="art-btns">
        {stop.phase === "error" ? (
          <Button
            kind="danger"
            why={offline ? t("shr.offline") : undefined}
            onClick={() => {
              askRef.current?.focus();
              onConfirm();
            }}
            testId="made-link-stop-retry"
          >
            {t("made.retry")}
          </Button>
        ) : (
          <Button
            kind="danger"
            why={offline ? t("shr.offline") : undefined}
            busy={busy}
            busyLabel={t("shr.stopping")}
            onClick={() => {
              askRef.current?.focus();
              onConfirm();
            }}
            testId="made-link-stop-yes"
          >
            {t("shr.stop")}
          </Button>
        )}
        <Button
          kind="secondary"
          disabled={busy}
          onClick={() => {
            askRef.current?.focus();
            onCancel();
          }}
          testId="made-link-stop-no"
        >
          {t("shr.keep")}
        </Button>
      </div>
      {stop.error && (
        <p className="art-msg err" data-testid="made-link-stop-err">
          {stop.error}
        </p>
      )}
    </div>
  );
}

/** The Shared section on an open made item (item 1132b): lists every live link pointing to this item, shows who can open it
 *  and that it stays open until stopped, marks links whose item changed after sharing, and offers Open, Copy link and Stop
 *  sharing using the shared UI kit controls. Restores focus to the row's Stop sharing button (or a safe fallback) on close. */
function SharedSection({
  item,
  nowMs,
  links,
  readyLinks,
}: {
  item: MadeItem;
  nowMs: number;
  links: MadeLinksProps;
  readyLinks: Extract<MadeLinksState, { kind: "ready" }> | null;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const itemLinks = readyLinks ? linksOf(readyLinks.links, item.id) : [];
  const activeStop = links.stop && links.stop.madeId === item.id ? links.stop : null;
  const wasStop = useRef<string | null>(null);
  useEffect(() => {
    const prev = wasStop.current;
    const cur = activeStop ? activeStop.link.id : null;
    wasStop.current = cur;
    if (prev !== null && cur === null) {
      const same = sectionRef.current?.querySelector<HTMLButtonElement>(
        `[data-link-id="${CSS.escape(prev)}"] [data-testid="made-link-stop"]`,
      );
      const next =
        same
        ?? sectionRef.current?.querySelector<HTMLButtonElement>('[data-testid="made-link-stop"]')
        ?? document.querySelector<HTMLElement>('[data-testid="made-share"]')
        ?? document.querySelector<HTMLElement>('[data-testid="made-close"]')
        ?? madeFocusFallback();
      next?.focus();
    }
  }, [activeStop]);

  if (itemLinks.length === 0 && !activeStop) return null;
  const lastKnown = Boolean(readyLinks?.lastKnown);

  return (
    <section ref={sectionRef} className="made-shared" aria-labelledby="made-shared-h" data-testid="made-shared">
      <div className="made-shared-head">
        <h3 className="made-shared-title" id="made-shared-h">
          {t("made.links.heading")}
        </h3>
        {lastKnown && (
          <Tag tone="wait" testId="made-shared-last-known">
            {t("made.links.lastKnown")}
          </Tag>
        )}
      </div>
      {links.offline && (
        <p className="l2 made-shared-offline" data-testid="made-shared-offline">
          {t("made.links.offlineNote")}
        </p>
      )}
      <dl className="made-shared-facts" data-testid="made-shared-facts">
        <dt>{t("shr.who")}</dt>
        <dd>{t("shr.anyone")}</dd>
        <dt>{t("shr.when")}</dt>
        <dd>{t("shr.noEnd")}</dd>
      </dl>
      <ul className="made-shared-list" data-testid="made-shared-list">
        {itemLinks.map((link) => {
          const when = linkWhenText(link.createdAt, nowMs);
          const changed = link.source ? changedSince(item.at, link.source.at) : false;
          const askingThis = activeStop !== null && activeStop.link.id === link.id;
          const stopHeld = links.otherAskOpen || (links.stop !== null && !askingThis);
          return (
            <li key={link.id} className="made-shared-row" data-testid="made-link-row" data-link-id={link.id}>
              <div className="made-shared-row-info">
                <span className="l1" data-testid="made-link-meta">
                  {t("made.links.meta", { when, size: sizeText(link.bytes) })}
                </span>
                {changed && (
                  <span className="made-shared-changed" data-testid="made-link-changed">
                    {t("made.links.changed")}
                  </span>
                )}
              </div>
              <div className="art-btns made-shared-btns">
                {link.url && (
                  <>
                    <Button
                      kind="quiet"
                      disabled={activeStop?.phase === "busy"}
                      aria-label={t("made.links.openNamed", { title: item.title, when })}
                      onClick={() => links.onOpenLink(link)}
                      testId="made-link-open"
                    >
                      {t("art.open")}
                    </Button>
                    <Button
                      kind="quiet"
                      disabled={activeStop?.phase === "busy"}
                      aria-label={t("made.links.copyNamed", { title: item.title, when })}
                      onClick={() => links.onCopyLink(link)}
                      testId="made-link-copy"
                    >
                      {links.copiedLink === link.id ? t("art.copied") : t("art.copy")}
                    </Button>
                  </>
                )}
                {!askingThis && (
                  <Button
                    kind="secondary"
                    why={links.offline ? t("shr.offline") : undefined}
                    disabled={links.offline ? undefined : stopHeld}
                    aria-label={t("made.links.stopNamed", { title: item.title, when })}
                    onClick={() => links.onStartStop(item, link)}
                    testId="made-link-stop"
                  >
                    {t("shr.stop")}
                  </Button>
                )}
              </div>
              {askingThis && activeStop && (
                <LinkStopAsk
                  stop={activeStop}
                  when={when}
                  offline={links.offline}
                  onConfirm={links.onConfirmStop}
                  onCancel={links.onCancelStop}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Canvas(p: MadeViewProps & { item: MadeItem; practice: boolean; readyLinks: Extract<MadeLinksState, { kind: "ready" }> | null }) {
  const { item } = p;
  const c = p.changes;
  const change = c && c.state.kind !== "idle" && c.state.id === item.id ? c.state : null;
  // Focus goes back to the menu button whenever the rename form or the removal ask closes, whichever way it closed. If the item was
  // deleted, the canvas goes with it, and focus goes to the list.
  const menuBtn = useRef<HTMLButtonElement>(null);
  const [salesOpenByItem, setSalesOpenByItem] = useState<Record<string, boolean>>({});
  const was = useRef(change?.kind ?? "idle");
  useEffect(() => {
    const before = was.current;
    was.current = change?.kind ?? "idle";
    if (before !== "idle" && !change) menuBtn.current?.focus();
  }, [change]);
  // Closing gives focus back to the item's row first, then closes: the row stays in the list unless the filter hides it, and then the
  // first row or the chosen chip takes it, so it is never lost with the canvas.
  const close = () => {
    const row = document.querySelector<HTMLElement>(`[data-testid="made-item"][data-id="${CSS.escape(item.id)}"]`);
    (row ?? madeFocusFallback())?.focus();
    p.onOpen(null);
  };
  return (
    <section className="made-canvas" aria-label={item.title} data-testid="made-canvas" data-id={item.id}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        close();
      }}>
      <div className="made-canvas-top">
        <h2 className="made-canvas-title">{item.title}</h2>
        <span className="made-canvas-end">
          <span className={`made-tag ${item.status}`} data-testid="made-canvas-tag">{t(`made.status.${item.status}` as Key)}</span>
          {c && <ItemMenu item={item} c={c} button={menuBtn} held={p.links?.stop !== null && p.links?.stop !== undefined} />}
        </span>
      </div>
      {change?.kind === "renaming" && c && <RenameForm s={change} c={c} />}
      {change?.kind === "deleting" && c && <DeleteAsk s={change} c={c} practice={p.practice} />}
      <p className="l2">{[t(`made.kind.${item.kind}` as Key), t("made.byWhen", { who: p.nameOf(item.who), when: dayText(item.at, p.nowMs) })].join(" · ")}</p>
      {item.status === "making" && <p className="art-warn" data-testid="made-making">{t("made.making", { who: p.nameOf(item.who) })}</p>}
      <Body item={item} />
      <div className="art-btns">
        {item.chat ? (
          <button type="button" className="btn" onClick={() => p.onChat(item)} data-testid="made-chat">{t("made.openChat")}</button>
        ) : (
          <span className="l2" data-testid="made-source-missing">{t("history.res.sourceMissing")}</span>
        )}
        <button type="button" className="btn" disabled={!item.body} onClick={() => p.onCopy(item)} data-testid="made-copy">
          {p.copied ? t("made.copied") : t("made.copy")}
        </button>
        <button type="button" className="btn dark" disabled={!item.body || !p.canShare} onClick={() => p.onShare(item)} data-testid="made-share">
          {t("made.share")}
        </button>
        <button type="button" className="btn ghost" onClick={close} data-testid="made-close">{t("made.close")}</button>
      </div>
      {p.note && <p className="art-msg err" data-testid="made-note">{p.note}</p>}
      {p.promo && (() => {
        const promoState = p.promo.stateFor(item);
        if (!promoState) return null;
        return (
          <PromoPublishReview
            key={`${promoState.shopId}:${item.id}`}
            state={promoState}
            role={p.promo.role}
            authorized={p.promo.authorized}
            busy={p.promo.busy}
            onAcceptPrivate={() => p.promo?.onAcceptPrivate(item)}
            onReviseDraft={(text, imageVersion) => p.promo?.onReviseDraft(item, text, imageVersion)}
            onOpenPublish={(channel, audience) => p.promo?.onOpenPublish(item, channel, audience)}
            onConfirmPublish={(seen) => p.promo?.onConfirmPublish(item, seen)}
            onDeclinePublish={(seen) => p.promo?.onDeclinePublish(item, seen)}
            onReconcileUncertain={p.promo.onReconcileUncertain ? (opId) => p.promo?.onReconcileUncertain?.(item, opId) : undefined}
          />
        );
      })()}
      {p.revisions && (() => {
        const thread = p.revisions.threadFor(item);
        if (!thread) return null;
        const pair = p.revisions.comparePair?.itemId === item.id
          ? { leftRev: p.revisions.comparePair.leftRev, rightRev: p.revisions.comparePair.rightRev }
          : null;
        return (
          <ResultRevisionCompare
            thread={thread}
            nowMs={p.nowMs}
            authorized={p.revisions.authorized}
            notice={p.revisions.notice}
            comparePair={pair}
            menuPriceState={p.revisions.menuPriceStateFor?.(item) ?? null}
            onRequestChange={(note) => p.revisions?.onRequestChange(item, note)}
            onAccept={(targetRev, seenLatestRev) => p.revisions?.onAccept(item, targetRev, seenLatestRev)}
            onOpenCompare={(leftRev, rightRev) => p.revisions?.onCompare(item, leftRev, rightRev)}
            onCloseCompare={() => p.revisions?.onCloseCompare()}
            onReturnSource={() => p.revisions?.onReturnSource(item)}
          />
        );
      })()}
      {p.salesReport && (() => {
        const snapshot = p.salesReport.reportFor(item);
        if (!snapshot) return null;
        const salesOpen = salesOpenByItem[item.id] ?? true;
        const permittedCount = salesOpen ? 0 : buildSalesReportViewModel(snapshot).explanation.receiptCount;
        return (
          <div className="sr-toggle-wrap">
            <Button
              kind="secondary"
              aria-expanded={salesOpen}
              onClick={() => setSalesOpenByItem((prev) => ({ ...prev, [item.id]: !salesOpen }))}
              testId="made-sales-toggle"
            >
              {salesOpen ? t("books.toggleHide") : t("books.toggleShow", { n: permittedCount })}
            </Button>
            {salesOpen && (
              <SalesReportView
                snapshot={snapshot}
                onRefresh={p.salesReport.onRefresh ? () => p.salesReport?.onRefresh?.(item) : undefined}
              />
            )}
          </div>
        );
      })()}
      {p.links && <SharedSection item={item} nowMs={p.nowMs} links={p.links} readyLinks={p.readyLinks} />}
    </section>
  );
}

/** Visual picture preview drawn on each Library card (item 381c). Strictly inert text/bars: never renders raw HTML. */
function CardPicture({ item }: { item: MadeItem }) {
  const preview = cardPreviewOf(item);
  return (
    <span className="made-card-pic" data-testid="made-card-pic" data-kind={item.kind} aria-hidden="true">
      {preview.kind === "post" ? (
        <span className="made-card-headline">{preview.headline}</span>
      ) : preview.tableRows.length > 0 ? (
        <span className="made-card-paper">
          <span className="made-card-mini-table">
            {preview.tableRows.map((row, rIdx) => (
              <span key={rIdx} className={`made-card-mini-row${rIdx === 0 ? " head" : ""}`}>
                <span>{row[0] ?? ""}</span>
                <span>{row.length > 1 ? row[row.length - 1] : ""}</span>
              </span>
            ))}
          </span>
        </span>
      ) : preview.metric && preview.kind === "sheet" ? (
        <span className="made-card-metric">{preview.metric}</span>
      ) : (
        <span className="made-card-paper">
          {preview.kind === "page" && (
            <span className="made-card-paper-dots">
              <span />
              <span />
              <span />
            </span>
          )}
          {preview.lines.length > 0 ? (
            preview.lines.slice(0, 3).map((line, idx) => (
              <span key={idx} className={`made-card-paper-line${idx === 0 ? " head" : ""}`}>
                {line}
              </span>
            ))
          ) : (
            <>
              <span className="made-card-paper-bar head" />
              <span className="made-card-paper-bar w1" />
              <span className="made-card-paper-bar w2" />
              <span className="made-card-paper-bar w3" />
            </>
          )}
        </span>
      )}
    </span>
  );
}

function Rows({ items, p, readyLinks }: { items: MadeItem[]; p: MadeViewProps; readyLinks: Extract<MadeLinksState, { kind: "ready" }> | null }) {
  const refs = useRef(new Map<string, HTMLLIElement>());
  const onKey = (e: KeyboardEvent, i: number) => {
    const item = items[i];
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      p.onOpen(item.id);
      return;
    }
    const to =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? i + 1
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : -1;
    if (to < 0 || to >= items.length) return;
    e.preventDefault();
    refs.current.get(items[to].id)?.focus();
  };
  const focusable = items.some((i) => i.id === p.open) ? p.open : items[0]?.id;
  return (
    <ul className="made-cards" role="listbox" aria-label={t("made.list")} data-testid="made-list" data-layout="cards">
      {items.map((item, i) => {
        const itemLinks = readyLinks ? linksOf(readyLinks.links, item.id) : [];
        return (
          <li key={item.id} ref={(el) => { if (el) refs.current.set(item.id, el); else refs.current.delete(item.id); }} role="option"
            aria-selected={p.open === item.id} tabIndex={focusable === item.id ? 0 : -1} className={`made-card${p.open === item.id ? " on" : ""}`}
            onClick={() => p.onOpen(item.id)} onKeyDown={(e) => onKey(e, i)} data-testid="made-item" data-id={item.id} data-kind={item.kind}>
            <CardPicture item={item} />
            <span className="grow made-card-meta">
              <span className="l1 made-title" title={item.title}>{item.title}</span>
              <span className="l2 made-by"><Avatar bot={item.who} size={16} />{t("made.byWhen", { who: p.nameOf(item.who), when: dayText(item.at, p.nowMs) })}</span>
              {itemLinks.length > 0 && (
                <span className="made-link-mark-wrap">
                  <Tag
                    tone={readyLinks?.lastKnown ? "wait" : "ok"}
                    testId="made-link-mark"
                    extra={{ "data-count": String(itemLinks.length), "data-last-known": readyLinks?.lastKnown ? "1" : "0" }}
                  >
                    {markText(itemLinks.length, Boolean(readyLinks?.lastKnown))}
                  </Tag>
                </span>
              )}
              {(() => {
                const revThread = p.revisions?.threadFor(item);
                if (!revThread || revThread.acceptedRev === null || revThread.revisions.length < 2) return null;
                return (
                  <span className="made-link-mark-wrap">
                    <Tag tone="ok" testId="made-accepted-ver">
                      {t("made.rev.acceptedShort", { v: versionLabelOf(revThread.acceptedRev) })}
                    </Tag>
                  </span>
                );
              })()}
            </span>
            <span className="made-tags">
              <span className="made-kind" aria-hidden="true">{t(`made.kind.${item.kind}` as Key)}</span>
              {p.unreadIds?.has(item.id) && (
                <span className="tag run" data-testid="made-unread">
                  {t("hchat.tasks.unreadTag")}
                </span>
              )}
              {item.status === "making" ? (
                <span className="made-ring" role="img" aria-label={t("made.status.making")} data-testid="made-tag" data-status="making" />
              ) : (
                <span className={`made-tag ${item.status}`} data-testid="made-tag" data-status={item.status}>{t(`made.status.${item.status}` as Key)}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The live region's text from the latest event (`latestEvent`). The refs are read while rendering and written only after the render
 *  commits, so a render React throws away leaves no trace: the next committed render compares against the last committed events and
 *  the last key said, never against a discarded one (CodeRabbit on #983). */
function useSaid(events: Record<string, string | null>): string | null {
  const prev = useRef<Record<string, string | null> | null>(null);
  const latest = useRef<string | null>(null);
  const said = latestEvent(prev.current ?? events, events, latest.current, ["list", "links", "note", "copied", "linkNotice", "linkCopied"]);
  useEffect(() => {
    prev.current = events;
    latest.current = said.key;
  });
  return said.text;
}

export function MadeView(p: MadeViewProps & { practice?: boolean }) {
  const s = p.state;
  const items = s.kind === "ready" ? filterMade(s.items, p.chip, p.who, p.query ?? "", p.nameOf) : [];
  const makers = s.kind === "ready" ? makersOf(s.items, p.team, p.who) : [];
  const nothing = s.kind === "ready" && s.items.length > 0 && items.length === 0;
  // Show all goes as it is pressed: the keyboard goes on to the first of what it brought back.
  useFocusBack(nothing, madeFocusFallback);
  const open = s.kind === "ready" ? (s.items.find((i) => i.id === p.open) ?? null) : null;
  // Links are matched onto made items only when both belong to the same workspace (CodeRabbit rule 5).
  const readyLinks =
    p.links?.state.kind === "ready" && (s.kind !== "ready" || s.shop === null || p.links.state.shop === s.shop)
      ? p.links.state
      : null;
  const linksFailed =
    p.links?.state.kind === "failed" || (readyLinks !== null && readyLinks.checkFailed === true);
  const unsourcedCount = readyLinks ? unsourcedLinks(readyLinks.links).length : 0;
  // One polite live region for what happens on this list, so a change is said once and never as an interruption: a copy that worked or
  // failed, why Share… cannot be used, a read or a next page that failed, or a sharing link's check/stop outcome. The visible messages
  // stay where they are with no status or alert role of their own, so none is said twice (CodeRabbit on #863).
  // The latest event is said (`latestEvent`), so a Show more that fails after a Copy that failed is still said, and so is a Copy that
  // fails after a Show more that failed: the live region's text must
  // change for it to be announced (CodeRabbit on #915).
  const events = {
    list: s.kind === "ready" && s.more === "failed" ? t("made.moreFailed") : s.kind === "failed" ? [t("made.err.read"), s.message !== t("made.err.read") ? s.message : ""].filter(Boolean).join(" ") : null,
    links: linksFailed ? t("made.links.checkFailed") : null,
    note: p.note ?? null,
    copied: p.copied ? t("made.copied") : null,
    linkNotice: p.links?.notice ? p.links.notice.text : null,
    linkCopied: p.links?.copiedLink ? t("art.copied") : null,
  };
  const said = useSaid(events);
  // A rename or delete whose item the list no longer holds (it was deleted or renamed elsewhere, or its delete went through and the answer
  // was lost, and the list was read again) keeps its form or ask on screen, so an unconfirmed outcome and its Keep stay reachable.
  const c = p.changes;
  // While the list is read again or the read failed, no row holds the item either, so the form or ask stays then too: its draft and its
  // Keep must not vanish until a read succeeds (CodeRabbit on #943).
  const orphan = c && c.state.kind !== "idle" && !(s.kind === "ready" && s.items.some((i) => i.id === (c.state as { id: string }).id)) ? c.state : null;
  // When the orphan form or ask closes, the element that had focus goes with it and the canvas, which restores focus for a form that
  // has a row, is not there: focus goes to the section, which stays (CodeRabbit on #943, "Focus goes somewhere on every close").
  const section = useRef<HTMLElement>(null);
  const hadOrphan = useRef(false);
  useEffect(() => {
    if (hadOrphan.current && !orphan) {
      const at = document.activeElement;
      if (!at || at === document.body) section.current?.focus();
    }
    hadOrphan.current = orphan !== null;
  }, [orphan]);
  // A list that starts again from the newest (a Show more that met another collection) swaps the canvas and every row for the reading
  // skeleton, and the control that had focus goes with them: focus goes to the section, which stays, and the new list is read from there
  // (CodeRabbit on #915).
  const wasReady = useRef(s.kind === "ready");
  useEffect(() => {
    if (wasReady.current && s.kind !== "ready") {
      const at = document.activeElement;
      if (!at || at === document.body) section.current?.focus();
    }
    wasReady.current = s.kind === "ready";
  }, [s.kind]);
  return (
    <section ref={section} className="made" aria-labelledby="made-h" data-testid="made" data-state={s.kind} tabIndex={-1}>
      <div className="band" id="made-h">
        <span>{t("made.title")}</span>
        {p.unreadIds && p.unreadIds.size > 0 && (
          <span className="tag" data-testid="made-unread-count">
            {t("hchat.tasks.unreadSummary", { n: p.unreadIds.size })}
          </span>
        )}
      </div>
      <span className="vh" role="status" aria-live="polite" data-testid="made-live">{said ?? ""}</span>
      {/* One polite region for every change's outcome, there before any is said, so each is read once. It sits above the list and
          outside its branches, so it stays when the last item is deleted, and it is not in the canvas, which a delete takes away. */}
      {c && (
        <p className={`art-msg${c.note?.kind === "err" ? " err" : ""}`} aria-live="polite" data-testid="made-change-note">
          {c.note?.text ?? ""}
        </p>
      )}
      {p.links?.notice && (
        <p className={`art-msg ${p.links.notice.kind === "err" ? "err" : "ok"}`} data-testid="made-links-note">
          {p.links.notice.text}
        </p>
      )}
      {linksFailed && p.links && (
        <div className="art-why made-links-failed" role="note" data-testid="made-links-failed">
          <span>{t("made.links.checkFailed")}</span>
          <Button kind="quiet" onClick={p.links.onRetryLinks} testId="made-links-retry">
            {t("made.retry")}
          </Button>
        </div>
      )}
      {orphan && c && (
        <div className="made-orphan" data-testid="made-orphan">
          {orphan.kind === "renaming" ? <RenameForm s={orphan} c={c} /> : <DeleteAsk s={orphan} c={c} practice={p.practice === true} />}
        </div>
      )}
      {s.kind === "reading" && (
        <ul className="made-cards" aria-busy="true" aria-label={t("made.reading")} data-testid="made-reading">
          {Array.from({ length: SKELETON_ROWS }, (_, i) => <li key={i} className="made-skel made-card-skel" aria-hidden="true" />)}
        </ul>
      )}
      {s.kind === "failed" && (
        <div className="art-why" data-testid="made-failed">
          <span>{t("made.err.read")} {s.message !== t("made.err.read") ? s.message : ""}</span>
          <button type="button" className="btn ghost" onClick={p.onRetry} data-testid="made-retry">{t("made.retry")}</button>
        </div>
      )}
      {s.kind === "ready" && s.missing.length > 0 && (
        <p className="art-warn" role="note" data-testid="made-missing">{t("made.missing", { kinds: s.missing.map((k) => chipText(k)).join(", ") })}</p>
      )}
      {/* Nothing in the newest work is not nothing made: older work the runtime has not read may hold items, and the person is told where
          to bring it in. "Nothing made yet" is for a workspace whose whole history was read (CodeRabbit on #863). */}
      {s.kind === "ready" && s.items.length === 0 && s.next === null && s.older && (
        <p className="art-warn" role="note" data-testid="made-older">{t("made.older")}</p>
      )}
      {s.kind === "ready" && s.items.length === 0 && s.next === null && !s.older && (
        <div className="empty made-empty" data-testid="made-empty">
          <h2>{t("made.none")}</h2>
          <p>{t("made.noneText")}</p>
          <button type="button" className="btn dark" onClick={p.onAsk} data-testid="made-ask">{t("made.noneAsk")}</button>
        </div>
      )}
      {s.kind === "ready" && s.items.length > 0 && (
        <>
          <Filters makers={makers} p={p} />
          <div className={`made-split${open ? " open" : ""}`}>
            <div className="made-col">
              {nothing ? (
                <div className="art-why" data-testid="made-nomatch">
                  <span>{nothingHere(p)}</span>
                  <button type="button" className="btn ghost" onClick={p.onShowAll} data-testid="made-showall">{t("made.showAll")}</button>
                </div>
              ) : (
                <Rows items={items} p={p} readyLinks={readyLinks} />
              )}
              {s.next !== null && (
                <button type="button" className="btn ghost made-more" disabled={s.more === "reading"} onClick={p.onMore} data-testid="made-more">
                  {s.more === "reading" ? t("made.moreReading") : t("made.more")}
                </button>
              )}
              {s.more === "failed" && <p className="art-msg err" data-testid="made-more-failed">{t("made.moreFailed")}</p>}
              {s.capped && <p className="art-warn" role="note" data-testid="made-capped">{t("made.capped", { max: MADE_HELD_MAX })}</p>}
              {s.older && <p className="art-warn" role="note" data-testid="made-older">{t("made.older")}</p>}
            </div>
            {open && <Canvas {...p} item={open} practice={p.practice === true} readyLinks={readyLinks} />}
          </div>
        </>
      )}
      {unsourcedCount > 0 && p.links && (
        <div className="art-why made-unsourced" role="note" data-testid="made-unsourced">
          <span>
            {unsourcedCount === 1
              ? t("made.links.unsourcedOne")
              : t("made.links.unsourcedMany", { n: unsourcedCount })}
          </span>
          <TextLink onClick={p.links.onOpenSharing} testId="made-unsourced-sharing">
            {t("made.links.openSharing")}
          </TextLink>
        </div>
      )}
    </section>
  );
}
