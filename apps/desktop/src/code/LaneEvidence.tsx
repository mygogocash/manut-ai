// Review evidence panel for an expanded lane row (UX E01, #1116): mounted only inside `lane-details`.
// Display-only: it reads the folder's HEAD and cleanliness (`laneRemote`), unsaved editor buffers and last editor save
// timestamp (`useUnsavedIn`, `useSavedAt`), the active account (`ghAccounts`), and the pull request's per-revision
// readiness (`readReady` / `readReadyForced` / `readyFor`). It never calls `mergeStart`, never merges and never releases.
//
// Reads happen on mount, on window focus, when the lane's status or unsaved count changes, and when the person presses
// "Check again" (`readReadyForced`, the one exception to the 5-minute throttle, writing back into the shared cache so
// focus refreshes never overwrite a fresher answer with an older cached read). `useOwnerClock` re-renders when the
// earliest fresh read hits `PULLS_MAX_AGE` so Verified clears on time without polling the host. Every async read carries
// a generation ref and its target key so late answers after unmount or a worktree/pull switch are dropped (CodeRabbit
// rules 1 and 5).
import { Button, Tag } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import { getHost } from "../sessions/host";
import { taskHost, type TaskHost } from "../tasks/host";
import { readReady, readReadyForced, readyFailed, readyFor, usePullsVersion } from "../tasks/pulls";
import { useSavedAt, useUnsavedIn } from "./editBuffers";
import {
  evidenceExpiry,
  isNonNegInt,
  laneEvidence,
  shortHead,
  type EvidenceGap,
  type FolderProof,
  type RemoteProof,
} from "./evidence";
import type { LaneRow } from "./Lanes";
import { laneMarkOf, markWords } from "./laneMark";
import type { ReadsLaneRemote } from "./laneRemote";
import { activeAccount, useOwnerClock } from "./ownerButton";

export interface LaneEvidenceViewProps {
  row: Pick<LaneRow, "branch" | "status" | "passed" | "replayed" | "ranAt" | "pull" | "helper" | "worktree" | "dir">;
  unsaved: number;
  savedAt?: number | null;
  folder: FolderProof | null;
  folderLoading?: boolean;
  folderFailed?: boolean;
  remote: RemoteProof | null;
  remoteLoading?: boolean;
  remoteFailed: boolean;
  activeAccount: string | null;
  now: number;
  checking: boolean;
  onCheckAgain: () => void;
}

const GAP_KEY: Readonly<Record<EvidenceGap, Key>> = {
  local_not_checked: "lane.evidence.gap.local_not_checked",
  local_replayed: "lane.evidence.gap.local_replayed",
  local_edited_after_run: "lane.evidence.gap.local_edited_after_run",
  unsaved_buffers: "lane.evidence.gap.unsaved_buffers",
  folder_unread: "lane.evidence.gap.folder_unread",
  folder_dirty: "lane.evidence.gap.folder_dirty",
  folder_clean_unknown: "lane.evidence.gap.folder_clean_unknown",
  folder_head_unknown: "lane.evidence.gap.folder_head_unknown",
  folder_stale: "lane.evidence.gap.folder_stale",
  no_pull: "lane.evidence.gap.no_pull",
  remote_unread: "lane.evidence.gap.remote_unread",
  remote_head_unknown: "lane.evidence.gap.remote_head_unknown",
  head_mismatch: "lane.evidence.gap.head_mismatch",
  checks_unknown: "lane.evidence.gap.checks_unknown",
  checks_empty: "lane.evidence.gap.checks_empty",
  checks_failed: "lane.evidence.gap.checks_failed",
  checks_pending: "lane.evidence.gap.checks_pending",
  checks_incomplete: "lane.evidence.gap.checks_incomplete",
  remote_stale: "lane.evidence.gap.remote_stale",
  gitlab_account_unsupported: "lane.evidence.gap.gitlab_account_unsupported",
  account_unknown: "lane.evidence.gap.account_unknown",
  account_changed: "lane.evidence.gap.account_changed",
};

