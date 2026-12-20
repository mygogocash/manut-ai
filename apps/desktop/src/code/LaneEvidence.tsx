// Review evidence panel for an expanded lane row (UX E01, #1116): mounted only inside `lane-details`.
// Display-only: it reads the folder's HEAD and cleanliness (`laneRemote`), unsaved editor buffers (`useUnsavedIn`),
// the active account (`ghAccounts`), and the pull request's per-revision readiness (`readReady` / `ready`).
// It never calls `mergeStart`, never merges and never releases.
//
// Reads happen on mount, on window focus / visibility return, when the lane's status or unsaved count changes, and when
// the person presses "Check again". A local timer re-renders when the earliest fresh read hits `PULLS_MAX_AGE` so
// Verified clears on time without polling the host. Every async read carries a generation ref and its target key so
// late answers after unmount or a worktree/pull switch are dropped (CodeRabbit rules 1 and 5).
import { Button, Tag } from "@manut/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import { getHost } from "../sessions/host";
import { taskHost, type TaskHost } from "../tasks/host";
import { readReady, readyFailed, readyFor, usePullsVersion } from "../tasks/pulls";
import { completeReady } from "../tasks/types";
import { useUnsavedIn } from "./editBuffers";
import { evidenceExpiry, laneEvidence, shortHead, type EvidenceGap, type FolderProof, type RemoteProof } from "./evidence";
import type { LaneRow } from "./Lanes";
import { laneMarkOf, markWords } from "./laneMark";
import type { ReadsLaneRemote } from "./laneRemote";
import { activeAccount, armOwnerTimer } from "./ownerButton";

export interface LaneEvidenceViewProps {
  row: Pick<LaneRow, "branch" | "status" | "passed" | "replayed" | "pull">;
  unsaved: number;
  folder: FolderProof | null;
  remote: RemoteProof | null;
  remoteFailed: boolean;
  activeAccount: string | null;
  now: number;
  checking: boolean;
  onCheckAgain: () => void;
}

