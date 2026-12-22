// A lane in the Code page's List as one row of one line (item 353, the owner's review of 8 Dec 2026): its state, title, branch, what
// it added and removed, its checks and the time of its last change, then the one button the lane needs and the menu. The card it
// replaces was about 300px tall and, for every lane that main had moved under, repeated the "main changed while Kit worked" box with its
// own Let Kit merge, so three lanes filled a screen. What the card carried as buttons (Let Kit merge, Put up for review, Remove, the
// pane's views) is in the row's menu, run by the same handlers; what it said in lines (the pull request, the ports, why it is in its
// state, the names of the tests that failed) is behind the row's chevron, as the same lines. The full main-moved box is shown once,
// in the open lane (SessionView.tsx), not in the list: here it is a mark with its words as its tooltip and its label.
// The Board (item 162) keeps the card (Lanes.tsx `LaneItem` with `board`).
import type { ReactNode } from "react";
import { checksLine } from "../tasks/board";
import { dragRef } from "../chat/box/threadContext";
import { elapsed, hhmm } from "../app/time";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { modeHint, modeLabel } from "../sessions/controls";
import { titlesFor, useTitleModel } from "../lib/titleModel";
import { AgentMark } from "../sessions/AgentMark";
import { effortTitle } from "../chat/box/effort";
import { Icon } from "../ui/icons";
import { MenuIcon } from "../ui/MenuIcon";
import type { RowMark, RowPlace } from "../sidebar/rows";
import { BranchName, LaneLines, LaneMore, laneKey, laneNoteBase, type LaneRow, type LanesProps } from "./Lanes";
import { useSavedAt, useUnsavedIn } from "./editBuffers";
import { isEditedAfterRun } from "./evidence";
import type { LaneAttentionHit } from "./laneAttention";
import { LaneEvidence } from "./LaneEvidence";
import { markWords, laneMarkOf } from "./laneMark";
import { LaneTag, ReplayedLaneTag } from "./LaneTag";
import { useFolderRemove } from "./LaneFolderRemove";
import { letKitMerge } from "./MainMoved";
import { flowProps, ReviewView, useReviewFlow, type ReviewFlow } from "./Review";
import { useMoved } from "./useMoved";
import { useRowFocusBack } from "./rowFocusBack";
import type { Moved } from "./moved";

/** The height of a lane's row in the list, in CSS pixels: a long title is cut with an ellipsis inside it and never makes it taller
 *  (the title's whole text is in its `title`). The row's styles read it as `--lane-row-px` (kit.css). */
export const LANE_ROW_PX = 40;

export interface RowParts {
  /** `+N -M` for a lane whose chat changed files. */
  diff: { added: number; removed: number } | null;
  /** The checks as one small mark: the pull request's when the app has read them, else what the lane's own last run showed.
   *  Checks from the list read never get tone `ok`: they get `seen` (no glyph, muted) with a title explaining why.
   *  A local "checked" gets `ok` only when the run was not replayed and nothing is unsaved. */
  checks: { text: string; tone: "ok" | "fail" | "run" | "seen"; source: "ci" | "local" } | null;
  /** How long ago the lane last changed, and the time of day for its tooltip. */
  time: { ago: string; at: string } | null;
  /** The lane needs the person: its mark stays on the row with its one next step. */
  needsYou: boolean;
}

