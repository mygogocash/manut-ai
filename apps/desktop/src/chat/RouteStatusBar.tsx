// Pre-send responder, readiness, usage source and explicit recovery bar (UX G03, #1112).
//
// Shown directly above the composer on Home, main chats and thread chats so a person always sees:
// 1. Whether they are in Practice or Connected (never blended).
// 2. Who/which route will actually answer their next message and whether it is ready.
// 3. The known usage/cost source (unknown cost is explicitly labeled unknown, never assumed free).
// 4. Explicit setup or route-switching actions when unavailable, preserving any unsent draft in the box.
//
// Never contacts any provider or keychain when Practice sample is selected, drops stale probe results across
// workspace switches and unmount (CodeRabbit rules 1 and 5), and restores keyboard focus when recovery buttons
// resolve away (`coderabbit-ui.md`).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Tag, type TagTone } from "@manut/ui-kit";
import "./routeStatus.css";
import { useConnection } from "../app/connection";
import { onDraftChange, unsentWordsOf } from "../app/drafts";
import { t } from "../i18n";
import { BUDDY } from "../lib/lead";
import type { Bot } from "../lib/protocol";
import { helpedShop } from "../lib/shops";
import type { AskRoute } from "../pages/home";
import { runtimeKind, startedRuntime } from "../runtime";
import { useLinkState, useShowingCache } from "../runtime/link";
import { aiChoice, onAiChoice, setAiChoice, type OwnKeyHost } from "../runtime/ownKey";
import {
  classifyKeyStatusError,
  resolveRouteStatus,
  type AgentProbe,
  type KeyProbe,
  type RouteAction,
  type RouteKind,
  type RouteReadiness,
  type RouteStatus,
} from "../runtime/providerRoute";
import { readRuntimeSetting } from "../runtime/setting";
import { getHost, type BuddyHost } from "../sessions/host";
import { useStore } from "../state/store";
import { spentKey, useBudget } from "../sidebar/budget";
import { useBotReady } from "./connect/ready";

export type RouteProbeHost = Pick<OwnKeyHost, "ownKeyStatus"> & Pick<BuddyHost, "agents">;

/** Cap tracked workspace+chat scopes so long sessions with many threads keep memory bounded (CodeRabbit rule 6). */
const MAX_TRACKED_SCOPES = 50;

function readinessTone(r: RouteReadiness): TagTone {
  switch (r) {
    case "ready":
      return "ok";
    case "checking":
      return "work";
    case "missing_credentials":
    case "changed_provider":
    case "unsupported_tool":
      return "wait";
    case "locked_keychain":
    case "disconnected_service":
      return "bad";
  }
}

function actionTestId(action: RouteAction): string {
  switch (action.kind) {
    case "use_own_key":
      return `route-act-use-${action.provider ?? "own"}`;
    case "use_sample":
      return "route-act-use-sample";
    case "use_agent":
      return "route-act-use-agent";
    case "open_ai_settings":
      return "route-act-setup-ai";
    case "open_providers_settings":
      return "route-act-providers";
    case "open_connection_settings":
      return "route-act-connection";
    case "sign_in":
      return "route-act-sign-in";
    case "retry_check":
      return "route-act-retry";
  }
}

export interface RouteStatusViewProps {
  status: RouteStatus;
  onAction: (action: RouteAction) => void;
}

