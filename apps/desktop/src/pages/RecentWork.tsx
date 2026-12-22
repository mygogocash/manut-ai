// Recent work: the newest jobs as a short list that opens each job beside the page, as the canvas (item 325). Home lists the team's, and a member's panel lists
// that member's own, which is the canvas's member page ("Recent work", Member.dc.html). Both read the runtime's jobs (the
// connected runtime's are the viewed shop's tasks) and show nothing where the runtime has none to give, so neither is ever a
// made-up list.
import { useEffect, useMemo, useRef, useState } from "react";
import "./mission.css";
import { t, type Key } from "../i18n";
import { memberName } from "../lib/lead";
import { helpedShop } from "../lib/shops";
import type { JobRow, OlderState } from "../runtime/mission";
import { getStore, selectAsks, useStore, viewedShopName } from "../state/store";
import { useConnection } from "../app/connection";
import { stageTag, whenText } from "./job";
import { load } from "./load";
import {
  applyTasksSnapshot,
  deferJob,
  JOB_BUCKETS,
  projectTasks,
  undeferJob,
  useTasksProjectionVersion,
  type JobBucket,
  type ProjectedJob,
  type SourceReturnTarget,
  type TasksProjection,
} from "./tasksProjection";
import { rememberListReturn, takeListReturn, useUnreadVersion } from "./unreadResults";

/** One job as a Recent work row shows it. */
export interface RecentRow {
  key: string;
  title: string;
  /** the member who does it, as the app names them */
  who: string;
  /** where it stands, in words and the canvas's tag colour */
  word: string;
  cls: string;
  /** when it last moved ("09:20", "Yesterday 18:40") */
  when: string;
  open: () => void;
}

/** The newest jobs, newest first, at most `n` (three), of one member when `bot` is given. */
export function recentRows(
  jobs: readonly JobRow[],
  o: { nameOf: (bot: string) => string; nowMs: number; open: (id: string) => void; bot?: string; n?: number },
): RecentRow[] {
  const mine = o.bot ? jobs.filter((j) => j.bot === o.bot) : [...jobs];
  return mine
    .sort((a, b) => b.at - a.at)
    .slice(0, o.n ?? 3)
    .map((j) => {
      const tag = stageTag(j.stage);
      return { key: j.id, title: j.title, who: o.nameOf(j.bot), word: t(tag.word), cls: tag.cls, when: whenText(j.at, o.nowMs), open: () => o.open(j.id) };
    });
}

