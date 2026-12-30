// Where Buddy gets its AI (items 304, 388, 394; docs/buddy-ai.md). Four roads, picked in Settings › Manut's AI:
//
// - sample: a local Practice reply, only by explicit choice. It uses no key or agent.
// - hosted: Manut AI's own free allowance, through apps/api (hosted.ts, item 304b). Off until the owner sets its size and
//   prices, so it shows as "coming soon" unless the backend says it is on (`GET /v1/buddy/hosted`), and is taken only where
//   the runtime hands `ChoosingBuddy` a hosted Buddy (Practice has no backend, so it hands none).
// - own: the person's own AI key, kept in the keychain by the shell (src-tauri/src/own_key/) under its connection id and
//   sent only to that provider's compiled-in host, from the shell. All provider metadata (names, hosts, key prefixes,
//   links and models) comes from `@manut/model-catalog` so adding a provider requires zero branches here.
// - agent: the coding agent on this computer (Claude Code), as before (mock/buddy.ts), for developers.
//
// With no choice made ("auto"), Buddy takes the first that can answer: hosted when it is on, then a kept key, then the
// coding agent. A computer with no keychain can still use its agent. An unreadable status or a failed key send
// stops the attempt without trying another provider. Status checks ask only whether items exist.
//
// On the key's road and the allowance's, Buddy answers in words only: the shell offers the model no tool, so nothing it says
// acts, and nothing here opens an ask. Anything that acts stays on the roads that go through approval-core, as today.
import type { HistoryModel } from "@manut/agent-events";
import { isCharacterId } from "@manut/character-agents";
import {
  CATALOG,
  defaultModelOf,
  findProvider,
  modelForLevel,
  providerIds,
  type Catalog,
  type ModelLevel,
  type ModelSpec,
} from "@manut/model-catalog";
import type { AgentBox, ClarifyAnswers } from "../lib/protocol";
import { DICT, LANGS, t } from "../i18n";
import type { BuddyLine, BuddyMind, BuddyOut, BuddyTurn, BuddyWho, BuddyChoice } from "./mock/buddy";
import type { AgentCommand } from "../chat/parts/commands";
import { clearKeyLimitNotice, reportKeyLimitStop, reportKeyLimitWarning } from "../chat/keyLimit/keyLimitState";
import { askFreeGeminiPii, clearFreeGeminiPii } from "../chat/keyBox/FreeGeminiPiiCard";
import { detectPersonalInfo, stripMessageForFreeTier, stripWorkspaceMemoryForFreeTier } from "../chat/keyBox/freeGeminiGuard";
import { threadKey } from "../threads/types";

/** Maps Practice's internal `bot\0session` turn key to the UI chat/thread key (`bot` or `fold:bot:session`). */
function uiChatKey(key: string): string {
  const at = key.indexOf("\u0000");
  return at < 0 ? key : threadKey(key.slice(0, at), key.slice(at + 1));
}

/** Provider id from the compiled-in catalogue (`packages/model-catalog/src/catalog.json`). */
export type Provider = string;

/** The providers in the compiled-in catalogue, in catalogue order. */
export const PROVIDERS: readonly Provider[] = providerIds(CATALOG);

/** Each provider's display name from the compiled-in catalogue. */
export const PROVIDER_NAME: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(CATALOG.providers.map((p) => [p.id, p.name])),
);

/** Where to make a key for each provider in the compiled-in catalogue. */
export const KEY_PAGE: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(CATALOG.providers.map((p) => [p.id, p.keyPage])),
);

/** Looks up a provider's display name in `catalog`, falling back to its id if absent. */
export function providerName(provider: Provider, catalog: Catalog = CATALOG): string {
  return findProvider(provider, catalog)?.name ?? provider;
}

/** Looks up a provider's default model id in `catalog`. */
export function providerModel(provider: Provider, catalog: Catalog = CATALOG): string {
  const spec = findProvider(provider, catalog);
  return (spec ? defaultModelOf(spec)?.id : undefined) ?? "";
}

/** Looks up a provider's model id for `level` in `catalog`, falling back to its default model. */
export function providerModelForLevel(provider: Provider, level?: ModelLevel, catalog: Catalog = CATALOG): string {
  const spec = findProvider(provider, catalog);
  if (!spec) return "";
  return (level ? modelForLevel(spec, level)?.id : defaultModelOf(spec)?.id) ?? "";
}

/** TODO(owner): default daily cap in whole satang (5,000 satang = 50 baht/day) when a paid key's provider limit
 *  cannot be read. Mirrors `DEFAULT_PAID_DAILY_CAP_SATANG` in `src-tauri/src/own_key/limits.rs` (also returned on
 *  `ConnectionUsageView.defaultDailyCapSatang`). */
export const DEFAULT_PAID_DAILY_CAP_SATANG = 5_000;
export const MAX_CAP_SATANG = 1_000_000_000;
export const MAX_DAILY_MESSAGES = 100_000;

/** Looks up a provider's key-creation URL in `catalog`. */
export function keyPageOf(provider: Provider, catalog: Catalog = CATALOG): string {
  return findProvider(provider, catalog)?.keyPage ?? "";
}

/** Looks up a provider's spending-limit URL in `catalog` (S10). */
export function limitPageOf(provider: Provider, catalog: Catalog = CATALOG): string {
  return findProvider(provider, catalog)?.limitPage ?? "";
}

/** Looks up a provider's data-handling note summary in `catalog` (S9). */
export function dataNoteOf(provider: Provider, catalog: Catalog = CATALOG): string {
  return findProvider(provider, catalog)?.dataNote.summary ?? "";
}

/** Looks up a provider's key-prefix hint in `catalog`. */
export function keyHintPrefixOf(provider: Provider, catalog: Catalog = CATALOG): string {
  return findProvider(provider, catalog)?.keyHintPrefix ?? "";
}

/** Per-connection limit settings stored in `~/.manut/ai-connections.json`. */
export interface ConnectionLimit {
  mode: "follow_key" | "custom" | "unlimited";
  dailySatang?: number;
  monthlySatang?: number;
  dailyMessages?: number;
}

/** One check inside the K5 5-check smoke test (item 398). */
export interface TryoutCheckResult {
  id: string;
  passed: boolean;
}

/** Per-connection try-out smoke-test summary stored in `~/.manut/ai-connections.json` (never a quality score). */
export interface ConnectionTryout {
  status: "ready" | "draft_only" | "not_ready";
  checkedAt: string;
  checks?: TryoutCheckResult[];
  totalOutputTokens?: number;
  model?: string;
  /** Deterministic model id + reasoning/thinking label matching Rust `tryout::model_config_label`. */
  modelConfig?: string;
}

/** Deterministic human-readable label (`model.id` plus reasoning/thinking mode) matching Rust `model_config_label`. */
export function modelConfigLabel(model: ModelSpec): string {
  const r = model.reasoning;
  if (!r) return model.id;
  if (r.kind === "deepseek_thinking") {
    if (r.enabled === false) return `${model.id} (thinking off)`;
    return r.value ? `${model.id} (thinking ${r.value})` : `${model.id} (thinking on)`;
  }
  return r.value ? `${model.id} (${r.value})` : model.id;
}

/** Per-company data-handling consent stored in `~/.manut/ai-connections.json` (S9, item 396). */
export interface CompanyConsent {
  provider: Provider;
  acceptedAt: string;
  noteId: string;
  words: string;
}

