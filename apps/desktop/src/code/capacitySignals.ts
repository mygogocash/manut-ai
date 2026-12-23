// Read-only provider & capacity comparison signals before starting parallel agents (UX X05, #1129).
//
// Reuses already-loaded local snapshots from sessions, accounts, plan limits, own-key choice, and optional
// usage/outside-use reports. Never starts a run, never polls a paid endpoint, never spends quota, and never
// switches providers automatically (`CAPACITY_INSPECTION_BOUNDARY`).
//
// Key invariants:
// - Shows known availability, active & queued work counts, observation source, and observation age for each option.
// - Distinguishes `ready`, `busy`, `near_limit`, `limited`, `stale`, `signed_out`, `changed_account`, `unsupported`,
//   and `unknown` states cleanly.
// - Stale, unsupported, signed-out, changed-account, and unknown states NEVER imply free capacity (`limitKnown: false`,
//   `impliesFreeCapacity: false`).
// - Tracked account fingerprints are bounded by `MAX_TRACKED_CLI_ACCOUNTS` and cleared on deliberate sign-out via
//   `onDraftGen` so a prior session's account state never leaks.
import { draftGen, onDraftGen } from "../app/draftScope";
import { maskSecrets } from "../lib/secrets";
import type { AccountCli, AccountGroup, UsageProvider } from "../lib/protocol";
import { agentLabel, offeredAgents, type AgentId, type AgentInfo, type SessionRec } from "../sessions/agents";
import { isPlanLimit, planResetsAt } from "../sessions/planLimit";
import { agentSignedOut } from "../sessions/signedOut";
import type { LoginStatus } from "../settings/accounts/native";
import { agentLimit } from "../jobs/ask";
import type { OutsideReport } from "../usage/outside";
import type { AiChoice } from "../runtime/ownKey";
import { topPercent } from "../sidebar/usageFormat";

export type CapacityState =
  | "ready"
  | "busy"
  | "near_limit"
  | "limited"
  | "stale"
  | "signed_out"
  | "changed_account"
  | "unsupported"
  | "unknown";

export type ObservationSourceKind =
  | "local_cli_files"
  | "local_estimate"
  | "plan_limit_event"
  | "account_status"
  | "none";

export type CapacitySettingsTarget = "accounts" | "providers" | "ai";

/** Strict read-only inspection guarantee: checking capacity has zero side effects. */
export interface CapacityInspectionBoundary {
  readonly startsRun: false;
  readonly pollsPaidEndpoint: false;
  readonly spendsQuota: false;
  readonly switchesProvider: false;
}

export const CAPACITY_INSPECTION_BOUNDARY: CapacityInspectionBoundary = Object.freeze({
  startsRun: false,
  pollsPaidEndpoint: false,
  spendsQuota: false,
  switchesProvider: false,
});

export interface ProviderCapacityOption {
  readonly agentId: AgentId;
  readonly label: string;
  readonly accountLabel: string | null;
  readonly state: CapacityState;
  readonly limitKnown: boolean;
  /** Explicitly false everywhere: inspection never implies free capacity when limits are missing, stale, or restricted. */
  readonly impliesFreeCapacity: false;
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly atLimitLanes: number;
  readonly usedPercent: number | null;
  readonly resetsAtSec: number | null;
  readonly sourceKind: ObservationSourceKind;
  readonly isLocalEstimate: boolean;
  readonly observedAtMs: number | null;
  readonly ageSeconds: number | null;
  readonly outsideTokensToday: number | null;
  readonly settingsTarget: CapacitySettingsTarget;
}

export interface CapacityComparisonReport {
  readonly options: readonly ProviderCapacityOption[];
  readonly totalActive: number;
  readonly totalQueued: number;
  readonly limitedCount: number;
  readonly unavailableOrUnknownCount: number;
  readonly generatedAtMs: number;
  readonly authorized: boolean;
  readonly boundary: CapacityInspectionBoundary;
}

