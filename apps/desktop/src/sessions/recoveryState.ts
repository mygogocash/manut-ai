// Restart survival classification and safe recovery draft state (UX E07, #1121).
//
// Uses existing restore evidence on SessionRec, Chat, and Accounts to distinguish all five
// restart survival states without inventing host state or auto-launching duplicate agents:
//   1. live            - process is running (process continuity separated from history status)
//   2. reconnecting    - helper/shell is reconnecting (no stale Stop, no duplicate launch)
//   3. queued          - waiting follow-up messages kept in order within caps (never auto-repeated)
//   4. interrupted     - paused on restart, crash, update hold, dead helper, or failed resume
//   5. transcript_only - saved transcript only (cleanly ended, unsupported agent, or switched account)
import { onDraftGen, onShopMoved } from "../app/draftScope";
import type { AccountGroup } from "../lib/protocol";
import { maskSecrets } from "../lib/secrets";
import { accountForNewSessions } from "../settings/accounts/rules";
import type { ChatItem } from "../state/types";
import { asksFirst, continues, folderName, isGone, type AgentId, type SessionRec } from "./agents";
import { SESSION_CLI } from "./sessionCli";

export type RecoveryKind = "live" | "reconnecting" | "queued" | "interrupted" | "transcript_only";
export type HistoryState = "complete" | "truncated" | "missing";
export type RecoveryAction = "none" | "resume_process" | "new_agent_draft" | "stop_or_resume";

/** Upper bound on queued positions surfaced in recovery banners so long queues stay readable. */
export const MAX_QUEUE_CAP = 50;
/** Character cap on a pre-filled safe resume draft so handoff text stays bounded and editable. */
export const MAX_RESUME_DRAFT_CHARS = 1200;
/** Maximum per-session edited recovery drafts held in memory before oldest-entry eviction. */
export const MAX_RECOVERY_DRAFTS = 40;

export interface RecoveryInput {
  readonly rec: Pick<
    SessionRec,
    | "id"
    | "agent"
    | "status"
    | "cwd"
    | "account"
    | "startedAs"
    | "agentSession"
    | "paused"
    | "historyMissing"
    | "reconnecting"
    | "daemonKept"
    | "keptSince"
    | "resumeFailed"
    | "error"
    | "exitCode"
    | "title"
    | "agentTitle"
    | "promptTitle"
  >;
  /** Whether the session currently has an active in-flight turn. */
  readonly hasTurn?: boolean;
  /** Queued follow-up message ids held in order for this session. */
  readonly queuedIds?: readonly string[];
  /** Number of messages held in a detached window waiting for main. */
  readonly heldCount?: number;
  /** True when earlier history exists outside the currently shown slice. */
  readonly historyTruncated?: boolean;
  /** Active account id for this agent's CLI (null/undefined when accounts do not apply). */
  readonly activeAccount?: string | null;
  /** Whether restored transcript rows exist for this session. */
  readonly hasTranscript?: boolean;
  /** Optional host failure / dead-helper / update-hold note. */
  readonly hostReason?: string | null;
}

export interface RecoverySummary {
  readonly kind: RecoveryKind;
  /** True only when an OS/helper process is actually running; strictly separate from transcript text. */
  readonly processAlive: boolean;
  /** True only when a Stop button maps to a live, non-reconnecting, active turn (zero stale Stop). */
  readonly allowStop: boolean;
  /** Completeness of visible conversation history. */
  readonly history: HistoryState;
  /** True when saved transcript text exists even if the process is gone. */
  readonly hasTranscript: boolean;
  /** 1-based queue position of the head waiting item (bounded within MAX_QUEUE_CAP), or null. */
  readonly queuePosition: number | null;
  /** Total waiting messages (bounded within MAX_QUEUE_CAP). */
  readonly queuedCount: number;
  /** True when the session recorded an account that does not match the currently active account. */
  readonly accountMismatch: boolean;
  /** True when the user may explicitly continue the existing conversation/process. */
  readonly canResumeProcess: boolean;
  /** True when the user may safely prepare an editable resume draft for a new agent session. */
  readonly canOfferDraft: boolean;
  /** Primary recovery path distinction. */
  readonly action: RecoveryAction;
  /** Single-line, secret-masked explanation of why the process stopped when known. */
  readonly reason: string;
  /** Whether to show a recovery status banner for this session. */
  readonly showBanner: boolean;
}

/** Resolve the currently active account id for an agent's CLI, or null if none applies. */
export function activeAccountForAgent(groups: AccountGroup[] | null, agent: AgentId): string | null {
  const cli = SESSION_CLI[agent];
  if (!cli) return null;
  const active = accountForNewSessions(groups, cli);
  return active ? active.id : null;
}