/** Result of the K4 one-box save-and-test command (`own_key_save_box`). */
export interface SaveBoxResult {
  kept: boolean;
  test: string;
  untested: boolean;
}

/** Billing/privacy tier for a saved key (matches Rust `own_key::store::KeyTier`). */
export type KeyTier = "paid" | "free" | "not_sure";

/** True only when the person explicitly confirmed this key is on a free tier (no baht spending cap). */
export function isExplicitFreeTier(entry: Pick<ConnectionView, "freeTier" | "keyTier"> | null | undefined): boolean {
  if (!entry) return false;
  return entry.keyTier !== undefined ? entry.keyTier === "free" : entry.freeTier;
}

/** True when free-tier privacy guards (stripping workspace memory/files and PII confirmation) must run. */
export function needsFreePrivacyGuard(entry: Pick<ConnectionView, "freeTier" | "keyTier"> | null | undefined): boolean {
  if (!entry) return false;
  return entry.keyTier !== undefined ? entry.keyTier !== "paid" : entry.freeTier;
}

/** Connection metadata returned by the shell (`own_key_connections`). Never contains a key. */
export interface ConnectionView {
  id: string;
  provider: Provider;
  label: string;
  freeTier: boolean;
  keyTier?: KeyTier;
  addedAt: string;
  limit: ConnectionLimit;
  tryout: ConnectionTryout | null;
  untested?: boolean;
  model?: string;
  level?: ModelLevel;
  contextTokens?: number;
  cloudBacked?: boolean;
  kept: boolean;
}

/** One suggested local model tag based on this computer's RAM (item 397). */
export interface SuggestedLocalModel {
  tag: string;
  name: string;
  purpose: string;
  sourceUrl: string;
  checkedAt: string;
}

/** RAM-tier suggestion for local models (item 397). */
export interface MemoryRecommendation {
  tier: "small" | "medium" | "large";
  suggestedModels: SuggestedLocalModel[];
}

/** One model discovered on Ollama (`127.0.0.1:11434`) or LM Studio (`127.0.0.1:1234`). */
export interface LocalModelInfo {
  id: string;
  name: string;
  cloud: boolean;
  remoteHost?: string;
  contextTokens?: number;
}

/** Discovery report for one local server (`ollama` or `lmstudio`). */
export interface LocalServerReport {
  provider: "ollama" | "lmstudio";
  status: "ready" | "old_version" | "not_found" | "timeout" | "error";
  version?: string;
  minVersion?: string;
  exposedOnNetwork: boolean;
  exposedAddress?: string;
  models: LocalModelInfo[];
}

/** Full result of an on-demand local model scan (`own_key_local_scan`, item 397). */
export interface LocalScanResult {
  memoryGb: number | null;
  recommendation: MemoryRecommendation;
  servers: LocalServerReport[];
}

/** Provider-reported key limit/balance normalized into whole satang (item 395). */
export interface ProviderLimitInfo {
  hasProviderCap: boolean;
  limitSatang: number | null;
  remainingSatang: number | null;
  usageDailySatang: number | null;
  freeDailyLimit: number | null;
  freeDailyUsed: number | null;
  freeDailyRemaining: number | null;
  exhausted: boolean;
  currency: string | null;
}

export type ProviderLimitState =
  | ({ kind: "known" } & ProviderLimitInfo)
  | { kind: "unsupported" }
  | { kind: "unread" };

/** Per-connection usage and cap snapshot from the shell (separate from the API gateway ledger). */
export interface ConnectionUsageView {
  id: string;
  provider: Provider;
  label: string;
  freeTier: boolean;
  keyTier?: KeyTier;
  limit: ConnectionLimit;
  day: string;
  month: string;
  daySpentSatang: number;
  monthSpentSatang: number;
  dayMessages: number;
  heldSatang: number;
  effectiveDailyCapSatang: number | null;
  effectiveMonthlyCapSatang: number | null;
  effectiveDailyMessages: number | null;
  defaultDailyCapSatang?: number;
  todayBumpSatang: number;
  nearLimit: boolean;
  atLimit: boolean;
  providerLimit: ProviderLimitState;
  brakeUsed: number;
  brakeLimit: number;
}

/** Why a key could not answer, or why an answer ended early, as the shell words it (`Failure::word`). */
export type KeyFailure =
  | "bad_key"
  | "no_credit"
  | "busy"
  | "model"
  | "offline"
  | "declined"
  | "cut"
  | "prompt_too_long"
  | "old_version"
  | "cap_reached"
  | "rate_brake"
  | "chat_busy"
  | "failed";
/** What a test of a kept key found. */
export type KeyTest = "ok" | "none" | KeyFailure;

/** One event of an answer through a key (`Out::wire` in own_key). */
export type KeyEvent =
  | { event: "delta"; text: string }
  | { event: "warning"; kind: "near_limit" }
  | { event: "done" }
  | { event: "error"; kind: KeyFailure };

/** What the shell does for the key's road. None of it returns a key. */
export interface OwnKeyHost {
  ownKeyStatus(): Promise<Record<Provider, boolean>>;
  ownKeyConnections?(): Promise<ConnectionView[]>;
  ownKeyConsents?(): Promise<CompanyConsent[]>;
  /** K4 one-box save-and-test: keeps key on `ok` or `offline` (`untested: true`), never keeps a refused key. */
  ownKeySaveBox?(
    provider: Provider,
    key: string,
    freeTier?: boolean,
    consentWords?: string,
    keyTier?: KeyTier,
  ): Promise<SaveBoxResult>;
  /** Cancels any in-flight `ownKeySaveBox` test for `provider`. */
  ownKeyCancelSave?(provider: Provider): Promise<void>;
  /** Keeps `key` in the keychain; refused (`refused`) when it is not a key of that provider's shape. */
  ownKeySave(provider: Provider, key: string): Promise<void>;
  ownKeyClear(provider: Provider): Promise<void>;
  ownKeyTest(provider: Provider): Promise<KeyTest>;
  ownKeyChat(provider: Provider, system: string, lines: BuddyLine[], onEvent: (ev: KeyEvent) => void, chatKey?: string): Promise<number>;
  ownKeyStop(id: number): Promise<void>;
  ownKeyUsage?(refresh?: boolean): Promise<ConnectionUsageView[]>;
  ownKeySetLimit?(provider: Provider, limit: ConnectionLimit): Promise<void>;
  ownKeyBumpToday?(provider: Provider, extraSatang?: number, extraMessages?: number): Promise<void>;
  /** On-demand scan for Ollama (`127.0.0.1:11434`) and LM Studio (`127.0.0.1:1234`), item 397. */
  ownKeyLocalScan?(): Promise<LocalScanResult>;
  /** Saves a keyless local model connection (`ollama` or `lmstudio`) without touching the OS keychain. */
  ownKeyLocalSave?(
    provider: Provider,
    model: string,
    contextTokens?: number,
    cloudBacked?: boolean,
    consentWords?: string,
  ): Promise<void>;
  /** Sets the tier level (`save_money`, `recommended`, `strongest`) for a saved connection (item 398). */
  ownKeySetLevel?(provider: Provider, level: ModelLevel): Promise<void>;
  /** Runs the 5-check smoke test through the K3 meter (at most 6,000 output tokens total, item 398). */
  ownKeyTryout?(provider: Provider): Promise<ConnectionTryout>;
}

