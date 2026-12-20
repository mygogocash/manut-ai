// Pre-send responder, provider readiness, usage source and explicit recovery actions (UX G03, #1112).
//
// Everything here is pure so every state (Practice sample, own key, coding agent, Connected service, local lane,
// missing credentials, locked keychain, changed provider, disconnected service, unsupported tool) is deterministic,
// tested without timers, and shared between Home, main chats and thread chats.
//
// Rules enforced:
// - Practice labels stay clearly separate from Connected.
// - Never assume unknown cost is free: every non-sample route without an authoritative budget/allowance read
//   explicitly marks cost as unknown before sending.
// - Never silently switch providers: when a selected route is unavailable, show why and offer explicit setup or
//   route-switching actions that keep the unsent draft intact.
// - Connected history routing (POST /v1/chat/messages, item 304e / #1002) is preserved and named truthfully.
import type { Connection } from "../app/connection";
import { listText, t } from "../i18n";
import { BUDDY } from "../lib/lead";
import { satangText } from "../pages/job";
import { agentDef, type AgentId, type AgentInfo, type BuiltinId } from "../sessions/agents";
import type { RuntimeKind } from "./adapter";
import type { LinkState } from "./http";
import { pendingRestart } from "./link";
import { answering } from "./mock/buddy";
import { PROVIDER_NAME, PROVIDERS, type AiChoice, type Provider } from "./ownKey";
import { hostOf, type RuntimeSetting } from "./setting";

/** Where a message will actually be answered. Practice sample is always separate from Connected. */
export type RouteKind =
  | "practice_sample"
  | "own_key"
  | "coding_agent"
  | "hosted_allowance"
  | "connected_service"
  | "local_lane"
  | "local_runtime";

/** Pre-send readiness state for the selected route. */
export type RouteReadiness =
  | "ready"
  | "checking"
  | "missing_credentials"
  | "locked_keychain"
  | "changed_provider"
  | "disconnected_service"
  | "unsupported_tool";

/** Known usage/cost source. Unknown cost is always explicit and never assumed free. */
export type UsageSource =
  | { kind: "sample_none" }
  | { kind: "own_provider_unknown"; provider: string }
  | { kind: "agent_plan_unknown"; agent: string }
  | { kind: "workspace_budget"; spentSatang: number; capSatang: number }
  | { kind: "workspace_budget_unknown" }
  | { kind: "hosted_allowance"; spentSatang: number; allowanceSatang: number }
  | { kind: "unknown" };

/** Explicit user-triggered actions to fix setup or switch routes without losing the draft. */
export type RouteActionKind =
  | "open_ai_settings"
  | "open_providers_settings"
  | "open_connection_settings"
  | "sign_in"
  | "use_sample"
  | "use_own_key"
  | "use_agent"
  | "retry_check";

export interface RouteAction {
  kind: RouteActionKind;
  label: string;
  provider?: Provider;
}

export interface RouteStatus {
  workspaceMode: "practice" | "connected" | "local";
  workspaceLabel: string;
  routeKind: RouteKind;
  responder: string;
  readiness: RouteReadiness;
  readinessLabel: string;
  usageSource: UsageSource;
  usageLabel: string;
  detail: string | null;
  actions: RouteAction[];
  supportsTools: boolean;
}

export type KeyProbe =
  | { state: "loading" }
  | { state: "ready"; kept: Record<Provider, boolean> }
  | { state: "locked" }
  | { state: "unavailable" };

export type AgentProbe =
  | { state: "loading" }
  | { state: "ready"; list: readonly AgentInfo[] }
  | { state: "error" };

