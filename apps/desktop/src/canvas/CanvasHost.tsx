// The canvas the store says is open (`ui.canvas`, item 325), beside the place shown. One job canvas per job: opening another
// job starts it afresh, while switching the same job between its steps and its draft keeps what was typed and opened.
// When the active chat references two or more jobs, the canvas header shows WAI-ARIA tabs with working jobs first (item 325b).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@manut/ui-kit";
import { t } from "../i18n";
import { useConnection } from "../app/connection";
import { isBridgeError } from "../lib/protocol";
import { canStopJobs } from "../lib/shops";
import { runtimeKind } from "../runtime";
import type { Job } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { threadKey } from "../threads/types";
import { CanvasPane } from "./CanvasPane";
import { JobCanvas, STOP_MAX_RETRIES, STOP_RETRY_MS, type CanvasEscapeControl } from "./JobCanvas";
import { canvasTag } from "./steps";
import {
  clearStopStatus,
  currentStopEpoch,
  isStopEpoch,
  queuedStopsForShop,
  queueStop,
  scheduleBackgroundStopTimer,
  setStopSettled,
  setStopStatus,
  stopStatusesForShop,
  takeQueuedStopAttempt,
  useStopQueueVersion,
  claimStopFlight,
} from "./stopQueue";
import { chatJobRefs, nextTabIndex, orderCanvasTabs, type CanvasTabMeta } from "./tabs";

// Keeps a Stop that cannot run now (offline, or its workspace is not the open one) for when that workspace is current and
// connected again, dropping the retry status so no stale banner waits for it.
// `attempt` is the next send's number, so a Stop that already failed once is not given a fresh retry on return.
function deferStop(forShop: string | null, jobId: string, attempt: number): void {
  clearStopStatus(forShop, jobId);
  queueStop(forShop, jobId, attempt);
}

// The runtime moves to the new workspace in `switchShop` while `shops.current` still names the old one until it is confirmed,
// so a Stop for `forShop` can run only when it is current and no switch is under way.
const canRunStopFor = (forShop: string | null): boolean => {
  const { current, switching } = getStore().getState().shops;
  return current === forShop && switching === null;
};