/** The roads, and "auto" for no choice made. "sample" keeps Practice local with zero provider calls (UX G03, #1112). */
export type Runtime = "auto" | "hosted" | "own" | "agent" | "sample";
export interface AiChoice {
  runtime: Runtime;
  provider: Provider;
  /** Connection id when distinct from the provider id (defaults to `provider` for upgraded legacy records). */
  connectionId?: string;
}

function defaultProvider(catalog: Catalog = CATALOG): Provider {
  return catalog.providers[0]?.id ?? "openai";
}

function defaultChoice(catalog: Catalog = CATALOG): AiChoice {
  return { runtime: "auto", provider: defaultProvider(catalog) };
}

/** Where the choice is kept: this page's own storage. It holds no key, only which road and which provider/connection. */
const CHOICE_KEY = "manut.buddy.ai";
const RUNTIMES: readonly string[] = ["auto", "hosted", "own", "agent", "sample"];

export type KeyStatusError = "locked" | "unavailable" | "unknown";

/** Tauri rejects with the shell's short codes. A bad provider or malformed reply tells us nothing about saved keys. */
export function classifyKeyStatusError(e: unknown): KeyStatusError {
  const code = e instanceof Error ? e.message : e;
  return code === "keychain" ? "locked" : code === "unavailable" ? "unavailable" : "unknown";
}

export function validKeyStatus(value: unknown, catalog: Catalog = CATALOG): value is Record<Provider, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  const known = providerIds(catalog);
  let matched = 0;
  for (const p of known) {
    if (p in rec) {
      if (typeof rec[p] !== "boolean") return false;
      matched += 1;
    }
  }
  return matched > 0;
}

export type ChoiceStore = Pick<Storage, "getItem" | "setItem">;

/** The choice kept in `raw`, each field read on its own; anything that is not one is the default.
 *  Legacy `{ runtime, provider }` entries upgrade cleanly because connection ids match legacy provider ids. */
export function parseChoice(raw: string | null, catalog: Catalog = CATALOG): AiChoice {
  const fallback = defaultChoice(catalog);
  try {
    const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return { ...fallback };
    const runtime = typeof v.runtime === "string" && RUNTIMES.includes(v.runtime) ? (v.runtime as Runtime) : fallback.runtime;
    const ids = providerIds(catalog);
    const provider = typeof v.provider === "string" && ids.includes(v.provider) ? v.provider : fallback.provider;
    const connectionId =
      typeof v.connectionId === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(v.connectionId) && v.connectionId !== provider
        ? v.connectionId
        : undefined;
    return connectionId ? { runtime, provider, connectionId } : { runtime, provider };
  } catch {
    return { ...fallback };
  }
}

/** The plain words for a key that could not answer or be tested. */
export function failureSaid(
  kind: KeyFailure | "none" | "refused" | "consent_required" | "locked" | "unavailable",
  provider: Provider,
  catalog: Catalog = CATALOG,
  modelOverride?: string,
): string {
  const name = providerName(provider, catalog);
  switch (kind) {
    case "bad_key":
    case "refused":
      return t("bai.err.badKey", { provider: name });
    case "consent_required":
      return t("bai.err.consentRequired", { provider: name });
    case "no_credit":
      return t("bai.err.noCredit", { provider: name });
    case "busy":
      return t("bai.err.busy", { provider: name });
    case "model":
      return t("bai.err.model", { provider: name, model: modelOverride?.trim() || providerModel(provider, catalog) || name });
    case "offline":
      return t("bai.err.offline", { provider: name });
    case "declined":
      return t("bai.err.declined", { provider: name });
    case "cut":
      return t("bai.err.cut");
    case "prompt_too_long":
      return t("bai.err.promptTooLong", { provider: name });
    case "old_version":
      return t("bai.err.oldVersion");
    case "cap_reached":
      return t("bai.err.capReached", { provider: name });
    case "rate_brake":
      return t("bai.err.rateBrake", { provider: name });
    case "chat_busy":
      return t("bai.err.chatBusy");
    case "none":
      return t("bai.err.none", { provider: name });
    case "locked":
      return t("bai.err.keychainLocked");
    case "unavailable":
      return t("bai.unavailable");
    default:
      return t("bai.err.failed", { provider: name });
  }
}

/** The most of a conversation sent with each message, counted in bytes as JSON writes them, newest kept. The shell refuses a
 *  request over 200 KB, and 150 KB leaves room for the system prompt and the JSON around the lines. */
export const SEND_BYTES = 150_000;
/** Maximum number of prior context messages included in each own-key turn, matching `MAX_CONTEXT_MESSAGES` in
 *  `localChatLog.ts`. */
export const SEND_MAX_MESSAGES = 100;
const encoder = new TextEncoder();
/** The bytes `text` takes inside a JSON string: a control character is six of them, so counting characters is not enough. */
function jsonBytes(text: string): number {
  return encoder.encode(JSON.stringify(text)).length - 2;
}

/** Truncates `text` to at most `maxBytes` UTF-8 bytes without splitting surrogate pairs (matches Rust `validate_model`). */
function trimUtf8Bytes(text: string, maxBytes: number): string {
  if (encoder.encode(text).length <= maxBytes) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const len = encoder.encode(ch).length;
    if (bytes + len > maxBytes) break;
    out += ch;
    bytes += len;
  }
  return out;
}

/** Selects the newest non-empty lines from `before` that fit within both `maxMessages` (`SEND_MAX_MESSAGES`) and
 *  `SEND_BYTES` alongside `nextBytes`, aligned so the kept window begins with a `"user"` line (as providers expect).
 *  Shared by `linesFor` and `ownKeyWindowCutoffId` so the timeline boundary divider and actual own-key send budget
 *  enforce the same message-count and byte caps. */
function selectKeptWindow<T extends BuddyLine>(
  before: readonly T[],
  nextBytes: number,
  maxMessages: number = SEND_MAX_MESSAGES,
): { kept: T[]; droppedByBudget: boolean } {
  const kept: T[] = [];
  let size = nextBytes;
  let droppedByBudget = false;
  for (let i = before.length - 1; i >= 0; i -= 1) {
    const l = before[i];
    if (!l.text.trim()) continue;
    if (kept.length >= maxMessages) {
      droppedByBudget = true;
      break;
    }
    const bytes = jsonBytes(l.text);
    if (size + bytes > SEND_BYTES) {
      droppedByBudget = true;
      break;
    }
    kept.unshift(l);
    size += bytes;
  }
  while (kept.length && kept[0].role !== "user") kept.shift();
  return { kept, droppedByBudget };
}

/** True when an assistant line matches one of the built-in own-key privacy-cancellation or refusal notices that
 *  `KeyBuddy.send` emits with `omitFromHistory: true`, causing `localChatLog.beforeLines()` to omit the turn. */
export function isOmittedOwnKeyReply(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  for (const l of LANGS) {
    const dict = DICT[l];
    if (!dict) continue;
    if (trimmed === dict["bai.pii.cancelled"]) return true;
    const declined = dict["bai.err.declined"];
    const slot = declined.indexOf("{provider}");
    if (slot >= 0) {
      const prefix = declined.slice(0, slot);
      const suffix = declined.slice(slot + "{provider}".length);
      if (trimmed.startsWith(prefix) && trimmed.endsWith(suffix)) {
        const mid = trimmed.slice(prefix.length, trimmed.length - suffix.length);
        if (mid.length > 0 && !mid.includes("\n")) return true;
      }
    }
  }
  return false;
}

