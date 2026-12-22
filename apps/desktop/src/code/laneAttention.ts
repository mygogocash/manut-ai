// Attention classification, filtering, disambiguation and keyboard stepping for parallel lanes (UX E05, #1119).
// Consumes review evidence freshness rules from `evidence.ts` so a stale local test result stands out immediately
// even among CI-green pull requests, while keeping terminal keyboard shortcuts untouched.
import { useSyncExternalStore } from "react";
import { onDraftGen } from "../app/draftScope";
import { elapsed } from "../app/time";
import { t, type Key } from "../i18n";
import { changes } from "../lib/changes";
import { folderName } from "../sessions/agents";
import { pathKey } from "../sessions/folders";
import { isEditedAfterRun, isReadFresh } from "./evidence";
import type { LaneRow } from "./Lanes";

export type AttentionKind = "all" | "attention" | "waiting" | "failed" | "stale";

export type AttentionReason =
  | "waiting"
  | "failed_tests"
  | "failed_ci"
  | "failed_session"
  | "stale_edited"
  | "stale_replayed"
  | "stale_unsaved"
  | "stale_age";

export interface LaneAttentionFilter {
  kind: AttentionKind;
  /** Optional project root folder path to narrow hits to one repository. */
  project: string | null;
  /** Optional branch name to narrow hits to one active branch. */
  branch: string | null;
}

export interface LaneAttentionMeta {
  projectRoot?: string | null;
  unsaved?: number;
  savedAt?: number | null;
  workspaceId?: string | null;
}

export interface LaneAttentionHit {
  row: LaneRow;
  reasons: AttentionReason[];
  primaryReason: AttentionReason | null;
  reasonText: string;
  /** Disambiguating scope string (`project · branch`) for duplicate titles and parallel projects. */
  scopeLabel: string;
  projectRoot: string | null;
  duplicateTitle: boolean;
  lastUpdatedAt: number | null;
  lastUpdatedAgo: string;
  needsAttention: boolean;
  staleLocal: boolean;
}

const REASON_KEY: Record<AttentionReason, Key> = {
  waiting: "lane.attention.reason.waiting",
  failed_tests: "lane.attention.reason.failedTests",
  failed_ci: "lane.attention.reason.failedCi",
  failed_session: "lane.attention.reason.failedSession",
  stale_edited: "lane.attention.reason.staleEdited",
  stale_replayed: "lane.attention.reason.staleReplayed",
  stale_unsaved: "lane.attention.reason.staleUnsaved",
  stale_age: "lane.attention.reason.staleAge",
};

/** Build a human-readable scope string (`project · branch`) so duplicate lane names stay distinguishable. */
export function scopeLabelOf(row: Pick<LaneRow, "folder" | "dir" | "branch">, projectRoot?: string | null): string {
  const proj = projectRoot ? folderName(projectRoot) : row.folder ? folderName(row.folder) : row.dir ? folderName(row.dir) : "";
  const branch = row.branch?.name ?? "";
  return [proj, branch].filter(Boolean).join(" · ");
}

/** Classify a single lane's attention reasons using local/CI status and evidence freshness rules. */
export function classifyLaneAttention(
  row: LaneRow,
  ctx: { now: number; unsaved?: number; savedAt?: number | null; projectRoot?: string | null; duplicateTitle?: boolean },
): LaneAttentionHit {
  const reasons: AttentionReason[] = [];
  const unsaved = ctx.unsaved ?? 0;
  const savedAt = ctx.savedAt ?? null;

  if (row.status === "needs_you" || row.atLimit) {
    reasons.push("waiting");
  }
  if (row.status === "tests_failed") {
    reasons.push("failed_tests");
  }
  if (row.status === "failed") {
    reasons.push("failed_session");
  }
  if ((row.pull?.checks?.failed ?? 0) > 0) {
    reasons.push("failed_ci");
  }

  // Local check freshness is evaluated independently of CI so a stale local result among CI-green lanes is never hidden.
  let staleLocal = false;
  if (row.replayed) {
    reasons.push("stale_replayed");
    staleLocal = true;
  }
  if (unsaved > 0) {
    reasons.push("stale_unsaved");
    staleLocal = true;
  }
  if (row.status === "checked" && isEditedAfterRun(row.ranAt, savedAt)) {
    reasons.push("stale_edited");
    staleLocal = true;
  }
  if (row.status === "checked" && typeof row.ranAt === "number" && !isReadFresh(row.ranAt, ctx.now)) {
    reasons.push("stale_age");
    staleLocal = true;
  }

  const primaryReason = reasons[0] ?? null;
  const lastUpdatedAt = row.lastAt ?? row.endedAt ?? row.ranAt ?? row.startedAt ?? null;
  const lastUpdatedAgo = lastUpdatedAt !== null ? elapsed(Math.max(0, ctx.now - lastUpdatedAt)) : "";
  const projectRoot = ctx.projectRoot ?? row.folder ?? row.dir ?? null;

  return {
    row,
    reasons,
    primaryReason,
    reasonText: primaryReason ? t(REASON_KEY[primaryReason]) : "",
    scopeLabel: scopeLabelOf(row, projectRoot),
    projectRoot,
    duplicateTitle: ctx.duplicateTitle ?? false,
    lastUpdatedAt,
    lastUpdatedAgo,
    needsAttention: reasons.length > 0,
    staleLocal,
  };
}