/** What a row says besides its title, state and branch: a function of the row, the time, unsaved buffers and last editor save time, so a test can read each part. */
export function rowParts(row: LaneRow, now: number, unsaved = 0, savedAt: number | null = null): RowParts {
  const diff = row.added !== undefined || row.removed !== undefined ? { added: row.added ?? 0, removed: row.removed ?? 0 } : null;
  let checks: RowParts["checks"] = null;
  const pull = row.pull ? checksLine(row.pull.checks) : null;
  if (pull) {
    if (pull.tone === "ok") {
      checks = { text: t("lane.row.checks.ciSeen", { text: pull.text }), tone: "seen", source: "ci" };
    } else {
      checks = { text: t("lane.row.checks.ci", { text: pull.text }), tone: pull.tone, source: "ci" };
    }
  } else if (row.status === "checked") {
    const words = markWords(laneMarkOf(row.status, false, null, row.passed));
    if (!row.replayed && unsaved === 0 && !isEditedAfterRun(row.ranAt, savedAt)) {
      checks = { text: t("lane.row.checks.local", { text: words }), tone: "ok", source: "local" };
    } else {
      checks = { text: t("lane.row.checks.localSeen", { text: words }), tone: "seen", source: "local" };
    }
  } else if (row.status === "tests_failed") {
    const words = markWords(laneMarkOf(row.status));
    checks = { text: t("lane.row.checks.local", { text: words }), tone: "fail", source: "local" };
  }
  const time = row.lastAt !== undefined ? { ago: elapsed(Math.max(0, now - row.lastAt)), at: hhmm(new Date(row.lastAt)) } : null;
  return { diff, checks, time, needsYou: row.status === "needs_you" };
}

/** The minus of `+N -M`, a real minus sign so it lines up with the plus. */
const MINUS = "\u2212";

const CHECK_MARK = { ok: "✓", fail: "✗", run: "…" } as const;

export interface LaneRowViewProps {
  row: LaneRow;
  now: number;
  place: RowPlace;
  mark: RowMark | undefined;
  onOpen: (id: string) => void;
  onPull?: LanesProps["onPull"];
  onFix?: LanesProps["onFix"];
  backOpen: boolean;
  onBack?: LanesProps["onBack"];
  /** The row's details (its lines: the pull request, the ports, why it is in its state) are shown, and the chevron that shows or hides them. */
  detailsOpen: boolean;
  onDetails?: (id: string) => void;
  /** The branch main moved under, as the note names it: the row shows its mark. None: main has not moved. */
  movedBase?: string;
  /** The row's own menu entries, first in its menu (Let Kit merge, Put up for review, Remove); each closes the menu with `done`. */
  lead?: (done: () => void) => ReactNode;
  /** What the entries opened, under the row: a review's draft or its ask, Remove's panel. */
  panels?: ReactNode;
  /** The panels the Code page fills under a row (Bring it back, the pull request's sync). */
  below?: ReactNode;
  /** How many unsaved editor buffers belong to this lane. */
  unsaved: number;
  /** Wall-clock timestamp (ms) of the latest resolved editor save in this lane's folder, or null. */
  savedAt?: number | null;
  /** Review evidence panel mounted only inside `lane-details` when expanded. */
  evidence?: ReactNode;
  /** Optional attention hit metadata explaining why this lane needs attention or disambiguating duplicate names. */
  attention?: LaneAttentionHit | null;
}

