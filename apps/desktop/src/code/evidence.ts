// Review evidence for a lane (UX E01, #1116): ties local tests, folder state, remote CI checks, freshness and the active
// account to one exact commit revision. Pure: it reads no store, makes no host call and never triggers a merge or release.
//
// Invariant: Verified holds ONLY when every proof names the same commit revision, every read is strictly younger than
// `PULLS_MAX_AGE` (5 minutes) and not in the future, local tests passed in this session (not replayed, not edited in the
// app's editor after the run) with zero unsaved editor buffers, the folder is confirmed clean, a pull request exists with
// remote checks all passed (`total > 0 && failed === 0 && pending === 0 && passed === total`), and the active account made
// the remote read (GitHub only; GitLab has no active account confirmation yet). Every failure is named in `gaps`.
import { PULLS_MAX_AGE } from "../tasks/pulls";
import type { CliSource, PullReady } from "../tasks/types";
import type { LaneStatus } from "./lane";

const HEAD_HEX = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** True when `head` is a full 40-char SHA-1 or 64-char SHA-256 lowercase hex commit hash. */
export const isHeadHash = (head: unknown): head is string => typeof head === "string" && HEAD_HEX.test(head);

/** Short 7-character display prefix of a commit hash, or "" when absent. */
export const shortHead = (head: string | null | undefined): string => (head ? head.slice(0, 7) : "");

/** True when `n` is a safe non-negative integer (rejects NaN, undefined, floats, negative numbers, and unsafe ints). */
export const isNonNegInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** True when a file in the lane's folder was saved in the app's editor after the last local test run finished. */
export const isEditedAfterRun = (ranAt: number | null | undefined, savedAt: number | null | undefined): boolean =>
  typeof savedAt === "number" &&
  Number.isFinite(savedAt) &&
  (typeof ranAt !== "number" || !Number.isFinite(ranAt) || savedAt > ranAt);

/** Each missing or failed condition that prevents a lane from being Verified. */
export type EvidenceGap =
  | "local_not_checked"
  | "local_replayed"
  | "local_edited_after_run"
  | "unsaved_buffers"
  | "folder_unread"
  | "folder_dirty"
  | "folder_clean_unknown"
  | "folder_head_unknown"
  | "folder_stale"
  | "no_pull"
  | "remote_unread"
  | "remote_head_unknown"
  | "head_mismatch"
  | "checks_unknown"
  | "checks_empty"
  | "checks_failed"
  | "checks_pending"
  | "checks_incomplete"
  | "remote_stale"
  | "gitlab_account_unsupported"
  | "account_unknown"
  | "account_changed";

/** Snapshot of the lane's folder from `lane_remote` with the timestamp when it was read. */
export interface FolderProof {
  head: string | null;
  clean: boolean | null;
  readAt: number;
}

/** Snapshot of the pull request's readiness read with the timestamp and account that performed it. */
export interface RemoteProof {
  said: Pick<PullReady, "head" | "checks" | "review" | "mergeable" | "status">;
  readAt: number;
  /** The account (`<login>@<host>`) that made this read; null when unknown or not authenticated via GitHub. */
  account: string | null;
}

export interface LaneEvidenceInput {
  status: LaneStatus;
  replayed: boolean;
  /** When the last local test run finished (ms), or null if no run is recorded. */
  ranAt: number | null;
  /** When a file in the lane's folder was last saved in the app's editor (ms), or null if none was saved. */
  savedAt: number | null;
  unsaved: number;
  folder: FolderProof | null;
  /** Whether the lane has an open pull/merge request. */
  hasPull: boolean;
  /** Pull/merge request host (`"github"` or `"gitlab"`), or null when there is no pull request. */
  remoteSource: CliSource | null;
  ready: RemoteProof | null;
  activeAccount: string | null;
  now: number;
}

export type LaneEvidence = { verified: true; head: string } | { verified: false; gaps: EvidenceGap[] };

/** Whether a read taken at `at` is fresh at wall time `now`: `0 <= now - at < PULLS_MAX_AGE`. */
export const isReadFresh = (at: number, now: number): boolean => {
  const age = now - at;
  return Number.isFinite(age) && age >= 0 && age < PULLS_MAX_AGE;
};

/** Earliest wall-clock timestamp (ms) at which any currently fresh read expires, or null when none is fresh. */
export function evidenceExpiry(
  folder: Pick<FolderProof, "readAt"> | null,
  ready: Pick<RemoteProof, "readAt"> | null,
  now: number,
): number | null {
  let soonest: number | null = null;
  for (const r of [folder, ready]) {
    if (!r || !isReadFresh(r.readAt, now)) continue;
    const at = r.readAt + PULLS_MAX_AGE;
    if (soonest === null || at < soonest) soonest = at;
  }
  return soonest;
}

/** Evaluates whether a lane's local and remote proofs satisfy the current revision invariant. */
export function laneEvidence(i: LaneEvidenceInput): LaneEvidence {
  const gaps: EvidenceGap[] = [];

  if (i.status !== "checked") gaps.push("local_not_checked");
  if (i.replayed) gaps.push("local_replayed");
  if (i.status === "checked" && isEditedAfterRun(i.ranAt, i.savedAt)) gaps.push("local_edited_after_run");
  if (!Number.isInteger(i.unsaved) || i.unsaved !== 0) gaps.push("unsaved_buffers");

  const folderHead = i.folder && isHeadHash(i.folder.head) ? i.folder.head : null;
  if (!i.folder) {
    gaps.push("folder_unread");
  } else {
    if (!isReadFresh(i.folder.readAt, i.now)) gaps.push("folder_stale");
    if (i.folder.clean === false) gaps.push("folder_dirty");
    else if (i.folder.clean !== true) gaps.push("folder_clean_unknown");
    if (!folderHead) gaps.push("folder_head_unknown");
  }

  const remoteHead = i.ready && isHeadHash(i.ready.said.head) ? i.ready.said.head : null;
  if (!i.hasPull) {
    gaps.push("no_pull");
  } else if (!i.ready) {
    gaps.push("remote_unread");
    if (i.remoteSource === "gitlab") gaps.push("gitlab_account_unsupported");
  } else {
    if (!isReadFresh(i.ready.readAt, i.now)) gaps.push("remote_stale");
    if (!remoteHead) gaps.push("remote_head_unknown");

    const c = i.ready.said.checks;
    if (!c || !isNonNegInt(c.total) || !isNonNegInt(c.passed) || !isNonNegInt(c.failed) || !isNonNegInt(c.pending)) {
      gaps.push("checks_unknown");
    } else if (c.total === 0) {
      gaps.push("checks_empty");
    } else if (!(c.total > 0 && c.failed === 0 && c.pending === 0 && c.passed === c.total)) {
      if (c.failed > 0) gaps.push("checks_failed");
      if (c.pending > 0) gaps.push("checks_pending");
      if (c.failed === 0 && c.pending === 0 && c.passed !== c.total) gaps.push("checks_incomplete");
    }

    if (i.remoteSource === "gitlab") {
      gaps.push("gitlab_account_unsupported");
    } else if (!i.ready.account || !i.activeAccount) {
      gaps.push("account_unknown");
    } else if (i.ready.account !== i.activeAccount) {
      gaps.push("account_changed");
    }
  }

  if (folderHead && remoteHead && folderHead !== remoteHead) {
    gaps.push("head_mismatch");
  }

  if (gaps.length === 0 && folderHead) {
    return { verified: true, head: folderHead };
  }
  return { verified: false, gaps };
}
