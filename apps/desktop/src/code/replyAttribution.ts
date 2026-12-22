// Reply-scoped change attribution (UX E09, #1123): maps one agent reply to ONLY its own recorded `tool.diff` and file edit
// events, attaches the recorded revision SHA when known, and explicitly labels coverage gaps (missing or oversized patches,
// rebases, later agent edits, and later human edits in the working tree) without ever falsely attributing unrelated folder
// changes to that reply.
import { useEffect, useState } from "react";
import { onDraftGen, onShopMoved } from "../app/draftScope";
import { changes } from "../lib/changes";
import type { DiffFile } from "../lib/protocol";
import type { ChatItem, Step } from "../state/types";
import { newestFirst } from "./changes";
import { shortHead } from "./evidence";
import type { LaneReview } from "./laneFolder";

/** Maximum number of scoped reply selections kept in memory before oldest entries are evicted. */
export const MAX_REPLY_SELECTIONS = 32;

/** Maximum display length for a reply summary line extracted from an assistant message. */
const LABEL_MAX = 120;

/** Valid lowercase hex revision SHA (7 to 64 hex chars, covering short SHAs, SHA-1, and SHA-256). */
const REV_HEX = /^[0-9a-f]{7,64}$/i;

/** Tool names that mutate files and therefore indicate a missing patch if no `tool.diff` was recorded. */
const EDIT_TOOLS = new Set(["patch", "write_file", "edit_file"]);

/** Explicit coverage-gap kinds surfaced alongside a reply's read-only recorded changes. */
export type CoverageGapKind =
  | "missing_patch"
  | "oversized_patch"
  | "rebased"
  | "later_agent_edit"
  | "later_human_edit"
  | "partial_evidence";

export interface CoverageGap {
  kind: CoverageGapKind;
  /** Affected file paths (deduplicated, in order of discovery); empty for branch-level gaps like `rebased`. */
  paths: string[];
}

/** One agent turn and its associated reply identity, with ONLY the file events recorded for that turn. */
export interface ReplyTurnRecord {
  replyId: string;
  turnId: string;
  label?: string;
  ts?: number;
  /** Commit revision SHA recorded when this reply ran, if known. */
  revision?: string | null;
  /** Recorded `tool.diff` files for this turn alone (coalesced within the turn, newest step first). */
  files: DiffFile[];
  /** File paths or step details from edit tool calls in this turn that produced no `tool.diff` payload. */
  unrecordedEditSteps: string[];
}

/** Surrounding repository and timeline context used strictly to detect coverage gaps (never to add files to a reply). */
export interface AttributionContext {
  /** Current branch HEAD SHA (full or short hex), when known. */
  currentHead?: string | null;
  /** Current folder review (uncommitted working-tree files and commit list), when available. */
  review?: LaneReview | null;
  /** Uncommitted working-tree files when `review` is not provided. */
  workingTreeFiles?: readonly DiffFile[];
  /** Subsequent agent turns after this reply in the same conversation. */
  laterTurns?: readonly ReplyTurnRecord[];
}

export type AttributionCoverage = "complete" | "partial" | "none";

/** Read-only attribution result for one agent reply. */
export interface ReplyAttribution {
  replyId: string;
  turnId: string;
  label: string;
  ts?: number;
  /** Validated lowercase revision SHA if known, else null. */
  revision: string | null;
  /** Short 7-character revision prefix for display, or "" when unavailable. */
  shortRevision: string;
  /** Strictly the recorded files for this reply alone (never polluted by later turns or human edits). */
  files: DiffFile[];
  /** Ordered list of explicit coverage gaps discovered against the current folder/branch state. */
  gaps: CoverageGap[];
  coverage: AttributionCoverage;
}

/** Error state when a reply's attribution could not be read, carrying an optional recovery retry callback. */
export interface ReplyAttributionError {
  replyId: string;
  message: string;
  retry?: () => void;
}

export interface SelectedReplyState {
  attribution: ReplyAttribution | null;
  error: ReplyAttributionError | null;
}