export interface RouteProbeInput {
  runtimeKind: RuntimeKind;
  started: RuntimeSetting;
  saved: RuntimeSetting;
  /** Target bot id ("buddy", "nam", "kit", etc.) or null when no bot is ready yet. */
  bot: string | null;
  /** True for Home's Make with Kit local Mac lane on Connected. */
  isLane?: boolean;
  laneAgent?: string | null;
  /** Choice from Settings › Manut's AI. */
  choice: AiChoice;
  keys: KeyProbe;
  agents: AgentProbe;
  /** Optional hosted allowance read when available. */
  hosted?: { on: true; allowanceSatang: number; spentSatang: number } | { on: false } | null;
  /** Connected runtime link state and offline cache flag. */
  link: LinkState | null;
  showingCache: boolean;
  conn: Connection;
  botOffline?: boolean;
  /** WebSocket / Hermes local bot readiness. */
  botReadyStatus?: "checking" | "ready" | "not";
  botReadyError?: string;
  /** Model label for Connected or local bot chats. */
  botModel?: string;
  /** Connected workspace monthly AI budget when known (owner workspace only). */
  budget?: { spentSatang: number; capSatang: number } | null;
  /** Non-null when viewing a workspace where the person is only a helper. */
  helped?: { name: string; owner: string } | null;
  /** True when the unsent message carries a file/tool request unsupported by text-only or sample routes. */
  hasUnsupportedToolInput?: boolean;
  /** Previously resolved ready responder for this workspace+chat so provider switches are surfaced clearly. */
  previous?: { routeKind: RouteKind; responder: string } | null;
}

const NOT_YET: readonly BuiltinId[] = ["codex", "omo"];
const BUDDY_AGENTS: readonly BuiltinId[] = ["claude"];

/** Classifies a keychain status error so unsupported OSes stay separate from locked or denied keychains (any non-unavailable
 *  failure fails closed as locked so we never silently switch providers). */
export function classifyKeyStatusError(e: unknown): "locked" | "unavailable" {
  const word = String(e instanceof Error ? e.message : e).trim();
  return word === "unavailable" ? "unavailable" : "locked";
}

function disabledAgent(agents: readonly AgentInfo[]): AgentId | null {
  return BUDDY_AGENTS.find((id) => agents.some((a) => a.id === id && !!a.path && a.off)) ?? null;
}

function unsupportedAgents(agents: readonly AgentInfo[]): string[] {
  return NOT_YET.filter((id) => agents.some((a) => a.id === id && !!a.path)).map((id) => agentDef(id).label);
}

function readinessLabelOf(r: RouteReadiness): string {
  switch (r) {
    case "ready":
      return t("chat.route.state.ready");
    case "checking":
      return t("chat.route.state.checking");
    case "missing_credentials":
      return t("chat.route.state.missing");
    case "locked_keychain":
      return t("chat.route.state.locked");
    case "changed_provider":
      return t("chat.route.state.changed");
    case "disconnected_service":
      return t("chat.route.state.disconnected");
    case "unsupported_tool":
      return t("chat.route.state.unsupportedTool");
  }
}

function usageLabelOf(u: UsageSource): string {
  switch (u.kind) {
    case "sample_none":
      return t("chat.route.usage.sample");
    case "own_provider_unknown":
      return t("chat.route.usage.ownUnknown", { provider: u.provider });
    case "agent_plan_unknown":
      return t("chat.route.usage.agentUnknown", { agent: u.agent });
    case "workspace_budget":
      return t("chat.route.usage.workspaceBudget", { spent: satangText(u.spentSatang), cap: satangText(u.capSatang) });
    case "workspace_budget_unknown":
      return t("chat.route.usage.workspaceUnknown");
    case "hosted_allowance":
      return t("chat.route.usage.hosted", { spent: satangText(u.spentSatang), allowance: satangText(u.allowanceSatang) });
    case "unknown":
      return t("chat.route.usage.unknown");
  }
}

function workspaceNameOf(setting: RuntimeSetting): string {
  return setting.mode === "connected" ? t("chat.route.workspace.connected") : t("chat.route.workspace.practice");
}

