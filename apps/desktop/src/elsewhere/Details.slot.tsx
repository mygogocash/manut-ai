// Details panel: who the bot is, where it is right now (this chat + read-only sessions elsewhere),
// and its routines from cron. Nothing here writes to another session.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SlotProps } from "../features";
import type { ReactNode as JSXChild } from "react";
import type { Away, Bot, Routine } from "../lib/protocol";
import { replyChipFor, useStore } from "../state/store";
import { isAllowedExternalUrl, openExternal } from "../lib/openExternal";
import { shortTime } from "../app/time";
import { Avatar, CloseIcon, IconButton, SourceIcon } from "../ui";
import { shownId } from "../ui/face";
import logo from "../assets/manut-mark.svg";
import { withZone } from "../lib/zone";
import { awayTime, cadence, isFailure, nextRun, sourceList, sourceName, statusText } from "./format";
import {
  DiffTab,
  onPanelRowDoubleClick,
  onPanelRowPointerDown,
  PanelMaxButton,
  usePanelRowSweep,
  ScheduleTab,
  TAB_ICON,
  TABS,
  TerminalTab,
  WorktreesTab,
} from "./PanelTabs";
import { useNow } from "./useNow";
import { RunsTab } from "../runs/RunsTab";
import { MemberWork } from "../pages/RecentWork";
import { markTabPicked } from "../chat/parts/PanelButton";
import "./elsewhere.css";
import { t as tr } from "../i18n";

export const slot = "detailsPanel";

const SHOW = 6;
const useBrowserLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Moves focus off `document.body` to an enabled control in the same or next session row (falling back to the details panel)
 *  when a focused session link refreshes to a disallowed URL and swaps `<a>` for an inert `<div>`. */
function recoverRowFocus(panel: HTMLElement | null, list: HTMLElement | null, sessionId: string): void {
  const rowEl = list
    ? Array.from(list.querySelectorAll<HTMLElement>('[data-testid="where-row"]')).find((el) => el.getAttribute("data-session") === sessionId) ?? null
    : null;
  const inRow = rowEl?.querySelector<HTMLElement>('a[href], button:not(:disabled)') ?? null;
  if (inRow) {
    inRow.focus();
    return;
  }
  const controls = Array.from((list ?? panel ?? document).querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'));
  const target =
    (rowEl ? controls.find((el) => Boolean(rowEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) : undefined) ??
    controls[0] ??
    panel;
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex") && !target.matches("a[href], button, input, textarea, select")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus();
}

export default function DetailsPanel({ bot, open, onClose }: SlotProps["detailsPanel"]) {
  const s = useStore();
  const tab = s.ui.panelTab;
  const [diffPath, setDiffPath] = useState<string | null>(null);
  useEffect(() => setDiffPath(null), [bot.name]);
  const row = useRef<HTMLDivElement>(null);
  usePanelRowSweep(() => row.current, s.ui.panelMax);
  const head = (
    <div
      ref={row}
      className="details-h pn-tabs"
      role="tablist"
      aria-label={tr("pn.panel")}
      onPointerDown={onPanelRowPointerDown}
      onDoubleClick={onPanelRowDoubleClick}
      data-testid="panel-tabs"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          title={t.label}
          className={`pn-tab${tab === t.id ? " on" : ""}`}
          onClick={() => {
            markTabPicked();
            s.setPanelTab(t.id);
          }}
          data-testid={`panel-tab-${t.id}`}
        >
          {TAB_ICON[t.id]}
          {tab === t.id && <span>{t.label}</span>}
        </button>
      ))}
      <PanelMaxButton />
      <IconButton label={tr("pn.close")} onClick={onClose}>
        <CloseIcon />
      </IconButton>
    </div>
  );
  if (tab !== "details") {
    const openDiff = (p: string) => {
      setDiffPath(p);
      s.setPanelTab("diff");
    };
    return (
      <div className="details-in ew-panel pn-wide" data-testid="details-panel" data-tab={tab}>
        {head}
        <div className="pn-scroll">
          {open && tab === "terminal" && <TerminalTab bot={bot} />}
          {open && tab === "schedule" && <ScheduleTab bot={bot} />}
          {open && tab === "worktrees" && <WorktreesTab bot={bot} onOpenDiff={openDiff} />}
          {open && tab === "diff" && <DiffTab bot={bot} path={diffPath} onPick={setDiffPath} />}
          {open && tab === "runs" && <RunsTab bot={bot} />}
        </div>
      </div>
    );
  }
  return <DetailsTab bot={bot} open={open} head={head} />;
}