function normalizeRevision(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!REV_HEX.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function sameRevision(a: string, b: string): boolean {
  return a === b || a.startsWith(b) || b.startsWith(a);
}

function firstLineLabel(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (!line) return "";
  return line.length > LABEL_MAX ? `${line.slice(0, LABEL_MAX - 1).trimEnd()}…` : line;
}

function uniquePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of paths) {
    const p = raw.trim();
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

function stepUnrecordedDetail(step: Step): string | null {
  if (!EDIT_TOOLS.has(step.name)) return null;
  if (step.diff && step.diff.length > 0) return null;
  const detail = step.detail.trim();
  // Strip trailing "+N -M" counters that some adapters include in a patch step's detail line.
  const space = detail.indexOf(" ");
  const candidate = space > 0 && /^[+-]\d/.test(detail.slice(space + 1).trim()) ? detail.slice(0, space) : detail;
  return candidate || step.id;
}

/** Extract per-reply turn records from a conversation's timeline items, keeping each turn's diffs strictly isolated. */
export function extractReplyTurns(
  items: readonly ChatItem[],
  revisions?: Readonly<Record<string, string>>,
): ReplyTurnRecord[] {
  const records: ReplyTurnRecord[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== "activity") continue;

    // Pair this activity turn with its following assistant message (before the next user message or activity turn).
    let replyId = item.turn.id;
    let label = "";
    let ts = item.ts;
    for (let j = i + 1; j < items.length; j++) {
      const next = items[j];
      if (next.kind === "activity" || next.kind === "user") break;
      if (next.kind === "assistant") {
        replyId = next.id;
        label = firstLineLabel(next.text);
        ts = next.ts;
        break;
      }
    }

    const stepDiffs: DiffFile[][] = [];
    const unrecorded: string[] = [];
    for (const step of item.turn.steps) {
      if (step.diff && step.diff.length > 0) {
        stepDiffs.push(step.diff);
      } else {
        const missing = stepUnrecordedDetail(step);
        if (missing) unrecorded.push(missing);
      }
    }
    for (const fanout of item.turn.fanouts ?? []) {
      for (const sub of fanout.subs) {
        for (const subStep of sub.steps ?? []) {
          if (subStep.diff && subStep.diff.length > 0) {
            stepDiffs.push(subStep.diff);
          } else if (subStep.tool && EDIT_TOOLS.has(subStep.tool) && subStep.text.trim()) {
            unrecorded.push(subStep.text.trim());
          }
        }
      }
    }

    const revision = revisions?.[replyId] ?? revisions?.[item.turn.id] ?? null;
    records.push({
      replyId,
      turnId: item.turn.id,
      ...(label ? { label } : {}),
      ts,
      revision,
      files: newestFirst(stepDiffs),
      unrecordedEditSteps: uniquePaths(unrecorded),
    });
  }
  return records;
}

function patchSignature(file: DiffFile): string {
  // Normalize changed lines (ignoring hunk header offsets) so equivalent working-tree patches do not false-positive.
  const changed = file.lines.filter((line) => line.startsWith("+") || line.startsWith("-")).join("\n");
  return `${file.kind}\u0000${file.note ?? ""}\u0000${changed}`;
}

function diffContentMatches(a: DiffFile, b: DiffFile): boolean {
  if (a.diffHash && b.diffHash) return a.diffHash === b.diffHash;
  return patchSignature(a) === patchSignature(b);
}

/** Build a read-only attribution record for one reply, preserving zero false attribution and explicit coverage gaps. */
export function attributeReplyChanges(record: ReplyTurnRecord, context?: AttributionContext): ReplyAttribution {
  const revision = normalizeRevision(record.revision);
  const shortRevision = shortHead(revision);
  const files = [...record.files];
  const attributedPaths = new Set<string>(files.map((f) => f.path));
  for (const p of record.unrecordedEditSteps) attributedPaths.add(p);

  const gaps: CoverageGap[] = [];

  // 1. Missing patches: files marked `left_out` or edit tool calls with no recorded `tool.diff`.
  const missingPaths = uniquePaths([
    ...files.filter((f) => f.note === "left_out").map((f) => f.path),
    ...record.unrecordedEditSteps,
  ]);
  if (missingPaths.length > 0) {
    gaps.push({ kind: "missing_patch", paths: missingPaths });
  }

  // 2. Oversized, truncated, or binary patches.
  const oversizedPaths = uniquePaths(
    files
      .filter((f) => f.note === "too_large" || f.note === "binary" || (typeof f.more === "number" && f.more > 0))
      .map((f) => f.path),
  );
  if (oversizedPaths.length > 0) {
    gaps.push({ kind: "oversized_patch", paths: oversizedPaths });
  }

  // 3. Rebase or revision mismatch against current branch HEAD / commit history.
  const knownRevisions: string[] = [];
  const head = normalizeRevision(context?.currentHead);
  if (head) knownRevisions.push(head);
  for (const commit of context?.review?.commits ?? []) {
    const cid = normalizeRevision(commit.id);
    if (cid) knownRevisions.push(cid);
  }
  const revisionInCommits =
    revision !== null &&
    (context?.review?.commits ?? []).some((commit) => {
      const cid = normalizeRevision(commit.id);
      return cid !== null && sameRevision(revision, cid);
    });
  if (revision !== null && knownRevisions.length > 0 && !knownRevisions.some((known) => sameRevision(revision, known))) {
    gaps.push({ kind: "rebased", paths: [] });
  }

  // 4. Subsequent agent edits touching any file attributed to this reply.
  const laterTurns = context?.laterTurns ?? [];
  const laterAgentFileMap = new Map<string, DiffFile>();
  const laterAgentPathsRaw: string[] = [];
  for (const later of laterTurns) {
    for (const f of later.files) {
      if (attributedPaths.has(f.path)) {
        laterAgentPathsRaw.push(f.path);
        laterAgentFileMap.set(f.path, f);
      }
    }
    for (const p of later.unrecordedEditSteps) {
      if (attributedPaths.has(p)) laterAgentPathsRaw.push(p);
    }
  }
  const laterAgentPaths = uniquePaths(laterAgentPathsRaw);
  if (laterAgentPaths.length > 0) {
    gaps.push({ kind: "later_agent_edit", paths: laterAgentPaths });
  }

  // 5. Subsequent human/working-tree edits on attributed files (unrelated folder files are NEVER added to `files`).
  const uncommitted = context?.review ? context.review.uncommitted.files : (context?.workingTreeFiles ?? []);
  const laterHumanPathsRaw: string[] = [];
  for (const wt of uncommitted) {
    const own = files.find((f) => f.path === wt.path);
    if (!own) continue;
    // If this reply's revision is already committed in git history, any uncommitted change on this file is a later edit.
    if (revisionInCommits) {
      laterHumanPathsRaw.push(wt.path);
      continue;
    }
    const latestAgent = laterAgentFileMap.get(wt.path);
    if (latestAgent) {
      // Only flag a later human edit if the working tree differs from the latest agent turn's recorded patch too.
      if (!diffContentMatches(wt, latestAgent)) laterHumanPathsRaw.push(wt.path);
      continue;
    }
    if (!diffContentMatches(wt, own)) {
      laterHumanPathsRaw.push(wt.path);
    }
  }
  const laterHumanPaths = uniquePaths(laterHumanPathsRaw);
  if (laterHumanPaths.length > 0) {
    gaps.push({ kind: "later_human_edit", paths: laterHumanPaths });
  }

  // 6. Summary partial-evidence flag whenever patch payloads are missing or truncated.
  if (missingPaths.length > 0 || oversizedPaths.length > 0) {
    gaps.push({ kind: "partial_evidence", paths: uniquePaths([...missingPaths, ...oversizedPaths]) });
  }

  const coverage: AttributionCoverage =
    files.length === 0 && record.unrecordedEditSteps.length === 0
      ? "none"
      : gaps.length > 0
        ? "partial"
        : "complete";

  return {
    replyId: record.replyId,
    turnId: record.turnId,
    label: record.label ?? "",
    ...(record.ts !== undefined ? { ts: record.ts } : {}),
    revision,
    shortRevision,
    files,
    gaps,
    coverage,
  };
}

