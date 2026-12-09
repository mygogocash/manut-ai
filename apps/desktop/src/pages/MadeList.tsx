// The Artifacts page's list of what the team made (item 237q; flows/more.md "Artifacts"): filter chips, the list newest first, and
// the item opened in a canvas beside it with Open chat, Copy and Share…. `MadeView` draws a given state so a test can draw each
// one; the page (ArtifactsPage.tsx) reads and acts.
//
// Nothing here publishes: Share… hands the item to the page, which opens the publish ask (src/runtime/artifactAsks.ts) showing
// exactly what would be published. Copy copies what the canvas shows. An HTML page is shown as its code, never drawn, so
// nothing a member wrote runs in the app.
import { useRef, type KeyboardEvent } from "react";
import { dayText } from "../app/time";
import { t, type Key } from "../i18n";
import { MADE_HELD_MAX, MADE_KINDS, type MadeItem } from "../runtime/made";
import { filterMade, type MadeChip, type MadeState } from "./made";

const CHIPS: readonly MadeChip[] = ["all", ...MADE_KINDS];
/** How many rows keep the list's shape while it is read (the board's "Five skeleton rows"). */
const SKELETON_ROWS = 5;

export const chipText = (c: MadeChip): string => t(`made.chip.${c}` as Key);

export interface MadeViewProps {
  state: MadeState;
  chip: MadeChip;
  /** the id of the item open in the canvas, or null */
  open: string | null;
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
  onOpen: (id: string | null) => void;
  onRetry: () => void;
  onMore: () => void;
  onChat: (item: MadeItem) => void;
  onCopy: (item: MadeItem) => void;
  onShare: (item: MadeItem) => void;
  onAsk: () => void;
}

function Chips({ chip, onChip }: Pick<MadeViewProps, "chip" | "onChip">) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (i + step + CHIPS.length) % CHIPS.length;
    onChip(CHIPS[to]);
    refs.current[to]?.focus();
  };
  return (
    <div className="made-chips" role="radiogroup" aria-label={t("made.chips")} data-testid="made-chips">
      {CHIPS.map((c, i) => (
        <button key={c} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={chip === c} tabIndex={chip === c ? 0 : -1}
          className={`chip${chip === c ? " on" : ""}`} onClick={() => onChip(c)} onKeyDown={(e) => onKey(e, i)} data-testid="made-chip" data-chip={c}>
          {chipText(c)}
        </button>
      ))}
    </div>
  );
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

function Canvas(p: MadeViewProps & { item: MadeItem }) {
  const { item } = p;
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
        <span className={`made-tag ${item.status}`} data-testid="made-canvas-tag">{t(`made.status.${item.status}` as Key)}</span>
      </div>
      <p className="l2">{[t(`made.kind.${item.kind}` as Key), t("made.byWhen", { who: p.nameOf(item.who), when: dayText(item.at, p.nowMs) })].join(" · ")}</p>
      {item.status === "making" && <p className="art-warn" data-testid="made-making">{t("made.making", { who: p.nameOf(item.who) })}</p>}
      <Body item={item} />
      <div className="art-btns">
        {item.chat && (
          <button type="button" className="btn" onClick={() => p.onChat(item)} data-testid="made-chat">{t("made.openChat")}</button>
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
    </section>
  );
}

function Rows({ items, p }: { items: MadeItem[]; p: MadeViewProps }) {
  const refs = useRef(new Map<string, HTMLLIElement>());
  const onKey = (e: KeyboardEvent, i: number) => {
    const item = items[i];
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      p.onOpen(item.id);
      return;
    }
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1;
    if (to < 0 || to >= items.length) return;
    e.preventDefault();
    refs.current.get(items[to].id)?.focus();
  };
  const focusable = items.some((i) => i.id === p.open) ? p.open : items[0]?.id;
  return (
    <ul className="rows made-rows" role="listbox" aria-label={t("made.list")} data-testid="made-list">
      {items.map((item, i) => (
        <li key={item.id} ref={(el) => { if (el) refs.current.set(item.id, el); else refs.current.delete(item.id); }} role="option"
          aria-selected={p.open === item.id} tabIndex={focusable === item.id ? 0 : -1} className={`rowl made-row${p.open === item.id ? " on" : ""}`}
          onClick={() => p.onOpen(item.id)} onKeyDown={(e) => onKey(e, i)} data-testid="made-item" data-id={item.id} data-kind={item.kind}>
          <span className="made-kind" aria-hidden="true">{t(`made.kind.${item.kind}` as Key)}</span>
          <span className="grow">
            <span className="l1 made-title" title={item.title}>{item.title}</span>
            <span className="l2">{t("made.byWhen", { who: p.nameOf(item.who), when: dayText(item.at, p.nowMs) })}</span>
          </span>
          {item.status === "making" ? (
            <span className="made-ring" role="img" aria-label={t("made.status.making")} data-testid="made-tag" data-status="making" />
          ) : (
            <span className={`made-tag ${item.status}`} data-testid="made-tag" data-status={item.status}>{t(`made.status.${item.status}` as Key)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function MadeView(p: MadeViewProps) {
  const s = p.state;
  const items = s.kind === "ready" ? filterMade(s.items, p.chip) : [];
  const open = s.kind === "ready" ? (s.items.find((i) => i.id === p.open) ?? null) : null;
  // One polite live region for what happens on this list, so a change is said once and never as an interruption: a copy that worked or
  // failed, why Share… cannot be used, a read or a next page that failed. The visible messages stay where they are with no alert role
  // of their own, so none is said twice (CodeRabbit on #863).
  const said = p.note ?? (s.kind === "ready" && s.more === "failed" ? t("made.moreFailed") : null) ?? (s.kind === "failed" ? [t("made.err.read"), s.message !== t("made.err.read") ? s.message : ""].filter(Boolean).join(" ") : null) ?? (p.copied ? t("made.copied") : null);
  return (
    <section className="made" aria-labelledby="made-h" data-testid="made" data-state={s.kind}>
      <div className="band" id="made-h">{t("made.title")}</div>
      <span className="vh" role="status" aria-live="polite" data-testid="made-live">{said ?? ""}</span>
      {s.kind === "reading" && (
        <ul className="rows made-rows" aria-busy="true" aria-label={t("made.reading")} data-testid="made-reading">
          {Array.from({ length: SKELETON_ROWS }, (_, i) => <li key={i} className="rowl made-skel" aria-hidden="true" />)}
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
          <Chips chip={p.chip} onChip={p.onChip} />
          <div className={`made-split${open ? " open" : ""}`}>
            <div className="made-col">
              {items.length === 0 ? (
                <div className="art-why" data-testid="made-nomatch">
                  <span>{t("made.noMatch", { chip: chipText(p.chip) })}</span>
                  <button type="button" className="btn ghost" onClick={() => p.onChip("all")} data-testid="made-showall">{t("made.showAll")}</button>
                </div>
              ) : (
                <Rows items={items} p={p} />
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
            {open && <Canvas {...p} item={open} />}
          </div>
        </>
      )}
    </section>
  );
}