/** Pure presentational bar so tests can inspect every state, locale, theme and keyboard flow directly. */
export function RouteStatusView({ status, onAction }: RouteStatusViewProps) {
  const ready = status.readiness === "ready";
  const inlineAction = ready && status.actions.length === 1 ? status.actions[0] : null;
  const rowActions = inlineAction ? [] : status.actions;
  // Announce readiness/responder transitions politely once per change without moving focus.
  const liveText = status.readiness === "checking" ? "" : `${status.workspaceLabel} · ${status.responder} · ${status.readinessLabel} · ${status.usageLabel}`;
  return (
    <div className="rs-wrap">
      <section
        className="rs-bar"
        aria-label={t("chat.route.region")}
        data-testid="route-status"
        data-workspace-mode={status.workspaceMode}
        data-route={status.routeKind}
        data-readiness={status.readiness}
      >
        <div className="rs-top">
          <Tag
            tone={status.workspaceMode === "connected" ? "work" : "idle"}
            testId="route-workspace"
            extra={{ "data-workspace-mode": status.workspaceMode }}
          >
            {status.workspaceLabel}
          </Tag>
          <span className="rs-who" data-testid="route-responder">
            {t("chat.route.answering", { responder: status.responder })}
          </span>
          <Tag
            tone={readinessTone(status.readiness)}
            testId="route-readiness"
            extra={{ "data-readiness": status.readiness }}
          >
            {status.readinessLabel}
          </Tag>
          <span className="rs-usage" data-testid="route-usage" data-usage-kind={status.usageSource.kind}>
            {status.usageLabel}
          </span>
          {inlineAction && (
            <>
              <span className="rs-spacer" aria-hidden="true" />
              <Button kind="quiet" className="rs-act" testId={actionTestId(inlineAction)} onClick={() => onAction(inlineAction)}>
                {inlineAction.label}
              </Button>
            </>
          )}
        </div>
        {(status.detail || rowActions.length > 0) && (
          <>
            {status.detail && (
              <p className="rs-detail" data-testid="route-detail">
                {status.detail}
              </p>
            )}
            {rowActions.length > 0 && (
              <div className="rs-actions" role="group" aria-label={t("chat.route.region")} data-testid="route-actions">
                {rowActions.map((a, idx) => (
                  <Button
                    key={`${a.kind}-${a.provider ?? ""}`}
                    kind={idx === 0 ? "primary" : "secondary"}
                    className="rs-act"
                    testId={actionTestId(a)}
                    onClick={() => onAction(a)}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}
        <span className="rs-sr" role="status" aria-live="polite" data-testid="route-live">
          {liveText}
        </span>
      </section>
    </div>
  );
}

export interface RouteStatusBarProps {
  /** Chat draft key ("buddy", "nam", "fold:buddy:t1", "home") so unsent file/tool checks stay scoped to this box. */
  chatKey: string;
  /** Target bot for this chat, or null while unresolved on Home. */
  bot: Bot | null;
  /** On Home, the resolved AskRoute (Chat vs Make with Kit vs local Mac lane). */
  homeRoute?: AskRoute | null;
  /** Optional probe host override for focused tests. */
  host?: RouteProbeHost;
  /** Optional explicit override when a caller knows an unsupported tool request is pending. */
  toolRequested?: boolean;
}

/** Wired pre-send status bar mounted directly above Composer in Chat, ThreadChat and HomeBox. */
export function RouteStatusBar({ chatKey, bot, homeRoute, host, toolRequested = false }: RouteStatusBarProps) {
  const s = useStore();
  const conn = useConnection();
  const link = useLinkState();
  const showingCache = useShowingCache();
  const started = startedRuntime();
  const saved = readRuntimeSetting();
  const kind = runtimeKind(started);
  const choice = useSyncExternalStore(onAiChoice, aiChoice, aiChoice);
  const unsentWords = useSyncExternalStore(
    onDraftChange,
    () => unsentWordsOf(chatKey),
    () => "",
  );
  const botReady = useBotReady(bot?.name ?? "");

  const isLane = homeRoute?.to === "lane";
  const laneAgent = isLane ? homeRoute.mac.agentWord : null;
  const targetBot = isLane ? null : homeRoute ? homeRoute.bot : (bot?.name ?? null);
  const needsPracticeProbe = kind === "mock" && !isLane && (targetBot === null || targetBot === BUDDY) && choice.runtime !== "sample";

  const [keys, setKeys] = useState<KeyProbe>({ state: "loading" });
  const [agents, setAgents] = useState<AgentProbe>({ state: "loading" });
  const [retryTick, setRetryTick] = useState(0);
  const genRef = useRef(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Keyed by workspace + chat so a provider switch in one workspace never leaks into another (CodeRabbit rule 5).
  const [previousByScope, setPreviousByScope] = useState<Record<string, { routeKind: RouteKind; responder: string }>>({});
  const scopeKey = `${s.shops.current ?? ""}:${chatKey}`;

  useEffect(() => {
    const gen = ++genRef.current;
    if (!needsPracticeProbe) return;
    const probeHost = host ?? getHost();
    setKeys({ state: "loading" });
    setAgents({ state: "loading" });
    let live = true;
    void probeHost.ownKeyStatus().then(
      (kept) => {
        if (!live || gen !== genRef.current) return;
        const valid = kept && typeof kept === "object" && typeof kept.openai === "boolean" && typeof kept.anthropic === "boolean";
        setKeys({ state: "ready", kept: valid ? kept : { openai: false, anthropic: false } });
      },
      (err: unknown) => {
        if (!live || gen !== genRef.current) return;
        setKeys({ state: classifyKeyStatusError(err) });
      },
    );
    void probeHost.agents().then(
      (list) => {
        if (!live || gen !== genRef.current) return;
        setAgents({ state: "ready", list: Array.isArray(list) ? list : [] });
      },
      () => {
        if (!live || gen !== genRef.current) return;
        setAgents({ state: "error" });
      },
    );
    return () => {
      live = false;
    };
  }, [needsPracticeProbe, choice.runtime, choice.provider, s.shops.current, s.ui.view, retryTick, host]);

  const helped = helpedShop(s.shops);
  const activeModel =
    targetBot
      ? s.models[targetBot]?.current.model || s.chats[targetBot]?.model || bot?.model || ""
      : "";
  const budget = useBudget(s.shops.current, spentKey(s.chats));
  const previous = previousByScope[scopeKey] ?? null;

  const status = resolveRouteStatus({
    runtimeKind: kind,
    started,
    saved,
    bot: targetBot,
    isLane,
    laneAgent,
    choice,
    keys,
    agents,
    link,
    showingCache,
    conn,
    botOffline: bot?.status === "offline",
    botReadyStatus: botReady.status,
    botReadyError: botReady.error,
    botModel: activeModel,
    budget,
    helped: helped ? { name: helped.name, owner: helped.owner } : null,
    hasUnsupportedToolInput: toolRequested || unsentWords.trim().length > 0,
    previous,
  });

  useEffect(() => {
    if (status.readiness !== "ready") return;
    setPreviousByScope((cur) => {
      const existing = cur[scopeKey];
      if (existing && existing.routeKind === status.routeKind && existing.responder === status.responder) return cur;
      const entries = Object.entries(cur).filter(([k]) => k !== scopeKey);
      entries.push([scopeKey, { routeKind: status.routeKind, responder: status.responder }]);
      return Object.fromEntries(entries.slice(-MAX_TRACKED_SCOPES));
    });
  }, [scopeKey, status.readiness, status.routeKind, status.responder]);

  const focusComposer = useCallback(() => {
    const container = wrapRef.current?.closest(".pane, .hbox") ?? document;
    const composer = container.querySelector<HTMLTextAreaElement>('textarea[data-testid="composer"]');
    composer?.focus();
  }, []);

  const clearPrevious = useCallback(() => {
    setPreviousByScope((cur) => {
      if (!(scopeKey in cur)) return cur;
      const next = { ...cur };
      delete next[scopeKey];
      return next;
    });
  }, [scopeKey]);

  const handleAction = useCallback(
    (action: RouteAction) => {
      switch (action.kind) {
        case "use_sample":
          // Clear previous route for this chat before explicit switch so the chosen route reads cleanly as Ready.
          clearPrevious();
          focusComposer();
          setAiChoice({ ...aiChoice(), runtime: "sample" });
          return;
        case "use_own_key":
          if (!action.provider) return;
          clearPrevious();
          focusComposer();
          setAiChoice({ runtime: "own", provider: action.provider });
          return;
        case "use_agent":
          clearPrevious();
          focusComposer();
          setAiChoice({ ...aiChoice(), runtime: "agent" });
          return;
        case "open_ai_settings":
          s.openSettings("ai");
          return;
        case "open_providers_settings":
          s.openSettings("providers");
          return;
        case "open_connection_settings":
          s.openSettings("developer");
          return;
        case "sign_in":
          s.openSettings("general");
          return;
        case "retry_check":
          setRetryTick((n) => n + 1);
          return;
      }
    },
    [clearPrevious, focusComposer, s],
  );

  return (
    <div ref={wrapRef}>
      <RouteStatusView status={status} onAction={handleAction} />
    </div>
  );
}