function reviewLabel(remote: RemoteProof | null, pull: LaneRow["pull"]): string | null {
  const r = remote?.said.review ?? (pull?.review || null);
  switch (r) {
    case "approved":
      return t("lane.evidence.reviewApproved");
    case "changes":
      return t("lane.evidence.reviewChanges");
    case "required":
      return t("lane.evidence.reviewRequired");
    case "none":
      return t("lane.evidence.reviewNone");
    default:
      return null;
  }
}

function conflictLabel(remote: RemoteProof | null, pull: LaneRow["pull"]): string | null {
  if (remote) {
    const m = remote.said.mergeable;
    const st = remote.said.status;
    if (m === "CONFLICTING" || st === "DIRTY" || st === "conflict") return t("lane.evidence.conflictYes");
    if (m === "MERGEABLE" || st === "CLEAN" || st === "HAS_HOOKS" || st === "mergeable") return t("lane.evidence.conflictNo");
    return t("lane.evidence.conflictUnknown");
  }
  if (pull?.conflict === true) return t("lane.evidence.conflictYes");
  if (pull?.conflict === false) return t("lane.evidence.conflictNo");
  return null;
}

function remoteChecksSummary(remote: RemoteProof | null, remoteFailed: boolean, hasPull: boolean, remoteLoading: boolean): string {
  if (!hasPull) return t("lane.evidence.remoteNone");
  if (!remote) {
    if (remoteLoading) return t("lane.evidence.checking");
    return remoteFailed ? t("lane.evidence.remoteFailed") : t("lane.evidence.remoteUnread");
  }
  const c = remote.said.checks;
  if (!c || !isNonNegInt(c.total) || !isNonNegInt(c.passed) || !isNonNegInt(c.failed) || !isNonNegInt(c.pending)) {
    return t("lane.evidence.checksUnknown");
  }
  if (c.total === 0) return t("lane.evidence.checksNone");
  return t("lane.evidence.checksCount", { passed: c.passed, total: c.total });
}