export function CanvasHost({ inert, onOver }: { inert?: boolean; onOver?: (over: boolean) => void }) {
  const s = useStore();
  const conn = useConnection();
  const connRef = useRef(conn);
  connRef.current = conn;
  // Whether the canvas covers the page, so what it opens (Needs you, Team) is not left hidden beneath it.
  const [over, setOver] = useState(false);
  // Stable, because CanvasPane tells the page it is free again whenever this changes.
  const report = useCallback(
    (o: boolean) => {
      setOver(o);
      onOver?.(o);
    },
    [onOver],
  );
  // Connects CanvasPane's Escape handling (which runs even when focus sits on the pane itself) to the mounted JobCanvas.
  const escRef = useRef<CanvasEscapeControl | null>(null);
  const registerEscape = useCallback((ctrl: CanvasEscapeControl | null) => {
    escRef.current = ctrl;
  }, []);
  const onEscape = useCallback((e: KeyboardEvent<HTMLElement>) => escRef.current?.onEscape(e) ?? false, []);
  const onOtherKey = useCallback(() => {
    escRef.current?.onOtherKey();
  }, []);

  const canvas = s.ui.canvas;
  const shop = s.shops.current;
  const switchingShop = s.shops.switching !== null;

  // Determine the chat currently shown behind or beside the canvas so multiple jobs in one chat appear as tabs.
  const underlyingView = s.ui.view === "settings" ? (s.ui.under ?? s.ui.back) : s.ui.view;
  const chatKey = underlyingView === "chat" && s.selectedBot ? (s.ui.thread ? threadKey(s.selectedBot, s.ui.thread) : s.selectedBot) : null;
  const chatItems = chatKey ? s.chats[chatKey]?.items : undefined;
  const chatRefs = useMemo(() => (chatItems ? chatJobRefs(chatItems) : []), [chatItems]);
  const showTabs = canvas !== null && chatRefs.length >= 2 && chatRefs.some((r) => r.id === canvas.job);
  const refsKey = showTabs ? chatRefs.map((r) => r.id).join("\0") : "";

  // Cached job titles and stages per workspace so tabs show real titles and sort working jobs first.
  const [tabMeta, setTabMeta] = useState<Record<string, CanvasTabMeta>>({});
  const tabMetaGen = useRef(0);
  // Monotonic sequence so fresh missionJobs() responses update stale background tabs without clobbering newer onJobLoaded reads.
  const metaSeq = useRef(0);
  const loadedSeqRef = useRef<Record<string, number>>({});
  // Jobs-list reads can answer in any order, so a list answer applies only if it started after the last one applied.
  const listStartSeq = useRef(0);
  const listAppliedSeq = useRef(0);
  const tabButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const tabsHadFocus = useRef(false);
  const tabsCanvasRef = useRef<HTMLElement | null>(null);

  // Clear cached tab metadata whenever the workspace changes, even when tabs are currently hidden.
  useEffect(() => {
    setTabMeta({});
    loadedSeqRef.current = {};
    listAppliedSeq.current = listStartSeq.current;
  }, [shop]);

  useEffect(() => {
    if (!showTabs || switchingShop) return;
    const gen = ++tabMetaGen.current;
    const startedSeq = ++metaSeq.current;
    const listSeq = ++listStartSeq.current;
    const forShop = shop;
    void getStore()
      .actions.missionJobs()
      .then((res) => {
        if (tabMetaGen.current !== gen || getStore().getState().shops.current !== forShop) return;
        if (listSeq < listAppliedSeq.current) return;
        listAppliedSeq.current = listSeq;
        setTabMeta((prev) => {
          const merged: Record<string, CanvasTabMeta> = { ...prev };
          for (const row of res.jobs) {
            // Preserve an onJobLoaded observation only when it landed after this missionJobs() request started.
            if ((loadedSeqRef.current[row.id] ?? 0) > startedSeq && prev[row.id]) continue;
            merged[row.id] = { title: row.title, stage: row.stage };
          }
          return merged;
        });
      })
      .catch(() => {
        /* tab labels fall back cleanly when the list read fails */
      });
    // Increment generation on cleanup so switching A -> B -> A while tabs are hidden never applies a stale A response.
    return () => {
      tabMetaGen.current += 1;
    };
  }, [showTabs, refsKey, shop, switchingShop]);

  // If the tablist unmounts while holding keyboard focus (without changing CanvasPane's `shows`), return focus to its canvas pane.
  useLayoutEffect(() => {
    if (!showTabs && tabsHadFocus.current) {
      tabsHadFocus.current = false;
      const active = document.activeElement;
      if (!active || active === document.body) {
        const target = tabsCanvasRef.current?.isConnected ? tabsCanvasRef.current : document.querySelector<HTMLElement>('[data-testid="canvas"]');
        target?.focus();
      }
      tabsCanvasRef.current = null;
    }
  }, [showTabs]);

  // Keep the open job's tab title and live working status fresh as JobCanvas loads or polls it, dropping any answer from
  // a workspace the person already switched away from.
  const onJobLoaded = useCallback((job: Job, forShop: string | null) => {
    if (getStore().getState().shops.current !== forShop) return;
    loadedSeqRef.current[job.id] = ++metaSeq.current;
    setTabMeta((prev) => {
      const existing = prev[job.id];
      if (existing && existing.title === job.title && existing.stage === job.stage) return prev;
      return { ...prev, [job.id]: { title: job.title, stage: job.stage } };
    });
  }, []);

  // Re-reads the jobs list after a background Stop settles, so the stopped job's tab loses its working dot and sort place even
  // though no mounted JobCanvas reports it. The same sequencing as the tabs effect applies: an onJobLoaded observation that
  // landed after this request began is kept, and an answer for another workspace is dropped.
  const refreshTabMeta = useCallback((forShop: string | null, epoch: number) => {
    const startedSeq = ++metaSeq.current;
    const listSeq = ++listStartSeq.current;
    void getStore()
      .actions.missionJobs()
      .then((res) => {
        if (!isStopEpoch(epoch) || getStore().getState().shops.current !== forShop) return;
        if (listSeq < listAppliedSeq.current) return;
        listAppliedSeq.current = listSeq;
        setTabMeta((prev) => {
          const merged: Record<string, CanvasTabMeta> = { ...prev };
          for (const row of res.jobs) {
            if ((loadedSeqRef.current[row.id] ?? 0) > startedSeq && prev[row.id]) continue;
            merged[row.id] = { title: row.title, stage: row.stage };
          }
          return merged;
        });
      })
      .catch(() => {
        /* the tab keeps its last known state when the list read fails */
      });
  }, []);

  // Executes a background Stop (for a non-active queued job or a retry handed off when JobCanvas unmounts) with the same
  // single bounded retry and workspace-scoped error/Pause everyone surface as an active JobCanvas. `epoch` is the session the
  // Stop began in: once sign-out has reset the queue, nothing it still holds sets a status, arms a timer or sends a request.
  const runBackgroundStop = useCallback(
    async (forShop: string | null, jobId: string, attempt: number, epoch: number = currentStopEpoch()) => {
      if (!isStopEpoch(epoch)) return;
      if (!canRunStopFor(forShop)) {
        deferStop(forShop, jobId, attempt);
        return;
      }
      // A Stop for this job already out (the canvas reopened on it and sent its own) owns the sequence, so this one sends nothing.
      const release = claimStopFlight(forShop, jobId);
      if (!release) return;
      try {
        const r = await getStore().actions.missionStop(jobId);
        if (!isStopEpoch(epoch)) return;
        // The answer belongs to the workspace the Stop was sent for, so it settles there even if the person has moved on;
        // only the visible tab labels wait for that workspace to be current.
        setStopSettled(forShop, jobId, r.already);
        if (getStore().getState().shops.current === forShop) refreshTabMeta(forShop, epoch);
      } catch (e) {
        if (!isStopEpoch(epoch)) return;
        if (attempt >= STOP_MAX_RETRIES) {
          // The last attempt failed: the error belongs to its own workspace whether or not the link has since dropped, and no
          // further Stop is queued, so reconnecting never sends a third one.
          const message = isBridgeError(e) && typeof e.message === "string" && e.message ? e.message : t("rt.change.noReply");
          setStopStatus(forShop, jobId, { kind: "error", message });
          return;
        }
        // A retry remains: when it cannot run now it is kept as the next attempt, never the one that just failed.
        if (!canRunStopFor(forShop) || !connRef.current.open || connRef.current.offline) {
          deferStop(forShop, jobId, attempt + 1);
          return;
        }
        setStopStatus(forShop, jobId, { kind: "retrying" });
        scheduleBackgroundStopTimer(forShop, jobId, STOP_RETRY_MS, () => {
          if (!isStopEpoch(epoch)) return;
          if (!canRunStopFor(forShop) || !connRef.current.open || connRef.current.offline) {
            deferStop(forShop, jobId, attempt + 1);
            return;
          }
          void runBackgroundStop(forShop, jobId, attempt + 1, epoch);
        });
      } finally {
        release();
      }
    },
    [refreshTabMeta],
  );

  // Receives an already-armed retry timer from JobCanvas when the person switches tabs or closes the canvas mid-retry.
  const onHandoffStopRetry = useCallback(
    (forShop: string | null, jobId: string, epoch: number) => {
      // The retry was armed in `epoch`; a sign-out since then ended that session, so nothing of it is re-armed or queued.
      if (!isStopEpoch(epoch)) return;
      if (!canRunStopFor(forShop)) {
        deferStop(forShop, jobId, STOP_MAX_RETRIES);
        return;
      }
      setStopStatus(forShop, jobId, { kind: "retrying" });
      scheduleBackgroundStopTimer(forShop, jobId, STOP_RETRY_MS, () => {
        if (!isStopEpoch(epoch)) return;
        if (!canRunStopFor(forShop) || !connRef.current.open || connRef.current.offline) {
          deferStop(forShop, jobId, STOP_MAX_RETRIES);
          return;
        }
        void runBackgroundStop(forShop, jobId, STOP_MAX_RETRIES, epoch);
      });
    },
    [runBackgroundStop],
  );

  // Flush stops queued while offline for jobs in this workspace that are not currently mounted in JobCanvas (for example,
  // when the person queued Stop on Tab 1 and switched to Tab 2 before reconnecting). Cached tabMeta is not trusted to drop
  // a queued Stop because a job may have resumed while offline and missionStop handles ended jobs idempotently via `already`.
  const mayStop = canStopJobs(s.shops, runtimeKind() === "http");
  const activeJobId = canvas?.job ?? null;
  const stopQueueVer = useStopQueueVersion();
  useEffect(() => {
    if (!conn.open || conn.offline || switchingShop || !mayStop) return;
    const forShop = shop;
    for (const jobId of queuedStopsForShop(forShop)) {
      if (jobId === activeJobId) continue;
      const attempt = takeQueuedStopAttempt(forShop, jobId);
      if (attempt === null) continue;
      void runBackgroundStop(forShop, jobId, attempt);
    }
  }, [conn.open, conn.offline, switchingShop, mayStop, shop, activeJobId, stopQueueVer, runBackgroundStop]);

  const tabs = useMemo(() => (showTabs ? orderCanvasTabs(chatRefs, tabMeta) : []), [showTabs, chatRefs, tabMeta]);
  const bgAlerts = useMemo(
    () => stopStatusesForShop(shop).filter((entry) => entry.jobId !== activeJobId && (entry.status.kind === "retrying" || entry.status.kind === "error")),
    // stopQueueVer bumps whenever any workspace-scoped background stop status updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shop, activeJobId, stopQueueVer],
  );

  if (!canvas) return null;

  const activeTabId = showTabs ? `cv-tab-${canvas.job}` : undefined;
  const selectTab = (index: number, moveFocus: boolean) => {
    const target = tabs[index];
    if (!target) return;
    s.openCanvas({ kind: target.kind, job: target.id });
    if (moveFocus) tabButtons.current[target.id]?.focus();
  };

  const bgBanners = bgAlerts.map((entry) =>
    entry.status.kind === "retrying" ? (
      <p key={entry.jobId} className="cv-banner" data-testid="canvas-bg-stop-retrying">
        {t("canvas.stopRetrying")}
      </p>
    ) : entry.status.kind === "error" ? (
      <div key={entry.jobId} className="cv-banner err" data-testid="canvas-bg-stop-error">
        <span>{t("canvas.stopFailed", { error: entry.status.message })}</span>
        <Button
          kind="secondary"
          onClick={() => {
            s.openPage("team");
            if (over) s.closeCanvas();
          }}
          testId="canvas-bg-pause-all"
        >
          {t("canvas.pauseAll")}
        </Button>
      </div>
    ) : null,
  );

  const jobCanvasEl = (
    <JobCanvas
      key={`${shop ?? ""}:${canvas.job}`}
      canvas={canvas}
      covers={over}
      registerEscape={registerEscape}
      onJobLoaded={onJobLoaded}
      onHandoffStopRetry={onHandoffStopRetry}
    />
  );

  return (
    <CanvasPane
      label={t("canvas.region", { title: t(canvas.kind === "draft" ? "canvas.tag.draft" : "job.title") })}
      onClose={() => s.closeCanvas()}
      inert={inert}
      shows={`${canvas.kind}:${canvas.job}`}
      onOver={report}
      onEscape={onEscape}
      onOtherKey={onOtherKey}
    >
      {showTabs && (
        <div
          className="cv-tabs"
          role="tablist"
          aria-label={t("canvas.tabs")}
          data-testid="canvas-tabs"
          onFocus={(e) => {
            tabsHadFocus.current = true;
            tabsCanvasRef.current = e.currentTarget.closest<HTMLElement>('[data-testid="canvas"]');
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              tabsHadFocus.current = false;
              tabsCanvasRef.current = null;
            }
          }}
        >
          {tabs.map((tab, i) => {
            const selected = tab.id === canvas.job;
            const working = tab.stage === "working" || tab.stage === "approved";
            const tag = tab.stage ? canvasTag(tab.stage) : null;
            const label = tab.title ?? t("canvas.tabJob", { n: i + 1 });
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabButtons.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`cv-tab-${tab.id}`}
                className="cv-tab"
                aria-selected={selected}
                aria-controls="cv-tabpanel"
                aria-label={tag ? t("canvas.tabLabel", { title: label, status: t(tag.word) }) : label}
                tabIndex={selected ? 0 : -1}
                data-stage={tab.stage ?? undefined}
                data-testid={`canvas-tab-${tab.id}`}
                onClick={() => selectTab(i, false)}
                onKeyDown={(e) => {
                  const next = nextTabIndex(i, tabs.length, e.key);
                  if (next === null) return;
                  e.preventDefault();
                  selectTab(next, true);
                }}
              >
                {working && <span className="cv-tab-dot mo-loading" aria-hidden="true" />}
                <span className="cv-tab-label">{label}</span>
              </button>
            );
          })}
        </div>
      )}
      {/* One polite region always mounted, so every background Stop change is announced once and a second banner never opens a second region. */}
      <div role="status" aria-live="polite" data-testid="canvas-bg-stop-live">
        {bgBanners}
      </div>
      {/* One wrapper in both cases, so tabs appearing or disappearing never remounts JobCanvas (an open Replay or correction form
          would be lost); only its tabpanel attributes change, and without tabs it adds no box of its own. */}
      <div
        className={showTabs ? "cv-panel" : undefined}
        style={showTabs ? undefined : { display: "contents" }}
        role={showTabs ? "tabpanel" : undefined}
        id={showTabs ? "cv-tabpanel" : undefined}
        aria-labelledby={showTabs ? activeTabId : undefined}
      >
        {jobCanvasEl}
      </div>
    </CanvasPane>
  );
}