/** One lane as a row; a function of its props, apart from the menu's own state and the chevron. */
export function LaneRowView({ row, now, place, mark, onOpen, onPull, onFix, backOpen, onBack, detailsOpen, onDetails, movedBase, lead, panels, below, unsaved, savedAt = null, evidence, attention }: LaneRowViewProps) {
  const lm = laneMarkOf(row.status, row.notLooked, null, row.passed);
  const parts = rowParts(row, now, unsaved, savedAt);
  const more = detailsOpen;
  const state =
    row.status === "working" ? (
      <>
        {row.testing ? t("lane.testing") : row.step || markWords(lm)}
        {row.since !== null && <span className="when">{elapsed(now - row.since)}</span>}
      </>
    ) : (
      markWords(lm)
    );
  // Bring it back is a card button too: a lane a rewind took back, whose files the shell still keeps. It is the row's own entry, after the ones
  // that act on the lane's branch (`lead`), and opens the same panel under the row as the link in the details does.
  const entries = (done: () => void): ReactNode => (
    <>
      {lead?.(done)}
      {row.canBringBack && (
        <button type="button" role="menuitem" className="row-mi" data-testid="lane-back-menu" aria-expanded={backOpen} onClick={() => { done(); onBack?.(row.id); }}>
          <MenuIcon name="rotate-ccw" />
          {t("lane.back")}
        </button>
      )}
    </>
  );
  const movedWords = movedBase !== undefined ? t("lane.row.moved", { base: movedBase }) : "";
  return (
    <div
      className={`lane lane-rowed${place === "settled" ? " settled" : ""}${row.helper ? " lane-helper" : ""}`}
      data-testid={`lane-${row.id}`}
      data-row-key={laneKey(row)}
      data-status={row.status}
      data-place={place}
      data-not-looked={row.notLooked || undefined}
      {...(row.helper ? { "data-helper-of": row.helper.lead } : {})}
    >
      <div className="lane-line" data-testid="lane-row" style={{ ["--lane-row-px" as string]: `${LANE_ROW_PX}px` }}>
        <button type="button" className="lane-chev" aria-expanded={more} aria-label={t("lane.row.details")} title={t("lane.row.details")} onClick={() => onDetails?.(row.id)} data-testid="lane-expand">
          <Icon name={more ? "chevron-down" : "chevron-right"} size={12} />
        </button>
        {/* dragged onto an open chat's box, the lane brings its context (item 97); pressed, or Enter, it opens the lane */}
        <button type="button" className="rowl" onClick={() => onOpen(row.id)} title={t("lane.open")} data-testid="lane-open" {...dragRef({ kind: "session", id: row.id })}>
          {place === "pinned" && (
            <span className="lane-pin" role="img" aria-label={t("row.pinned")} title={t("row.pinned")} data-testid="lane-pin">
              ◆
            </span>
          )}
          {/* a working lane's step can be long, and the row cuts its tag (kit.css), so the whole step is the tag's tooltip */}
          <LaneTag tone={lm.tone} testId="lane-state" title={row.status === "working" && !row.testing && row.step ? row.step : row.line ? t(row.line.key, row.line.vars) : undefined}>
            {state}
          </LaneTag>
          <span className={`grow l1${row.notLooked ? " unread" : ""}`} title={row.title} data-testid="lane-title">
            {row.title}
          </span>
          {/* Bypass or Full access in force (item 355b): the header's mark, with its words and its tooltip; information only */}
          {row.skipMode && (
            <span className="ss-head-skip lane-skip" data-testid="lane-skip-mark" data-mode={row.skipMode} title={modeHint(row.skipMode, row.agentId)}>
              {modeLabel(row.skipMode, row.agentId)}
            </span>
          )}
          {row.branch && <BranchName branch={row.branch} testId="lane-branch" />}
          {parts.diff && (
            <span className="lane-diff mono" data-testid="lane-diff" title={t("lane.row.diff", parts.diff)} aria-label={t("lane.row.diff", parts.diff)}>
              <span className="add">+{parts.diff.added}</span> <span className="del">{MINUS}{parts.diff.removed}</span>
            </span>
          )}
          {parts.checks && (
            <span
              className="lane-checks"
              role="img"
              data-tone={parts.checks.tone}
              data-source={parts.checks.source}
              title={parts.checks.text}
              aria-label={parts.checks.text}
              data-testid="lane-checks"
            >
              {parts.checks.tone === "seen"
                ? t(parts.checks.source === "ci" ? "lane.row.checks.tagCi" : "lane.row.checks.tagLocal")
                : CHECK_MARK[parts.checks.tone]}
            </span>
          )}
          {movedBase !== undefined && (
            <span className="lane-moved" role="img" title={movedWords} aria-label={movedWords} data-testid="lane-moved">
              <Icon name="circle-arrows" size={14} />
            </span>
          )}
          {parts.time && (
            <span className="lane-time mut" title={t("lane.row.changed", { time: parts.time.at })} data-testid="lane-time">
              {parts.time.ago}
            </span>
          )}
        </button>
        {row.replayed && <ReplayedLaneTag />}
        {attention && attention.duplicateTitle && attention.scopeLabel && (
          <span className="lane-attention-scope mut" title={attention.scopeLabel} data-testid="lane-attention-scope">
            {attention.scopeLabel}
          </span>
        )}
        {attention && attention.needsAttention && attention.reasonText && (
          <span
            className="lane-attention-reason"
            data-stale={attention.staleLocal ? "true" : undefined}
            title={attention.reasonText}
            data-testid="lane-attention-reason"
          >
            {attention.reasonText}
          </span>
        )}
        {parts.needsYou && (
          <button type="button" className="lane-next" onClick={() => onOpen(row.id)} data-testid="lane-next-step">
            {t("lane.answer")}
          </button>
        )}
        <LaneMore row={row} mark={mark} lead={entries} />
      </div>
      {more && (
        <div className="lane-details" data-testid="lane-details">
          {/* who works on it and at what level: the card's title line said it, and the row has no room */}
          <p className="mut lline who" data-testid="lane-who">
            {row.agentId && <AgentMark agent={row.agentId} size={16} />}
            {t("lane.who", { agent: row.agent })}
            {row.effort && (
              <span className="lane-effort" data-testid="lane-effort">
                {" · "}
                {effortTitle(row.effort)}
              </span>
            )}
          </p>
          <LaneLines row={row} now={now} onOpen={onOpen} onPull={onPull} onFix={onFix} backOpen={backOpen} onBack={onBack} place={place} mark={mark} answer={false} />
          {evidence}
        </div>
      )}
      {panels}
      {below}
    </div>
  );
}