/** Extract a single-line, secret-masked reason string from raw host/session error text. */
function cleanReason(raw: string | null | undefined): string {
  if (!raw) return "";
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines[lines.length - 1] ?? "";
  if (!last) return "";
  const masked = maskSecrets(last);
  return masked.length > 180 ? `${masked.slice(0, 177)}...` : masked;
}

/** Pure classifier mapping restore and runtime evidence to the five restart survival states. */
export function classifyRecoveryState(input: RecoveryInput): RecoverySummary {
  const { rec } = input;
  const hasTurn = Boolean(input.hasTurn);
  const history: HistoryState = rec.historyMissing ? "missing" : input.historyTruncated ? "truncated" : "complete";
  const hasTranscript = Boolean(input.hasTranscript);

  const recordedAccount = rec.account?.trim() ?? "";
  const activeAccount = input.activeAccount?.trim() ?? "";
  const accountMismatch = Boolean(recordedAccount && activeAccount && recordedAccount !== activeAccount);

  const processAlive = rec.status === "running" && !rec.paused;
  // Never show a stale Stop when the helper is reconnecting or the process is no longer live.
  const allowStop = processAlive && !rec.reconnecting && hasTurn;

  const rawQueued = (input.queuedIds?.length ?? 0) + Math.max(0, input.heldCount ?? 0);
  const queuedCount = Math.min(MAX_QUEUE_CAP, Math.max(0, rawQueued));
  const queuePosition = queuedCount > 0 ? 1 : null;

  const reason = cleanReason(rec.error || input.hostReason);
  const supported = !isGone(rec.agent) && asksFirst(rec.agent);

  // 1. Reconnecting to terminal/session helper: never offer Stop or duplicate launch.
  if (rec.reconnecting) {
    return {
      kind: "reconnecting",
      processAlive,
      allowStop: false,
      history,
      hasTranscript,
      queuePosition,
      queuedCount,
      accountMismatch,
      canResumeProcess: false,
      canOfferDraft: false,
      action: "none",
      reason,
      showBanner: true,
    };
  }

  // 2. Account switched or unsupported agent (gone / no-ask) when not live: strictly transcript-only.
  if (!processAlive && (accountMismatch || !supported)) {
    return {
      kind: "transcript_only",
      processAlive: false,
      allowStop: false,
      history,
      hasTranscript,
      queuePosition,
      queuedCount,
      accountMismatch,
      canResumeProcess: false,
      canOfferDraft: false,
      action: "none",
      reason,
      showBanner: true,
    };
  }

  // 3. Interrupted: paused across restart, crashed, failed start, dead helper, or failed CLI resume.
  const crashedExit =
    rec.status === "exited" &&
    (Boolean(rec.resumeFailed) || Boolean(reason) || (typeof rec.exitCode === "number" && rec.exitCode !== 0));
  if (rec.paused || rec.status === "failed" || crashedExit) {
    const canResumeProcess =
      supported &&
      !accountMismatch &&
      !rec.resumeFailed &&
      (Boolean(rec.paused) || (continues(rec.agent) && Boolean(rec.agentSession)));
    const canOfferDraft = supported && !accountMismatch;
    return {
      kind: "interrupted",
      processAlive: false,
      allowStop: false,
      history,
      hasTranscript,
      queuePosition,
      queuedCount,
      accountMismatch,
      canResumeProcess,
      canOfferDraft,
      action: canResumeProcess ? "resume_process" : canOfferDraft ? "new_agent_draft" : "none",
      reason,
      showBanner: true,
    };
  }

  // 4. Cleanly ended session: restored transcript only, separate from process continuity.
  if (rec.status === "exited") {
    const canResumeProcess = supported && !accountMismatch && continues(rec.agent) && Boolean(rec.agentSession);
    const canOfferDraft = supported && !accountMismatch;
    return {
      kind: "transcript_only",
      processAlive: false,
      allowStop: false,
      history,
      hasTranscript,
      queuePosition,
      queuedCount,
      accountMismatch,
      canResumeProcess,
      canOfferDraft,
      action: canResumeProcess ? "resume_process" : canOfferDraft ? "new_agent_draft" : "none",
      reason,
      showBanner: true,
    };
  }

  // 5. Queued follow-up messages kept across restart / active run.
  if (queuedCount > 0) {
    return {
      kind: "queued",
      processAlive,
      allowStop,
      history,
      hasTranscript,
      queuePosition,
      queuedCount,
      accountMismatch,
      canResumeProcess: false,
      canOfferDraft: false,
      action: rec.historyMissing ? "stop_or_resume" : "none",
      reason,
      showBanner: true,
    };
  }

  // 6. Live (or starting) process: never auto-launch or offer a duplicate new-agent draft.
  const showBanner = Boolean(rec.historyMissing || rec.daemonKept || rec.keptSince || history === "truncated");
  return {
    kind: "live",
    processAlive,
    allowStop,
    history,
    hasTranscript,
    queuePosition: null,
    queuedCount: 0,
    accountMismatch,
    canResumeProcess: false,
    canOfferDraft: false,
    action: rec.historyMissing ? "stop_or_resume" : "none",
    reason,
    showBanner,
  };
}

