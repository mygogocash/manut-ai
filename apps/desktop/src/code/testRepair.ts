// Pure source-location validation, bounded editable repair prompts, and per-lane rerun verification ledger (UX E03, #1117).
// Security & verification invariants:
// - Never executes raw command strings or transcript text; reruns require an explicitly chosen, folder-validated saved script ID.
// - Rejects path traversal (`..`), URL schemes, UNC paths, control chars, and paths outside the lane root.
// - Retains the initial failure across reruns, distinguishes a verified retry pass on the current revision, labels superseded runs,
//   and never treats sending a terminal command alone as a pass.
// - Bounded in-memory state (`MAX_REPAIR_LANES`, `MAX_RUN_HISTORY`) cleared on deliberate sign-out (`onDraftGen`) and workspace switch (`onShopMoved`).
import { useSyncExternalStore } from "react";
import { onDraftGen, onShopMoved } from "../app/draftScope";
import { changes } from "../lib/changes";
import { maskSecrets } from "../lib/secrets";
import { sha256Hex } from "../runtime/http/sha256";
import type { LaneTests } from "./lane";
import { extractFailureLocations, type RawFailureLocation } from "./testRun";

export const MAX_REPAIR_PROMPT = 1600;
export const MAX_REPAIR_LANES = 50;
export const MAX_RUN_HISTORY = 12;
const MAX_PATH_LEN = 512;

export type FailureLocation =
  | { status: "ok"; path: string; line: number | null; column: number | null }
  | { status: "missing"; path: string; line: number | null; displayPath: string }
  | { status: "unsafe"; reason: "traversal" | "outside_lane" | "malformed"; displayPath: string }
  | { status: "none" };

export interface ResolvedTestFailure {
  name: string;
  wrongLines: string[];
  location: FailureLocation;
  fallbackText: string;
}

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/");
}

function trimTrailingSlashes(p: string): string {
  let end = p.length;
  while (end > 1 && p.charCodeAt(end - 1) === 47) end -= 1;
  return p.slice(0, end);
}