export type LaneMenuEntry = "merge-main" | "review-start" | "review-merge" | "remove";

/** The entries a row's menu leads with, in order, for what is true of the lane now: what its card carried as buttons. Let Kit merge only
 *  while main moved under the lane; Put up for review only while no pull request is open for it; Merge only for an open one that can be merged; Remove
 *  while the agent is not at work (`folderRemovable`). The pane's views and the rest follow them (`LaneMore`). */
export function laneMenuEntries(s: { moved: boolean; offer: boolean; mergeable: boolean; removable: boolean }): LaneMenuEntry[] {
  return [...(s.moved ? (["merge-main"] as const) : []), ...(s.offer ? (["review-start"] as const) : []), ...(s.mergeable ? (["review-merge"] as const) : []), ...(s.removable ? (["remove"] as const) : [])];
}

interface ToolsProps extends Omit<LaneRowViewProps, "lead" | "panels"> {
  root: string;
  moved: Moved | null;
}

/** Let Kit merge in a row's menu, for a lane main moved under: the same press as the open lane's main-moved box. */
function MergeMainEntry({ root, moved, rowId, done }: { root: string; moved: Moved | null; rowId: string; done: () => void }) {
  return (
    <button type="button" role="menuitem" className="row-mi" data-testid="lane-merge-main" onClick={() => { done(); if (moved) letKitMerge(root, moved, rowId); }}>
      <MenuIcon name="circle-arrows" />
      {t("kit.moved.merge")}
    </button>
  );
}

/** The row of a lane with a folder and a branch of its own: the review's steps and Remove's panel are held here, so the menu's entries
 *  and the panels they open under the row read one state. A helper lane has neither, as its card had neither (item 102i). */