/** One identifiable conversation line for computing where the own-key send window begins. */
export interface OwnKeyWindowLine extends BuddyLine {
  id: string;
  /** True when this row belongs to a failed or omitted turn excluded from `localChatLog.beforeLines()`. */
  excluded?: boolean;
}

/** Filters chronological timeline lines to the completed turns `localChatLog.beforeLines()` sends as model context:
 *  skips `seed-*` greetings and leading non-user rows, groups consecutive assistant answers after each user row,
 *  and excludes an entire turn when it has no non-empty assistant answer, any row is flagged `excluded`, or any
 *  assistant reply is an omitted own-key notice (declined / PII-cancelled). */
function buildOwnKeyContextLines<T extends OwnKeyWindowLine>(rows: readonly T[]): T[] {
  const out: T[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.id.startsWith("seed-") || row.role !== "user") {
      i += 1;
      continue;
    }
    const answers: T[] = [];
    let j = i + 1;
    while (j < rows.length && rows[j].role === "assistant") {
      if (!rows[j].id.startsWith("seed-")) answers.push(rows[j]);
      j += 1;
    }
    const nonBlankAnswers = answers.filter((a) => a.text.trim().length > 0);
    const turnExcluded =
      Boolean(row.excluded) ||
      !row.text.trim() ||
      answers.some((a) => Boolean(a.excluded) || isOmittedOwnKeyReply(a.text));
    if (!turnExcluded && nonBlankAnswers.length > 0) {
      out.push(row);
      for (const a of nonBlankAnswers) out.push(a);
    }
    i = j;
  }
  return out;
}

/** Returns the exact id of the first kept message when one or more earlier completed turns would be excluded by
 *  `SEND_MAX_MESSAGES` or `SEND_BYTES` on the next own-key send, or `null` when nothing is dropped (or no kept
 *  message remains after leading-user alignment). Mirrors `localChatLog.beforeLines()` turn filtering (`seed-*`,
 *  unanswered, failed, and omitted declined/PII-cancelled turns). */
export function ownKeyWindowCutoffId(lines: readonly OwnKeyWindowLine[], nextText = ""): string | null {
  const eligible = buildOwnKeyContextLines(lines);
  const { kept, droppedByBudget } = selectKeptWindow(eligible, jsonBytes(nextText));
  if (!droppedByBudget || kept.length === 0) return null;
  return kept[0].id;
}

const NON_OWN_KEY_PROVIDERS = new Set([
  "claude",
  "claude-code",
  "codex",
  "openai-codex",
  "omo",
  "pi",
  "omp",
  "grok",
  "cursor",
  "antigravity",
  "dsh",
  "sample",
  "manut",
  "practice",
]);
const CUSTOM_CONNECTION_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const SEGMENTED_CONNECTION_ID_RE = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+$/;

/** True when `provider` names an own-key / local-keyless KeyBuddy road (a catalog provider id, a valid custom
 *  connection id such as `"work-ant"` or `"conn-work-openai"`, or an explicitly configured `knownConnectionId`),
 *  and false for coding agents, hosted allowance, sample mode, single-word test stubs, or empty values. */
export function isOwnKeyProvider(
  provider: string | undefined,
  catalog: Catalog = CATALOG,
  knownConnectionId?: string,
): boolean {
  if (!provider || NON_OWN_KEY_PROVIDERS.has(provider)) return false;
  if (findProvider(provider, catalog)) return true;
  if (!CUSTOM_CONNECTION_ID_RE.test(provider)) return false;
  if (knownConnectionId && provider === knownConnectionId) return true;
  return SEGMENTED_CONNECTION_ID_RE.test(provider);
}

/** The conversation to send: what was said before, newest kept within `SEND_BYTES`, then the new message. It starts with the
 *  person, as providers expect. */
export function linesFor(before: readonly BuddyLine[], text: string): BuddyLine[] {
  const { kept } = selectKeptWindow(before, jsonBytes(text));
  // two lines of the same role in a row are joined, since Anthropic refuses them
  const merged: BuddyLine[] = [];
  for (const l of [...kept, { role: "user" as const, text }]) {
    const last = merged[merged.length - 1];
    if (last && last.role === l.role) last.text = `${last.text}\n\n${l.text}`;
    else merged.push({ role: l.role, text: l.text });
  }
  return merged;
}

/** Closes an unclosed Markdown fenced code block in `text` so a trailing notice renders outside code. */
export function closeOpenFence(text: string): string {
  let open: { char: "`" | "~"; len: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) continue;
    const char = match[1][0] as "`" | "~";
    const len = match[1].length;
    const rest = match[2];
    if (!open) {
      // CommonMark: backtick fence info strings cannot contain backticks.
      if (char === "`" && rest.includes("`")) continue;
      open = { char, len };
    } else if (char === open.char && len >= open.len && rest.trim() === "") {
      open = null;
    }
  }
  return open ? `${text}\n${open.char.repeat(open.len)}` : text;
}

const noop = () => {};

/** Buddy answering through the person's own key. One answer per conversation at a time; Stop ends it. */
export class KeyBuddy implements BuddyMind {
  private provider: Provider;
  private readonly running = new Map<string, { id: Promise<number>; out: BuddyOut | null }>();
  private readonly connMeta = new Map<Provider, { provider?: Provider; model?: string; level?: ModelLevel; cloudBacked?: boolean }>();
  private readonly whoListeners = new Set<() => void>();
  private readonly boxListeners = new Set<() => void>();

  constructor(
    private readonly host: () => OwnKeyHost,
    provider: Provider = defaultProvider(CATALOG),
    private readonly catalog: Catalog = CATALOG,
  ) {
    this.provider = provider;
  }

  private activeModelFor(provider: Provider): string {
    const meta = this.connMeta.get(provider);
    if (meta?.model?.trim()) return meta.model.trim();
    return providerModelForLevel(meta?.provider?.trim() || provider, meta?.level, this.catalog);
  }

  private syncConnMeta(key: Provider, activeConn: ConnectionView): void {
    const prev = this.connMeta.get(key);
    const next = {
      provider: activeConn.provider,
      model: activeConn.model,
      level: activeConn.level,
      cloudBacked: activeConn.cloudBacked,
    };
    if (
      prev?.provider !== next.provider ||
      prev?.model !== next.model ||
      prev?.level !== next.level ||
      prev?.cloudBacked !== next.cloudBacked
    ) {
      this.connMeta.set(key, next);
      for (const fn of [...this.whoListeners]) fn();
      for (const fn of [...this.boxListeners]) fn();
    }
  }

  /** Which provider's key answers. */
  use(provider: Provider): void {
    if (provider === this.provider) return;
    this.provider = provider;
    for (const fn of [...this.whoListeners]) fn();
    for (const fn of [...this.boxListeners]) fn();
  }