const GAP_KEY: Readonly<Record<EvidenceGap, Key>> = {
  local_not_checked: "lane.evidence.gap.local_not_checked",
  local_replayed: "lane.evidence.gap.local_replayed",
  unsaved_buffers: "lane.evidence.gap.unsaved_buffers",
  folder_unread: "lane.evidence.gap.folder_unread",
  folder_dirty: "lane.evidence.gap.folder_dirty",
  folder_clean_unknown: "lane.evidence.gap.folder_clean_unknown",
  folder_head_unknown: "lane.evidence.gap.folder_head_unknown",
  folder_stale: "lane.evidence.gap.folder_stale",
  remote_unread: "lane.evidence.gap.remote_unread",
  remote_head_unknown: "lane.evidence.gap.remote_head_unknown",
  head_mismatch: "lane.evidence.gap.head_mismatch",
  checks_unknown: "lane.evidence.gap.checks_unknown",
  checks_empty: "lane.evidence.gap.checks_empty",
  checks_failed: "lane.evidence.gap.checks_failed",
  checks_pending: "lane.evidence.gap.checks_pending",
  checks_incomplete: "lane.evidence.gap.checks_incomplete",
  remote_stale: "lane.evidence.gap.remote_stale",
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

function remoteChecksSummary(remote: RemoteProof | null, remoteFailed: boolean, hasPull: boolean): string {
  if (!hasPull) return t("lane.evidence.remoteNone");
  if (!remote) return remoteFailed ? t("lane.evidence.remoteFailed") : t("lane.evidence.remoteUnread");
  const c = remote.said.checks;
  if (!c) return t("lane.evidence.checksUnknown");
  if (c.total === 0) return t("lane.evidence.checksNone");
  return t("lane.evidence.checksCount", { passed: c.passed, total: c.total });
}

/** Pure view of the review evidence panel; takes every proof as props so tests can exercise every state without I/O. */
export function LaneEvidenceView({ row, unsaved, folder, remote, remoteFailed, activeAccount: acct, now, checking, onCheckAgain }: LaneEvidenceViewProps) {
  const result = laneEvidence({
    status: row.status,
    replayed: row.replayed === true,
    unsaved,
    folder,
    ready: remote,
    activeAccount: acct,
    now,
  });

  const folderShort = shortHead(folder?.head);
  const remoteShort = shortHead(remote?.said.head);
  const cleanState: "clean" | "unsaved" | "unknown" =
    unsaved > 0 || folder?.clean === false ? "unsaved" : folder?.clean === true ? "clean" : "unknown";
  const cleanWord =
    cleanState === "clean"
      ? t("lane.evidence.clean")
      : cleanState === "unsaved"
        ? t("lane.evidence.unsaved")
        : t("lane.evidence.cleanUnknown");

  const localWords = row.replayed
    ? t("lane.evidence.localReplayed")
    : markWords(laneMarkOf(row.status, false, null, row.passed));

  const remoteHostLabel = row.pull?.source === "gitlab" ? t("lane.evidence.gitlabLabel") : t("lane.evidence.githubLabel");
  const remoteChecks = remoteChecksSummary(remote, remoteFailed, !!row.pull);
  const review = row.pull ? reviewLabel(remote, row.pull) : null;
  const conflict = row.pull ? conflictLabel(remote, row.pull) : null;

  return (
    <section
      className="lane-evidence"
      aria-label={t("lane.evidence.heading")}
      data-testid="lane-evidence"
      data-verified={result.verified ? "true" : "false"}
    >
      <div className="lane-evidence-head">
        <Tag
          tone={result.verified ? "ok" : "wait"}
          testId="lane-evidence-verdict"
        >
          {t(result.verified ? "lane.evidence.verified" : "lane.evidence.notVerified")}
        </Tag>
        <span className="lane-evidence-meta mono" data-testid="lane-evidence-branch">
          {row.branch ? t("lane.evidence.branch", { branch: row.branch.name }) : t("lane.evidence.noBranch")}
        </span>
        <span className="lane-evidence-meta mono" data-testid="lane-evidence-head">
          {folderShort ? t("lane.evidence.head", { head: folderShort }) : t("lane.evidence.headUnknown")}
        </span>
        <span className="lane-evidence-clean" data-testid="lane-evidence-clean" data-state={cleanState}>
          {cleanWord}
        </span>
        <Button
          kind="secondary"
          className="lane-evidence-btn"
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
            <span className="mono lane-evidence-rev" data-testid="lane-evidence-local-rev">
              {folderShort ? t("lane.evidence.rev", { rev: folderShort }) : t("lane.evidence.revUnknown")}
            </span>
            {" · "}
            <span>{localWords}</span>
            {folder && (
              <span className="mut lane-evidence-at" data-testid="lane-evidence-local-at">
                {" · "}
                {t("lane.evidence.refreshed", { time: hhmm(new Date(folder.readAt)) })}
              </span>
            )}
          </dd>
        </div>

        <div className="lane-evidence-row" data-testid="lane-evidence-remote">
          <dt>{remoteHostLabel}</dt>
          <dd>
            <span className="mono lane-evidence-rev" data-testid="lane-evidence-remote-rev">
              {remoteShort ? t("lane.evidence.rev", { rev: remoteShort }) : t("lane.evidence.revUnknown")}
            </span>
            {" · "}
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
          <dt>{t("lane.evidence.deploymentNone")}</dt>
          <dd />
        </div>
      </dl>

      {!result.verified && result.gaps.length > 0 && (
        <ul className="lane-evidence-gaps" data-testid="lane-evidence-gaps">
          {result.gaps.map((g) => (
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
  row: Pick<LaneRow, "id" | "dir" | "folder" | "worktree" | "branch" | "status" | "passed" | "replayed" | "pull">;
  /** Optional host overrides for unit tests. */
  remoteHost?: Partial<ReadsLaneRemote>;
  tasksHost?: TaskHost;
}

/** Mounted only inside `lane-details`: manages live reads, expiry timer, focus/visibility refreshes and stale-read guards. */
export function LaneEvidence({ row, remoteHost, tasksHost }: LaneEvidenceProps) {
  usePullsVersion();
  const sessionHost = remoteHost ?? getHost();
  const tasks = tasksHost ?? taskHost();

  const worktree = row.worktree ?? row.dir ?? null;
  const bufferDir = row.dir ?? row.worktree ?? row.folder ?? null;
  const unsaved = useUnsavedIn(bufferDir);

  const pull = row.pull ?? null;
  const pullSource = pull?.source ?? null;
  const pullRepo = pull?.repo ?? "";
  const pullNumber = pull?.number ?? 0;
  const pullKey = pullSource ? `${pullSource}:${pullRepo}#${pullNumber}` : "";

  const [folderState, setFolderState] = useState<{ for: string; proof: FolderProof | null }>({ for: "", proof: null });
  const [remoteState, setRemoteState] = useState<{ for: string; proof: RemoteProof | null; failed: boolean }>({ for: "", proof: null, failed: false });
  const [acctState, setAcctState] = useState<{ for: string; id: string | null }>({ for: "", id: null });
  const [checking, setChecking] = useState(false);
  const [tick, setTick] = useState(0);

  // One generation counter ref for every async read in this panel: unmount, worktree/pull change or a newer read invalidates all older ones.
  const gens = useRef({ read: 0, check: 0 });
  const targetRef = useRef({ worktree: worktree ?? "", pullKey });
  targetRef.current = { worktree: worktree ?? "", pullKey };

  const folder = worktree && folderState.for === worktree ? folderState.proof : null;
  const remote = pullKey && remoteState.for === pullKey ? remoteState.proof : null;
  const remoteFailed = pullKey && remoteState.for === pullKey ? remoteState.failed : false;
  const activeAcct = pullKey && acctState.for === pullKey ? acctState.id : null;

  const refresh = useCallback(
    async (opts: { freshAccount: boolean; forceRemote: boolean }) => {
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
          try {
            const r = await sessionHost.laneRemote(myWorktree);
            if (stale()) return;
            if (r) {
              setFolderState({ for: myWorktree, proof: { head: r.head, clean: r.clean, readAt: Date.now() } });
            }
          } catch {
            // Keep prior folder proof on error rather than replacing it with an empty claim.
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
          }
          setAcctState({ for: myPullKey, id: acct });

          const at = Date.now();
          if (opts.forceRemote && tasks.ready) {
            try {
              const said = completeReady(await tasks.ready(pullSource, pullRepo, pullNumber));
              if (stale()) return;
              setRemoteState({ for: myPullKey, proof: { said, readAt: at, account: acct }, failed: false });
            } catch {
              if (stale()) return;
              setRemoteState((prev) => ({
                for: myPullKey,
                proof: prev.for === myPullKey ? prev.proof : null,
                failed: true,
              }));
            }
            return;
          }

          await readReady(tasks, pullSource, pullRepo, pullNumber, at, acct ?? undefined);
          if (stale()) return;
          const kept = readyFor(pullSource, pullRepo, pullNumber, acct ?? undefined);
          const failed = readyFailed(pullSource, pullRepo, pullNumber, acct ?? undefined);
          setRemoteState((prev) => ({
            for: myPullKey,
            proof: kept ? { said: kept.said, readAt: kept.readAt, account: acct } : prev.for === myPullKey ? prev.proof : null,
            failed,
          }));
        })();

        await Promise.all([folderTask, remoteTask]);
      } finally {
        if (opts.forceRemote && box.check === myCheck) setChecking(false);
      }
    },
    [worktree, pullKey, pullSource, pullRepo, pullNumber, sessionHost, tasks],
  );

  // Read on mount, on worktree/pull switch, and whenever status or unsaved count changes; invalidate in-flight reads on cleanup.
  useEffect(() => {
    const box = gens.current;
    setChecking(false);
    void refresh({ freshAccount: false, forceRemote: false });
    return () => {
      box.read++;
      box.check++;
    };
  }, [refresh, row.status, unsaved]);

  // Read again on window focus and visibility return (with fresh account check so account switches clear Verified).
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "hidden") return;
      void refresh({ freshAccount: true, forceRemote: false });
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [refresh]);

  const now = Date.now();
  const until = evidenceExpiry(folder, remote, now);
  useEffect(() => armOwnerTimer(until, Date.now(), () => setTick((n) => n + 1)), [until, tick]);

  return (
    <LaneEvidenceView
      row={row}
      unsaved={unsaved}
      folder={folder}
      remote={remote}
      remoteFailed={remoteFailed}
      activeAccount={activeAcct}
      now={now}
      checking={checking}
      onCheckAgain={() => void refresh({ freshAccount: true, forceRemote: true })}
    />
  );
}