function LaneRowWithTools({ root, moved, ...p }: ToolsProps) {
  const { row } = p;
  const worktree = row.worktree ?? "";
  const flow: ReviewFlow = useReviewFlow(worktree, row.title, row.pull ?? null, root);
  const words = useTitleModel();
  const remove = useFolderRemove(worktree, row.status);
  // The review's draft, its ask or its method step, and Remove's question, are forms the menu opened under the row. When one closes
  // (Cancel, done, failed) its focused button goes with it, so focus goes back to the menu's "more" button, the form's opener
  // (rowFocusBack.ts, CodeRabbit on #829).
  // One call for each form, so closing one while the other stays open is still a close: a single call on "either is open" saw no
  // change then, and left focus on the page body (CodeRabbit on #888).
  useRowFocusBack(flow.get().at !== "closed", row.id);
  useRowFocusBack(remove.expanded, row.id);
  const pull = row.pull ?? null;
  const offer = flow.can && !pull;
  const mergeable = flow.can && !!pull && pull.state === "open" && flow.canMerge;
  const entries = laneMenuEntries({ moved: !!moved, offer, mergeable: mergeable && !!pull, removable: remove.offered && !remove.gone });
  const lead = (done: () => void): ReactNode => (
    <>
      {entries.map((e) => {
        switch (e) {
          case "merge-main":
            return <MergeMainEntry key={e} root={root} moved={moved} rowId={row.id} done={done} />;
          case "review-start":
            return (
              <button key={e} type="button" role="menuitem" className="row-mi" data-testid="lane-review-start" onClick={() => { done(); void flow.start(); }}>
                <MenuIcon name="arrow-up" />
                {t("review.start")}
              </button>
            );
          case "review-merge":
            return (
              <button key={e} type="button" role="menuitem" className="row-mi" data-testid="lane-review-merge" onClick={() => { done(); flow.mergeStart(); }}>
                <MenuIcon name="check" />
                {t("review.merge.start", { n: pull?.number ?? 0 })}
              </button>
            );
          case "remove":
            return (
              <button key={e} type="button" role="menuitem" className="row-mi" data-testid="lane-folder-remove" onClick={() => { done(); remove.press(); }}>
                <MenuIcon name="trash" />
                {t("lane.folder.remove")}
              </button>
            );
        }
      })}
    </>
  );
  const panels = (
    <>
      <ReviewView {...flowProps(flow, !!flow.host.titleRun && titlesFor("claude", words))} pull={pull} links={false} />
      {remove.panel}
    </>
  );
  return <LaneRowView {...p} movedBase={moved?.base} lead={lead} panels={panels} />;
}

/** The menu's lead for a row with no review or Remove of its own (LaneRowOne's second row): Let Kit merge alone, while main moved
 *  under the lane. A lane whose folder is on another branch now (`kind: "moved"`) is one: main can still have moved under its own
 *  branch, and its card offered Let Kit merge for that (CodeRabbit on #829). A helper lane never merges its lead's branch in (item
 *  102i), and a row with no `root` (a test's list) reads nothing, so neither has the entry. */
export function mergeOnlyLead(row: Pick<LaneRow, "id" | "helper">, root: string | undefined, moved: Moved | null): LaneRowViewProps["lead"] {
  if (row.helper || !root || !moved) return undefined;
  return (done) => <MergeMainEntry root={root} moved={moved} rowId={row.id} done={done} />;
}

/** A lane's row on the Code page: it reads whether main moved under the lane's branch (in the lane's own folder, as the card's note did)
 *  and, for a lane that can be put up for review, holds the review's steps. With no `root` (a test's list) it reads and offers neither. */
export function LaneRowOne({ root, below, ...p }: Omit<LaneRowViewProps, "below" | "movedBase" | "lead" | "panels" | "unsaved" | "savedAt" | "evidence"> & { root?: string; below?: LanesProps["below"] }) {
  const { row } = p;
  // a helper lane's work goes back to its lead by landing (item 102i), never by merging its lead's branch into it or by a pull request of
  // its own: it offers neither Let Kit merge nor Put up for review
  const note = row.helper ? null : laneNoteBase(row);
  const moved = useMoved(row.dir ?? root ?? "", getHost(), { base: note?.base, branch: note?.branch, off: !note || !root });
  const bufferDir = row.dir ?? row.worktree ?? row.folder ?? null;
  const unsaved = useUnsavedIn(bufferDir);
  const savedAt = useSavedAt(bufferDir);
  const evidence = <LaneEvidence row={row} />;
  // the Code page fills in Bring it back and the branch's sync; the review, Remove and the main-moved note are the row's own
  const under = below?.(row, false);
  const own = !row.helper && row.branch?.kind === "own" && !!row.worktree && !!root;
  if (own) return <LaneRowWithTools {...p} root={root!} moved={moved} below={under} unsaved={unsaved} savedAt={savedAt} evidence={evidence} />;
  return <LaneRowView {...p} movedBase={moved?.base} lead={mergeOnlyLead(row, root, moved)} below={under} unsaved={unsaved} savedAt={savedAt} evidence={evidence} />;
}