  who(): BuddyWho {
    const spec = findProvider(this.provider, this.catalog);
    const name = providerName(this.provider, this.catalog);
    if (spec?.local) {
      const cloud = this.connMeta.get(this.provider)?.cloudBacked;
      return {
        model: t(cloud ? "bai.local.whoCloud" : "bai.local.whoLocal", { provider: name }),
        provider: this.provider,
      };
    }
    return { model: t("bai.who", { provider: name }), provider: this.provider };
  }
  async describeRoad(): Promise<{ real: boolean; model?: HistoryModel }> {
    const key = this.provider;
    // Best-effort refresh connMeta on every describeRoad() (matching send()) so local servers (ollama/lmstudio),
    // Ollama Cloud (`cloudBacked: true`), model/level switches on turn 2+, and custom connectionIds never keep stale
    // metadata. On error (`conns === null`), keep any cached connMeta intact without failing describeRoad().
    const host = this.host();
    if (host.ownKeyConnections) {
      const conns = await host.ownKeyConnections().catch(() => null);
      if (conns !== null) {
        const activeConn =
          conns.find((c) => c.id === key) ??
          conns.find((c) => c.provider === key && c.kept);
        if (activeConn) {
          this.syncConnMeta(key, activeConn);
        } else if (this.connMeta.delete(key)) {
          for (const fn of [...this.whoListeners]) fn();
          for (const fn of [...this.boxListeners]) fn();
        }
      }
    }
    const meta = this.connMeta.get(key);
    const effectiveProvider = meta?.provider?.trim() || key.trim() || "unknown";
    const spec = findProvider(effectiveProvider, this.catalog);
    const road = spec?.local && !meta?.cloudBacked ? "this_computer" : "own_key";
    const maker = trimUtf8Bytes(effectiveProvider, 64) || "unknown";
    const rawName = this.activeModelFor(key).trim() || effectiveProvider;
    const name = trimUtf8Bytes(rawName, 128) || maker;
    return { real: true, model: { road, maker, name } };
  }
  onWho(fn: () => void): () => void {
    this.whoListeners.add(fn);
    return () => this.whoListeners.delete(fn);
  }
  ready(): Promise<void> {
    return Promise.resolve();
  }

  send(turn: BuddyTurn, out: BuddyOut): void {
    const provider = this.provider;
    const noticeKey = uiChatKey(turn.key);
    clearKeyLimitNotice(noticeKey);
    let said = "";
    const run = { id: Promise.resolve(0), out: out as BuddyOut | null };
    this.running.set(turn.key, run);
    const finish = (fn: (o: BuddyOut) => void) => {
      const o = run.out;
      if (!o) return;
      run.out = null;
      if (this.running.get(turn.key) === run) this.running.delete(turn.key);
      fn(o);
    };
    run.id = Promise.resolve()
      .then(async () => {
        const host = this.host();
        let prompt = turn.prompt;
        let sentLines = linesFor(turn.before, turn.text);
        let activeModel = this.activeModelFor(provider);
        // Free Gemini key guard (item 396): also check custom connection ids (`!findProvider(...)`) and fail closed
        // when `ownKeyConnections` is absent or fails for Gemini / custom ids. Strip workspace memory, carried
        // context and attached files from both `prompt` and `sentLines`, and scan both for personal info before send.
        const spec = findProvider(provider, this.catalog);
        const mayBeGemini = provider === "gemini" || !spec;
        let activeConn: ConnectionView | undefined;
        if (mayBeGemini) {
          if (!host.ownKeyConnections) throw new Error("keychain");
          const conns = await host.ownKeyConnections();
          if (!run.out) return 0;
          activeConn =
            conns.find((c) => c.id === provider) ??
            conns.find((c) => c.provider === provider && c.kept);
        } else if (host.ownKeyConnections) {
          const conns = await host.ownKeyConnections().catch(() => null);
          if (!run.out) return 0;
          activeConn =
            conns?.find((c) => c.id === provider) ??
            conns?.find((c) => c.provider === provider && c.kept);
        }
        if (activeConn) {
          this.syncConnMeta(provider, activeConn);
          activeModel = this.activeModelFor(provider);
        }
        if (mayBeGemini && activeConn?.provider === "gemini" && needsFreePrivacyGuard(activeConn)) {
            prompt = stripWorkspaceMemoryForFreeTier(prompt);
            const strippedBefore = turn.before
              .map((l) => ({ role: l.role, text: stripMessageForFreeTier(l.text) }))
              .filter((l) => l.text.trim().length > 0);
            const strippedText = stripMessageForFreeTier(turn.text);
            if (!strippedText && turn.text.trim()) {
              // Fail closed if stripping workspace memory, carried context, or attached files removed the entire turn:
              // never fall back to sending the unstripped text to a free or uncertain-tier Gemini key.
              finish((o) => {
                o.say(t("bai.pii.cancelled"), { omitFromHistory: true });
                o.end("done");
              });
              return 0;
            }
            sentLines = linesFor(strippedBefore, strippedText);
            const seenKinds = new Set<ReturnType<typeof detectPersonalInfo>[number]>();
            for (const k of detectPersonalInfo(prompt)) seenKinds.add(k);
            for (const line of sentLines) {
              for (const k of detectPersonalInfo(line.text)) seenKinds.add(k);
            }
            const piiKinds = [...seenKinds];
            if (piiKinds.length > 0) {
              const allowed = await askFreeGeminiPii(uiChatKey(turn.key), piiKinds);
              if (!run.out) return 0;
              if (!allowed) {
                finish((o) => {
                  o.say(t("bai.pii.cancelled"), { omitFromHistory: true });
                  o.end("done");
                });
                return 0;
              }
            }
        }
        return host.ownKeyChat(
          provider,
          prompt,
          sentLines,
          (ev) => {
            if (!run.out) return;
            if (ev.event === "warning" && ev.kind === "near_limit") {
              reportKeyLimitWarning(noticeKey, provider);
              return;
            }
            if (ev.event === "delta") {
              said += ev.text;
              run.out.step("delta", { text: ev.text });
            } else if (ev.event === "done") {
              finish((o) => {
                if (said.trim()) o.say(said);
                else o.say(failureSaid("failed", provider, this.catalog));
                o.end(said.trim() ? "done" : "error");
              });
            } else if (ev.kind === "declined") {
              finish((o) => {
                // Replace any partial streamed text with the plain notice, omit the refused turn from later model
                // context so subsequent messages are not repeatedly refused, and end as done so the thread does not
                // append a red "No answer came." line or a Retry button that resends the refused prompt.
                o.say(failureSaid("declined", provider, this.catalog), { omitFromHistory: true });
                o.end("done");
              });
            } else if (ev.kind === "cut") {
              finish((o) => {
                // Keep the text that arrived (closing any open code fence so the notice renders as prose) and end as
                // done so the thread does not append a red "No answer came." line below the kept answer.
                if (said.trim()) o.say(`${closeOpenFence(said)}\n\n${failureSaid("cut", provider, this.catalog)}`);
                else o.say(t("bai.err.cutEmpty", { provider: providerName(provider, this.catalog) }));
                o.end("done");
              });
            } else {
              if (ev.kind === "cap_reached" || ev.kind === "no_credit" || ev.kind === "rate_brake") {
                reportKeyLimitStop(noticeKey, provider, ev.kind);
              }
              finish((o) => {
                // what came before the failure stays, and the reason follows it
                const reason = failureSaid(ev.kind, provider, this.catalog, activeModel);
                o.say(said.trim() ? `${said}\n\n${reason}` : reason);
                o.end("error");
              });
            }
          },
          turn.key,
        );
      })
      .catch((e: unknown) => {
        const word = String(e instanceof Error ? e.message : e);
        const kind =
          word === "none"
            ? "none"
            : word === "refused"
              ? "refused"
              : word === "consent_required"
                ? "consent_required"
                : word === "cap_reached"
                  ? "cap_reached"
                  : word === "no_credit"
                    ? "no_credit"
                    : word === "prompt_too_long"
                      ? "prompt_too_long"
                      : word === "old_version"
                        ? "old_version"
                        : word === "rate_brake"
                          ? "rate_brake"
                          : word === "chat_busy"
                            ? "chat_busy"
                            : word === "unavailable"
                              ? "unavailable"
                              : classifyKeyStatusError(e) === "locked"
                                ? "locked"
                                : "failed";
        if (kind === "cap_reached" || kind === "no_credit" || kind === "rate_brake") {
          reportKeyLimitStop(noticeKey, provider, kind);
        }
        finish((o) => {
          o.say(failureSaid(kind, provider, this.catalog, this.activeModelFor(provider)));
          o.end("error");
        });
        return 0;
      });
  }