/** Trim and bound a snippet of text after masking any potential secrets. */
function safeSnippet(raw: string, maxChars: number): string {
  const collapsed = maskSecrets(raw).replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  return collapsed.length > maxChars ? `${collapsed.slice(0, Math.max(0, maxChars - 3))}...` : collapsed;
}

export interface SafeResumeDraftInput {
  readonly rec: RecoveryInput["rec"];
  readonly summary: RecoverySummary;
  readonly items?: readonly ChatItem[];
  /** Ids of queued messages that must NOT be copied into a fresh draft so reopening never repeats them. */
  readonly queuedIds?: readonly string[];
}

/** Build a bounded, secret-masked, human-editable handoff draft for starting a new agent session.
 *  Returns null whenever launching a new draft is unsafe (live, reconnecting, account mismatch, unsupported). */
export function buildSafeResumeDraft(input: SafeResumeDraftInput): string | null {
  const { rec, summary, items = [], queuedIds = [] } = input;
  if (!summary.canOfferDraft) return null;

  const queuedSet = new Set(queuedIds);
  const title = safeSnippet(rec.title || rec.agentTitle || rec.promptTitle || folderName(rec.cwd) || rec.id, 120);
  const folder = safeSnippet(folderName(rec.cwd) || rec.cwd || "", 120);

  let lastUser = "";
  let lastAssistant = "";
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item || (item.kind !== "user" && item.kind !== "assistant")) continue;
    // Never copy queued follow-up messages into the handoff draft to prevent duplicate instruction replay.
    if (item.kind === "user" && queuedSet.has(item.id)) continue;
    if (item.kind === "user" && !lastUser) {
      lastUser = safeSnippet(item.text, 320);
    } else if (item.kind === "assistant" && !lastAssistant) {
      lastAssistant = safeSnippet(item.text, 320);
    }
    if (lastUser && lastAssistant) break;
  }

  const lines: string[] = [];
  lines.push(`Continue work from session "${title}"${folder ? ` in folder ${folder}` : ""}.`);
  if (summary.reason) {
    lines.push(`Previous run stopped: ${summary.reason}`);
  } else if (summary.kind === "interrupted") {
    lines.push("Previous run was interrupted when Manut AI restarted.");
  }
  if (lastUser) {
    lines.push(`Last request: ${lastUser}`);
  }
  if (lastAssistant) {
    lines.push(`Last recorded progress: ${lastAssistant}`);
  }
  lines.push("Check the current git status and files first before making changes.");

  const joined = lines.join("\n");
  if (joined.length <= MAX_RESUME_DRAFT_CHARS) return joined;
  return `${joined.slice(0, MAX_RESUME_DRAFT_CHARS - 3)}...`;
}

// Bounded in-memory store for user edits to recovery handoff drafts before they open a new agent draft.
// Cleared on deliberate sign-out (`onDraftGen`) and workspace switch (`onShopMoved`) so no words cross scopes.
const recoveryDrafts = new Map<string, string>();

export function getRecoveryDraft(sessionId: string): string | undefined {
  return recoveryDrafts.get(sessionId);
}

export function setRecoveryDraft(sessionId: string, text: string): void {
  const bounded = text.length > MAX_RESUME_DRAFT_CHARS ? text.slice(0, MAX_RESUME_DRAFT_CHARS) : text;
  recoveryDrafts.delete(sessionId);
  recoveryDrafts.set(sessionId, bounded);
  while (recoveryDrafts.size > MAX_RECOVERY_DRAFTS) {
    const oldest = recoveryDrafts.keys().next().value;
    if (oldest === undefined) break;
    recoveryDrafts.delete(oldest);
  }
}

export function clearRecoveryDraft(sessionId: string): void {
  recoveryDrafts.delete(sessionId);
}

export function clearAllRecoveryDrafts(): void {
  recoveryDrafts.clear();
}

export function recoveryDraftCount(): number {
  return recoveryDrafts.size;
}

onDraftGen(() => {
  recoveryDrafts.clear();
});

onShopMoved(() => {
  recoveryDrafts.clear();
});
