// Issue-to-draft review gate (UX E11, #1162): carries source issue, repository, base, branch, head, attributed diff,
// local check status, CI status, and review state as distinct facts, enforces a revision-bound gate before preparing
// a draft review, immediately invalidates stale reviews when another session edits or reverts the lane, blocks
// duplicate submissions, preserves draft text across failures and invalidations, and forces provider lookup before
// retry whenever a submission response is lost. Pure evaluation plus a bounded in-memory coordinator cleared on
// deliberate sign-out (`onDraftGen`) and workspace move (`onShopMoved`).
import { useSyncExternalStore } from "react";
import { onDraftGen, onShopMoved } from "../app/draftScope";
import { changes } from "../lib/changes";
import { maskSecrets } from "../lib/secrets";
import type { DiffFile } from "../lib/protocol";
import type { TaskHost } from "../tasks/host";
import { notePulls, pullFor, type LanePull } from "../tasks/pulls";
import type { CliSource } from "../tasks/types";
import type { LaneTests } from "./lane";
import { isEditedAfterRun, isHeadHash, isNonNegInt, shortHead, type FolderProof, type RemoteProof } from "./evidence";
import type { ReplyAttribution } from "./replyAttribution";
import type { TestRepairLedger } from "./testRepair";

/** Maximum lanes retained in the in-memory gate coordinator before FIFO eviction. */
export const MAX_GATE_LANES = 40;
/** Maximum completed submission keys remembered per lane to block duplicate submits on the same revision. */
const MAX_SUBMITTED_KEYS = 20;

/** Explicit reference to the issue that originated a lane (never invented when none is present). */
export interface IssueRef {
  number: number;
  title: string;
  repo?: string;
  url?: string;
}

export type DraftGateLocalStatus = "passed" | "retry_passed" | "failed" | "running" | "stale" | "unconfirmed" | "none";

export type DraftGateCiStatus =
  | { kind: "unknown" }
  | { kind: "empty" }
  | { kind: "passed"; passed: number; total: number }
  | { kind: "failed"; failed: number; total: number }
  | { kind: "pending"; pending: number; total: number };

export type DraftGateReviewStatus =
  | { kind: "not_prepared" }
  | { kind: "preparing" }
  | { kind: "ask_ready" }
  | { kind: "submitting" }
  | { kind: "lookup_required" }
  | { kind: "draft_open"; pullNumber: number }
  | { kind: "open"; pullNumber: number }
  | { kind: "merged" }
  | { kind: "invalidated" }
  | { kind: "failed" };

export type DraftGateBlocker =
  | "no_branch"
  | "head_unknown"
  | "dirty_folder"
  | "unsaved_buffers"
  | "local_not_passed"
  | "local_replayed"
  | "local_stale"
  | "head_mismatch"
  | "attribution_stale"
  | "invalidated"
  | "lookup_required"
  | "duplicate"
  | "unsupported";

export type InvalidationReason = "external_head_changed" | "external_edit" | "external_revert";

export interface PreservedDraft {
  title: string;
  body: string;
  savedAt: number;
}

export interface GateInvalidation {
  reason: InvalidationReason;
  previousHead: string | null;
  currentHead: string | null;
  at: number;
}

export interface LostResponseLookup {
  branch: string;
  head: string;
  repo: string;
  reason: string;
  at: number;
}

export interface PaneEvidenceSync {
  files: readonly Pick<DiffFile, "path" | "kind" | "added" | "removed">[];
  diffSig: string;
  revision: string;
  attribution: Pick<ReplyAttribution, "replyId" | "revision" | "shortRevision" | "files" | "gaps"> | null;
  repairLedger: Pick<TestRepairLedger, "verdict" | "initialFailure" | "pendingRerun" | "records"> | null;
}

export interface LaneGateState {
  issue: IssueRef | null;
  checkedHead: string | null;
  checkedAt: number | null;
  checkedCommand: string;
  lastObservedHead: string | null;
  lastObservedClean: boolean | null;
  lastObservedDiffSig: string | null;
  preservedDraft: PreservedDraft | null;
  invalidated: GateInvalidation | null;
  lookupRequired: LostResponseLookup | null;
  lookupNote: { kind: "found"; number: number; branch: string } | { kind: "none"; branch: string } | null;
  inFlightKey: string | null;
  submittedKeys: readonly string[];
  lastError: string | null;
  pane: PaneEvidenceSync | null;
}

