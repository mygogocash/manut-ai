// The canvas the store says is open (`ui.canvas`, item 325), beside the place shown. One job canvas per job: opening another
// job starts it afresh, while switching the same job between its steps and its draft keeps what was typed and opened.
// When the active chat references two or more jobs, the canvas header shows WAI-ARIA tabs with working jobs first (item 325b).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@manut/ui-kit";
import { t } from "../i18n";
import type { Job } from "../runtime/mission";
import { OpError } from "../runtime/opError";
import { getStore, useStore } from "../state/store";
import { threadKey } from "../threads/types";
import { CanvasPane } from "./CanvasPane";
import { clearDeskAutoOpenPending, isDeskAutoOpenPending, markDeskDismissed } from "./deskAutoOpen";
import { DESK_MANY_ENABLED, DeskMany, isDeskManyEnabled } from "./DeskMany";
import { JobCanvas, type CanvasEscapeControl } from "./JobCanvas";
import { MultiJobDesk } from "./MultiJobDesk";
import { multiJobText } from "./multiJobCopy";
import { isMultiJobActive, MULTI_JOB_POLL_MS } from "./multiJobDeskState";
import type { MultiJobPlan } from "../../../../packages/team-mail/src/multiJob";
import { u3Text } from "../chat/u3Copy";
import { canvasTag } from "./steps";
import { currentStopEpoch, isStopEpoch, stopStatusesForShop, useStopQueueVersion } from "./stopQueue";
import { handOnStopRetry, onStopSettled } from "./stopSender";
import { chatJobRefs, nextTabIndex, orderCanvasTabs, type CanvasTabMeta } from "./tabs";