// ---- Bounded reactive selection store (clears on deliberate sign-out and workspace switch) ---

const DEFAULT_SCOPE = "";
const selections = new Map<string, SelectedReplyState>();
const selectionBus = changes();

function enforceLimit(): void {
  while (selections.size > MAX_REPLY_SELECTIONS) {
    const oldest = selections.keys().next().value;
    if (oldest === undefined) break;
    selections.delete(oldest);
  }
}

function clearAllSelections(): void {
  if (selections.size === 0) return;
  selections.clear();
  selectionBus.emitSnapshot();
}

// Clear all reply selections on deliberate sign-out or workspace switch so one session's reply never leaks into another.
onDraftGen(clearAllSelections);
onShopMoved(clearAllSelections);

/** Select a read-only reply attribution for `scopeKey` (defaults to the active pane). */
export function selectReplyAttribution(attribution: ReplyAttribution, scopeKey: string = DEFAULT_SCOPE): void {
  // Re-insert so the most recently used scope stays at the end for FIFO/LRU eviction.
  selections.delete(scopeKey);
  selections.set(scopeKey, { attribution, error: null });
  enforceLimit();
  selectionBus.emitSnapshot();
}

/** Record an error loading a reply's attribution for `scopeKey`, offering optional retry recovery. */
export function setReplyAttributionError(
  replyId: string,
  message: string,
  retry?: () => void,
  scopeKey: string = DEFAULT_SCOPE,
): void {
  selections.delete(scopeKey);
  selections.set(scopeKey, { attribution: null, error: { replyId, message, ...(retry ? { retry } : {}) } });
  enforceLimit();
  selectionBus.emitSnapshot();
}

/** Clear the active reply selection for `scopeKey`, returning the pane to the full working-tree diff. */
export function clearReplyAttribution(scopeKey: string = DEFAULT_SCOPE): void {
  if (!selections.has(scopeKey)) return;
  selections.delete(scopeKey);
  selectionBus.emitSnapshot();
}

/** Read the currently selected reply attribution (or error) for `scopeKey`, or null when viewing the full diff. */
export function getSelectedReplyAttribution(scopeKey: string = DEFAULT_SCOPE): SelectedReplyState | null {
  return selections.get(scopeKey) ?? null;
}

/** Subscribe to the active reply attribution selection for `scopeKey` (safe under both SSR and direct-call tests). */
export function useSelectedReplyAttribution(scopeKey: string = DEFAULT_SCOPE): SelectedReplyState | null {
  const [state, setState] = useState<SelectedReplyState | null>(() => getSelectedReplyAttribution(scopeKey));
  useEffect(() => {
    setState(getSelectedReplyAttribution(scopeKey));
    return selectionBus.subscribe(() => setState(getSelectedReplyAttribution(scopeKey)));
  }, [scopeKey]);
  return state;
}

/** Tests only: clear all reply selections. */
export function resetReplyAttribution(): void {
  clearAllSelections();
}