  interrupt(key: string): void {
    clearFreeGeminiPii(uiChatKey(key));
    const run = this.running.get(key);
    if (!run) return;
    run.out = null;
    this.running.delete(key);
    void run.id.then((id) => (id ? this.host().ownKeyStop(id) : undefined)).catch(noop);
  }

  // No asks and no questions are ever raised on this road, so there is nothing to answer.
  approve(_key: string, _id: string, _choice: "once" | "deny"): void {}
  answer(_key: string, _id: string, _answer: string | ClarifyAnswers): void {}

  close(key: string): void {
    this.interrupt(key);
  }
  closeAll(): void {
    for (const key of [...this.running.keys()]) this.interrupt(key);
  }

  box(_key: string): AgentBox {
    const model = this.activeModelFor(this.provider);
    return {
      agent: this.provider,
      label: this.who().model,
      models: model ? [{ id: model, label: model }] : [],
      model,
      running: model,
      efforts: [],
      effort: "",
      approvals: ["default"],
      approval: "default",
    };
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    const box = this.box(key);
    if (choice.model !== undefined && choice.model !== box.model) throw new Error(`not a model this key answers with: ${choice.model}`);
    if (choice.effort !== undefined || (choice.approval !== undefined && choice.approval !== "default")) throw new Error("this key's answers have no other level");
    return box;
  }
  onBox(fn: () => void): () => void {
    this.boxListeners.add(fn);
    return () => this.boxListeners.delete(fn);
  }
  commands(): AgentCommand[] {
    return [];
  }
  saveFile(_name: string, _data: Uint8Array): Promise<string> {
    // A model reached with a key cannot open a file on this computer, so a file is not taken rather than named and ignored.
    return Promise.reject(new Error(t("bai.noFiles")));
  }
}

/** Buddy answering locally with built-in Practice sample replies (UX G03, #1112). Never contacts a provider, the
 *  keychain or a local coding agent. Pending microtasks are cancelled on interrupt/close so a stopped turn stays silent. */
export class SampleBuddy implements BuddyMind {
  private readonly pending = new Map<string, { out: BuddyOut | null }>();

  who(): BuddyWho {
    return { model: t("bai.sampleWho"), provider: "sample" };
  }
  async describeRoad(): Promise<{ real: boolean; model?: HistoryModel }> {
    return { real: false };
  }
  onWho(_fn: () => void): () => void {
    return noop;
  }
  ready(): Promise<void> {
    return Promise.resolve();
  }
  send(turn: BuddyTurn, out: BuddyOut): void {
    const run = { out: out as BuddyOut | null };
    this.pending.set(turn.key, run);
    queueMicrotask(() => {
      if (this.pending.get(turn.key) !== run || !run.out) return;
      const target = run.out;
      run.out = null;
      this.pending.delete(turn.key);
      target.say(t("bai.sampleAnswer"));
      target.end("done");
    });
  }
  interrupt(key: string): void {
    const run = this.pending.get(key);
    if (!run) return;
    run.out = null;
    this.pending.delete(key);
  }
  approve(_key: string, _id: string, _choice: "once" | "deny"): void {}
  answer(_key: string, _id: string, _answer: string | ClarifyAnswers): void {}
  close(key: string): void {
    this.interrupt(key);
  }
  closeAll(): void {
    for (const key of [...this.pending.keys()]) this.interrupt(key);
  }
  box(_key: string): AgentBox {
    return {
      agent: "sample",
      label: this.who().model,
      models: [],
      model: "",
      running: "",
      efforts: [],
      effort: "",
      approvals: ["default"],
      approval: "default",
    };
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    if (choice.model !== undefined || choice.effort !== undefined || (choice.approval !== undefined && choice.approval !== "default")) {
      throw new Error("Practice sample has no provider choices");
    }
    return this.box(key);
  }
  onBox(_fn: () => void): () => void {
    return noop;
  }
  commands(): AgentCommand[] {
    return [];
  }
  saveFile(_name: string, _data: Uint8Array): Promise<string> {
    return Promise.reject(new Error(t("bai.sampleNoFiles")));
  }
}

// Remember only provider ids, never prompts or translated display names. Evict the oldest conversation first.
export const MAX_TRACKED_SCOPES = 50;
const sentRoutes = new Map<string, string>();
const routeListeners = new Set<() => void>();
export const routeScope = (shop: string | null, chat: string) => JSON.stringify([shop, chat]);
export const lastRoute = (scope: string) => sentRoutes.get(scope);
export function onRouteUsed(fn: () => void): () => void {
  routeListeners.add(fn);
  return () => routeListeners.delete(fn);
}
function rememberRoute(scope: string, provider: string): void {
  sentRoutes.delete(scope);
  if (provider) sentRoutes.set(scope, provider);
  if (sentRoutes.size > MAX_TRACKED_SCOPES) {
    const oldest = sentRoutes.keys().next();
    if (!oldest.done) sentRoutes.delete(oldest.value);
  }
  for (const fn of routeListeners) fn();
}

/** What the choosing Buddy reads to pick a road. */
export interface Roads {
  /** The choice the person made (or "auto"). */
  choice(): AiChoice;
  /** Which providers have a key kept. */
  keys(): Promise<Record<Provider, boolean>>;
  /** Whether the backend's hosted allowance is on. */
  hosted(): Promise<boolean>;
}

/** Buddy on the road the person chose: each message picks it afresh, so a key pasted or a choice changed counts at once.
 *  A conversation keeps the road of its last message for Stop and its answers. */
export class ChoosingBuddy implements BuddyMind {
  private road: BuddyMind;
  private readonly whoListeners = new Set<() => void>();
  private readonly boxListeners = new Set<() => void>();
  private readonly used = new Map<string, BuddyMind>();
  /** The newest call of `pick`, so a slower earlier one cannot write its road over a later one's. */
  private picks = 0;
  /** Turns that are still choosing a road, by conversation. Stop or close drops the entry, and a turn whose entry is not
   *  its own does not send, so a provider is never asked (on the person's own key) after the person said Stop. */
  private readonly pending = new Map<string, { out: BuddyOut }>();

  /** `hosted`: Buddy on Manut AI's free allowance (hosted.ts), where this runtime can reach it; without one (Practice, which has
   *  no backend) the allowance is never taken and a choice of it says it is coming. `sampleMind`: local Practice sample mind
   *  that never contacts any provider when `runtime === "sample"` is explicitly selected. */
  constructor(
    private readonly agent: BuddyMind,
    private readonly key: KeyBuddy,
    private readonly roads: Roads,
    private readonly hostedMind: BuddyMind | null = null,
    private readonly sampleMind: BuddyMind | null = null,
    private readonly catalog: Catalog = CATALOG,
  ) {
    this.road = agent;
    for (const m of [agent, key, hostedMind, sampleMind].filter((x): x is BuddyMind => x !== null)) {
      m.onWho(() => m === this.road && this.whoChanged());
      m.onBox(() => m === this.road && this.boxChanged());
    }
    void this.pick();
  }