function matchesBranch(row: LaneRow, branch: string): boolean {
  if (!row.branch) return false;
  if (row.branch.name === branch) return true;
  return row.branch.kind === "moved" && row.branch.lane === branch;
}

/** Filter and annotate lanes by project, branch, status, freshness, and workspace authorization. */
export function filterAttentionLanes(
  rows: readonly LaneRow[],
  filter: LaneAttentionFilter,
  opts: {
    now: number;
    metaOf?: (row: LaneRow) => LaneAttentionMeta;
    authorize?: (row: LaneRow) => boolean;
  },
): LaneAttentionHit[] {
  const authorized = opts.authorize ? rows.filter(opts.authorize) : [...rows];
  const titleCounts = new Map<string, number>();
  for (const r of authorized) {
    const key = r.title.trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }

  const wantProject = filter.project ? pathKey(filter.project) : null;
  const wantBranch = filter.branch?.trim() || null;

  const hits: LaneAttentionHit[] = [];
  for (const row of authorized) {
    const meta = opts.metaOf?.(row) ?? {};
    const projectRoot = meta.projectRoot ?? row.folder ?? row.dir ?? null;
    if (wantProject && (!projectRoot || pathKey(projectRoot) !== wantProject)) continue;
    if (wantBranch && !matchesBranch(row, wantBranch)) continue;

    const duplicateTitle = (titleCounts.get(row.title.trim().toLowerCase()) ?? 0) > 1;
    const hit = classifyLaneAttention(row, {
      now: opts.now,
      unsaved: meta.unsaved,
      savedAt: meta.savedAt,
      projectRoot,
      duplicateTitle,
    });

    if (filter.kind === "attention" && !hit.needsAttention) continue;
    if (filter.kind === "waiting" && !hit.reasons.includes("waiting")) continue;
    if (
      filter.kind === "failed" &&
      !hit.reasons.some((r) => r === "failed_tests" || r === "failed_ci" || r === "failed_session")
    ) {
      continue;
    }
    if (filter.kind === "stale" && !hit.staleLocal) continue;

    hits.push(hit);
  }
  return hits;
}

/** Step cleanly to the next or previous attention hit with wrap-around; returns -1 when no hits exist. */
export function stepAttentionIndex(length: number, currentIndex: number, delta: 1 | -1): number {
  if (length <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= length) return delta === 1 ? 0 : length - 1;
  return (currentIndex + delta + length) % length;
}

/** True when a keyboard event originates inside a terminal, form control, menu or dialog so bindings stay intact. */
export function isTerminalEventTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown };
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (typeof el.closest === "function") {
    if (el.closest(".xterm, [data-terminal], input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']")) {
      return true;
    }
  }
  return false;
}

// ---- Session-local active attention filter (reset on deliberate sign-out) -------------------------------------------

export const DEFAULT_ATTENTION_FILTER: LaneAttentionFilter = Object.freeze({
  kind: "all",
  project: null,
  branch: null,
});

let activeFilter: LaneAttentionFilter = DEFAULT_ATTENTION_FILTER;
let attentionCursor = -1;
let attentionLive = "";
const filterListeners = changes();

export const getLaneAttentionFilter = (): LaneAttentionFilter => activeFilter;
export const getAttentionCursor = (): number => attentionCursor;
export const getAttentionLive = (): string => attentionLive;

export function setAttentionCursor(index: number, live = ""): void {
  if (attentionCursor === index && attentionLive === live) return;
  attentionCursor = index;
  attentionLive = live;
  filterListeners.emitSnapshot();
}

export function setLaneAttentionFilter(next: Partial<LaneAttentionFilter>): void {
  const merged: LaneAttentionFilter = {
    kind: next.kind ?? activeFilter.kind,
    project: next.project !== undefined ? next.project : activeFilter.project,
    branch: next.branch !== undefined ? next.branch : activeFilter.branch,
  };
  if (
    merged.kind === activeFilter.kind &&
    merged.project === activeFilter.project &&
    merged.branch === activeFilter.branch
  ) {
    return;
  }
  activeFilter = merged;
  attentionCursor = -1;
  filterListeners.emitSnapshot();
}

export function resetLaneAttentionFilter(): void {
  if (
    activeFilter.kind === "all" &&
    activeFilter.project === null &&
    activeFilter.branch === null &&
    attentionCursor === -1 &&
    attentionLive === ""
  ) {
    return;
  }
  activeFilter = DEFAULT_ATTENTION_FILTER;
  attentionCursor = -1;
  attentionLive = "";
  filterListeners.emitSnapshot();
}

export function useLaneAttentionFilter(): LaneAttentionFilter {
  return useSyncExternalStore(
    filterListeners.subscribe,
    getLaneAttentionFilter,
    () => DEFAULT_ATTENTION_FILTER,
  );
}

onDraftGen(resetLaneAttentionFilter);