export const EMPTY_GATE_STATE: LaneGateState = {
  issue: null,
  checkedHead: null,
  checkedAt: null,
  checkedCommand: "",
  lastObservedHead: null,
  lastObservedClean: null,
  lastObservedDiffSig: null,
  preservedDraft: null,
  invalidated: null,
  lookupRequired: null,
  lookupNote: null,
  inFlightKey: null,
  submittedKeys: [],
  lastError: null,
  pane: null,
};

/** Build a stable deduplication key tying a submission to one worktree, branch, and exact head commit. */
export function buildSubmissionKey(worktree: string, branch: string, head: string): string {
  return `${worktree.trim()}|${branch.trim()}|${head.trim().toLowerCase()}`;
}

/** Recognize transport/timeout/lost-response failures where the remote provider may already have created a draft. */
export function isLostResponseMessage(raw: unknown): boolean {
  const text = (raw instanceof Error ? raw.message : typeof raw === "string" ? raw : String(raw ?? "")).toLowerCase();
  if (!text) return false;
  return (
    text.includes("lost_response") ||
    text.includes("lost response") ||
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("network") ||
    text.includes("econnreset") ||
    text.includes("connection_closed") ||
    text.includes("connection closed") ||
    text.includes("disconnected") ||
    text.includes("socket hang up") ||
    text.includes("aborted")
  );
}