/** Pure view of the review evidence panel; takes every proof as props so tests can exercise every state without I/O. */
export function LaneEvidenceView({
  row,
  unsaved,
  savedAt = null,
  folder,
  folderLoading = false,
  folderFailed = false,
  remote,
  remoteLoading = false,
  remoteFailed,
  activeAccount: acct,
  now,
  checking,
  onCheckAgain,
}: LaneEvidenceViewProps) {
  const regionLabel = row.branch ? t("lane.evidence.headingFor", { branch: row.branch.name }) : t("lane.evidence.heading");
  const hasOwnFolder = !!(row.worktree ?? row.dir);

  // Helper lanes and lanes without their own folder cannot produce revision-bound evidence: explain clearly in one line.
  if (row.helper || !hasOwnFolder) {
    return (
      <section
        className="lane-evidence"
        aria-label={regionLabel}
        data-testid="lane-evidence"
        data-verified="false"
      >
        <div className="lane-evidence-head">
          <span className="lane-evidence-status" role="status" aria-live="polite" data-testid="lane-evidence-status">
            <Tag tone="wait" testId="lane-evidence-verdict">
              {t("lane.evidence.notVerified")}
            </Tag>
          </span>
        </div>
        <p className="lane-evidence-note" data-testid="lane-evidence-unavailable">
          {t(row.helper ? "lane.evidence.helperUnavailable" : "lane.evidence.noFolderUnavailable")}
        </p>
      </section>
    );
  }

  const result = laneEvidence({
    status: row.status,
    replayed: row.replayed === true,
    ranAt: row.ranAt ?? null,
    savedAt,
    unsaved,
    folder,
    hasPull: !!row.pull,
    remoteSource: row.pull?.source ?? null,
    ready: remote,
    activeAccount: acct,
    now,
  });

  const initialLoading = (folderLoading && !folder) || (!!row.pull && remoteLoading && !remote);
  const visibleGaps = result.verified
    ? []
    : result.gaps.filter((g) => !(g === "folder_unread" && folderLoading) && !(g === "remote_unread" && remoteLoading));

  // When Check again fails while an earlier proof exists, keep the earlier proof and announce the failure with its time (CodeRabbit rule 2).
  const retryFailedAt =
    remoteFailed && remote && folderFailed && folder
      ? Math.min(remote.readAt, folder.readAt)
      : remoteFailed && remote
        ? remote.readAt
        : folderFailed && folder
          ? folder.readAt
          : null;
  const retryNotice = retryFailedAt !== null ? t("lane.evidence.retryFailed", { time: hhmm(new Date(retryFailedAt)) }) : null;

  const folderShort = shortHead(folder?.head);
  const remoteShort = shortHead(remote?.said.head);
  const cleanState: "clean" | "unsaved" | "dirty" | "loading" | "unknown" =
    unsaved > 0
      ? "unsaved"
      : folder?.clean === false
        ? "dirty"
        : folder?.clean === true
          ? "clean"
          : folderLoading && !folder
            ? "loading"
            : "unknown";
  const cleanWord =
    cleanState === "clean"
      ? t("lane.evidence.clean")
      : cleanState === "unsaved"
        ? t("lane.evidence.unsaved")
        : cleanState === "dirty"
          ? t("lane.evidence.dirty")
          : cleanState === "loading"
            ? t("lane.evidence.reading")
            : t("lane.evidence.cleanUnknown");

  const localWords = row.replayed
    ? t("lane.evidence.localReplayed")
    : markWords(laneMarkOf(row.status, false, null, row.passed));

  const remoteHostLabel = row.pull?.source === "gitlab" ? t("lane.evidence.gitlabLabel") : t("lane.evidence.githubLabel");
  const remoteChecks = remoteChecksSummary(remote, remoteFailed, !!row.pull, remoteLoading);
  const review = row.pull ? reviewLabel(remote, row.pull) : null;
  const conflict = row.pull ? conflictLabel(remote, row.pull) : null;

  return (
    <section
      className="lane-evidence"
      aria-label={regionLabel}
      data-testid="lane-evidence"
      data-verified={result.verified ? "true" : "false"}
      data-loading={initialLoading ? "true" : undefined}
    >
      <div className="lane-evidence-head">
        <span className="lane-evidence-status" role="status" aria-live="polite" data-testid="lane-evidence-status">
          <Tag tone={result.verified ? "ok" : "wait"} testId="lane-evidence-verdict">
            {initialLoading ? t("lane.evidence.checking") : t(result.verified ? "lane.evidence.verified" : "lane.evidence.notVerified")}
          </Tag>
          {retryNotice && (
            <span className="lane-evidence-notice" data-testid="lane-evidence-retry-failed">
              {retryNotice}
            </span>
          )}
        </span>
        <span className="lane-evidence-meta mono" data-testid="lane-evidence-branch">
          {row.branch ? t("lane.evidence.branch", { branch: row.branch.name }) : t("lane.evidence.noBranch")}
        </span>
        <span className="lane-evidence-meta mono" data-testid="lane-evidence-head">
          {folderLoading && !folder
            ? t("lane.evidence.reading")
            : folderShort
              ? t("lane.evidence.head", { head: folderShort })
              : t("lane.evidence.headUnknown")}
        </span>
        <span className="lane-evidence-clean" data-testid="lane-evidence-clean" data-state={cleanState}>
          {cleanWord}
        </span>
        {folder && (
          <span className="lane-evidence-meta" data-testid="lane-evidence-folder-at">
            {t("lane.evidence.refreshed", { time: hhmm(new Date(folder.readAt)) })}
          </span>
        )}
        <Button
          kind="secondary"
          className="lane-evidence-again"
          busy={checking}
          busyLabel={t("lane.evidence.checking")}
          onClick={onCheckAgain}
          testId="lane-evidence-check"
        >
          {t("lane.evidence.checkAgain")}
        </Button>
      </div>

      <dl className="lane-evidence-rows">
        <div className="lane-evidence-row" data-testid="lane-evidence-local">
          <dt>{t("lane.evidence.localLabel")}</dt>
          <dd>
            <span>{localWords}</span>
            {row.ranAt !== undefined && !row.replayed && (
              <span className="mut lane-evidence-at" data-testid="lane-evidence-local-at">
                {" · "}
                {t("lane.evidence.ranAt", { time: hhmm(new Date(row.ranAt)) })}
              </span>
            )}
          </dd>
        </div>

        <div className="lane-evidence-row" data-testid="lane-evidence-remote">
          <dt>{remoteHostLabel}</dt>
          <dd>
            {row.pull && (
              <>
                <span className="mono lane-evidence-rev" data-testid="lane-evidence-remote-rev">
                  {remoteShort ? t("lane.evidence.rev", { rev: remoteShort }) : t("lane.evidence.revUnknown")}
                </span>
                {" · "}
              </>
            )}
            <span>{remoteChecks}</span>
            {review && (
              <span className="mut" data-testid="lane-evidence-review">
                {" · "}
                {review}
              </span>
            )}
            {conflict && (
              <span className="mut" data-testid="lane-evidence-conflict">
                {" · "}
                {conflict}
              </span>
            )}
            {remote && (
              <span className="mut lane-evidence-at" data-testid="lane-evidence-remote-at">
                {" · "}
                {t("lane.evidence.refreshed", { time: hhmm(new Date(remote.readAt)) })}
              </span>
            )}
          </dd>
        </div>

        <div className="lane-evidence-row" data-testid="lane-evidence-deployment">
          <dt>{t("lane.evidence.deploymentLabel")}</dt>
          <dd>{t("lane.evidence.deploymentNone")}</dd>
        </div>
      </dl>

      {!result.verified && visibleGaps.length > 0 && (
        <ul className="lane-evidence-gaps" data-testid="lane-evidence-gaps">
          {visibleGaps.map((g) => (
            <li key={g} data-gap={g}>
              {t(GAP_KEY[g])}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface LaneEvidenceProps {
  row: Pick<LaneRow, "id" | "dir" | "folder" | "worktree" | "branch" | "status" | "passed" | "replayed" | "ranAt" | "pull" | "helper">;
  /** Optional host overrides for unit tests. */
  remoteHost?: Partial<ReadsLaneRemote>;
  tasksHost?: TaskHost;
}

/** Mounted only inside `lane-details`: manages live reads, expiry clock, focus refreshes and stale-read guards. */
export function LaneEvidence({ row, remoteHost, tasksHost }: LaneEvidenceProps) {
  usePullsVersion();
  const sessionHost = remoteHost ?? getHost();
  const tasks = tasksHost ?? taskHost();

  const worktree = row.worktree ?? row.dir ?? null;
  const unavailable = !!row.helper || !worktree;
  const bufferDir = row.dir ?? row.worktree ?? row.folder ?? null;
  const unsaved = useUnsavedIn(bufferDir);
  const savedAt = useSavedAt(bufferDir);

  const pull = row.pull ?? null;
  const pullSource = pull?.source ?? null;
  const pullRepo = pull?.repo ?? "";
  const pullNumber = pull?.number ?? 0;
  const pullKey = pullSource ? `${pullSource}:${pullRepo}#${pullNumber}` : "";

  const [folderState, setFolderState] = useState<{ for: string; proof: FolderProof | null; settled: boolean; failed: boolean }>({
    for: "",
    proof: null,
    settled: false,
    failed: false,
  });
  const [acctState, setAcctState] = useState<{ for: string; known: boolean; id: string | null }>({
    for: "",
    known: false,
    id: null,
  });
  const [remoteSettled, setRemoteSettled] = useState<{ for: string; done: boolean }>({ for: "", done: false });
  const [checking, setChecking] = useState(false);

  // One generation counter ref for every async read in this panel: unmount, worktree/pull change or a newer read invalidates all older ones.
  const gens = useRef({ read: 0, check: 0 });
  const targetRef = useRef({ worktree: worktree ?? "", pullKey });
  targetRef.current = { worktree: worktree ?? "", pullKey };

  const folder = worktree && folderState.for === worktree ? folderState.proof : null;
  const folderFailed = worktree && folderState.for === worktree ? folderState.failed : false;
  const folderLoading = !unavailable && !!sessionHost.laneRemote && (folderState.for !== worktree || !folderState.settled);

  // Derive remote proof directly from the shared pulls cache (`readyFor` / `readyFailed`) so Check again and focus refreshes stay in sync.
  const acctKnown = !pullSource ? true : pullSource === "gitlab" ? true : acctState.for === pullKey && acctState.known;
  const activeAcct = pullSource === "github" && acctKnown ? acctState.id : null;
  const kept = pullSource && acctKnown ? readyFor(pullSource, pullRepo, pullNumber, activeAcct ?? undefined) : null;
  const remote: RemoteProof | null = kept
    ? { said: kept.said, readAt: kept.readAt, account: pullSource === "github" ? activeAcct : null }
    : null;
  const remoteFailed = pullSource && acctKnown ? readyFailed(pullSource, pullRepo, pullNumber, activeAcct ?? undefined) : false;
  const remoteLoading = !unavailable && !!pullSource && !remote && !remoteFailed && (!acctKnown || remoteSettled.for !== pullKey || !remoteSettled.done);

  const refresh = useCallback(
    async (opts: { freshAccount: boolean; forceRemote: boolean }) => {
      if (unavailable) return;
      const box = gens.current;
      const my = ++box.read;
      const myCheck = opts.forceRemote ? ++box.check : 0;
      const myWorktree = worktree ?? "";
      const myPullKey = pullKey;
      const stale = () =>
        box.read !== my || targetRef.current.worktree !== myWorktree || targetRef.current.pullKey !== myPullKey;

      if (opts.forceRemote) setChecking(true);
      try {
        const folderTask = (async () => {
          if (!myWorktree || !sessionHost.laneRemote) return;
          const at = Date.now();
          try {
            const r = await sessionHost.laneRemote(myWorktree);
            if (stale()) return;
            if (r) {
              setFolderState({ for: myWorktree, proof: { head: r.head, clean: r.clean, readAt: at }, settled: true, failed: false });
            } else {
              setFolderState((prev) => ({
                for: myWorktree,
                proof: prev.for === myWorktree ? prev.proof : null,
                settled: true,
                failed: true,
              }));
            }
          } catch {
            if (stale()) return;
            // Keep prior folder proof on error rather than replacing it with an empty claim.
            setFolderState((prev) => ({
              for: myWorktree,
              proof: prev.for === myWorktree ? prev.proof : null,
              settled: true,
              failed: true,
            }));
          }
        })();

        const remoteTask = (async () => {
          if (!pullSource || !myPullKey) return;
          let acct: string | null = null;
          if (pullSource === "github") {
            try {
              const list = await tasks.ghAccounts(opts.freshAccount);
              if (stale()) return;
              acct = activeAccount(pullSource, list) ?? null;
            } catch {
              if (stale()) return;
              acct = null;
            }
            setAcctState({ for: myPullKey, known: true, id: acct });
          }

          const at = Date.now();
          if (opts.forceRemote) {
            await readReadyForced(tasks, pullSource, pullRepo, pullNumber, at, acct ?? undefined);
          } else {
            await readReady(tasks, pullSource, pullRepo, pullNumber, at, acct ?? undefined);
          }
          if (stale()) return;
          setRemoteSettled({ for: myPullKey, done: true });
        })();

        await Promise.all([folderTask, remoteTask]);
      } finally {
        if (opts.forceRemote && box.check === myCheck) setChecking(false);
      }
    },
    [unavailable, worktree, pullKey, pullSource, pullRepo, pullNumber, sessionHost, tasks],
  );

  // Read on mount, on worktree/pull switch, and whenever status or unsaved count changes; invalidate in-flight reads on cleanup.
  useEffect(() => {
    if (unavailable) return;
    const box = gens.current;
    setChecking(false);
    void refresh({ freshAccount: false, forceRemote: false });
    return () => {
      box.read++;
      box.check++;
    };
  }, [refresh, unavailable, row.status, unsaved]);

  // Read again on window focus (with fresh account check so account switches clear Verified).
  useEffect(() => {
    if (unavailable) return;
    const back = () => {
      void refresh({ freshAccount: true, forceRemote: false });
    };
    window.addEventListener("focus", back);
    return () => {
      window.removeEventListener("focus", back);
    };
  }, [refresh, unavailable]);

  const now = useOwnerClock(unavailable ? null : evidenceExpiry(folder, remote, Date.now()));

  return (
    <LaneEvidenceView
      row={row}
      unsaved={unsaved}
      savedAt={savedAt}
      folder={folder}
      folderLoading={folderLoading}
      folderFailed={folderFailed}
      remote={remote}
      remoteLoading={remoteLoading}
      remoteFailed={remoteFailed}
      activeAccount={activeAcct}
      now={now}
      checking={checking}
      onCheckAgain={() => void refresh({ freshAccount: true, forceRemote: true })}
    />
  );
}