function makeStatus(
  workspaceMode: "practice" | "connected" | "local",
  routeKind: RouteKind,
  responder: string,
  readiness: RouteReadiness,
  usageSource: UsageSource,
  detail: string | null,
  actions: RouteAction[],
  supportsTools: boolean,
): RouteStatus {
  const workspaceLabel =
    workspaceMode === "connected"
      ? t("chat.route.workspace.connected")
      : workspaceMode === "practice"
        ? t("chat.route.workspace.practice")
        : t("chat.route.workspace.local");
  return {
    workspaceMode,
    workspaceLabel,
    routeKind,
    responder,
    readiness,
    readinessLabel: readinessLabelOf(readiness),
    usageSource,
    usageLabel: usageLabelOf(usageSource),
    detail,
    actions,
    supportsTools,
  };
}

/** Explicit switch alternatives offered when a Practice route is unavailable. Never switches automatically. */
function practiceAlternatives(
  keys: KeyProbe,
  readyAgent: AgentId | null,
  exclude: { sample?: boolean; own?: Provider; agent?: boolean } = {},
): RouteAction[] {
  const out: RouteAction[] = [];
  if (keys.state === "ready") {
    for (const p of PROVIDERS) {
      if (exclude.own === p || !keys.kept[p]) continue;
      out.push({ kind: "use_own_key", provider: p, label: t("chat.route.act.useOwnKey", { provider: PROVIDER_NAME[p] }) });
    }
  }
  if (!exclude.agent && readyAgent) {
    out.push({ kind: "use_agent", label: t("chat.route.act.useAgent", { agent: agentDef(readyAgent).label }) });
  }
  if (!exclude.sample) {
    out.push({ kind: "use_sample", label: t("chat.route.act.useSample") });
  }
  return out;
}

/** Resolves who will actually answer the next message, whether that route is ready, its known usage source, and
 *  explicit recovery actions before the user sends. */