/** Validate a candidate source path and line number strictly inside `laneRoot`. */
export function resolveSafeFailureLocation(
  raw: Pick<RawFailureLocation, "rawPath" | "line" | "column">,
  laneRoot: string | null,
  knownFiles?: readonly string[] | null,
): FailureLocation {
  const rawPath = (raw.rawPath ?? "").trim();
  const displayPath = maskSecrets(rawPath).slice(0, 180);
  if (!rawPath || rawPath.length > MAX_PATH_LEN) {
    return { status: "unsafe", reason: "malformed", displayPath };
  }
  if (/[\x00-\x1f\x7f-\x9f]/.test(rawPath) || rawPath.includes("://") || rawPath.startsWith("\\\\")) {
    return { status: "unsafe", reason: "malformed", displayPath };
  }

  let normalized = normalizeSlashes(rawPath);
  const isAbs = normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized);
  if (isAbs) {
    if (!laneRoot) {
      return { status: "unsafe", reason: "outside_lane", displayPath };
    }
    const rootNorm = trimTrailingSlashes(normalizeSlashes(laneRoot));
    const prefix = rootNorm.endsWith("/") ? rootNorm : `${rootNorm}/`;
    const cmpPath = /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
    const cmpPrefix = /^[A-Za-z]:\//.test(prefix) ? prefix.toLowerCase() : prefix;
    if (!cmpPath.startsWith(cmpPrefix)) {
      return { status: "unsafe", reason: "outside_lane", displayPath };
    }
    normalized = normalized.slice(prefix.length);
  }

  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  const parts = normalized.split("/");
  const cleanParts: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      return { status: "unsafe", reason: "traversal", displayPath };
    }
    if (seg.includes(":")) {
      return { status: "unsafe", reason: "malformed", displayPath };
    }
    cleanParts.push(seg);
  }
  if (!cleanParts.length) {
    return { status: "unsafe", reason: "malformed", displayPath };
  }
  const relPath = cleanParts.join("/");
  const line = raw.line !== null && Number.isSafeInteger(raw.line) && raw.line > 0 && raw.line <= 1_000_000 ? raw.line : null;
  const column = raw.column !== null && raw.column !== undefined && Number.isSafeInteger(raw.column) && raw.column > 0 ? raw.column : null;

  if (knownFiles && knownFiles.length > 0) {
    const knownSet = new Set(knownFiles.map((f) => normalizeSlashes(f).replace(/^\.\//, "")));
    if (!knownSet.has(relPath)) {
      return { status: "missing", path: relPath, line, displayPath: maskSecrets(relPath) };
    }
  }

  return { status: "ok", path: relPath, line, column };
}

function locationScore(loc: FailureLocation): number {
  if (loc.status === "ok") return loc.line !== null ? 4 : 3;
  if (loc.status === "missing") return 2;
  if (loc.status === "unsafe") return 1;
  return 0;
}

/** Extract failing tests from `last` and pair each with its best validated source location (or safe fallback). */
export function extractTestFailures(
  last: LaneTests["last"],
  laneRoot: string | null,
  knownFiles?: readonly string[] | null,
): ResolvedTestFailure[] {
  if (!last || last.tone !== "err") return [];
  const rawLocs = extractFailureLocations(last.output ?? "");
  const resolved = rawLocs.map((raw) => ({
    raw,
    loc: resolveSafeFailureLocation(raw, laneRoot, knownFiles),
  }));

  const names = last.names.length > 0 ? last.names : last.command ? [last.command] : [];
  return names.map((name) => {
    const wrongLines = (last.wrong?.find((w) => w.name === name)?.lines ?? []).map((l) => maskSecrets(l));
    const normName = name.trim().toLowerCase();

    // Prefer candidates tied to this test name; otherwise fall back to the first validated/missing/unsafe candidate.
    const exact = resolved.filter((x) => x.raw.testName && x.raw.testName.trim().toLowerCase() === normName);
    const pool = exact.length > 0 ? exact : resolved;
    let best: FailureLocation = { status: "none" };
    for (const item of pool) {
      if (locationScore(item.loc) > locationScore(best)) best = item.loc;
    }

    // If no candidate came from output, check if the failing name itself looks like a relative file path (e.g. Jest suite failure).
    if (best.status === "none" && /\.[a-zA-Z0-9]{1,8}$/.test(name.trim()) && !name.includes(" ")) {
      best = resolveSafeFailureLocation({ rawPath: name.trim(), line: null, column: null }, laneRoot, knownFiles);
    }

    const fallbackParts = [maskSecrets(name), ...wrongLines.slice(0, 3)].filter(Boolean);
    return {
      name: maskSecrets(name),
      wrongLines,
      location: best,
      fallbackText: fallbackParts.join("\n"),
    };
  });
}

/** Build a bounded, editable repair prompt scoped strictly to this task and failing test. */
export function buildRepairPrompt(opts: {
  laneLabel: string;
  failure: ResolvedTestFailure;
  command: string;
  revision?: string;
}): string {
  const locText =
    opts.failure.location.status === "ok"
      ? opts.failure.location.line !== null
        ? `${opts.failure.location.path}:${opts.failure.location.line}`
        : opts.failure.location.path
      : opts.failure.location.status === "missing"
        ? `${opts.failure.location.path} (path not found in lane)`
        : "no validated file location in runner output";

  const lines: string[] = [
    `Fix the failing test in lane "${maskSecrets(opts.laneLabel)}" for this task:`,
    `- Test: ${opts.failure.name}`,
    `- Location: ${locText}`,
    `- Last test command: ${maskSecrets(opts.command)}`,
  ];
  if (opts.revision) lines.push(`- Revision: ${opts.revision}`);
  if (opts.failure.wrongLines.length > 0) {
    lines.push("- Runner output:");
    for (const w of opts.failure.wrongLines.slice(0, 4)) lines.push(`  ${maskSecrets(w)}`);
  }
  lines.push("Scope: repair only this failure and keep unrelated files untouched. Do not execute unverified transcript commands.");
  const joined = lines.join("\n");
  return joined.length > MAX_REPAIR_PROMPT ? `${joined.slice(0, MAX_REPAIR_PROMPT - 1)}…` : joined;
}

// ---- Per-lane rerun verification ledger (bounded, sign-out & workspace-switch safe) --------------------------------

export interface RecordedTestRun {
  runKey: string;
  command: string;
  tone: "ok" | "err" | "";
  at: number;
  revision: string;
  replayed: boolean;
  stale: boolean;
  failedNames: string[];
  summary: string;
  superseded: boolean;
  role: "initial_failure" | "retry_pass" | "failed" | "passed" | "unconfirmed" | "stale";
}

export interface PendingRerun {
  rerunId: string;
  scriptId: string;
  scriptName: string;
  command: string;
  laneDir: string;
  revision: string;
  requestedAt: number;
  afterRunAt: number;
}

export type VerificationVerdict =
  | "idle"
  | "initial_failure"
  | "waiting_rerun"
  | "retry_passed"
  | "failed"
  | "unconfirmed"
  | "stale";

export interface TestRepairLedger {
  selectedScriptId: string | null;
  initialFailure: RecordedTestRun | null;
  pendingRerun: PendingRerun | null;
  records: RecordedTestRun[];
  verdict: VerificationVerdict;
  draftText: string;
  draftTestName: string | null;
}

const EMPTY_LEDGER: TestRepairLedger = Object.freeze({
  selectedScriptId: null,
  initialFailure: null,
  pendingRerun: null,
  records: [],
  verdict: "idle",
  draftText: "",
  draftTestName: null,
});

const ledgers = new Map<string, TestRepairLedger>();
const listeners = changes();
let rerunSeq = 0;

function putLedger(chatKey: string, next: TestRepairLedger): void {
  if (!ledgers.has(chatKey) && ledgers.size >= MAX_REPAIR_LANES) {
    const oldest = ledgers.keys().next().value;
    if (oldest !== undefined) ledgers.delete(oldest);
  }
  ledgers.set(chatKey, next);
  listeners.emitSnapshot();
}

export function getTestRepairLedger(chatKey: string): TestRepairLedger {
  return ledgers.get(chatKey) ?? EMPTY_LEDGER;
}

export function useTestRepairLedger(chatKey: string): TestRepairLedger {
  return useSyncExternalStore(
    listeners.subscribe,
    () => getTestRepairLedger(chatKey),
    () => EMPTY_LEDGER,
  );
}

/** Explicitly bind a saved script ID to this lane (never auto-binds transcript text). */
export function selectLaneScript(chatKey: string, scriptId: string | null): void {
  const cur = getTestRepairLedger(chatKey);
  if (cur.selectedScriptId === scriptId) return;
  putLedger(chatKey, { ...cur, selectedScriptId: scriptId });
}

/** Record that an explicitly validated saved script was dispatched to the terminal.
 *  Sending a command alone NEVER marks a test run as passed. */
export function recordPendingRerun(
  chatKey: string,
  info: Omit<PendingRerun, "rerunId">,
): PendingRerun {
  const cur = getTestRepairLedger(chatKey);
  const pending: PendingRerun = { ...info, rerunId: `rerun-${++rerunSeq}` };
  putLedger(chatKey, {
    ...cur,
    pendingRerun: pending,
    verdict: "waiting_rerun",
  });
  return pending;
}

/** Update the editable repair prompt draft for this lane (bounded to `MAX_REPAIR_PROMPT`). */
export function setRepairDraft(chatKey: string, text: string, testName: string | null): void {
  const cur = getTestRepairLedger(chatKey);
  const bounded = text.length > MAX_REPAIR_PROMPT ? text.slice(0, MAX_REPAIR_PROMPT) : text;
  if (cur.draftText === bounded && cur.draftTestName === testName) return;
  putLedger(chatKey, { ...cur, draftText: bounded, draftTestName: testName });
}

const PENDING_REV_SUFFIX = ":pending";
const CLEAN_REV_SUFFIX = ":clean";
const REPAIR_RELOAD_PREFIX_RE = /^repair:r(\d+):/;

function repairReloadOf(rev: string): string | null {
  const match = REPAIR_RELOAD_PREFIX_RE.exec(rev);
  return match ? match[1] : null;
}

function hasReloadMismatch(prevRev: string, nextRev: string): boolean {
  const prev = repairReloadOf(prevRev);
  const next = repairReloadOf(nextRev);
  return prev !== null && next !== null && prev !== next;
}

/** Build a deterministic revision token for test-repair verification from actual diff state and preview reloads,
 *  decoupled from transient turn-lifecycle markers (such as `run -> idle` when a turn ends).
 *  Hashes the full diff signature with SHA-256 so edits in later files past 24 characters are never truncated away,
 *  and marks the token `:pending` while an async or throttled folder read has not yet settled. */
export function buildRepairRevision(opts: { diffSig: string; reloads: number; pending: boolean }): string {
  const base = opts.diffSig
    ? `repair:r${opts.reloads}:${sha256Hex(opts.diffSig)}`
    : `repair:r${opts.reloads}${CLEAN_REV_SUFFIX}`;
  return opts.pending ? `${base}${PENDING_REV_SUFFIX}` : base;
}

export interface ObservedRunInput {
  last: LaneTests["last"];
  stale: boolean;
  revision: string;
  summaryText: string;
}

/** Reconcile an observed `LaneTests` snapshot against this lane's verification ledger.
 *  Attaches results strictly to matching run timestamps and revisions, retains `initialFailure`,
 *  labels earlier runs `superseded`, and distinguishes a verified `retry_passed` from stale or unconfirmed runs. */
export function reconcileTestRun(chatKey: string, obs: ObservedRunInput): TestRepairLedger {
  const cur = getTestRepairLedger(chatKey);
  const last = obs.last;
  if (!last) return cur;

  const runKey = `${last.at}:${last.tone}:${last.command}:${last.replayed ? "r" : "l"}`;
  const existing = cur.records.find((r) => r.runKey === runKey);
  const existingPending = Boolean(existing?.revision.endsWith(PENDING_REV_SUFFIX));
  const obsPending = obs.revision.endsWith(PENDING_REV_SUFFIX);
  const reloadChanged = Boolean(existing && hasReloadMismatch(existing.revision, obs.revision));

  // Upgrade placeholder revisions (`:pending` while a folder read settles, or `:clean` on initial hydration)
  // only when the run is live, non-stale, and preview reloads have not changed.
  const hydratedFromClean = Boolean(
    existing &&
      !existing.stale &&
      !obs.stale &&
      !last.replayed &&
      !reloadChanged &&
      existing.revision !== obs.revision &&
      (existingPending ||
        (existing.revision.endsWith(CLEAN_REV_SUFFIX) &&
          !obsPending &&
          !obs.revision.endsWith(CLEAN_REV_SUFFIX))),
  );

  // While a background folder re-read runs (for example after `turn.end` or pane remount), keep an already-settled
  // revision intact rather than falsely marking stale or downgrading it to `:pending`. Stale/replayed/reload signals
  // still fail closed immediately, and once the read settles any real diff change marks stale.
  const awaitingSettledRead = Boolean(
    existing &&
      !existing.stale &&
      !obs.stale &&
      !last.replayed &&
      !reloadChanged &&
      !existingPending &&
      obsPending,
  );

  const revisionMoved = Boolean(
    existing && existing.revision !== obs.revision && !hydratedFromClean && !awaitingSettledRead,
  );
  const isStaleNow = Boolean(existing?.stale) || obs.stale || Boolean(last.replayed) || revisionMoved;

  // If this exact run is already recorded, upgrade placeholder revisions on folder hydration,
  // hold settled revisions during background re-reads, or mark stale when files changed or revision moved.
  if (existing) {
    if (hydratedFromClean) {
      const upgraded = cur.records.map((r) => (r.runKey === runKey ? { ...r, revision: obs.revision } : r));
      const nextInit =
        cur.initialFailure && cur.initialFailure.runKey === runKey
          ? { ...cur.initialFailure, revision: obs.revision }
          : cur.initialFailure;
      const next: TestRepairLedger = { ...cur, initialFailure: nextInit, records: upgraded };
      putLedger(chatKey, next);
      return next;
    }
    if (existing.stale === isStaleNow && (!isStaleNow || cur.verdict === "stale" || cur.verdict === "waiting_rerun")) {
      return cur;
    }
    const updatedRecords = cur.records.map((r) =>
      r.runKey === runKey ? { ...r, stale: isStaleNow, role: isStaleNow ? ("stale" as const) : r.role } : r,
    );
    const nextVerdict: VerificationVerdict =
      cur.pendingRerun && last.at <= cur.pendingRerun.afterRunAt
        ? "waiting_rerun"
        : isStaleNow
          ? "stale"
          : cur.verdict;
    const next: TestRepairLedger = { ...cur, records: updatedRecords, verdict: nextVerdict };
    putLedger(chatKey, next);
    return next;
  }

  // New run observed: attach strictly to current revision and decide role + verdict.
  const pending = cur.pendingRerun;
  const matchesPending = Boolean(pending && last.at > pending.afterRunAt && !last.replayed);
  const isFreshLive = !obs.stale && !last.replayed;

  let initialFailure = cur.initialFailure;
  let role: RecordedTestRun["role"];
  let verdict: VerificationVerdict;
  let nextPending: PendingRerun | null = pending;

  if (last.tone === "err") {
    const isInitial = initialFailure === null;
    role = isInitial ? "initial_failure" : isStaleNow ? "stale" : "failed";
    verdict = isStaleNow ? "stale" : isInitial ? "initial_failure" : "failed";
    if (matchesPending) nextPending = null;
  } else if (last.tone === "ok") {
    if (!isFreshLive) {
      role = "stale";
      verdict = "stale";
      if (matchesPending) nextPending = null;
    } else if (initialFailure !== null && last.at > initialFailure.at && (!pending || matchesPending)) {
      role = "retry_pass";
      verdict = "retry_passed";
      nextPending = null;
    } else if (pending && !matchesPending) {
      // Observed pass predates the dispatched rerun; keep waiting for the rerun's result.
      role = "passed";
      verdict = "waiting_rerun";
    } else {
      role = "passed";
      verdict = "idle";
      nextPending = null;
    }
  } else {
    // Unknown / malformed runner output: never counts as pass.
    role = isStaleNow ? "stale" : "unconfirmed";
    verdict = isStaleNow ? "stale" : "unconfirmed";
    if (matchesPending) nextPending = null;
  }

  const record: RecordedTestRun = {
    runKey,
    command: maskSecrets(last.command),
    tone: last.tone,
    at: last.at,
    revision: obs.revision,
    replayed: Boolean(last.replayed),
    stale: isStaleNow,
    failedNames: last.names.map(maskSecrets),
    summary: maskSecrets(obs.summaryText),
    superseded: false,
    role,
  };

  if (last.tone === "err" && initialFailure === null) {
    initialFailure = record;
  }

  // Any earlier record is now superseded by this newer observed run.
  const prevMarked = cur.records.map((r) => ({ ...r, superseded: true }));
  const nextRecords = [...prevMarked, record].slice(-MAX_RUN_HISTORY);

  const next: TestRepairLedger = {
    ...cur,
    initialFailure,
    pendingRerun: nextPending,
    records: nextRecords,
    verdict,
  };
  putLedger(chatKey, next);
  return next;
}

export function clearAllTestRepairState(): void {
  if (ledgers.size === 0) return;
  ledgers.clear();
  listeners.emitSnapshot();
}

onDraftGen(clearAllTestRepairState);
onShopMoved(clearAllTestRepairState);
