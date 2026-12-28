// Pre-send responder, provider readiness, usage source and explicit recovery actions (UX G03, #1112).
//
// Everything here is pure so every state (Practice sample, own key, coding agent, Connected service, local lane,
// missing credentials, locked keychain, changed provider, disconnected service, unsupported tool) is deterministic,
// tested without timers, and shared between Home, main chats and thread chats.
//
// Rules enforced:
// - Practice labels stay clearly separate from Connected.
// - Never assume unknown cost is free: a known workspace budget still
//   explicitly marks cost as unknown before sending.
// - Never silently switch providers: when a selected route is unavailable, show why and offer explicit setup or
//   route-switching actions that keep the unsent draft intact.
// - Connected history routing (POST /v1/chat/messages, item 304e / #1002) is preserved and named truthfully.
import type { Connection } from "../app/connection";
import { listText, t } from "../i18n";
import { BUDDY } from "../lib/lead";
import type { AgentBox } from "../lib/protocol";
import { satangText } from "../pages/job";
import { agentDef, type AgentId, type AgentInfo, type BuiltinId } from "../sessions/agents";
import type { RuntimeKind } from "./adapter";
import type { LinkState } from "./http";
import { pendingRestart } from "./link";
import { answering } from "./mock/buddy";
import { PROVIDER_NAME, providerName, PROVIDERS, type AiChoice, type Provider } from "./ownKey";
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
  | "no_keychain"
  | "unknown"
  | "owner_only"
  | "agent_off"
  | "unsupported_agent"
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
  | { state: "unknown" }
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
  /** True on Home while Kit on this Mac is picked, whose work is a lane here. */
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
  /** Responder used for the most recent send for this workspace+chat so provider switches are surfaced clearly. */
  previous?: { routeKind: RouteKind; responder: string } | null;
}

const NOT_YET: readonly BuiltinId[] = ["codex", "omo"];
const BUDDY_AGENTS: readonly BuiltinId[] = ["claude"];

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
    case "no_keychain":
    case "unknown":
    case "owner_only":
    case "agent_off":
    case "unsupported_agent":
      return t(`chat.route.state.${r}`);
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

/** Whose account a chat's answers are on, for the menu that picks the AI (chat/box/AgentBox.tsx, item 382d), in the words the line above the
 *  box uses: the line is not drawn while all is well, and the cost is then said here. Null where nothing can answer. Whatever answers that
 *  this does not know is said to be of unknown cost, never free. */
export function boxUsage(box: Pick<AgentBox, "agent" | "label">): string | null {
  switch (box.agent) {
    case "":
      return null;
    case "claude":
      return usageLabelOf({ kind: "agent_plan_unknown", agent: box.label });
    case "sample":
      return usageLabelOf({ kind: "sample_none" });
    default: {
      const own = Object.hasOwn(PROVIDER_NAME, box.agent) ? PROVIDER_NAME[box.agent] : undefined;
      if (own) return usageLabelOf({ kind: "own_provider_unknown", provider: own });
      return usageLabelOf({ kind: "unknown" });
    }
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
      out.push({ kind: "use_own_key", provider: p, label: t("chat.route.act.useOwnKey", { provider: PROVIDER_NAME[p] ?? providerName(p) }) });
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
  const status = resolveCurrent(input);
  const previous = input.previous;
  if (
    previous &&
    status.workspaceMode === "practice" &&
    status.readiness === "ready" &&
    status.routeKind !== "local_lane" &&
    (previous.routeKind !== status.routeKind || previous.responder !== status.responder)
  ) {
    const change = t("chat.route.detail.changedFrom", { previous: previous.responder, responder: status.responder });
    status.detail = status.detail ? t("chat.route.detail.both", { first: change, second: status.detail }) : change;
  }
  return status;
}

function resolveCurrent(input: RouteProbeInput): RouteStatus {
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
        "owner_only",
        { kind: "workspace_budget_unknown" },
        t("rt.chat.ownerOnly", { owner: input.helped.owner || t("nc.theOwner"), shop: input.helped.name || t("shops.aShop") }),
        [],
        false,
      );
    }
    // PROV-03 / Gap G-17: if Settings › Manut's AI names another route, state honestly that Connected uses Manut AI's service.
    const note = input.choice.runtime !== "auto" ? t("chat.route.detail.connectedNote") : null;
    const connectedNote = note && restartNote ? t("chat.route.detail.both", { first: note, second: restartNote }) : note ?? restartNote;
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
    const label = providerName(provider);
    const responder = t("bai.who", { provider: label });
    const usage: UsageSource = { kind: "own_provider_unknown", provider: label };
    if (input.keys.state === "loading") {
      return makeStatus("practice", "own_key", responder, "checking", usage, null, [], false);
    }
    if (input.keys.state !== "ready") {
      return makeStatus(
        "practice",
        "own_key",
        responder,
        input.keys.state === "unavailable" ? "no_keychain" : input.keys.state === "locked" ? "locked_keychain" : "unknown",
        usage,
        input.keys.state === "unavailable" ? t("bai.unavailable") : input.keys.state === "locked" ? t("bai.err.keychainLocked") : null,
        [
          ...(input.keys.state !== "unavailable" ? [{ kind: "retry_check" as const, label: t("chat.route.act.retry") }] : []),
          { kind: "open_ai_settings", label: t("chat.route.act.setupAi") },
          ...practiceAlternatives(input.keys, readyAgent, { own: provider }),
        ],
        false,
      );
    }
    const keptKeys = input.keys.kept;
    if (!keptKeys[provider]) {
      const changed = input.previous && input.previous.responder !== responder;
      return makeStatus(
        "practice",
        "own_key",
        responder,
        changed ? "changed_provider" : "missing_credentials",
        usage,
        changed
          ? t("chat.route.detail.changedOwn", { provider: label })
          : t("chat.route.detail.missingOwn", { provider: label }),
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
        t("chat.route.detail.unsupportedToolOwn", { provider: label }),
        [
          ...practiceAlternatives(input.keys, readyAgent, { own: provider }),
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
        "agent_off",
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
        "unsupported_agent",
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

  // Auto uses the same status, attachment checks and recovery actions as the route it picks.
  if (input.hosted?.on) return resolveCurrent({ ...input, choice: { ...input.choice, runtime: "hosted" } });
  if (input.keys.state === "loading") {
    return makeStatus("practice", "coding_agent", t("buddy.anyAgent"), "checking", { kind: "unknown" }, null, [], false);
  }
  if (input.keys.state === "locked" || input.keys.state === "unknown") {
    return resolveCurrent({ ...input, choice: { ...input.choice, runtime: "own" } });
  }
  const kept = input.keys.state === "ready" ? input.keys.kept : null;
  const provider = kept?.[input.choice.provider] ? input.choice.provider : PROVIDERS.find((p) => kept?.[p]);
  if (provider) return resolveCurrent({ ...input, choice: { runtime: "own", provider } });
  if (readyAgent || offAgent || unsupported.length || input.agents.state === "loading") {
    return resolveCurrent({ ...input, choice: { ...input.choice, runtime: "agent" } });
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
