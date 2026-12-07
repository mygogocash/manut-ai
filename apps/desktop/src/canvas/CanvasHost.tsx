// The canvas the store says is open (`ui.canvas`, item 325), beside the place shown. One job canvas per job: opening another
// job starts it afresh, while switching the same job between its steps and its draft keeps what was typed and opened.
// When the active chat references two or more jobs, the canvas header shows WAI-ARIA tabs with working jobs first (item 325b).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { useConnection } from "../app/connection";
import { canStopJobs } from "../lib/shops";
import { runtimeKind } from "../runtime";
import type { Job } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { threadKey } from "../threads/types";
import { CanvasPane } from "./CanvasPane";
import { JobCanvas, type CanvasEscapeControl } from "./JobCanvas";
import { canvasTag } from "./steps";
import { queuedStopsForShop, takeQueuedStop, unqueueStop } from "./stopQueue";
import { chatJobRefs, nextTabIndex, orderCanvasTabs, type CanvasTabMeta } from "./tabs";

export function CanvasHost({ inert, onOver }: { inert?: boolean; onOver?: (over: boolean) => void }) {
  const s = useStore();
  const conn = useConnection();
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
  const tabButtons = useRef<Record<string, HTMLButtonElement | null>>({});

  // Clear cached tab metadata whenever the workspace changes, even when tabs are currently hidden.
  useEffect(() => {
    setTabMeta({});
  }, [shop]);

  useEffect(() => {
    if (!showTabs || switchingShop) return;
    const gen = ++tabMetaGen.current;
    const forShop = shop;
    void getStore()
      .actions.missionJobs()
      .then((res) => {
        if (tabMetaGen.current !== gen || getStore().getState().shops.current !== forShop) return;
        const next: Record<string, CanvasTabMeta> = {};
        for (const row of res.jobs) next[row.id] = { title: row.title, stage: row.stage };
        setTabMeta((prev) => ({ ...next, ...prev }));
      })
      .catch(() => {
        /* tab labels fall back cleanly when the list read fails */
      });
  }, [showTabs, refsKey, shop, switchingShop]);

  // Keep the open job's tab title and live working status fresh as JobCanvas loads or polls it, dropping any answer from
  // a workspace the person already switched away from.
  const onJobLoaded = useCallback((job: Job, forShop: string | null) => {
    if (getStore().getState().shops.current !== forShop) return;
    setTabMeta((prev) => {
      const existing = prev[job.id];
      if (existing && existing.title === job.title && existing.stage === job.stage) return prev;
      return { ...prev, [job.id]: { title: job.title, stage: job.stage } };
    });
  }, []);

  // Flush stops queued while offline for jobs in this workspace that are not currently mounted in JobCanvas (for example,
  // when the person queued Stop on Tab 1 and switched to Tab 2 before reconnecting). Jobs already known to be non-working
  // are unqueued rather than sent, and the active job's own JobCanvas flushes itself so it updates its stop note and refresh.
  const mayStop = canStopJobs(s.shops, runtimeKind() === "http");
  const activeJobId = canvas?.job ?? null;
  useEffect(() => {
    if (switchingShop) return;
    const forShop = shop;
    for (const jobId of queuedStopsForShop(forShop)) {
      const known = tabMeta[jobId];
      if (known && known.stage !== "working") unqueueStop(forShop, jobId);
    }
    if (!conn.open || conn.offline || !mayStop) return;
    for (const jobId of queuedStopsForShop(forShop)) {
      if (jobId === activeJobId) continue;
      if (!takeQueuedStop(forShop, jobId)) continue;
      void getStore().actions.missionStop(jobId).catch(() => {
        /* background stop failed; opening that job lets the person see its live state and stop again */
      });
    }
  }, [conn.open, conn.offline, switchingShop, mayStop, shop, activeJobId, tabMeta]);

  const tabs = useMemo(() => (showTabs ? orderCanvasTabs(chatRefs, tabMeta) : []), [showTabs, chatRefs, tabMeta]);

  if (!canvas) return null;

  const activeTabId = showTabs ? `cv-tab-${canvas.job}` : undefined;
  const selectTab = (index: number, moveFocus: boolean) => {
    const target = tabs[index];
    if (!target) return;
    s.openCanvas({ kind: target.kind, job: target.id });
    if (moveFocus) tabButtons.current[target.id]?.focus();
  };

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
        <div className="cv-tabs" role="tablist" aria-label={t("canvas.tabs")} data-testid="canvas-tabs">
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
      {showTabs ? (
        <div className="cv-panel" role="tabpanel" id="cv-tabpanel" aria-labelledby={activeTabId}>
          <JobCanvas key={`${shop ?? ""}:${canvas.job}`} canvas={canvas} covers={over} registerEscape={registerEscape} onJobLoaded={onJobLoaded} />
        </div>
      ) : (
        <JobCanvas key={`${shop ?? ""}:${canvas.job}`} canvas={canvas} covers={over} registerEscape={registerEscape} onJobLoaded={onJobLoaded} />
      )}
    </CanvasPane>
  );
}