export interface CapacitySignalInput {
  readonly agents: readonly AgentInfo[];
  readonly sessions: readonly Pick<SessionRec, "id" | "agent" | "status" | "error">[];
  /** Optional active turn status per session id (e.g. `running`). */
  readonly turns?: Readonly<Record<string, { status: string } | null | undefined>>;
  /** Optional queued/waiting message or lane count per session id. */
  readonly queuedBySession?: Readonly<Record<string, number>>;
  /** Optional set of session ids whose last turn ended at a plan limit (`code/lane.ts` `endedAtLimit`). */
  readonly atLimitSessionIds?: ReadonlySet<string>;
  readonly groups: readonly AccountGroup[] | null;
  readonly accountStatus?: Readonly<Record<string, LoginStatus>>;
  /** Optional prior observed active account per agent/CLI id for `changed_account` detection. */
  readonly lastSeenAccounts?: Readonly<Record<string, string | null>>;
  /** Already-cached usage provider snapshots when available; never triggers a network poll. */
  readonly usageProviders?: readonly UsageProvider[];
  /** Optional local outside-use reports (from `usage/outside.ts`) when enabled by the user. */
  readonly outsideReports?: readonly Pick<OutsideReport, "tool" | "today" | "read_at" | "partial">[];
  /** Optional Buddy AI choice (`runtime/ownKey.ts`) to surface own-key settings link when relevant. */
  readonly ownKeyChoice?: AiChoice;
  readonly nowMs: number;
  /** Workspace/account authorization boundary; false redacts account labels and reports unknown fail-closed. */
  readonly authorized?: boolean;
}

export interface ObservationAgeParts {
  readonly kind: "none" | "just_now" | "minutes" | "hours" | "days";
  readonly n: number;
}

export const STALE_OBSERVATION_SEC = 10 * 60;
export const NEAR_LIMIT_PERCENT = 80;
export const MAX_CAPACITY_OPTIONS = 12;
export const MAX_TRACKED_CLI_ACCOUNTS = 20;

const trackedAccounts = new Map<string, string>();
let trackedGen = draftGen();

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    trackedAccounts.clear();
    trackedGen = gen;
  }
}

/** Drop tracked account fingerprints (deliberate sign-out and tests). */
export function clearTrackedCapacityAccounts(): void {
  trackedAccounts.clear();
  trackedGen = draftGen();
}

onDraftGen(clearTrackedCapacityAccounts);

/** Record the currently observed active account for a CLI id; returns the previously seen account if it changed. */
export function observeCapacityAccount(cli: string, activeAccount: string | null): string | null {
  syncGen();
  if (!cli || !activeAccount) return null;
  const prev = trackedAccounts.get(cli) ?? null;
  if (trackedAccounts.has(cli)) trackedAccounts.delete(cli);
  trackedAccounts.set(cli, activeAccount);
  while (trackedAccounts.size > MAX_TRACKED_CLI_ACCOUNTS) {
    const oldest = trackedAccounts.keys().next().value;
    if (oldest === undefined) break;
    trackedAccounts.delete(oldest);
  }
  return prev && prev !== activeAccount ? prev : null;
}

/** Read a plain snapshot of tracked CLI accounts for pure comparison calls. */
export function readTrackedCapacityAccounts(): Record<string, string | null> {
  syncGen();
  const out: Record<string, string | null> = {};
  for (const [k, v] of trackedAccounts) out[k] = v;
  return out;
}

/** Break an observation age in seconds into localized display parts. */
export function formatObservationAge(ageSeconds: number | null): ObservationAgeParts {
  if (ageSeconds === null || !Number.isFinite(ageSeconds) || ageSeconds < 0) {
    return { kind: "none", n: 0 };
  }
  if (ageSeconds < 60) return { kind: "just_now", n: 0 };
  const mins = Math.floor(ageSeconds / 60);
  if (mins < 60) return { kind: "minutes", n: mins };
  const hours = Math.floor(mins / 60);
  if (hours < 24) return { kind: "hours", n: hours };
  return { kind: "days", n: Math.floor(hours / 24) };
}

function activeAccountLabel(groups: readonly AccountGroup[] | null, agentId: AgentId): string | null {
  const group = groups?.find((g) => g.cli === (agentId as AccountCli));
  if (!group || !group.active) return null;
  const found = group.accounts.find((a) => a.id === group.active);
  const raw = found?.email || found?.label || group.active;
  return raw ? maskSecrets(raw).trim().slice(0, 80) : null;
}

function groupFor(groups: readonly AccountGroup[] | null, agentId: AgentId): AccountGroup | undefined {
  return groups?.find((g) => g.cli === (agentId as AccountCli));
}

function loginOut(status: Readonly<Record<string, LoginStatus>> | undefined, group: AccountGroup | undefined): boolean {
  if (!status || !group || !group.active) return false;
  const st = status[`${group.cli}:${group.active}`];
  return st?.logged_in === false;
}