/** Home's list: each row is one button that opens the job as the canvas (the menu pages' `.rows` and `.rowl`). */
export function RecentWorkList({ rows }: { rows: readonly RecentRow[] }) {
  return (
    <ul className="rows">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" className="rowl" onClick={r.open} data-testid="recent-row">
            <span className="grow">
              <span className="l1">{r.title}</span>
              <span className="l2">{r.who}</span>
            </span>
            <span className={r.cls}>{r.word}</span>
            <span className="when">{r.when}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A member's section of the Details panel, in the panel's own look (elsewhere.css). Nothing at all when there is no work,
 *  so a member who has done none, or a runtime that cannot say, leaves the panel as it was. */
export function MemberWorkView({ rows }: { rows: readonly RecentRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="mw">
      <div className="ew-sec" data-testid="work-sec">
        {t("pn.recentWork")}
        <span>{rows.length}</span>
      </div>
      <ul className="ew-sess" data-testid="work-list">
        {rows.map((r) => (
          <li key={r.key}>
            <button type="button" className="ew-ss link" onClick={r.open} data-testid="work-row">
              <span className="t1" title={r.title}>
                {r.title}
              </span>
              <span className="st">{r.when}</span>
              <span className="t2">
                <span className={r.cls}>{r.word}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The runtime's jobs, newest first, with what it says of older work than they hold (`more`, or `end` once Show older read the last
 *  page), and a way to read them again (after Show older read a page: the jobs on show stay while they are read). None while they
 *  load or when the runtime cannot say (the connected runtime answers "not yet" for a team it is not told of). Read again when a
 *  member is paused or resumed, which moves a running job to paused and back. */
export function useJobList(): { jobs: JobRow[]; older: OlderState | undefined; reload: () => void } {
  const s = useStore();
  const [list, setList] = useState<{ jobs: JobRow[]; older?: OlderState }>({ jobs: [] });
  const [reads, setReads] = useState(0);
  const held = s.bots.map((b) => (b.paused ? b.name : "")).join();
  useEffect(() => {
    let live = true;
    void load(() => getStore().actions.missionJobs()).then((r) => {
      if (live) setList(r.kind === "ready" ? r.value : { jobs: [] });
    });
    return () => {
      live = false;
    };
  }, [held, reads]);
  return { jobs: list.jobs, older: list.older, reload: () => setReads((n) => n + 1) };
}

/** The runtime's jobs, newest first. */
export function useJobs(): JobRow[] {
  return useJobList().jobs;
}

export function MemberWork({ bot }: { bot: string }) {
  const s = useStore();
  const jobs = useJobs();
  return <MemberWorkView rows={recentRows(jobs, { nameOf: (b) => memberName(s.bots, b), nowMs: Date.now(), open: (id) => s.openJob(id), bot })} />;
}

/** Plain-language reason line for a projected job row (UX C01, #1155). */
export function projectedJobReason(job: ProjectedJob): string {
  if (job.reasonKey === "questions") {
    return job.openQuestionCount === 1
      ? t("hchat.tasks.reason.questionOne")
      : t("hchat.tasks.reason.questions", { n: job.openQuestionCount });
  }
  return t(`hchat.tasks.reason.${job.reasonKey}` as Key);
}

export interface WorkProjectionViewProps {
  projection: TasksProjection;
  bucket: JobBucket;
  nowMs: number;
  nameOf: (bot: string) => string;
  onBucket: (bucket: JobBucket) => void;
  onOpenNeeds: () => void;
  onOpenResults: () => void;
  onOpenJob: (jobId: string, focusId: string) => void;
  onReturnSource: (target: SourceReturnTarget, focusId: string) => void;
  onDefer: (jobId: string) => void;
  onResume: (jobId: string) => void;
}

const BUCKET_KEY: Record<JobBucket, Key> = {
  waiting: "hchat.tasks.filter.waiting",
  in_progress: "hchat.tasks.filter.in_progress",
  deferred: "hchat.tasks.filter.deferred",
  finished: "hchat.tasks.filter.finished",
};

/** Pure view of the keyed Tasks projection (UX C01, #1155): separates waiting jobs, open questions (linking to Needs you),
 *  and unread results (linking to ผลงาน / Artifacts), with 4 status filters, plain-language reasons, timestamps, deferral,
 *  and return-to-source links. */
export function WorkProjectionView(p: WorkProjectionViewProps) {
  const { projection, bucket, nowMs, nameOf } = p;
  const rows = projection.byBucket[bucket];
  const { counts, scope } = projection;
  return (
    <section
      className="tk-work"
      aria-label={t("hchat.tasks.region")}
      data-testid="tasks-work-projection"
      data-shop-id={scope.shopId}
      data-role={scope.role}
      data-refresh-seq={scope.refreshSeq}
      data-status={scope.status}
    >
      <div className="tk-work-summary" data-testid="tasks-work-counts">
        <span className="tk-work-stat" data-testid="tasks-count-waiting">
          {t("hchat.tasks.waitingCount", { n: counts.waitingJobs })}
        </span>
        <button type="button" className="tk-work-link" onClick={p.onOpenNeeds} data-testid="tasks-open-needs">
          {t("hchat.tasks.openNeeds", { n: counts.openDecisions })}
        </button>
        <button type="button" className="tk-work-link" onClick={p.onOpenResults} data-testid="tasks-open-results">
          {t("hchat.tasks.openResults", { n: counts.unreadResults })}
        </button>
      </div>

      {scope.status === "failed" && (
        <p className="tk-work-state err" role="status" data-testid="tasks-state-failed">
          {t("hchat.tasks.state.failed")}
        </p>
      )}
      {scope.status === "partial" && (
        <p className="tk-work-state warn" role="status" data-testid="tasks-state-partial">
          {t("hchat.tasks.state.partial")}
        </p>
      )}
      {scope.status === "restricted" && (
        <p className="tk-work-state" role="status" data-testid="tasks-state-restricted">
          {t("hchat.tasks.state.restricted")}
        </p>
      )}
      {scope.status === "empty" && (
        <p className="tk-work-state" role="status" data-testid="tasks-state-empty">
          {t("hchat.tasks.state.empty")}
        </p>
      )}

      <div className="tk-work-tabs" role="tablist" aria-label={t("hchat.tasks.region")} data-testid="tasks-bucket-tabs">
        {JOB_BUCKETS.map((b) => {
          const count = projection.byBucket[b].length;
          return (
            <button
              key={b}
              type="button"
              role="tab"
              aria-selected={bucket === b}
              className={`tk-work-tab${bucket === b ? " on" : ""}`}
              onClick={() => p.onBucket(b)}
              data-testid={`tasks-bucket-${b}`}
            >
              <span>{t(BUCKET_KEY[b])}</span>
              <span className="tk-work-tab-n" data-testid={`tasks-bucket-count-${b}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <p className="tk-work-empty" data-testid="tasks-bucket-empty">
          {t("hchat.tasks.state.bucketEmpty")}
        </p>
      ) : (
        <ul className="tk-work-list" data-testid="tasks-work-list">
          {rows.map((job) => {
            const tag = stageTag(job.stage);
            const openFocusId = `tasks-job-open-${job.id}`;
            const sourceFocusId = `tasks-job-source-${job.id}`;
            return (
              <li key={job.id} className="tk-work-row" data-testid={`tasks-job-${job.id}`} data-bucket={job.bucket}>
                <div className="tk-work-row-main">
                  <div className="tk-work-row-head">
                    <span className="tk-work-title">{job.title}</span>
                    <span className={tag.cls}>{t(tag.word)}</span>
                    <span className="tk-work-when" data-testid={`tasks-job-when-${job.id}`}>
                      {whenText(job.at, nowMs)}
                    </span>
                  </div>
                  <p className="tk-work-reason" data-testid={`tasks-job-reason-${job.id}`}>
                    {nameOf(job.bot)} · {projectedJobReason(job)}
                  </p>
                </div>
                <div className="tk-work-acts">
                  {job.source ? (
                    <button
                      type="button"
                      className="tk-work-act"
                      onClick={() => job.source && p.onReturnSource(job.source, sourceFocusId)}
                      data-testid={sourceFocusId}
                    >
                      {t("hchat.tasks.returnSource")}
                    </button>
                  ) : (
                    <span className="tk-work-deleted" data-testid={`tasks-job-deleted-${job.id}`}>
                      {t("hchat.tasks.sourceDeleted")}
                    </span>
                  )}
                  {job.bucket === "deferred" ? (
                    <button
                      type="button"
                      className="tk-work-act"
                      onClick={() => p.onResume(job.id)}
                      data-testid={`tasks-job-resume-${job.id}`}
                    >
                      {t("hchat.tasks.resume")}
                    </button>
                  ) : job.bucket !== "finished" ? (
                    <button
                      type="button"
                      className="tk-work-act"
                      onClick={() => p.onDefer(job.id)}
                      data-testid={`tasks-job-defer-${job.id}`}
                    >
                      {t("hchat.tasks.defer")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="tk-work-act primary"
                    onClick={() => p.onOpenJob(job.id, openFocusId)}
                    data-testid={openFocusId}
                  >
                    {job.resultIds.length > 0 ? t("history.res.reopen") : t("hchat.tasks.openJob")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Store-connected Workspace Jobs panel (UX C01, #1155) with monotonic snapshot guard and focus/scroll restoration. */
export function WorkProjectionPanel() {
  const s = useStore();
  const conn = useConnection();
  const { jobs } = useJobList();
  const asks = selectAsks(s);
  const unreadVer = useUnreadVersion();
  const projVer = useTasksProjectionVersion();
  const [bucket, setBucket] = useState<JobBucket>("waiting");
  const scroller = useRef<HTMLDivElement>(null);
  const [refreshSeq, setRefreshSeq] = useState(1);
  const prevSnapshot = useRef<TasksProjection | null>(null);

  const shopId = s.shops.current ?? "local";
  const shopName = viewedShopName(s) || s.ui.shop.shop || t("shops.aShop");
  const helped = helpedShop(s.shops);
  const role: "owner" | "helper" = helped ? "helper" : "owner";
  const existingChatKeys = useMemo(() => {
    const keys = new Set<string>(Object.keys(s.chats));
    for (const bot of s.bots) keys.add(bot.name);
    for (const [bot, rows] of Object.entries(s.threads)) {
      for (const row of rows ?? []) keys.add(`fold:${bot}:${row.thread}`);
    }
    return keys;
  }, [s.chats, s.bots, s.threads]);

  useEffect(() => {
    setRefreshSeq((n) => n + 1);
  }, [shopId, role, jobs, asks, unreadVer, projVer]);

  const projection = useMemo(() => {
    const next = projectTasks({
      shopId,
      shopName,
      role,
      refreshSeq: refreshSeq + unreadVer + projVer,
      refreshedAt: Date.now(),
      restricted: role === "helper" && jobs.length === 0 && asks.length === 0,
      failed: conn.trouble || s.botsRead === "failed",
      offline: conn.offline,
      jobs,
      asks,
      existingChatKeys,
    });
    return applyTasksSnapshot(prevSnapshot.current, next);
  }, [shopId, shopName, role, refreshSeq, unreadVer, projVer, jobs, asks, existingChatKeys, conn.trouble, conn.offline, s.botsRead]);

  useEffect(() => {
    prevSnapshot.current = projection;
  }, [projection]);

  // Restore focus and scroll offset when returning to Tasks within this workspace (#1155 verification gate).
  useEffect(() => {
    const saved = takeListReturn(shopId, "tasks");
    if (!saved) return;
    if (scroller.current) scroller.current.scrollTop = saved.scrollTop;
    const node = document.querySelector<HTMLElement>(`[data-testid="${saved.focusId}"]`);
    node?.focus({ preventScroll: true });
  }, [shopId]);

  const savePosition = (focusId: string) => {
    rememberListReturn(shopId, "tasks", focusId, scroller.current?.scrollTop ?? 0);
  };

  return (
    <div ref={scroller} className="tk-work-scroll" data-testid="tasks-work-scroll">
      <WorkProjectionView
        projection={projection}
        bucket={bucket}
        nowMs={Date.now()}
        nameOf={(bot) => memberName(s.bots, bot)}
        onBucket={setBucket}
        onOpenNeeds={() => {
          savePosition("tasks-open-needs");
          s.openPage("needs");
        }}
        onOpenResults={() => {
          savePosition("tasks-open-results");
          s.openPage("artifacts");
        }}
        onOpenJob={(id, focusId) => {
          savePosition(focusId);
          s.openJob(id);
        }}
        onReturnSource={(target, focusId) => {
          savePosition(focusId);
          if (target.threadId) {
            const rest = target.chatKey.startsWith("fold:") ? target.chatKey.slice(5) : target.chatKey;
            const bot = rest.includes(":") ? rest.slice(0, rest.indexOf(":")) : rest;
            void s.openThread(bot, target.threadId);
          } else {
            void s.selectBot(target.chatKey);
          }
        }}
        onDefer={(jobId) => {
          deferJob(shopId, jobId);
        }}
        onResume={(jobId) => {
          undeferJob(shopId, jobId);
        }}
      />
    </div>
  );
}
