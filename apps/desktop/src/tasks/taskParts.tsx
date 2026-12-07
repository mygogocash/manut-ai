// Shared read-only UI pieces and age formatter used across TasksPage, MeView, and PullsView, extracted into a leaf
// module so MeView and PullsView never import back into TasksPage.
import { useEffect, useState } from "react";
import { t, type Key } from "../i18n";
import { CloseIcon, IconButton, PrIcon, Spinner } from "../ui";
import { Markdown } from "../chat/parts/Markdown";
import { openExternal } from "../lib/openExternal";
import { addTerminalTab, setTerminalCwd } from "../terminal/state";
import { taskHost } from "./host";
import { getSessions } from "../sessions/sessions";
import { IssueMark } from "./marks";
import { threadTitle } from "./message";
import { startTaskLane } from "./lanes";
import { TaskAgentPicker, useTaskAgent } from "./TaskLanes";
import type { CliSource, TaskDetail, TaskItem } from "./types";

/** "now", "5m", "3h", "2d", "4mo", "1y": how long ago. */
export function ago(ts: number, nowMs = Date.now()): string {
  if (!ts) return "";
  const s = Math.max(0, Math.floor(nowMs / 1000 - ts));
  if (s < 60) return t("time.nowShort");
  if (s < 3600) return t("unit.m", { n: Math.floor(s / 60) });
  if (s < 86_400) return t("unit.h", { n: Math.floor(s / 3600) });
  if (s < 30 * 86_400) return t("unit.d", { n: Math.floor(s / 86_400) });
  if (s < 365 * 86_400) return t("tasks.mo", { n: Math.floor(s / (30 * 86_400)) });
  return t("tasks.y", { n: Math.floor(s / (365 * 86_400)) });
}

export const initials = (who: string) => (who.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?").toUpperCase();

/** A label in its own colour as a thin outline and dot (never a filled badge). */
export function LabelChip({ name, color }: { name: string; color: string }) {
  const c = /^[0-9a-fA-F]{6}$/.test(color) ? `#${color}` : "var(--quiet)";
  return (
    <span className="tk-label" title={name}>
      <i style={{ background: c }} />
      {name}
    </span>
  );
}

export function StateMark({ item, kind }: { item: TaskItem; kind: "issues" | "prs" }) {
  return kind === "prs" ? <PrIcon state={item.state === "closed" || item.state === "merged" || item.state === "draft" ? item.state : "open"} size={13} /> : <IssueMark state={item.state} />;
}

export function openShellAt(folder: string | null) {
  setTerminalCwd(folder);
  addTerminalTab();
}

/** The read-only drawer of one item (also the "나" scope's, read as that row's `account`). */
export function Drawer({ source, repo, kind, item, folder, account, onClose }: { source: CliSource; repo: string; kind: "issues" | "prs"; item: TaskItem; folder: string | null; account?: string; onClose: () => void }) {
  const host = taskHost();
  const [d, setD] = useState<TaskDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const agentPick = useTaskAgent();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setD(null);
    setErr(null);
    host.view(source, repo, kind, item.number, account).then(
      (v) => live && setD(v),
      (e) => live && setErr(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [source, repo, kind, item.number, host, account]);
  const start = async () => {
    if (!agentPick.agent || !folder || !d || busy) return;
    setBusy(true);
    try {
      startTaskLane(getSessions(), agentPick.agent, folder, d);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <aside className="tk-drawer" aria-label={threadTitle(item)} data-testid="tasks-drawer">
      <div className="tk-dr-head">
        <StateMark item={item} kind={kind} />
        <span className="tk-dr-n">#{item.number}</span>
        <span className="tk-dr-state">{t(`tasks.st.${item.state}` as Key)}</span>
        <span className="tk-dr-sp" />
        <IconButton label={t("tasks.closeDetail")} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </div>
      <h2 className="tk-dr-title" data-testid="tasks-drawer-title">
        {item.title}
      </h2>
      <div className="tk-dr-meta">
        <span className="tk-who">{initials(item.author)}</span>
        <span>{item.author}</span>
        <span className="tk-age">{t("tasks.opened", { age: ago(item.created) })}</span>
        {item.labels.map((l) => (
          <LabelChip key={l.name} {...l} />
        ))}
      </div>
      <div className="tk-dr-acts">
        <span className="tk-dr-start">
          <TaskAgentPicker value={agentPick} testId="tasks-agent" />
          <button type="button" className="tk-btn primary" disabled={!agentPick.agent || !folder || !d || busy} title={!folder ? t("tasks.notCloned") : undefined} onClick={() => void start()} data-testid="tasks-start">
            {t("tasks.startThread")}
          </button>
        </span>
        <span className="tk-dr-more">
          <button type="button" className="tk-btn ghost" disabled={!folder} title={folder ? folder : t("tasks.notCloned")} onClick={() => folder && openShellAt(folder)} data-testid="tasks-terminal">
            {t("tasks.terminalHere")}
          </button>
          <button type="button" className="tk-btn ghost" disabled={!item.url} onClick={() => void openExternal(item.url)} data-testid="tasks-browser">
            {t("tasks.openBrowser")}
          </button>
        </span>
      </div>
      <div className="tk-dr-body">
        {err ? (
          <p className="tk-err">{t("page.failed", { error: err })}</p>
        ) : !d ? (
          <Spinner />
        ) : (
          <>
            {d.checks.length > 0 && (
              <section className="tk-dr-sec" data-testid="tasks-drawer-checks">
                <div className="tk-dr-sh">{t("tasks.checks")}</div>
                {d.checks.map((c, n) => (
                  <div key={`${c.name}-${n}`} className="tk-check" data-state={c.state}>
                    <i />
                    <span>{c.name}</span>
                    <span className="tk-check-st">{t(`tasks.ck.${c.state}` as Key)}</span>
                  </div>
                ))}
              </section>
            )}
            <section className="tk-dr-sec tk-md" data-testid="tasks-drawer-body">
              {d.body.trim() ? <Markdown text={d.body} /> : <p className="tk-quiet">{t("tasks.noBody")}</p>}
            </section>
            {d.comments.length > 0 && (
              <section className="tk-dr-sec" data-testid="tasks-drawer-comments">
                <div className="tk-dr-sh">{t("tasks.comments", { n: d.comments.length })}</div>
                {d.comments.map((c, n) => (
                  <div key={n} className="tk-cmt">
                    <div className="tk-cmt-h">
                      <span className="tk-who">{initials(c.author)}</span>
                      <span>{c.author}</span>
                      <span className="tk-age">{ago(c.created)}</span>
                    </div>
                    <div className="tk-md">
                      <Markdown text={c.body} />
                    </div>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