function accountUsageFor(groups: readonly AccountGroup[] | null, agentId: AgentId): UsageProvider | undefined {
  const group = groupFor(groups, agentId);
  if (!group || !group.active) return undefined;
  const acct = group.accounts.find((a) => a.id === group.active);
  return acct?.usage ?? undefined;
}

function usageFor(providers: readonly UsageProvider[] | undefined, agentId: AgentId): UsageProvider | undefined {
  return providers?.find((p) => p.id === agentId);
}

function outsideFor(
  reports: readonly Pick<OutsideReport, "tool" | "today" | "read_at" | "partial">[] | undefined,
  agentId: AgentId,
): Pick<OutsideReport, "tool" | "today" | "read_at" | "partial"> | undefined {
  return reports?.find((r) => r.tool === agentId);
}

/** Build a pure read-only capacity comparison report across available agent options. */
export function buildCapacityComparison(input: CapacitySignalInput): CapacityComparisonReport {
  const {
    agents,
    sessions,
    turns = {},
    queuedBySession = {},
    atLimitSessionIds = new Set<string>(),
    groups,
    accountStatus,
    lastSeenAccounts,
    usageProviders,
    outsideReports,
    ownKeyChoice,
    nowMs,
    authorized = true,
  } = input;

  const nowSec = Math.floor(nowMs / 1000);
  const mutableAgents = Array.isArray(agents) ? [...agents] : [];
  const sessionList = Array.isArray(sessions) ? sessions : [];
  const offered = offeredAgents(mutableAgents).filter((a) => Boolean(a.path));
  const offeredIds = new Set(offered.map((a) => a.id));
  const disabled = mutableAgents.filter((a) => !offeredIds.has(a.id) && Boolean(a.off));
  const combined = [...offered, ...disabled];
  const candidateAgents: readonly AgentInfo[] = combined.slice(0, MAX_CAPACITY_OPTIONS);

  const options: ProviderCapacityOption[] = candidateAgents.map((agent) => {
    const id = agent.id;
    const label = agentLabel(id, mutableAgents);
    const group = groupFor(groups, id);
    const currentAccount = authorized ? activeAccountLabel(groups, id) : null;
    const prevAccount = lastSeenAccounts?.[id] ?? null;

    // Count active & queued sessions strictly from local in-memory state.
    let activeCount = 0;
    let queuedCount = 0;
    let atLimitLanes = 0;
    let errorLimitResetSec: number | null = null;

    for (const s of sessionList) {
      if (s.agent !== id) continue;
      const turn = turns[s.id];
      const isWorking = s.status === "running" || turn?.status === "running" || turn?.status === "starting";
      const isWaiting = s.status === "starting";
      if (isWorking) activeCount += 1;
      else if (isWaiting) queuedCount += 1;

      const extraQueued = queuedBySession[s.id] ?? 0;
      if (Number.isFinite(extraQueued) && extraQueued > 0) {
        queuedCount += Math.trunc(extraQueued);
      }

      const hitLimit = atLimitSessionIds.has(s.id) || (typeof s.error === "string" && isPlanLimit(s.error));
      if (hitLimit) {
        atLimitLanes += 1;
        if (typeof s.error === "string") {
          const resetMs = planResetsAt(s.error);
          if (resetMs !== undefined) {
            const sec = Math.floor(resetMs / 1000);
            if (errorLimitResetSec === null || sec > errorLimitResetSec) errorLimitResetSec = sec;
          }
        }
      }
    }

    const usage = authorized ? (usageFor(usageProviders, id) ?? accountUsageFor(groups, id)) : undefined;
    const outside = authorized ? outsideFor(outsideReports, id) : undefined;
    const limit = authorized ? agentLimit(groups, id) : null;
    const signedOut =
      authorized &&
      (agentSignedOut({ groups: groups ? [...groups] : null, status: accountStatus ?? {} }, id) ||
        loginOut(accountStatus, group));
    const activeAccountId = authorized ? (group?.active ?? currentAccount) : null;
    const accountChanged = authorized && Boolean(prevAccount && activeAccountId && prevAccount !== activeAccountId);
    const unsupported = Boolean(agent.off) || (group !== undefined && !group.installed) || !agent.path;

    const rawObservedSec = usage?.source_mtime ?? outside?.read_at ?? null;
    const observedAtMs = rawObservedSec !== null ? rawObservedSec * 1000 : null;
    const ageSeconds = rawObservedSec !== null ? Math.max(0, nowSec - rawObservedSec) : null;
    const usageWindowStale =
      usage !== undefined &&
      (usage.state === "stale" ||
        usage.windows.some((w) => w.stale === true || (w.resets_at !== undefined && w.resets_at < nowSec)));
    const isStale = (ageSeconds !== null && ageSeconds > STALE_OBSERVATION_SEC) || usageWindowStale;

    const pct = usage ? topPercent(usage) : null;
    const resetsAtSec =
      limit?.until ??
      errorLimitResetSec ??
      usage?.windows.find((w) => w.resets_at !== undefined && w.resets_at >= nowSec)?.resets_at ??
      null;

    let state: CapacityState;
    let limitKnown = false;
    let usedPercent: number | null = null;
    let sourceKind: ObservationSourceKind = "none";
    let isLocalEstimate = true;

    if (!authorized) {
      state = "unknown";
      sourceKind = "none";
      isLocalEstimate = true;
    } else if (unsupported) {
      state = "unsupported";
      sourceKind = "account_status";
      isLocalEstimate = true;
    } else if (accountChanged) {
      state = "changed_account";
      sourceKind = "account_status";
      isLocalEstimate = true;
    } else if (signedOut) {
      state = "signed_out";
      sourceKind = "account_status";
      isLocalEstimate = true;
    } else if (limit !== null || usage?.state === "limited" || atLimitLanes > 0) {
      state = "limited";
      limitKnown = true;
      usedPercent = pct ?? 100;
      sourceKind = atLimitLanes > 0 ? "plan_limit_event" : usage ? "local_cli_files" : "account_status";
      isLocalEstimate = sourceKind !== "local_cli_files";
    } else if (isStale) {
      state = "stale";
      limitKnown = false;
      usedPercent = null;
      sourceKind = usage ? "local_cli_files" : "local_estimate";
      isLocalEstimate = true;
    } else if (usage?.state === "near" || (pct !== null && pct >= NEAR_LIMIT_PERCENT)) {
      state = "near_limit";
      limitKnown = true;
      usedPercent = pct;
      sourceKind = "local_cli_files";
      isLocalEstimate = false;
    } else if (pct !== null && usage) {
      state = activeCount > 0 || queuedCount > 0 ? "busy" : "ready";
      limitKnown = true;
      usedPercent = pct;
      sourceKind = "local_cli_files";
      isLocalEstimate = false;
    } else {
      // Missing usage percent or observation: always explicit `unknown` (never implies free capacity!).
      state = "unknown";
      limitKnown = false;
      usedPercent = null;
      sourceKind = activeCount + queuedCount > 0 || outside ? "local_estimate" : "none";
      isLocalEstimate = true;
    }

    const settingsTarget: CapacitySettingsTarget =
      state === "signed_out" || state === "changed_account" || state === "limited" || state === "near_limit"
        ? "accounts"
        : ownKeyChoice?.runtime === "own"
          ? "ai"
          : "providers";

    return {
      agentId: id,
      label,
      accountLabel: currentAccount,
      state,
      limitKnown,
      impliesFreeCapacity: false,
      activeCount,
      queuedCount,
      atLimitLanes,
      usedPercent,
      resetsAtSec,
      sourceKind,
      isLocalEstimate,
      observedAtMs,
      ageSeconds,
      outsideTokensToday: outside ? outside.today : null,
      settingsTarget,
    };
  });

  let totalActive = 0;
  let totalQueued = 0;
  let limitedCount = 0;
  let unavailableOrUnknownCount = 0;
  for (const o of options) {
    totalActive += o.activeCount;
    totalQueued += o.queuedCount;
    if (o.state === "limited") limitedCount += 1;
    if (
      o.state === "unknown" ||
      o.state === "stale" ||
      o.state === "signed_out" ||
      o.state === "changed_account" ||
      o.state === "unsupported"
    ) {
      unavailableOrUnknownCount += 1;
    }
  }

  return {
    options,
    totalActive,
    totalQueued,
    limitedCount,
    unavailableOrUnknownCount,
    generatedAtMs: nowMs,
    authorized,
    boundary: CAPACITY_INSPECTION_BOUNDARY,
  };
}