export function CanvasHost({
  inert,
  onOver,
  deskManyEnabled = DESK_MANY_ENABLED,
}: {
  inert?: boolean;
  onOver?: (over: boolean) => void;
  /** Multi-member split desk switch (strictly false by default until item 385d). */
  deskManyEnabled?: boolean;
}) {
  const s = useStore();
  // Multi-member DeskMany overview stays off unless explicitly enabled (385d / explicit test opt-in).
  const manyAllowed = isDeskManyEnabled(deskManyEnabled);
  const [manyOpen, setManyOpen] = useState(false);
  // Multi-member rows desk for one coordinated MultiJobPlan (item 385d): loaded when the open job belongs to a
  // multi-member group; `focusedPartTaskId` lets the person inspect one member's full desk and return cleanly.
  const [multiPlan, setMultiPlan] = useState<MultiJobPlan | null>(null);
  const [partJobs, setPartJobs] = useState<Record<string, Job>>({});
  const [focusedPartTaskId, setFocusedPartTaskId] = useState<string | null>(null);
  const [multiStopping, setMultiStopping] = useState(false);
  const [multiStopError, setMultiStopError] = useState<string | null>(null);
  const multiGen = useRef(0);
  const multiSeq = useRef(0);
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

  // Clear cached tab metadata, DeskMany, and multi-member desk state whenever the workspace changes.
  useEffect(() => {
    setTabMeta({});
    setManyOpen(false);
    setMultiPlan(null);
    setPartJobs({});
    setFocusedPartTaskId(null);
    setMultiStopping(false);
    setMultiStopError(null);
    multiGen.current += 1;
    multiSeq.current += 1;
    loadedSeqRef.current = {};
    listAppliedSeq.current = listStartSeq.current;
  }, [shop]);

  // Reset DeskMany whenever the active chat drops below two jobs so reopening tabs later starts on single-job view.
  useEffect(() => {
    if (!showTabs) setManyOpen(false);
  }, [showTabs]);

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
            merged[row.id] = { title: row.title, stage: row.stage, bot: row.bot };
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
      if (existing && existing.title === job.title && existing.stage === job.stage && existing.bot === job.bot) return prev;
      return { ...prev, [job.id]: { title: job.title, stage: job.stage, bot: job.bot } };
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
            merged[row.id] = { title: row.title, stage: row.stage, bot: row.bot };
          }
          return merged;
        });
      })
      .catch(() => {
        /* the tab keeps its last known state when the list read fails */
      });
  }, []);

  // A Stop that no canvas sent (stopSender.ts: one pressed on a line in the chat, one kept while offline, or a retry this canvas handed on)
  // was answered: the tabs' labels wait for its workspace to be the one shown.
  useEffect(
    () =>
      onStopSettled((forShop) => {
        if (getStore().getState().shops.current === forShop) refreshTabMeta(forShop, currentStopEpoch());
      }),
    [refreshTabMeta],
  );

  const activeJobId = canvas?.job ?? null;
  const stopQueueVer = useStopQueueVersion();

  // Loads a multi-member job plan (and its started child tasks' small-page snapshots) for the open canvas job.
  // Bumps a monotonic `multiSeq` so out-of-order polls never overwrite newer Stop/refresh state, and preserves
  // the last verified plan across transient poll errors instead of collapsing the desk.
  const loadMultiPlan = useCallback(
    async (lookupId: string, forShop: string | null, gen: number) => {
      const seq = ++multiSeq.current;
      let res: { plan: MultiJobPlan | null; summary: unknown };
      try {
        res = await getStore().actions.missionMultiJob(lookupId);
      } catch {
        // Transient read failure (503/offline): preserve last verified multi-job desk state cleanly.
        return;
      }
      if (multiGen.current !== gen || multiSeq.current !== seq || getStore().getState().shops.current !== forShop) return;
      const plan = res.plan && res.plan.parts.length >= 2 ? res.plan : null;
      setMultiPlan(plan);
      if (!plan) {
        setPartJobs({});
        setFocusedPartTaskId(null);
        return;
      }
      const taskIds = plan.parts.map((p) => p.taskId).filter((id): id is string => typeof id === "string" && id.length > 0);
      if (taskIds.length === 0) {
        setPartJobs({});
        return;
      }
      const loaded = await Promise.all(
        taskIds.map(async (taskId) => {
          const job = await getStore()
            .actions.missionJob(taskId)
            .catch(() => null);
          return job ? ([taskId, job] as const) : null;
        }),
      );
      if (multiGen.current !== gen || multiSeq.current !== seq || getStore().getState().shops.current !== forShop) return;
      const nextMap: Record<string, Job> = {};
      for (const entry of loaded) {
        if (entry) nextMap[entry[0]] = entry[1];
      }
      setPartJobs(nextMap);
    },
    [],
  );

  // Detect whether the open job belongs to a multi-member job (item 385d); always clear prior job's multi-job state
  // immediately when `activeJobId` changes so a transient load error for the new job can never keep or stop the old group.
  useEffect(() => {
    multiGen.current += 1;
    multiSeq.current += 1;
    setMultiPlan(null);
    setPartJobs({});
    setFocusedPartTaskId(null);
    setMultiStopping(false);
    setMultiStopError(null);
    if (!activeJobId || switchingShop) return;
    const gen = multiGen.current;
    void loadMultiPlan(activeJobId, shop, gen);
    return () => {
      multiGen.current += 1;
      multiSeq.current += 1;
    };
  }, [activeJobId, shop, switchingShop, loadMultiPlan]);

  // Poll multi-member job progress while any part is still active or waiting on the owner.
  const multiGroupId = multiPlan?.groupId ?? null;
  const multiActive = multiPlan ? isMultiJobActive(multiPlan) : false;
  useEffect(() => {
    if (!multiGroupId || !multiActive || switchingShop) return;
    const forShop = shop;
    const gen = multiGen.current;
    const id = setInterval(() => {
      void loadMultiPlan(multiGroupId, forShop, gen);
    }, MULTI_JOB_POLL_MS);
    return () => clearInterval(id);
  }, [multiGroupId, multiActive, shop, switchingShop, loadMultiPlan]);

  // Refresh the multi-member rows desk when a background Stop settles for this workspace.
  useEffect(
    () =>
      onStopSettled((forShop) => {
        if (multiGroupId && getStore().getState().shops.current === forShop) {
          void loadMultiPlan(multiGroupId, forShop, multiGen.current);
        }
      }),
    [multiGroupId, loadMultiPlan],
  );
  // Pure read during render (no render-phase mutation): whether this `(shop, job)` opened automatically so CanvasPane
  // preserves chat-box focus; cleared in a commit effect keyed on both `shop` and `activeJobId`.
  const autoOpened = activeJobId !== null && isDeskAutoOpenPending(shop, activeJobId);
  useEffect(() => {
    if (activeJobId) clearDeskAutoOpenPending(shop, activeJobId);
  }, [shop, activeJobId]);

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

  const showMany = manyAllowed && showTabs && manyOpen;
  const hasMulti = multiPlan !== null && multiPlan.parts.length >= 2;
  const showMulti = !showMany && hasMulti && focusedPartTaskId === null;
  const viewedShop = s.shops.list.find((x) => x.id === shop);
  const isOwner = viewedShop?.role === "owner";
  const displayedCanvas = hasMulti && focusedPartTaskId ? { kind: "job" as const, job: focusedPartTaskId } : canvas;

  const stopMulti = () => {
    if (!multiPlan || multiStopping || !isOwner) return;
    const forShop = shop;
    const groupId = multiPlan.groupId;
    const gen = multiGen.current;
    // Invalidate any pre-Stop in-flight poll so it can never overwrite the post-Stop state back to working.
    multiSeq.current += 1;
    setMultiStopping(true);
    setMultiStopError(null);
    void getStore()
      .actions.missionStop(groupId)
      .then(() => {
        if (multiGen.current !== gen || getStore().getState().shops.current !== forShop) return;
        setMultiStopping(false);
        void loadMultiPlan(groupId, forShop, gen);
        refreshTabMeta(forShop, currentStopEpoch());
      })
      .catch((err: unknown) => {
        if (multiGen.current !== gen || getStore().getState().shops.current !== forShop) return;
        setMultiStopping(false);
        const msg = err instanceof OpError && err.message ? err.message : multiJobText("mj.stopErrorFallback");
        setMultiStopError(msg);
      });
  };

  const jobCanvasEl = (
    <JobCanvas
      key={`${shop ?? ""}:${displayedCanvas.job}`}
      canvas={displayedCanvas}
      covers={over}
      registerEscape={registerEscape}
      onJobLoaded={onJobLoaded}
      onHandoffStopRetry={handOnStopRetry}
    />
  );

  return (
    <CanvasPane
      label={t("canvas.region", { title: t(canvas.kind === "draft" ? "canvas.tag.draft" : "job.title") })}
      onClose={() => {
        markDeskDismissed(shop, canvas.job);
        s.closeCanvas();
      }}
      inert={inert}
      autoFocus={!autoOpened}
      shows={showMany ? `many:${refsKey}` : showMulti ? `multi:${multiPlan.groupId}` : `${displayedCanvas.kind}:${displayedCanvas.job}`}
      onOver={report}
      onEscape={onEscape}
      onOtherKey={onOtherKey}
    >
      {showTabs && (
        <div className="cv-tabs-bar">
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
              if (!e.currentTarget.contains(e.relatedTarget)) {
                tabsHadFocus.current = false;
                tabsCanvasRef.current = null;
              }
            }}
          >
            {tabs.map((tab, i) => {
              const selected = !showMany && tab.id === canvas.job;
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
                  aria-controls={showMany || showMulti ? undefined : "cv-tabpanel"}
                  aria-label={tag ? t("canvas.tabLabel", { title: label, status: t(tag.word) }) : label}
                  tabIndex={selected || (showMany && i === 0) ? 0 : -1}
                  data-stage={tab.stage ?? undefined}
                  data-testid={`canvas-tab-${tab.id}`}
                  onClick={() => {
                    setManyOpen(false);
                    selectTab(i, false);
                  }}
                  onKeyDown={(e) => {
                    const next = nextTabIndex(i, tabs.length, e.key);
                    if (next === null) return;
                    e.preventDefault();
                    setManyOpen(false);
                    selectTab(next, true);
                  }}
                >
                  {working && <span className="cv-tab-dot mo-loading" aria-hidden="true" />}
                  <span className="cv-tab-label">{label}</span>
                </button>
              );
            })}
          </div>
          {manyAllowed && (
            <button
              type="button"
              className={`dm-toggle${showMany ? " on" : ""}`}
              aria-pressed={showMany}
              onClick={() => setManyOpen((v) => !v)}
              data-testid="desk-many-toggle"
            >
              {u3Text("u3.deskMany.allView")}
            </button>
          )}
        </div>
      )}
      {/* One polite region always mounted, so every background Stop change is announced once and a second banner never opens a second region. */}
      <div role="status" aria-live="polite" data-testid="canvas-bg-stop-live">
        {bgBanners}
      </div>
      {showMany ? (
        <DeskMany
          tabs={tabs}
          bots={s.bots}
          onSelect={(tab) => {
            setManyOpen(false);
            s.openCanvas({ kind: tab.kind, job: tab.id });
          }}
          onViewOne={() => setManyOpen(false)}
          onClose={() => {
            markDeskDismissed(shop, canvas.job);
            s.closeCanvas();
          }}
        />
      ) : showMulti ? (
        <MultiJobDesk
          plan={multiPlan}
          partJobs={partJobs}
          bots={s.bots}
          isOwner={isOwner}
          stopping={multiStopping}
          stopError={multiStopError}
          onStop={stopMulti}
          onOpenPart={(taskId) => setFocusedPartTaskId(taskId)}
          onNeeds={() => {
            s.openPage("approvals");
            if (over) s.closeCanvas();
          }}
          onClose={() => {
            markDeskDismissed(shop, canvas.job);
            s.closeCanvas();
          }}
        />
      ) : (
        /* One wrapper in both cases, so tabs appearing or disappearing never remounts JobCanvas (an open Replay or correction form
           would be lost); only its tabpanel attributes change, and without tabs it adds no box of its own. */
        <div
          className={showTabs || (hasMulti && focusedPartTaskId) ? "cv-panel" : undefined}
          style={showTabs || (hasMulti && focusedPartTaskId) ? undefined : { display: "contents" }}
          role={showTabs ? "tabpanel" : undefined}
          id={showTabs ? "cv-tabpanel" : undefined}
          aria-labelledby={showTabs ? activeTabId : undefined}
        >
          {hasMulti && focusedPartTaskId && (
            <div className="mj-back-bar">
              <Button kind="quiet" onClick={() => setFocusedPartTaskId(null)} testId="multi-job-back">
                {multiJobText("mj.backToAll")}
              </Button>
            </div>
          )}
          {jobCanvasEl}
        </div>
      )}
    </CanvasPane>
  );
}