/** Extract an explicit issue number (such as `oven-web issue 42` or `#42`) from a lane title or opening prompt. */
export function parseIssueRef(text: string, repo?: string | null): IssueRef | null {
  const clean = maskSecrets(text ?? "").trim();
  if (!clean) return null;
  // Match either `issue 42`, `issue #42`, or `#42` preceded by start/whitespace/delimiter without using lookbehinds.
  const match = clean.match(/(?:^|[\s(/[])(?:issue\s*#?|#)(\d{1,7})\b/i);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  const firstLine = clean.split(/\r?\n/)[0]?.trim() ?? clean;
  const title = firstLine.length > 120 ? `${firstLine.slice(0, 119).trimEnd()}…` : firstLine;
  const trimmedRepo = (repo ?? "").trim();
  return { number: num, title, ...(trimmedRepo ? { repo: trimmedRepo } : {}) };
}

export interface DraftGateInput {
  worktree: string | null;
  repo: string | null;
  base: string | null;
  branch: string | null;
  source: "github" | "gitlab" | null;
  issue: IssueRef | null;
  canSubmit: boolean;
  folder: Pick<FolderProof, "head" | "clean"> | null;
  unsaved: number;
  savedAt: number | null;
  tests: Pick<LaneTests, "running" | "last" | "stale">;
  repairLedger: Pick<TestRepairLedger, "verdict" | "pendingRerun" | "records"> | null;
  attribution: Pick<ReplyAttribution, "replyId" | "revision" | "shortRevision" | "files" | "gaps"> | null;
  pull: LanePull | null;
  merged: boolean;
  remote: Pick<RemoteProof, "said"> | null;
  reviewStepAt: "closed" | "draft" | "method" | "ask";
  reviewBusy: boolean;
  draftTitle: string;
  draftBody: string;
  gate: LaneGateState;
}

export interface DraftPreviewContent {
  issue: IssueRef | null;
  repo: string;
  base: string;
  branch: string;
  head: string;
  shortHead: string;
  files: string[];
  localCommand: string;
  title: string;
  body: string;
}

export interface DraftGateEvaluation {
  ready: boolean;
  blockers: DraftGateBlocker[];
  localCheck: DraftGateLocalStatus;
  ciStatus: DraftGateCiStatus;
  reviewState: DraftGateReviewStatus;
  submissionKey: string | null;
  head: string | null;
  shortHead: string;
  checkedHeadShort: string;
  attributionRevShort: string;
  preview: DraftPreviewContent;
}

/** Derive local check status strictly from local test runs, repair ledger, and editor edits (never from CI). */
export function evaluateLocalCheck(
  tests: Pick<LaneTests, "running" | "last" | "stale">,
  repairLedger: Pick<TestRepairLedger, "verdict" | "pendingRerun"> | null,
  savedAt: number | null,
): DraftGateLocalStatus {
  if (tests.running.length > 0 || repairLedger?.pendingRerun) return "running";
  const last = tests.last;
  if (!last) {
    if (repairLedger?.verdict === "unconfirmed") return "unconfirmed";
    return "none";
  }
  if (last.tone === "err") return "failed";
  if (last.tone !== "ok") return "unconfirmed";
  if (tests.stale || isEditedAfterRun(last.at, savedAt) || repairLedger?.verdict === "stale") return "stale";
  if (repairLedger?.verdict === "retry_passed") return "retry_passed";
  return "passed";
}

/** Derive remote CI status strictly from remote provider proofs (local pass never upgrades CI unknown). */
export function evaluateCiStatus(
  remote: Pick<RemoteProof, "said"> | null,
  pull: Pick<LanePull, "checks"> | null,
): DraftGateCiStatus {
  const c = remote?.said.checks ?? pull?.checks ?? null;
  if (!c || !isNonNegInt(c.total) || !isNonNegInt(c.passed) || !isNonNegInt(c.failed) || !isNonNegInt(c.pending)) {
    return { kind: "unknown" };
  }
  if (c.total === 0) return { kind: "empty" };
  if (c.failed > 0) return { kind: "failed", failed: c.failed, total: c.total };
  if (c.pending > 0) return { kind: "pending", pending: c.pending, total: c.total };
  if (c.passed === c.total) return { kind: "passed", passed: c.passed, total: c.total };
  return { kind: "unknown" };
}

function sameRevisionPrefix(a: string, b: string): boolean {
  const al = a.trim().toLowerCase();
  const bl = b.trim().toLowerCase();
  if (!al || !bl) return false;
  return al === bl || al.startsWith(bl) || bl.startsWith(al);
}

/** Evaluate whether the current lane evidence satisfies the defined draft review gate. */
export function evaluateDraftGate(input: DraftGateInput): DraftGateEvaluation {
  const blockers: DraftGateBlocker[] = [];
  const branch = (input.branch ?? "").trim();
  const base = (input.base ?? "").trim() || "main";
  const repo = maskSecrets((input.repo ?? "").trim());
  const head = input.folder && isHeadHash(input.folder.head) ? input.folder.head : null;
  const headShort = shortHead(head);
  const localCheck = evaluateLocalCheck(input.tests, input.repairLedger, input.savedAt);
  const ciStatus = evaluateCiStatus(input.remote, input.pull);
  const submissionKey = input.worktree && branch && head ? buildSubmissionKey(input.worktree, branch, head) : null;

  let reviewState: DraftGateReviewStatus;
  if (input.merged) {
    reviewState = { kind: "merged" };
  } else if (input.pull && input.pull.state === "draft") {
    reviewState = { kind: "draft_open", pullNumber: input.pull.number };
  } else if (input.pull && input.pull.state === "open") {
    reviewState = { kind: "open", pullNumber: input.pull.number };
  } else if (input.gate.lookupRequired) {
    reviewState = { kind: "lookup_required" };
  } else if (input.gate.invalidated) {
    reviewState = { kind: "invalidated" };
  } else if (input.gate.inFlightKey || (input.reviewStepAt === "ask" && input.reviewBusy)) {
    reviewState = { kind: "submitting" };
  } else if (input.reviewStepAt === "ask") {
    reviewState = { kind: "ask_ready" };
  } else if (input.reviewStepAt === "draft") {
    reviewState = { kind: "preparing" };
  } else if (input.gate.lastError) {
    reviewState = { kind: "failed" };
  } else {
    reviewState = { kind: "not_prepared" };
  }

  if (!input.canSubmit) blockers.push("unsupported");
  if (!branch || !input.worktree) blockers.push("no_branch");
  if (!head) blockers.push("head_unknown");
  if (input.folder?.clean === false) blockers.push("dirty_folder");
  if (!Number.isInteger(input.unsaved) || input.unsaved !== 0) blockers.push("unsaved_buffers");

  if (input.tests.last?.replayed) {
    blockers.push("local_replayed");
  } else if (localCheck === "stale") {
    blockers.push("local_stale");
  } else if (localCheck !== "passed" && localCheck !== "retry_passed") {
    blockers.push("local_not_passed");
  }

  if (head && input.gate.checkedHead && !sameRevisionPrefix(input.gate.checkedHead, head)) {
    blockers.push("head_mismatch");
  }

  const attrRev = input.attribution?.revision ?? null;
  if (head && attrRev && !sameRevisionPrefix(attrRev, head)) {
    blockers.push("attribution_stale");
  }
  if (input.attribution?.gaps.some((g) => g.kind === "later_human_edit" || g.kind === "rebased")) {
    if (!blockers.includes("attribution_stale")) blockers.push("attribution_stale");
  }

  if (input.gate.invalidated) blockers.push("invalidated");
  if (input.gate.lookupRequired) blockers.push("lookup_required");

  if (submissionKey && (input.gate.inFlightKey === submissionKey || input.gate.submittedKeys.includes(submissionKey))) {
    blockers.push("duplicate");
  }

  const attributedFiles = input.attribution?.files.length
    ? input.attribution.files.map((f) => maskSecrets(f.path))
    : (input.gate.pane?.files ?? []).map((f) => maskSecrets(f.path));
  const titleSource = input.draftTitle.trim() || input.gate.preservedDraft?.title.trim() || (input.issue ? `#${input.issue.number}: ${input.issue.title}` : branch);
  const bodySource = input.draftBody || input.gate.preservedDraft?.body || (input.issue ? `Refs #${input.issue.number}` : "");

  return {
    ready: blockers.length === 0,
    blockers,
    localCheck,
    ciStatus,
    reviewState,
    submissionKey,
    head,
    shortHead: headShort,
    checkedHeadShort: shortHead(input.gate.checkedHead),
    attributionRevShort: shortHead(attrRev),
    preview: {
      issue: input.issue,
      repo,
      base,
      branch,
      head: head ?? "",
      shortHead: headShort,
      files: attributedFiles,
      localCommand: maskSecrets(input.tests.last?.command ?? input.gate.checkedCommand ?? ""),
      title: maskSecrets(titleSource),
      body: maskSecrets(bodySource),
    },
  };
}

/** Format a default draft title and body seeded with the linked issue reference when preparing a new draft. */
export function buildInitialIssueDraft(
  issue: IssueRef | null,
  laneTitle: string,
  baseBody: string,
  head: string | null,
  localCommand: string,
): { title: string; body: string } {
  const cleanTitle = laneTitle.trim();
  const title = issue
    ? cleanTitle.includes(`#${issue.number}`)
      ? cleanTitle
      : `${cleanTitle || issue.title} (#${issue.number})`
    : cleanTitle;
  const parts: string[] = [];
  if (issue) parts.push(`Closes #${issue.number}`);
  if (baseBody.trim()) parts.push(baseBody.trim());
  const meta: string[] = [];
  if (head) meta.push(`Checked head: ${shortHead(head)}`);
  if (localCommand.trim()) meta.push(`Local check: ${maskSecrets(localCommand.trim())}`);
  if (meta.length > 0) parts.push(meta.join("\n"));
  return { title, body: parts.join("\n\n") };
}

// Bounded per-lane coordinator state and invalidation listeners.
const gateStates = new Map<string, LaneGateState>();
const invalidateListeners = new Map<string, Set<(reason: InvalidationReason, nextHead: string | null) => void>>();
const bus = changes();

function readOrCreate(laneKey: string): LaneGateState {
  return gateStates.get(laneKey) ?? EMPTY_GATE_STATE;
}

function writeState(laneKey: string, next: LaneGateState): LaneGateState {
  if (!gateStates.has(laneKey) && gateStates.size >= MAX_GATE_LANES) {
    const oldest = gateStates.keys().next().value;
    if (oldest !== undefined) {
      gateStates.delete(oldest);
      invalidateListeners.delete(oldest);
    }
  }
  gateStates.set(laneKey, next);
  bus.emit();
  return next;
}

function notifyInvalidated(laneKey: string, reason: InvalidationReason, nextHead: string | null): void {
  const set = invalidateListeners.get(laneKey);
  if (!set) return;
  for (const fn of set) fn(reason, nextHead);
}

export function getLaneGateState(laneKey: string): LaneGateState {
  return gateStates.get(laneKey) ?? EMPTY_GATE_STATE;
}

export function useLaneGateState(laneKey: string): LaneGateState {
  return useSyncExternalStore(
    bus.subscribe,
    () => getLaneGateState(laneKey),
    () => getLaneGateState(laneKey),
  );
}

/** Subscribe to immediate invalidation events for `laneKey` so an open ReviewFlow withdraws its ask at once. */
export function onLaneGateInvalidate(
  laneKey: string,
  listener: (reason: InvalidationReason, nextHead: string | null) => void,
): () => void {
  let set = invalidateListeners.get(laneKey);
  if (!set) {
    set = new Set();
    invalidateListeners.set(laneKey, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) invalidateListeners.delete(laneKey);
  };
}

/** Attach or update the explicit source issue for `laneKey`. */
export function attachLaneIssue(laneKey: string, issue: IssueRef | null): void {
  const prev = readOrCreate(laneKey);
  if (prev.issue?.number === issue?.number && prev.issue?.title === issue?.title && prev.issue?.repo === issue?.repo) return;
  writeState(laneKey, { ...prev, issue });
}

/** Sync live LanePane diff, attribution, and test-repair signals into the lane gate without mutating git or review asks. */
export function syncLanePaneEvidence(laneKey: string, sync: PaneEvidenceSync): void {
  const prev = readOrCreate(laneKey);
  const same =
    prev.pane?.diffSig === sync.diffSig &&
    prev.pane?.revision === sync.revision &&
    prev.pane?.attribution?.replyId === sync.attribution?.replyId &&
    prev.pane?.attribution?.revision === sync.attribution?.revision &&
    prev.pane?.attribution?.files.length === sync.attribution?.files.length &&
    prev.pane?.repairLedger?.verdict === sync.repairLedger?.verdict &&
    prev.pane?.repairLedger?.pendingRerun?.command === sync.repairLedger?.pendingRerun?.command;
  if (same) return;
  writeState(laneKey, { ...prev, pane: sync });
}

/** Record a verified local test pass bound to exact commit `head`, clearing prior invalidation ONLY when the test run is strictly
 *  newer than the invalidation and was not already bound to an earlier commit. */
export function recordLocalCheckEvidence(
  laneKey: string,
  evidence: { head: string; command: string; at: number },
): void {
  if (!isHeadHash(evidence.head)) return;
  const prev = readOrCreate(laneKey);
  if (prev.invalidated && evidence.at <= prev.invalidated.at) return;
  if (prev.lastObservedHead && prev.lastObservedHead !== evidence.head) return;
  if (prev.checkedAt !== null && prev.checkedHead && prev.checkedHead !== evidence.head && evidence.at <= prev.checkedAt) return;
  if (prev.checkedHead === evidence.head && prev.checkedAt === evidence.at && !prev.invalidated) return;
  writeState(laneKey, {
    ...prev,
    checkedHead: evidence.head,
    checkedAt: evidence.at,
    checkedCommand: maskSecrets(evidence.command),
    lastObservedHead: evidence.head,
    invalidated: null,
  });
}

/** Preserve draft title and body text across failures, invalidations, and lookup-before-retry pauses. */
export function savePreservedDraft(laneKey: string, draft: { title: string; body: string }, at = Date.now()): void {
  const prev = readOrCreate(laneKey);
  if (prev.preservedDraft?.title === draft.title && prev.preservedDraft?.body === draft.body) return;
  writeState(laneKey, {
    ...prev,
    preservedDraft: { title: draft.title, body: draft.body, savedAt: at },
  });
}

export interface WorkspaceObservation {
  head: string | null;
  clean: boolean | null;
  diffSig?: string | null;
  /** True when another session or external tool reverted/reset the branch or files. */
  reverted?: boolean;
  /** True when a draft or ask is currently open or prepared and must be invalidated on drift. */
  reviewActive?: boolean;
  at?: number;
}

/** Observe workspace head/cleanliness changes; immediately invalidates any prior check or active review on external drift. */
export function observeLaneWorkspace(laneKey: string, obs: WorkspaceObservation): GateInvalidation | null {
  const prev = readOrCreate(laneKey);
  const nextHead = obs.head && isHeadHash(obs.head) ? obs.head : null;
  const now = obs.at ?? Date.now();

  const hadBaseline = Boolean(prev.lastObservedHead || prev.checkedHead || obs.reviewActive);
  let reason: InvalidationReason | null = null;
  if (obs.reverted) {
    reason = "external_revert";
  } else if (nextHead && prev.lastObservedHead && nextHead !== prev.lastObservedHead) {
    reason = "external_head_changed";
  } else if (nextHead && prev.checkedHead && nextHead !== prev.checkedHead && prev.lastObservedHead !== nextHead) {
    reason = "external_head_changed";
  } else if (hadBaseline && prev.lastObservedClean === true && obs.clean === false) {
    reason = "external_edit";
  } else if (
    hadBaseline &&
    obs.diffSig !== undefined &&
    obs.diffSig !== null &&
    prev.lastObservedDiffSig !== null &&
    obs.diffSig !== prev.lastObservedDiffSig &&
    (prev.checkedHead !== null || obs.reviewActive)
  ) {
    reason = "external_edit";
  }

  if (reason) {
    const invalidation: GateInvalidation = {
      reason,
      previousHead: prev.checkedHead ?? prev.lastObservedHead,
      currentHead: nextHead,
      at: now,
    };
    writeState(laneKey, {
      ...prev,
      lastObservedHead: nextHead ?? prev.lastObservedHead,
      lastObservedClean: obs.clean ?? prev.lastObservedClean,
      lastObservedDiffSig: obs.diffSig !== undefined ? obs.diffSig : prev.lastObservedDiffSig,
      invalidated: invalidation,
    });
    notifyInvalidated(laneKey, reason, nextHead);
    return invalidation;
  }

  const unchanged =
    prev.lastObservedHead === (nextHead ?? prev.lastObservedHead) &&
    prev.lastObservedClean === (obs.clean ?? prev.lastObservedClean) &&
    (obs.diffSig === undefined || prev.lastObservedDiffSig === obs.diffSig);
  if (!unchanged) {
    writeState(laneKey, {
      ...prev,
      lastObservedHead: nextHead ?? prev.lastObservedHead,
      lastObservedClean: obs.clean ?? prev.lastObservedClean,
      lastObservedDiffSig: obs.diffSig !== undefined ? obs.diffSig : prev.lastObservedDiffSig,
    });
  }
  return null;
}

export type BeginSubmissionResult =
  | { ok: true; key: string }
  | { ok: false; refused: "duplicate_submission" | "lookup_required" | "invalidated" };

/** Claim one submission slot for `(worktree, branch, head)` while preserving draft text; refuses duplicates and stale states. */
export function beginDraftSubmission(
  laneKey: string,
  params: { worktree: string; branch: string; head: string; title: string; body: string; at?: number },
): BeginSubmissionResult {
  const prev = readOrCreate(laneKey);
  const now = params.at ?? Date.now();
  const preserved: PreservedDraft = { title: params.title, body: params.body, savedAt: now };

  if (prev.lookupRequired) {
    writeState(laneKey, { ...prev, preservedDraft: preserved });
    return { ok: false, refused: "lookup_required" };
  }
  if (prev.invalidated) {
    writeState(laneKey, { ...prev, preservedDraft: preserved });
    return { ok: false, refused: "invalidated" };
  }

  const key = buildSubmissionKey(params.worktree, params.branch, params.head);
  if (prev.inFlightKey === key || prev.submittedKeys.includes(key)) {
    writeState(laneKey, { ...prev, preservedDraft: preserved });
    return { ok: false, refused: "duplicate_submission" };
  }

  writeState(laneKey, {
    ...prev,
    preservedDraft: preserved,
    inFlightKey: key,
    lastError: null,
    lookupNote: null,
  });
  return { ok: true, key };
}

/** Record the outcome of an in-flight draft submission; preserves draft text on failure and triggers lookup on lost response. */
export function settleDraftSubmission(
  laneKey: string,
  outcome:
    | { kind: "opened"; key: string }
    | { kind: "declined" }
    | { kind: "lost_response"; branch: string; head: string; repo: string; reason: string; at?: number }
    | { kind: "failed"; error: string },
): void {
  const prev = readOrCreate(laneKey);
  if (outcome.kind === "opened") {
    const nextKeys = prev.submittedKeys.includes(outcome.key)
      ? prev.submittedKeys
      : [...prev.submittedKeys.slice(-(MAX_SUBMITTED_KEYS - 1)), outcome.key];
    writeState(laneKey, {
      ...prev,
      inFlightKey: null,
      submittedKeys: nextKeys,
      lastError: null,
      lookupRequired: null,
      lookupNote: null,
    });
    return;
  }
  if (outcome.kind === "declined") {
    writeState(laneKey, { ...prev, inFlightKey: null, lastError: null });
    return;
  }
  if (outcome.kind === "lost_response") {
    writeState(laneKey, {
      ...prev,
      inFlightKey: null,
      lastError: maskSecrets(outcome.reason),
      lookupNote: null,
      lookupRequired: {
        branch: outcome.branch,
        head: outcome.head,
        repo: maskSecrets(outcome.repo),
        reason: maskSecrets(outcome.reason),
        at: outcome.at ?? Date.now(),
      },
    });
    return;
  }
  writeState(laneKey, {
    ...prev,
    inFlightKey: null,
    lastError: maskSecrets(outcome.error),
  });
}

/** Complete a provider lookup after a lost response: attach any existing PR to block duplicates, or unlock retry with kept text. */
export function resolveLostResponseLookup(
  laneKey: string,
  worktree: string,
  existingPull: Pick<LanePull, "number" | "state"> | null,
): "found" | "none" {
  const prev = readOrCreate(laneKey);
  const pending = prev.lookupRequired;
  const branch = pending?.branch ?? "";
  if (existingPull) {
    const key = pending ? buildSubmissionKey(worktree, pending.branch, pending.head) : null;
    const nextKeys =
      key && !prev.submittedKeys.includes(key)
        ? [...prev.submittedKeys.slice(-(MAX_SUBMITTED_KEYS - 1)), key]
        : prev.submittedKeys;
    writeState(laneKey, {
      ...prev,
      lookupRequired: null,
      lastError: null,
      submittedKeys: nextKeys,
      lookupNote: { kind: "found", number: existingPull.number, branch },
    });
    return "found";
  }
  writeState(laneKey, {
    ...prev,
    lookupRequired: null,
    lastError: null,
    lookupNote: { kind: "none", branch },
  });
  return "none";
}

export type ProviderLookupResult =
  | { status: "found"; number: number }
  | { status: "none" }
  | { status: "failed"; reason: string };

/** Query the Git provider directly (bypassing `shouldRead` cache throttling) to verify whether a lost-response submission
 *  already created a draft or open pull request for `branch`. Fails closed on missing repo, host error, or truncated pages
 *  (`!found && page.more`) so `lookupRequired` is never cleared without an authoritative provider check. */
export async function lookupProviderDraft(
  host: Pick<TaskHost, "board" | "list">,
  params: {
    laneKey: string;
    worktree: string;
    source: CliSource;
    repo: string;
    branch: string;
    now?: number;
    isStale?: () => boolean;
  },
): Promise<ProviderLookupResult> {
  const repo = params.repo.trim();
  const branch = params.branch.trim();
  if (!repo || !branch) {
    return { status: "failed", reason: "missing_repo" };
  }
  const now = params.now ?? Date.now();
  try {
    const page = host.board
      ? await host.board(params.source, repo)
      : await host.list(params.source, repo, "prs", "open", 0);
    if (params.isStale?.()) return { status: "failed", reason: "stale" };
    notePulls(params.source, repo, page.items, now, !page.more);
    const found = pullFor(params.source, repo, branch);
    if (found) {
      resolveLostResponseLookup(params.laneKey, params.worktree, found);
      return { status: "found", number: found.number };
    }
    if (page.more) {
      return { status: "failed", reason: "incomplete_list" };
    }
    resolveLostResponseLookup(params.laneKey, params.worktree, null);
    return { status: "none" };
  } catch (e) {
    return { status: "failed", reason: maskSecrets(e instanceof Error ? e.message : String(e)) };
  }
}

/** Clear one lane or all lanes (used on deliberate sign-out, workspace switch, and unit test teardown). */
export function resetDraftGates(laneKey?: string): void {
  if (laneKey) {
    gateStates.delete(laneKey);
    invalidateListeners.delete(laneKey);
  } else {
    gateStates.clear();
    invalidateListeners.clear();
  }
  bus.emit();
}

onDraftGen(() => resetDraftGates());
onShopMoved(() => resetDraftGates());
