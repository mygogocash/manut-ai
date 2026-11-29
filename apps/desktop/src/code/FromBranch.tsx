import { useEffect, useState } from "react";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { sourceName, type LaneSource, type ProjectBranch } from "./laneBranch";

export interface FromBranchProps {
  rows: ProjectBranch[] | null;
  error: string | null;
  onPick: (source: LaneSource) => void;
  onRetry: () => void;
}

/** A branch is data from the runner's refs listing, never a typed revision or an option. */
export function FromBranchView({ rows, error, onPick, onRetry }: FromBranchProps) {
  return <div role="group" aria-label={t("lane.from.title")} data-testid="lane-branches">
    {error ? <p role="alert" className="ss-empty">{t("lane.from.listFailed", { error })} <button type="button" className="lk" onClick={onRetry}>{t("lane.from.retry")}</button></p>
      : rows === null ? <p className="ss-empty" role="status">{t("lane.from.loading")}</p>
      : rows.length === 0 ? <p className="ss-empty">{t("lane.from.empty")}</p>
      : rows.map((r) => {
        const source: LaneSource = { kind: "branch", ...r };
        return <button type="button" role="menuitem" className="ss-item" key={JSON.stringify([r.remote, r.branch])} onClick={() => onPick(source)} title={sourceName(source)} data-testid="lane-branch" data-branch={sourceName(source)}>
          <span className="ss-n mono">{sourceName(source)}</span><span className="ss-missing">{t(r.remote ? "lane.from.remote" : "lane.from.local")}</span>
        </button>;
      })}
  </div>;
}

export function FromBranch({ cwd, onPick }: { cwd: string; onPick: FromBranchProps["onPick"] }) {
  const [rows, setRows] = useState<ProjectBranch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    const read = getHost().laneBranches;
    void (read ? read.call(getHost(), cwd) : Promise.reject(new Error("git_missing"))).then(
      (got) => { if (live) setRows(got); },
      (e) => { if (live) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [cwd, attempt]);
  return <FromBranchView rows={rows} error={error} onPick={onPick} onRetry={() => retry((n) => n + 1)} />;
}