  private whoChanged(): void {
    for (const fn of [...this.whoListeners]) fn();
  }
  private boxChanged(): void {
    for (const fn of [...this.boxListeners]) fn();
  }

  /** The road the next message takes, or a refusal sentinel when none can answer. Explicit "sample" never queries keys,
   *  hosted or agents. A locked keychain refuses rather than silently falling back to another provider (UX G03, #1112). */
  async pick(): Promise<BuddyMind | "hosted" | "sample" | KeyStatusError | null> {
    const seq = ++this.picks;
    const choice = this.roads.choice();
    if (choice.runtime === "sample") {
      const next: BuddyMind | "sample" = this.sampleMind ?? "sample";
      const mind = this.sampleMind ?? this.road;
      if (seq === this.picks && mind !== this.road) {
        this.road = mind;
        this.whoChanged();
        this.boxChanged();
      }
      return next;
    }
    const hostedOn = this.hostedMind && (choice.runtime === "auto" || choice.runtime === "hosted") ? await this.roads.hosted().catch(() => false) : false;
    const wantsKeys = (choice.runtime === "auto" && !hostedOn) || choice.runtime === "own";
    const ids = providerIds(this.catalog);
    let keys: Record<Provider, boolean> = Object.fromEntries(ids.map((id) => [id, false]));
    let keyError: KeyStatusError | null = null;
    if (wantsKeys) {
      try {
        const result = await this.roads.keys();
        if (validKeyStatus(result, this.catalog)) keys = result;
        else keyError = "unknown";
      } catch (e: unknown) {
        const error = classifyKeyStatusError(e);
        if (error !== "unavailable" || choice.runtime === "own") keyError = error;
      }
    }
    let next: BuddyMind | "hosted" | "sample" | KeyStatusError | null;
    if (hostedOn && this.hostedMind) next = this.hostedMind;
    else if (choice.runtime === "hosted") next = "hosted";
    else if (choice.runtime === "agent") next = this.agent;
    else if (keyError) {
      if (seq === this.picks) this.key.use(choice.connectionId ?? choice.provider);
      next = keyError;
    } else if (choice.runtime === "own") {
      if (seq === this.picks) this.key.use(choice.connectionId ?? choice.provider);
      next = this.key;
    } else {
      const provider = keys[choice.provider] ? choice.provider : ids.find((p) => keys[p]);
      if (provider) {
        if (seq === this.picks) this.key.use(provider);
        next = this.key;
      } else {
        await this.agent.ready();
        next = this.agent.who().provider ? this.agent : null;
      }
    }
    const mind = typeof next === "string" || next === null ? (keyError ? this.key : this.agent) : next;
    if (seq === this.picks && mind !== this.road) {
      this.road = mind;
      this.whoChanged();
      this.boxChanged();
    }
    return next;
  }

  who(): BuddyWho {
    return this.road.who();
  }
  async describeRoad(key: string): Promise<{ real: boolean; model?: HistoryModel }> {
    const road = await this.pick();
    if (typeof road === "string" || road === null) return { real: false };
    if (road.describeRoad) return road.describeRoad(key);
    const w = road.who();
    return w.provider && w.provider !== "sample"
      ? { real: true, model: { road: "this_computer", maker: w.provider, name: w.model || w.provider } }
      : { real: false };
  }
  onWho(fn: () => void): () => void {
    this.whoListeners.add(fn);
    return () => this.whoListeners.delete(fn);
  }
  ready(): Promise<void> {
    return this.agent.ready().then(() => this.pick().then(noop));
  }

  send(turn: BuddyTurn, out: BuddyOut): void {
    const mine = { out };
    this.pending.set(turn.key, mine);
    const current = () => this.pending.get(turn.key) === mine;
    void this.pick()
      .then((road) => {
        // Stop or close came while the road was being chosen: Stop already ended the turn for the person.
        if (!current()) return;
        this.pending.delete(turn.key);
        if (road === "sample") {
          out.say(t("bai.sampleAnswer"));
          out.end("done");
          return;
        }
        if (road === "unknown") {
          out.say(t("chat.route.state.unknown"));
          out.end("error");
          return;
        }
        if (road === "locked") {
          out.say(t("bai.err.keychainLocked"));
          out.end("error");
          return;
        }
        if (road === "unavailable") {
          out.say(t("bai.unavailable"));
          out.end("error");
          return;
        }
        if (road === "hosted") {
          out.say(t("bai.hostedSoon"));
          out.end("error");
          return;
        }
        if (road === null) {
          out.say(t("bai.none"));
          out.end("error");
          return;
        }
        this.used.set(turn.key, road);
        const provider = road.who().provider;
        road.send(turn, out);
        if (turn.routeScope) rememberRoute(turn.routeScope, provider);
      })
      .catch(() => {
        if (!current()) return;
        this.pending.delete(turn.key);
        out.say(t("bai.none"));
        out.end("error");
      });
  }

  private on(key: string): BuddyMind {
    return this.used.get(key) ?? this.road;
  }
  interrupt(key: string): void {
    this.pending.delete(key);
    this.on(key).interrupt(key);
  }
  approve(key: string, id: string, choice: "once" | "deny"): void {
    this.on(key).approve(key, id, choice);
  }
  answer(key: string, id: string, answer: string | ClarifyAnswers): void {
    this.on(key).answer(key, id, answer);
  }
  close(key: string): void {
    this.pending.delete(key);
    this.agent.close(key);
    this.key.close(key);
    this.hostedMind?.close(key);
    this.sampleMind?.close(key);
    this.used.delete(key);
  }
  closeAll(): void {
    this.pending.clear();
    this.agent.closeAll();
    this.key.closeAll();
    this.hostedMind?.closeAll();
    this.sampleMind?.closeAll();
    this.used.clear();
    sentRoutes.clear();
    for (const fn of routeListeners) fn();
  }
  box(key: string): AgentBox {
    return this.road.box(key);
  }
  set(key: string, choice: BuddyChoice): AgentBox {
    return this.road.set(key, choice);
  }
  /** The agent's own picks, on whichever road the chat starts: the agent may be the one that answers in it later. */
  begin(key: string, like: string): void {
    this.agent.begin?.(key, like);
  }
  onBox(fn: () => void): () => void {
    this.boxListeners.add(fn);
    return () => this.boxListeners.delete(fn);
  }
  commands(): AgentCommand[] {
    return this.road.commands();
  }
  saveFile(name: string, data: Uint8Array): Promise<string> {
    return this.road.saveFile(name, data);
  }
  knownMcpServers(): string[] {
    return this.agent?.knownMcpServers?.() ?? [];
  }
}

/** The backend's answer to `GET /v1/buddy/hosted`: on only when it says exactly so. */
export const HOSTED_PATH = "/v1/buddy/hosted";
export function decodeHosted(json: unknown): boolean {
  return !!json && typeof json === "object" && (json as { on?: unknown }).on === true;
}

/** What made a model call, as the API's meter names it (item 304f; apps/api/src/model-features.ts), in the order the API
 *  lists them, and `before_features` for spend from before features were counted. */
export const METER_FEATURES = ["manut_chat", "team_work", "daily_summary", "buddy_chat", "buddy_stream", "buddy_routine", "before_features"] as const;
export type MeterFeature = (typeof METER_FEATURES)[number];
/** One feature's part of this month's spend, in whole satang rounded up. */
export type FeatureSpend = { feature: MeterFeature; spentSatang: number };