export function resolveRouteStatus(input: RouteProbeInput): RouteStatus {
  const restartNote = pendingRestart(input.saved, input.started)
    ? t("chat.route.detail.changedPending", { active: workspaceNameOf(input.started), saved: workspaceNameOf(input.saved) })
    : null;

  // Home Make on Connected using a local Mac lane (runs on the person's local coding agent, outside workspace budget).
  if (input.isLane && input.laneAgent) {
    return makeStatus(
      input.runtimeKind === "http" ? "connected" : "practice",
      "local_lane",
      t("chat.route.responder.localLane", { agent: input.laneAgent }),
      "ready",
      { kind: "agent_plan_unknown", agent: input.laneAgent },
      t("chat.route.detail.localLane", { agent: input.laneAgent }),
      [],
      true,
    );
  }

  // Connected runtime (apps/api POST /v1/chat/messages; preserves owner decision in #1002 / item 304e).
  if (input.runtimeKind === "http") {
    const host = input.started.mode === "connected" ? hostOf(input.started.origin) : "";
    const responder = input.botModel
      ? t("chat.route.responder.connectedModel", { host, model: input.botModel })
      : t("chat.route.responder.connected", { host });
    const usage: UsageSource = input.budget
      ? { kind: "workspace_budget", spentSatang: input.budget.spentSatang, capSatang: input.budget.capSatang }
      : { kind: "workspace_budget_unknown" };
    if (input.link === "signed_out") {
      return makeStatus(
        "connected",
        "connected_service",
        responder,
        "missing_credentials",
        usage,
        t("rt.signedOut"),
        [{ kind: "sign_in", label: t("chat.route.act.signIn") }],
        false,
      );
    }
    if (input.link === "offline" || input.link === "unavailable" || input.showingCache || input.conn.offline || input.conn.trouble) {
      const why = input.link === "unavailable" || input.conn.trouble ? t("rt.unavailable") : t("rt.offline");
      return makeStatus(
        "connected",
        "connected_service",
        responder,
        "disconnected_service",
        usage,
        why,
        [{ kind: "open_connection_settings", label: t("chat.route.act.openConnection") }],
        false,
      );
    }
    if (input.link === "connecting" || !input.conn.open) {
      return makeStatus("connected", "connected_service", responder, "checking", usage, restartNote, [], false);
    }
    if (input.helped) {
      return makeStatus(
        "connected",
        "connected_service",
        responder,
        "missing_credentials",
        { kind: "workspace_budget_unknown" },
        t("rt.chat.ownerOnly", { owner: input.helped.owner || t("nc.theOwner"), shop: input.helped.name || t("shops.aShop") }),
        [],
        false,
      );
    }
    // PROV-03 / Gap G-17: if Settings › Manut's AI names another route, state honestly that Connected uses Manut AI's service.
    const connectedNote =
      input.choice.runtime !== "auto" ? t("chat.route.detail.connectedNote") : restartNote;
    return makeStatus("connected", "connected_service", responder, "ready", usage, connectedNote, [], false);
  }

  // Local WebSocket bridge runtime (Hermes / e2e).
  if (input.runtimeKind === "websocket") {
    const responder = input.botModel || t("home.brand");
    const usage: UsageSource = { kind: "unknown" };
    if (!input.conn.open || input.botOffline) {
      return makeStatus(
        "local",
        "local_runtime",
        responder,
        "disconnected_service",
        usage,
        input.conn.trouble ? t("states.trouble") : t("chat.connecting"),
        [],
        true,
      );
    }
    if (input.botReadyStatus === "not") {
      return makeStatus(
        "local",
        "local_runtime",
        responder,
        "missing_credentials",
        usage,
        input.botReadyError || null,
        [{ kind: "open_providers_settings", label: t("chat.route.act.openProviders") }],
        true,
      );
    }
    return makeStatus("local", "local_runtime", responder, "ready", usage, null, [], true);
  }

  // Practice mode (in-process runtime). Non-Manut team members (Nam, Pim, Ton, Kit) always answer with built-in Practice samples.
  if (input.bot !== null && input.bot !== BUDDY) {
    return makeStatus(
      "practice",
      "practice_sample",
      t("chat.route.responder.sample"),
      "ready",
      { kind: "sample_none" },
      restartNote,
      restartNote ? [{ kind: "open_connection_settings", label: t("chat.route.act.openConnection") }] : [],
      false,
    );
  }

  // Practice mode, Manut (Buddy) chat or Home Chat box.
  const readyAgent = input.agents.state === "ready" ? answering(input.agents.list) : null;
  const offAgent = input.agents.state === "ready" ? disabledAgent(input.agents.list) : null;
  const unsupported = input.agents.state === "ready" ? unsupportedAgents(input.agents.list) : [];

  // 1. Explicit Practice sample route: zero provider calls, never checks keychain or agents.
  if (input.choice.runtime === "sample") {
    if (input.hasUnsupportedToolInput) {
      return makeStatus(
        "practice",
        "practice_sample",
        t("chat.route.responder.sample"),
        "unsupported_tool",
        { kind: "sample_none" },
        t("chat.route.detail.unsupportedToolSample"),
        [
          ...practiceAlternatives(input.keys, readyAgent, { sample: true }),
          { kind: "open_ai_settings", label: t("chat.route.act.change") },
        ],
        false,
      );
    }
    return makeStatus(
      "practice",
      "practice_sample",
      t("chat.route.responder.sample"),
      "ready",
      { kind: "sample_none" },
      restartNote,
      [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
      false,
    );
  }

  // 2. Explicit hosted allowance route.
  if (input.choice.runtime === "hosted") {
    if (input.hosted && input.hosted.on) {
      return makeStatus(
        "practice",
        "hosted_allowance",
        t("bai.hosted"),
        "ready",
        { kind: "hosted_allowance", spentSatang: input.hosted.spentSatang, allowanceSatang: input.hosted.allowanceSatang },
        restartNote,
        [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
        false,
      );
    }
    return makeStatus(
      "practice",
      "hosted_allowance",
      t("bai.hosted"),
      "disconnected_service",
      { kind: "unknown" },
      t("bai.hostedSoon"),
      [
        ...practiceAlternatives(input.keys, readyAgent),
        { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
      ],
      false,
    );
  }

  // 3. Explicit own API key route (OpenAI or Anthropic). Never silently switches providers.
  if (input.choice.runtime === "own") {
    const provider = input.choice.provider;
    const providerName = PROVIDER_NAME[provider];
    const responder = t("bai.who", { provider: providerName });
    const usage: UsageSource = { kind: "own_provider_unknown", provider: providerName };
    if (input.keys.state === "loading") {
      return makeStatus("practice", "own_key", responder, "checking", usage, null, [], false);
    }
    if (input.keys.state === "locked" || input.keys.state === "unavailable") {
      return makeStatus(
        "practice",
        "own_key",
        responder,
        "locked_keychain",
        usage,
        input.keys.state === "unavailable" ? t("bai.unavailable") : t("bai.err.keychainLocked"),
        [
          ...(input.keys.state === "locked" ? [{ kind: "retry_check" as const, label: t("chat.route.act.retry") }] : []),
          { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
          ...practiceAlternatives(input.keys, readyAgent, { own: provider }),
        ],
        false,
      );
    }
    const keptKeys = input.keys.kept;
    if (!keptKeys[provider]) {
      const otherSaved = PROVIDERS.some((p) => p !== provider && keptKeys[p]);
      const changed = (input.previous !== null && input.previous !== undefined && input.previous.responder !== responder) || otherSaved;
      return makeStatus(
        "practice",
        "own_key",
        responder,
        changed ? "changed_provider" : "missing_credentials",
        usage,
        changed
          ? t("chat.route.detail.changedOwn", { provider: providerName })
          : t("chat.route.detail.missingOwn", { provider: providerName }),
        [
          { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
          ...practiceAlternatives(input.keys, readyAgent, { own: provider }),
        ],
        false,
      );
    }
    if (input.hasUnsupportedToolInput) {
      return makeStatus(
        "practice",
        "own_key",
        responder,
        "unsupported_tool",
        usage,
        t("chat.route.detail.unsupportedToolOwn", { provider: providerName }),
        [
          ...practiceAlternatives(input.keys, readyAgent, { own: provider }),
          { kind: "open_ai_settings", label: t("chat.route.act.change") },
        ],
        false,
      );
    }
    const switchedDetail =
      input.previous && input.previous.responder !== responder
        ? t("chat.route.detail.changedFrom", { previous: input.previous.responder, responder })
        : restartNote;
    return makeStatus(
      "practice",
      "own_key",
      responder,
      "ready",
      usage,
      switchedDetail,
      [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
      false,
    );
  }

  // 4. Explicit coding agent route (Claude Code on this computer).
  if (input.choice.runtime === "agent") {
    if (input.agents.state === "loading") {
      return makeStatus("practice", "coding_agent", t("buddy.anyAgent"), "checking", { kind: "unknown" }, null, [], true);
    }
    if (readyAgent) {
      const name = agentDef(readyAgent).label;
      return makeStatus(
        "practice",
        "coding_agent",
        name,
        "ready",
        { kind: "agent_plan_unknown", agent: name },
        restartNote,
        [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
        true,
      );
    }
    if (offAgent) {
      const name = agentDef(offAgent).label;
      return makeStatus(
        "practice",
        "coding_agent",
        name,
        "changed_provider",
        { kind: "agent_plan_unknown", agent: name },
        t("buddy.off", { agent: name }),
        [
          { kind: "open_providers_settings", label: t("chat.route.act.openProviders") },
          ...practiceAlternatives(input.keys, null, { agent: true }),
        ],
        true,
      );
    }
    if (unsupported.length > 0) {
      const names = listText(unsupported);
      return makeStatus(
        "practice",
        "coding_agent",
        names,
        "unsupported_tool",
        { kind: "unknown" },
        t("chat.route.detail.unsupportedAgent", { agents: names }),
        [
          { kind: "open_providers_settings", label: t("chat.route.act.openProviders") },
          ...practiceAlternatives(input.keys, null, { agent: true }),
          { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
        ],
        false,
      );
    }
    return makeStatus(
      "practice",
      "coding_agent",
      t("buddy.noAgent"),
      "missing_credentials",
      { kind: "unknown" },
      t("bai.none"),
      [
        { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
        ...practiceAlternatives(input.keys, null, { agent: true }),
      ],
      false,
    );
  }

  // 5. Automatic route ("auto"): show the exact responder that will answer BEFORE sending; never hide a locked keychain.
  if (input.keys.state === "loading" || input.agents.state === "loading") {
    return makeStatus("practice", "coding_agent", t("buddy.anyAgent"), "checking", { kind: "unknown" }, null, [], false);
  }
  if (input.keys.state === "locked") {
    const providerName = PROVIDER_NAME[input.choice.provider];
    return makeStatus(
      "practice",
      "own_key",
      t("bai.who", { provider: providerName }),
      "locked_keychain",
      { kind: "own_provider_unknown", provider: providerName },
      t("bai.err.keychainLocked"),
      [
        { kind: "retry_check", label: t("chat.route.act.retry") },
        { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
        ...practiceAlternatives(input.keys, readyAgent),
      ],
      false,
    );
  }
  if (input.hosted && input.hosted.on) {
    return makeStatus(
      "practice",
      "hosted_allowance",
      t("bai.hosted"),
      "ready",
      { kind: "hosted_allowance", spentSatang: input.hosted.spentSatang, allowanceSatang: input.hosted.allowanceSatang },
      restartNote,
      [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
      false,
    );
  }
  const savedProvider =
    input.keys.state === "ready"
      ? input.keys.kept[input.choice.provider]
        ? input.choice.provider
        : PROVIDERS.find((p) => input.keys.state === "ready" && input.keys.kept[p])
      : undefined;
  if (savedProvider) {
    const providerName = PROVIDER_NAME[savedProvider];
    const responder = t("bai.who", { provider: providerName });
    const usage: UsageSource = { kind: "own_provider_unknown", provider: providerName };
    if (input.hasUnsupportedToolInput) {
      return makeStatus(
        "practice",
        "own_key",
        responder,
        "unsupported_tool",
        usage,
        t("chat.route.detail.unsupportedToolOwn", { provider: providerName }),
        [
          ...practiceAlternatives(input.keys, readyAgent, { own: savedProvider }),
          { kind: "open_ai_settings", label: t("chat.route.act.change") },
        ],
        false,
      );
    }
    return makeStatus(
      "practice",
      "own_key",
      responder,
      "ready",
      usage,
      restartNote,
      [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
      false,
    );
  }
  if (readyAgent) {
    const name = agentDef(readyAgent).label;
    return makeStatus(
      "practice",
      "coding_agent",
      name,
      "ready",
      { kind: "agent_plan_unknown", agent: name },
      restartNote,
      [{ kind: "open_ai_settings", label: t("chat.route.act.change") }],
      true,
    );
  }
  if (offAgent) {
    const name = agentDef(offAgent).label;
    return makeStatus(
      "practice",
      "coding_agent",
      name,
      "changed_provider",
      { kind: "agent_plan_unknown", agent: name },
      t("buddy.off", { agent: name }),
      [
        { kind: "open_providers_settings", label: t("chat.route.act.openProviders") },
        { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
        { kind: "use_sample", label: t("chat.route.act.useSample") },
      ],
      true,
    );
  }
  if (unsupported.length > 0) {
    const names = listText(unsupported);
    return makeStatus(
      "practice",
      "coding_agent",
      names,
      "unsupported_tool",
      { kind: "unknown" },
      t("chat.route.detail.unsupportedAgent", { agents: names }),
      [
        { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
        { kind: "use_sample", label: t("chat.route.act.useSample") },
      ],
      false,
    );
  }
  return makeStatus(
    "practice",
    "own_key",
    t("chat.route.responder.none"),
    "missing_credentials",
    { kind: "unknown" },
    t("bai.none"),
    [
      { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
      { kind: "use_sample", label: t("chat.route.act.useSample") },
    ],
    false,
  );
}