function DetailsTab({ bot, open, head }: { bot: Bot; open: boolean; head: JSXChild }) {
  const s = useStore();
  const away: Away[] = s.elsewhere[bot.name] ?? [];
  const routines: Routine[] = s.routines[bot.name] ?? [];
  const chat = s.chats[bot.name];
  const now = useNow(open && away.some((a) => a.running));
  const [all, setAll] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const focusedSession = useRef<string | null>(null);
  const prevSafeUrls = useRef<Map<string, boolean>>(new Map());
  // Running sessions first, then most recent; a short list keeps Routines on screen.
  const sorted = [...away].sort((x, y) => Number(y.running) - Number(x.running) || y.last_active - x.last_active);
  const shown = all ? sorted : sorted.slice(0, SHOW);
  const safeUrlKey = shown.map((a) => `${a.id}:${a.url && isAllowedExternalUrl(a.url) ? "1" : "0"}`).join("\u0000");

  useBrowserLayoutEffect(() => {
    const nextSafe = new Map<string, boolean>();
    for (const a of shown) nextSafe.set(a.id, Boolean(a.url && isAllowedExternalUrl(a.url)));
    const activeId = focusedSession.current;
    if (activeId && prevSafeUrls.current.get(activeId) === true && !nextSafe.get(activeId)) {
      const lostToBody = !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;
      if (lostToBody) recoverRowFocus(panelRef.current, listRef.current, activeId);
      focusedSession.current = null;
    }
    prevSafeUrls.current = nextSafe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeUrlKey]);

  // Fresh lists each time the panel opens. While open, the store itself re-reads the elsewhere list on
  // `elsewhere.update` and the routines on `routine.ran`, and this panel re-renders from that state.
  useEffect(() => {
    if (!open) return;
    void s.loadElsewhere(bot.name);
    void s.loadRoutines(bot.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bot.name]);

  const model = chat?.model || bot.model;
  const last = chat?.messages[chat.messages.length - 1];
  const hereTime = chat?.turn ? tr("act.dag.working") : last ? shortTime(last.ts, now) : tr("time.now");
  const sources = sourceList(away.map((a) => a.source));

  return (
    <div ref={panelRef} className="details-in ew-panel" data-testid="details-panel" data-tab="details">
      {head}
      <div className="details-id">
        <Avatar bot={bot.name} size={40} />
        <div>
          <b>{bot.display_name}</b>
          <span className="details-sub">{tr("pn.profile", { name: shownId(bot.name) })}</span>
          <span className="details-sub mono" title={model}>
            {model}
          </span>
        </div>
        <button
          type="button"
          className="details-edit"
          onClick={() => s.openSettings(`bot:${bot.name}`)}
          title={tr("pn.editTip")}
          data-testid="details-edit"
        >
          {tr("pn.edit")}
        </button>
      </div>
      <div className="ew-scroll">
        <div className="ew-sec" data-testid="where-sec">
          {tr("pn.where", { bot: bot.display_name })}
          <span>{away.length + 1}</span>
        </div>
        <ul ref={listRef} className="ew-sess" data-testid="where-list">
          <li className="ew-ss here" data-testid="where-row" data-session="main">
            <span className="t1">{tr("pn.thisChat")}</span>
            <span className="st">{hereTime}</span>
            <span className="t2">
              <span className="ew-src">
                <img className="ew-logo" src={logo} alt="" />
                Manut AI
              </span>
            </span>
          </li>
          {shown.map((a) => {
            const src = sourceName(a.source);
            // "Reply there" lives here now that these sessions are not in the chat: it points the next message at
            // that thread (the chip above the composer), and sends nothing by itself
            const chip = replyChipFor(a);
            const reply = chip && (
              <button
                type="button"
                className="ew-reply"
                data-testid="where-reply"
                title={tr("aw.replyTip")}
                onClick={() => s.setReplyTo(chip, bot.name)}
              >
                {tr("aw.reply")}
              </button>
            );
            const name = a.label?.trim() || a.title?.trim() || tr("aw.session", { app: src });
            // Only render an interactive link when the runtime-supplied address passes the external URL allowlist, so middle-click
            // or drag-and-drop can never activate a dangerous scheme such as `javascript:` or `file:`.
            const safeUrl = a.url && isAllowedExternalUrl(a.url) ? a.url : null;
            const row = (
              <>
                <span className="t1" title={name}>
                  {name}
                </span>
                <span className={`st${a.running ? " run" : ""}`}>
                  {a.running && <i className="ew-live" aria-hidden />}
                  {awayTime(a, now)}
                </span>
                <span className="t2">
                  <span className="ew-src">
                    <SourceIcon source={a.source} size={12} />
                    {a.place ? `${src} ${a.place}` : src}
                  </span>
                  {safeUrl && <span className="ew-go">↗</span>}
                </span>
              </>
            );
            return (
              <li key={a.id} className={reply ? "ew-has-reply" : undefined} data-testid="where-row" data-session={a.id}>
                {safeUrl ? (
                  <a
                    className="ew-ss link"
                    href={safeUrl}
                    rel="noreferrer"
                    title={tr("pn.openIn", { app: src })}
                    onFocus={() => {
                      focusedSession.current = a.id;
                    }}
                    onBlur={() => {
                      if (focusedSession.current === a.id) focusedSession.current = null;
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      void openExternal(safeUrl).catch(() => undefined);
                    }}
                  >
                    {row}
                  </a>
                ) : (
                  <div className="ew-ss" title={tr("pn.readOnly", { app: src })}>
                    {row}
                  </div>
                )}
                {reply}
              </li>
            );
          })}
          {sorted.length > SHOW && (
            <li>
              <button type="button" className="ew-more" data-testid="where-more" onClick={() => setAll((v) => !v)}>
                {all ? tr("pn.fewer") : tr("pn.all", { n: sorted.length })}
              </button>
            </li>
          )}
        </ul>
        <div className="ew-note" data-testid="where-note">
          {/* nothing elsewhere yet: no thread to reply to and nothing to open, so the note does not talk about them */}
          {away.length
            ? tr("pn.note", { bot: bot.display_name, places: sources || tr("pn.slackDiscord") })
            : tr("pn.noteHere", { bot: bot.display_name })}
        </div>
        <div className="ew-sec" data-testid="routines-sec">
          {tr("pn.routines")}
          <span>{routines.length}</span>
        </div>
        {routines.length === 0 ? (
          <div className="ew-empty">{tr("pn.noRoutines")}</div>
        ) : (
          <ul className="ew-sess" data-testid="routine-list">
            {routines.map((r) => (
              <li key={r.id} className={`ew-ss${r.enabled ? "" : " off"}`} data-testid="routine-row" title={r.schedule}>
                <span className="t1">{r.name}</span>
                <span className="st">{nextRun(r, now)}</span>
                <span className="t2">
                  <span className="ew-src">{withZone(cadence(r.schedule), r.time_zone)}</span>
                  {r.last_status && isFailure(r.last_status) && <span className="st bad">{tr("pn.lastRun", { status: statusText(r.last_status) })}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {/* The member's page on the canvas lists their recent work; each job opens its own page. */}
        <MemberWork bot={bot.name} />
      </div>
    </div>
  );
}