/** Built-in team member ids in display order, matching `apps/api/src/model-members.ts` (item 412). */
export const METER_ROSTER_MEMBERS = ["manut", "nam", "pim", "ton", "kit"] as const;
export type MeterRosterMember = (typeof METER_ROSTER_MEMBERS)[number];
export type MeterCharacterMember = `ch-${string}`;
/** Explicit bucket for a call that no team member made (a chat's title, reading routine words). */
export const METER_NO_MEMBER = "no_member";
/** Reading-only bucket for spend kept before item 412 counted spend by member. */
export const METER_BEFORE_MEMBERS = "before_members";
export type MeterMember = MeterRosterMember | MeterCharacterMember | typeof METER_NO_MEMBER | typeof METER_BEFORE_MEMBERS;
/** Maximum decoded entries in `byMember` so an untrusted payload cannot grow unboundedly. */
export const MAX_BY_MEMBER_ROWS = 256;
/** One team member's part of this month's spend, in whole satang rounded up. */
export type MemberSpend = { member: MeterMember; spentSatang: number };

/** Whether `value` is a valid member key a month's spend breakdown can carry. */
export function isMeterMember(value: unknown): value is MeterMember {
  if (typeof value !== "string") return false;
  return (
    (METER_ROSTER_MEMBERS as readonly string[]).includes(value) ||
    value === METER_NO_MEMBER ||
    value === METER_BEFORE_MEMBERS ||
    isCharacterId(value)
  );
}

/** Deterministic display order for per-member spend: roster order, custom characters alphabetically, `no_member`, then `before_members` last. */
export function compareMeterMembers(a: MeterMember, b: MeterMember): number {
  const rank = (m: MeterMember): number => {
    const rosterIdx = (METER_ROSTER_MEMBERS as readonly string[]).indexOf(m);
    if (rosterIdx >= 0) return rosterIdx;
    if (m === METER_NO_MEMBER) return METER_ROSTER_MEMBERS.length + 1;
    if (m === METER_BEFORE_MEMBERS) return METER_ROSTER_MEMBERS.length + 2;
    return METER_ROSTER_MEMBERS.length;
  };
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** The allowance's state: off, or on with this month's allowance and spend in whole satang, and the spend by feature and
 *  by team member, or "unknown" when a breakdown could not be read (missing, from an older API, or with an entry this
 *  app does not know). */
export type HostedStatus =
  | { on: false }
  | {
      on: true;
      allowanceSatang: number;
      spentSatang: number;
      byFeature: FeatureSpend[] | "unknown";
      byMember: MemberSpend[] | "unknown";
    };
const isSatang = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** `GET /v1/buddy/hosted`'s answer read strictly: on only with both amounts as whole, non-negative satang; null for anything
 *  that is not one of the two shapes, which the reader says it could not tell. */
export function decodeHostedStatus(json: unknown): HostedStatus | null {
  if (!json || typeof json !== "object") return null;
  const v = json as { on?: unknown; allowanceSatang?: unknown; spentSatang?: unknown; byFeature?: unknown; byMember?: unknown };
  if (v.on === false) return { on: false };
  if (v.on === true && isSatang(v.allowanceSatang) && isSatang(v.spentSatang)) {
    return {
      on: true,
      allowanceSatang: v.allowanceSatang,
      spentSatang: v.spentSatang,
      byFeature: decodeByFeature(v.byFeature),
      byMember: decodeByMember(v.byMember),
    };
  }
  return null;
}

/** `byFeature` read strictly: an array of at most one entry per known feature, each exactly `{ feature, spentSatang }` with a
 *  feature this app knows, once, and whole non-negative satang. Anything else is "unknown", never a guess and never zero: a
 *  feature the API added after this app is not put under another's name. */
export function decodeByFeature(json: unknown): FeatureSpend[] | "unknown" {
  if (!Array.isArray(json) || json.length > METER_FEATURES.length) return "unknown";
  const seen = new Set<string>();
  const out: FeatureSpend[] = [];
  for (const one of json) {
    if (!one || typeof one !== "object" || Array.isArray(one) || Object.keys(one).length !== 2) return "unknown";
    const { feature, spentSatang } = one as { feature?: unknown; spentSatang?: unknown };
    if (typeof feature !== "string" || !(METER_FEATURES as readonly string[]).includes(feature) || seen.has(feature) || !isSatang(spentSatang)) {
      return "unknown";
    }
    seen.add(feature);
    out.push({ feature: feature as MeterFeature, spentSatang });
  }
  return out;
}

/** `byMember` read strictly: an array of at most `MAX_BY_MEMBER_ROWS` entries, each exactly `{ member, spentSatang }` with
 *  a valid member id, once, and whole non-negative satang. Anything else is "unknown", never a guess and never zero. */
export function decodeByMember(json: unknown): MemberSpend[] | "unknown" {
  if (!Array.isArray(json) || json.length > MAX_BY_MEMBER_ROWS) return "unknown";
  const seen = new Set<string>();
  const out: MemberSpend[] = [];
  for (const one of json) {
    if (!one || typeof one !== "object" || Array.isArray(one) || Object.keys(one).length !== 2) return "unknown";
    const { member, spentSatang } = one as { member?: unknown; spentSatang?: unknown };
    if (!isMeterMember(member) || seen.has(member) || !isSatang(spentSatang)) {
      return "unknown";
    }
    seen.add(member);
    out.push({ member, spentSatang });
  }
  return out;
}

/** The choice as page storage keeps it, read and written safely: a storage that is missing or refused keeps the default. */
export function readChoice(store: ChoiceStore | undefined, catalog: Catalog = CATALOG): AiChoice {
  try {
    return parseChoice(store?.getItem(CHOICE_KEY) ?? null, catalog);
  } catch {
    return defaultChoice(catalog);
  }
}
export function writeChoice(store: ChoiceStore | undefined, choice: AiChoice): void {
  try {
    const payload: Record<string, string> = { runtime: choice.runtime, provider: choice.provider };
    if (choice.connectionId && choice.connectionId !== choice.provider) {
      payload.connectionId = choice.connectionId;
    }
    store?.setItem(CHOICE_KEY, JSON.stringify(payload));
  } catch {
    /* the choice lasts for this run */
  }
}

/** This page's storage, or none where there is none. */
function pageStore(): ChoiceStore | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The choice for this run, shared by Settings and Buddy, so a change in Settings counts at Buddy's next message. */
let current: AiChoice | null = null;
const choiceListeners = new Set<() => void>();
export function aiChoice(catalog: Catalog = CATALOG): AiChoice {
  if (catalog !== CATALOG) return readChoice(pageStore(), catalog);
  return (current ??= readChoice(pageStore(), CATALOG));
}
export function setAiChoice(next: AiChoice): void {
  const normalized: AiChoice =
    next.connectionId && next.connectionId !== next.provider
      ? { runtime: next.runtime, provider: next.provider, connectionId: next.connectionId }
      : { runtime: next.runtime, provider: next.provider };
  current = normalized;
  writeChoice(pageStore(), current);
  for (const fn of [...choiceListeners]) fn();
}
/** A key was saved or removed: Buddy picks its road again, as for a new choice. */
export function keysChanged(): void {
  // A new snapshot lets useSyncExternalStore see a key edit even when the selected provider stays the same.
  current = { ...aiChoice() };
  for (const fn of [...choiceListeners]) fn();
}
export function onAiChoice(fn: () => void): () => void {
  choiceListeners.add(fn);
  return () => choiceListeners.delete(fn);
}
