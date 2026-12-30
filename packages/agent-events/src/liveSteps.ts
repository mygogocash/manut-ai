/// Live job step contract for cloud workers and the desktop desk (item 384b).
///
/// Workers report each step of a live job as it starts and ends using standard `toolStarted` and
/// `toolUpdated` wire events carrying a versioned `liveStep` envelope (`v: 1`), so existing
/// `ProviderEvent` decoders keep working unchanged while live step readers gain structured step
/// metadata, page/source references for item 384c, peer-ask metadata for items 385b/385c, and
/// multi-member part ids for item 385d.
///
/// Three safety invariants hold at every layer:
/// 1. Idempotent deduplication: duplicate or redelivered start/end reports for the same
///    `(attemptId, stepId)` fold into a single `LiveStepRecord`, preserving original order and
///    refusing to overwrite a settled terminal state with a late start or conflicting verdict.
/// 2. Fail-closed completion: no step ever shows `done` before the service explicitly confirms
///    `status: "done"` with `update.status === "completed"` and `cutOff !== true`. Start events,
///    unclosed steps, unknown statuses, and steps left open when an attempt ends never show `done`.
/// 3. Customer-word and secret masking: customer text, tokens, credentials, phone numbers, emails,
///    card numbers, and Thai national IDs are masked identically to the job before emitting and
///    again on decode as defense-in-depth.

import { type ISODate, compact, isObject, readBool, readDate, readInt, readString, readValue } from "./coding";
import { type ToolUpdate, decodeToolUpdate } from "./events";
import { type ToolCall, type ToolCallKind, decodeToolCall } from "./timeline";

// `as const` produces a non-fresh literal `1` required by `compact({ v: LIVE_STEP_VERSION, ... })`
// and preferred by oxlint's `typescript/prefer-as-const` over a `: 1` annotation.
export const LIVE_STEP_VERSION = 1 as const;
export const LIVE_STEP_MASK = "••••";
export const MAX_LIVE_STEP_ID_CHARS = 128;
export const MAX_LIVE_STEP_TEXT_CHARS = 240;
export const MAX_LIVE_STEPS = 100;
export const MAX_LIVE_STEP_SOURCES = 16;
export const MAX_LIVE_STEP_LINE_IDS = 64;

export const LIVE_STEP_KINDS = [
  "check_permissions",
  "read_message",
  "read_facts",
  "read_payments",
  "read_style",
  "call_model",
  "save_draft",
  "save_made",
  "ask_approval",
  "handoff",
  "ask_member",
  "other",
] as const;
export type LiveStepKind = (typeof LIVE_STEP_KINDS)[number];

export const LIVE_STEP_STATUSES = ["running", "done", "failed", "stopped", "waiting"] as const;
export type LiveStepStatus = (typeof LIVE_STEP_STATUSES)[number];
export type LiveStepTerminalStatus = Exclude<LiveStepStatus, "running">;

export const LIVE_STEP_PAGE_KINDS = [
  "message",
  "facts",
  "payments",
  "draft",
  "made",
  "approval",
  "member_ask",
] as const;
export type LiveStepPageKind = (typeof LIVE_STEP_PAGE_KINDS)[number];

/// One source reference a worker reports using at a step (foundation for item 384c's marked lines).
export interface LiveStepSourceRef {
  readonly kind: LiveStepPageKind;
  readonly refId?: string;
  readonly lineIds?: readonly string[];
  /// Always `true`: source references carry opaque ids only, never unmasked customer prose.
  readonly masked: true;
}

/// Structured metadata carried on `toolStarted` and `toolUpdated` wire events for live job steps.
export interface LiveStepMeta {
  readonly v: typeof LIVE_STEP_VERSION;
  readonly stepId: string;
  readonly kind: LiveStepKind;
  readonly member?: string;
  readonly page?: LiveStepPageKind;
  readonly refId?: string;
  readonly sources?: readonly LiveStepSourceRef[];
  /// True when the step touched customer-supplied text; all text fields stay masked like the job.
  readonly customerMasked?: boolean;
  readonly reason?: string;
  readonly costSatang?: number;
  readonly tokens?: number;
  /// Peer member asked during this step (items 385b/385c).
  readonly askedMember?: string;
  readonly mailMessageId?: string;
  /// Part identifier inside a multi-member job (item 385d).
  readonly partId?: string;
}

/// Wire event emitted when a worker starts a step. Always starts in `running` state.
export interface LiveStepStartEvent {
  readonly type: "toolStarted";
  readonly id: string;
  readonly call: ToolCall;
  readonly liveStep: LiveStepMeta;
}

/// Wire event emitted when a worker ends or pauses a step for owner input.
export interface LiveStepEndEvent {
  readonly type: "toolUpdated";
  readonly id: string;
  readonly update: ToolUpdate;
  readonly liveStep: LiveStepMeta & {
    readonly status: LiveStepTerminalStatus;
    readonly endedAt?: ISODate;
  };
}

export type LiveStepEvent = LiveStepStartEvent | LiveStepEndEvent;

/// Deduplicated, fail-closed step view produced by folding raw task log events.
export interface LiveStepRecord {
  readonly stepId: string;
  readonly attemptId?: string;
  readonly kind: LiveStepKind;
  readonly tool: string;
  readonly title: string;
  readonly detail?: string;
  readonly saw?: string;
  readonly status: LiveStepStatus;
  /// True ONLY when an explicit service end event confirmed `status: "done"` (`completed`, not cut off).
  readonly serviceConfirmedDone: boolean;
  readonly startedAt?: ISODate;
  readonly endedAt?: ISODate;
  /// Elapsed milliseconds, or -1 when timing is unknown (never guessed).
  readonly ms: number;
  readonly costSatang: number | null;
  readonly tokens: number | null;
  readonly reason?: string;
  readonly member?: string;
  readonly page?: LiveStepPageKind;
  readonly refId?: string;
  readonly sources?: readonly LiveStepSourceRef[];
  readonly customerMasked: boolean;
  readonly askedMember?: string;
  readonly mailMessageId?: string;
  readonly partId?: string;
  /// Number of raw wire events folded into this single deduplicated step.
  readonly eventCount: number;
}

export interface LiveStepMaskOptions {
  /// Caller's secret masker (for example `maskSecrets` from `@manut/mask-secrets`).
  readonly mask?: (text: string) => string;
  /// Customer message texts associated with this job; any verbatim or normalized overlap is masked.
  readonly customerTexts?: readonly string[];
  /// Mask phone numbers, emails, Thai IDs, and Luhn-valid payment cards (defaults to true).
  readonly stripPii?: boolean;
}

export interface LiveStepStartInput {
  readonly stepId: string;
  readonly kind: LiveStepKind;
  readonly title: string;
  readonly detail?: string;
  readonly toolKind?: ToolCallKind;
  readonly startedAt?: ISODate;
  readonly member?: string;
  readonly page?: LiveStepPageKind;
  readonly refId?: string;
  readonly sources?: readonly LiveStepSourceRef[];
  readonly customerMasked?: boolean;
  readonly askedMember?: string;
  readonly mailMessageId?: string;
  readonly partId?: string;
  readonly mask?: LiveStepMaskOptions;
}

export interface LiveStepEndInput {
  readonly stepId: string;
  readonly kind: LiveStepKind;
  readonly status: LiveStepTerminalStatus;
  readonly title?: string;
  readonly detail?: string;
  readonly output?: string;
  readonly endedAt?: ISODate;
  readonly reason?: string;
  readonly costSatang?: number;
  readonly tokens?: number;
  readonly member?: string;
  readonly page?: LiveStepPageKind;
  readonly refId?: string;
  readonly sources?: readonly LiveStepSourceRef[];
  readonly customerMasked?: boolean;
  readonly askedMember?: string;
  readonly mailMessageId?: string;
  readonly partId?: string;
  readonly mask?: LiveStepMaskOptions;
}

export type DecodedLiveStepEvent =
  | {
      readonly phase: "started";
      readonly stepId: string;
      readonly kind: LiveStepKind;
      readonly tool: string;
      readonly title: string;
      readonly detail?: string;
      readonly startedAt?: ISODate;
      readonly meta: LiveStepMeta;
    }
  | {
      readonly phase: "ended";
      readonly stepId: string;
      readonly kind: LiveStepKind;
      readonly status: LiveStepStatus;
      readonly serviceConfirmedDone: boolean;
      readonly title?: string;
      readonly detail?: string;
      readonly output?: string;
      readonly endedAt?: ISODate;
      readonly meta: LiveStepMeta;
    };

export interface FoldLiveStepsEntry {
  readonly attemptId?: string;
  readonly at?: string;
  readonly event: unknown;
}

export interface FoldLiveStepsOptions {
  /// Current time in ms for computing live elapsed time on still-running steps; omitted yields -1.
  readonly nowMs?: number;
  /// Attempt-level outcomes keyed by attemptId, or one fallback outcome when folding a single attempt.
  readonly attemptOutcomes?: ReadonlyMap<string, { readonly status: string; readonly outcome: string; readonly live: boolean }>;
  readonly fallbackAttempt?: { readonly status: string; readonly outcome: string; readonly live: boolean };
  readonly mask?: LiveStepMaskOptions;
}

const VALID_KINDS: ReadonlySet<string> = new Set(LIVE_STEP_KINDS);
const VALID_PAGES: ReadonlySet<string> = new Set(LIVE_STEP_PAGE_KINDS);
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const CONTROL_AND_BIDI = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]+/gu;

/// Defense-in-depth token/secret patterns matching `@manut/mask-secrets` so even callers that omit
/// an external masker never leak API keys, bearer tokens, passwords, or private key blocks.
const INLINE_WHOLE_SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi,
  /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{12,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
];
const INLINE_KEY_VALUE_SECRET_RE =
  /(?:["'])?\b(token|password|passwd|secret|api[_-]?key|access[_-]?token)(?:["'])?\s*[:=]\s*(?:["']([^"'\r\n]{4,})["']|([^\s,;'"`]{4,}))/gi;

/// PII patterns redacted from step text: emails, Thai/international phone numbers, Thai 13-digit
/// national IDs, and 13-19 digit payment cards (Luhn-checked). Written without regex lookbehinds
/// so WebKit and older runtimes stay safe.
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(^|[^\d])((?:\+?66[-.\s]?|0)[1-9]\d?(?:[-.\s]?\d{3,4}){2})(?=$|[^\d])/g;
const DIGIT_RUN_RE = /(^|[^\d])(\d(?:[\s.-]?\d){12,18})(?=$|[^\d])/g;

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

function thaiNationalIdValid(digits: string): boolean {
  if (digits.length !== 13 || digits[0] === "0") return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += (digits.charCodeAt(i) - 48) * (13 - i);
  }
  const check = (11 - (sum % 11)) % 10;
  return check === digits.charCodeAt(12) - 48;
}

function maskCardAndIdNumbers(text: string): string {
  return text.replace(DIGIT_RUN_RE, (match, prefix: string, body: string) => {
    const digits = body.replace(/\D/g, "");
    if (digits.length === 13 && thaiNationalIdValid(digits)) return `${prefix}${LIVE_STEP_MASK}`;
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) return `${prefix}${LIVE_STEP_MASK}`;
    return match;
  });
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const MAX_CUSTOMER_TEXTS = 32;
const MAX_CUSTOMER_TEXT_CHARS = 4096;
const MIN_CUSTOMER_CLAUSE_CHARS = 8;

function maskCustomerFragments(text: string, customerTexts: readonly string[]): string {
  const fragments = new Set<string>();
  for (const raw of customerTexts.slice(0, MAX_CUSTOMER_TEXTS)) {
    if (typeof raw !== "string") continue;
    const bounded = raw.length > MAX_CUSTOMER_TEXT_CHARS ? raw.slice(0, MAX_CUSTOMER_TEXT_CHARS) : raw;
    const whole = bounded.trim();
    if (whole.length >= 3) fragments.add(whole);
    for (const line of bounded.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= 3) fragments.add(trimmed);
      // Extract meaningful punctuation-delimited clauses (e.g., an address or request excerpt)
      // without matching short common words.
      for (const clause of trimmed.split(/[.!?;:,|()[\]{}"'`]+/)) {
        const cleaned = clause.trim();
        if (cleaned.replace(/\s+/g, "").length >= MIN_CUSTOMER_CLAUSE_CHARS) {
          fragments.add(cleaned);
        }
      }
    }
  }
  const ordered = [...fragments].sort((a, b) => b.length - a.length);
  let out = text;
  for (const fragment of ordered) {
    const normalized = fragment.replace(/\s+/g, " ");
    const pattern = new RegExp(escapeRegExp(normalized).replace(/ +/g, "\\s+"), "gi");
    out = out.replace(pattern, LIVE_STEP_MASK);
  }
  return out;
}

function clipChars(text: string, maxChars: number): string {
  const chars = [...text];
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
}

/// Masks secrets, customer words, and personal identifiers out of any step text field, bounding
/// length and stripping control/bidi characters.
export function maskLiveStepText(text: string, options: LiveStepMaskOptions = {}): string {
  let out = text;
  // Run customer-fragment masking BEFORE options.mask so customer prose that also contains a
  // secret still matches verbatim/normalized fragments before secret tokens are rewritten.
  if (options.customerTexts && options.customerTexts.length > 0) {
    out = maskCustomerFragments(out, options.customerTexts);
  }
  if (options.mask) {
    out = options.mask(out);
    // Also match masked variants of customerTexts in case `text` arrived already pre-masked.
    if (options.customerTexts && options.customerTexts.length > 0) {
      const maskedCustomerTexts = options.customerTexts
        .slice(0, MAX_CUSTOMER_TEXTS)
        .filter((s): s is string => typeof s === "string")
        .map((s) => options.mask!(s));
      out = maskCustomerFragments(out, maskedCustomerTexts);
    }
  }
  for (const pattern of INLINE_WHOLE_SECRET_PATTERNS) {
    out = out.replace(pattern, LIVE_STEP_MASK);
  }
  out = out.replace(INLINE_KEY_VALUE_SECRET_RE, (_match, key: string) => `${key}=${LIVE_STEP_MASK}`);
  if (options.stripPii !== false) {
    out = out.replace(EMAIL_RE, LIVE_STEP_MASK);
    out = out.replace(PHONE_RE, `$1${LIVE_STEP_MASK}`);
    out = maskCardAndIdNumbers(out);
  }
  out = out.replace(CONTROL_AND_BIDI, " ").replace(/\s+/g, " ").trim();
  return clipChars(out, MAX_LIVE_STEP_TEXT_CHARS);
}

function safeId(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_ID.test(value) ? value : undefined;
}

function safeReason(value: unknown): string | undefined {
  return typeof value === "string" && REASON_CODE.test(value) ? value : undefined;
}

function safeWholeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function sanitizeSources(sources: readonly LiveStepSourceRef[] | undefined): readonly LiveStepSourceRef[] | undefined {
  if (!sources || sources.length === 0) return undefined;
  const out: LiveStepSourceRef[] = [];
  for (const entry of sources) {
    if (out.length >= MAX_LIVE_STEP_SOURCES) break;
    if (!VALID_PAGES.has(entry.kind)) continue;
    const refId = safeId(entry.refId);
    const lineIds = entry.lineIds
      ?.filter((id): id is string => typeof id === "string" && SAFE_ID.test(id))
      .slice(0, MAX_LIVE_STEP_LINE_IDS);
    out.push(
      compact({
        kind: entry.kind,
        refId,
        lineIds: lineIds && lineIds.length > 0 ? lineIds : undefined,
        masked: true as const,
      }),
    );
  }
  return out.length > 0 ? out : undefined;
}

function decodeSourceRef(json: unknown): LiveStepSourceRef | undefined {
  if (!isObject(json)) return undefined;
  const kind = readString(json, "kind");
  if (!kind || !VALID_PAGES.has(kind)) return undefined;
  const refId = safeId(readValue(json, "refId"));
  const rawLines = readValue(json, "lineIds");
  const lineIds = Array.isArray(rawLines)
    ? rawLines.filter((id): id is string => typeof id === "string" && SAFE_ID.test(id)).slice(0, MAX_LIVE_STEP_LINE_IDS)
    : undefined;
  return compact({
    kind: kind as LiveStepPageKind,
    refId,
    lineIds: lineIds && lineIds.length > 0 ? lineIds : undefined,
    masked: true as const,
  });
}

function defaultToolKind(kind: LiveStepKind): ToolCallKind {
  switch (kind) {
    case "read_message":
    case "read_facts":
    case "read_payments":
    case "read_style":
      return "read";
    case "save_draft":
    case "save_made":
      return "edit";
    case "handoff":
    case "ask_member":
      return "agent";
    default:
      return "other";
  }
}

function requireStepId(stepId: string): string {
  if (!SAFE_ID.test(stepId)) {
    throw new TypeError(`Invalid live step id: "${stepId}"`);
  }
  return stepId;
}

/// Builds a fail-closed live step start event. Always emits `status: "running"` so a start event
/// can never mark a step done.
export function buildLiveStepStart(input: LiveStepStartInput): LiveStepStartEvent {
  const stepId = requireStepId(input.stepId);
  const title = maskLiveStepText(input.title, input.mask);
  const detail = input.detail !== undefined ? maskLiveStepText(input.detail, input.mask) : undefined;
  const startedAt = input.startedAt ?? new Date().toISOString();
  const sources = sanitizeSources(input.sources);
  const liveStep: LiveStepMeta = compact({
    v: LIVE_STEP_VERSION,
    stepId,
    kind: input.kind,
    member: safeId(input.member),
    page: input.page && VALID_PAGES.has(input.page) ? input.page : undefined,
    refId: safeId(input.refId),
    sources,
    customerMasked: input.customerMasked === true ? true : undefined,
    askedMember: safeId(input.askedMember),
    mailMessageId: safeId(input.mailMessageId),
    partId: safeId(input.partId),
  });
  return {
    type: "toolStarted",
    id: stepId,
    call: compact({
      kind: input.toolKind ?? defaultToolKind(input.kind),
      title,
      detail: detail && detail.length > 0 ? detail : undefined,
      output: "",
      status: "running" as const,
      edits: [] as const,
      startedAt,
    }),
    liveStep,
  };
}

/// Builds a live step end event with an explicit service verdict. Only `status: "done"` emits
/// `update.status = "completed"`; `"waiting"` stays `"running"` on `ToolUpdate`, `"stopped"` sets
/// `cutOff: true`, and `"failed"` sets `"failed"`.
export function buildLiveStepEnd(input: LiveStepEndInput): LiveStepEndEvent {
  const stepId = requireStepId(input.stepId);
  const title = input.title !== undefined ? maskLiveStepText(input.title, input.mask) : undefined;
  const detail = input.detail !== undefined ? maskLiveStepText(input.detail, input.mask) : undefined;
  const output = input.output !== undefined ? maskLiveStepText(input.output, input.mask) : undefined;
  const endedAt = input.endedAt ?? new Date().toISOString();
  const sources = sanitizeSources(input.sources);
  const updateStatus =
    input.status === "done"
      ? ("completed" as const)
      : input.status === "waiting"
        ? ("running" as const)
        : ("failed" as const);
  const update: ToolUpdate = compact({
    title: title && title.length > 0 ? title : undefined,
    detail: detail && detail.length > 0 ? detail : undefined,
    output: output && output.length > 0 ? output : undefined,
    status: updateStatus,
    cutOff: input.status === "stopped" ? true : undefined,
  });
  const liveStep: LiveStepEndEvent["liveStep"] = compact({
    v: LIVE_STEP_VERSION,
    stepId,
    kind: input.kind,
    status: input.status,
    endedAt,
    reason: safeReason(input.reason),
    costSatang: safeWholeInt(input.costSatang),
    tokens: safeWholeInt(input.tokens),
    member: safeId(input.member),
    page: input.page && VALID_PAGES.has(input.page) ? input.page : undefined,
    refId: safeId(input.refId),
    sources,
    customerMasked: input.customerMasked === true ? true : undefined,
    askedMember: safeId(input.askedMember),
    mailMessageId: safeId(input.mailMessageId),
    partId: safeId(input.partId),
  });
  return {
    type: "toolUpdated",
    id: stepId,
    update,
    liveStep,
  };
}

function decodeMeta(raw: unknown, fallbackId: string): LiveStepMeta | null {
  if (!isObject(raw)) return null;
  if (readInt(raw, "v") !== LIVE_STEP_VERSION) return null;
  const stepId = safeId(readValue(raw, "stepId")) ?? safeId(fallbackId);
  if (!stepId) return null;
  const rawKind = readString(raw, "kind");
  const kind: LiveStepKind = rawKind && VALID_KINDS.has(rawKind) ? (rawKind as LiveStepKind) : "other";
  const rawPage = readString(raw, "page");
  const page = rawPage && VALID_PAGES.has(rawPage) ? (rawPage as LiveStepPageKind) : undefined;
  const rawSources = readValue(raw, "sources");
  const sources = Array.isArray(rawSources)
    ? rawSources
        .map(decodeSourceRef)
        .filter((s): s is LiveStepSourceRef => s !== undefined)
        .slice(0, MAX_LIVE_STEP_SOURCES)
    : undefined;
  return compact({
    v: LIVE_STEP_VERSION,
    stepId,
    kind,
    member: safeId(readValue(raw, "member")),
    page,
    refId: safeId(readValue(raw, "refId")),
    sources: sources && sources.length > 0 ? sources : undefined,
    customerMasked: readBool(raw, "customerMasked") === true ? true : undefined,
    reason: safeReason(readValue(raw, "reason")),
    costSatang: safeWholeInt(readValue(raw, "costSatang")),
    tokens: safeWholeInt(readValue(raw, "tokens")),
    askedMember: safeId(readValue(raw, "askedMember")),
    mailMessageId: safeId(readValue(raw, "mailMessageId")),
    partId: safeId(readValue(raw, "partId")),
  });
}

/// Decodes one live step wire event fail-closed. Returns null for non-step events or malformed
/// envelopes. Start events ALWAYS decode as `running`; end events ONLY confirm `done` when both
/// `liveStep.status === "done"` and `update.status === "completed"` with `cutOff !== true`.
export function decodeLiveStepEvent(rawEvent: unknown, maskOptions?: LiveStepMaskOptions): DecodedLiveStepEvent | null {
  if (!isObject(rawEvent)) return null;
  const type = readString(rawEvent, "type");
  if (type !== "toolStarted" && type !== "toolUpdated") return null;
  const rawWireId = readValue(rawEvent, "id");
  const wireId = safeId(rawWireId);
  const rawMeta = readValue(rawEvent, "liveStep");
  const meta = decodeMeta(rawMeta, wireId ?? "");
  if (!meta) return null;
  // Fail closed whenever rawEvent.id is present (even if malformed) and does not match liveStep.stepId.
  if (rawWireId !== undefined && wireId !== meta.stepId) return null;

  if (type === "toolStarted") {
    const call = decodeToolCall(readValue(rawEvent, "call"));
    if (!call) return null;
    const title = maskLiveStepText(call.title || meta.kind, maskOptions);
    const detail = call.detail !== undefined ? maskLiveStepText(call.detail, maskOptions) : undefined;
    // Fail-closed: a start event NEVER confirms completion regardless of `call.status` or extra fields.
    return compact({
      phase: "started" as const,
      stepId: meta.stepId,
      kind: meta.kind,
      tool: meta.member ? `${meta.member} · ${meta.kind}` : meta.kind,
      title,
      detail: detail && detail.length > 0 ? detail : undefined,
      startedAt: readDate(readValue(rawEvent, "call") as Record<string, unknown>, "startedAt"),
      meta,
    });
  }

  const update = decodeToolUpdate(readValue(rawEvent, "update"));
  if (!update) return null;
  const rawMetaObj = rawMeta as Record<string, unknown>;
  const declaredStatus = readString(rawMetaObj, "status");
  const endedAt = readDate(rawMetaObj, "endedAt");

  let status: LiveStepStatus;
  let serviceConfirmedDone = false;
  if (declaredStatus === "done" && update.status === "completed" && update.cutOff !== true) {
    status = "done";
    serviceConfirmedDone = true;
  } else if (declaredStatus === "stopped" || update.cutOff === true) {
    status = "stopped";
  } else if (declaredStatus === "failed" || update.status === "failed" || update.status === "declined") {
    status = "failed";
  } else if (declaredStatus === "waiting") {
    status = "waiting";
  } else {
    // Unknown or missing status fails closed to running (never done).
    status = "running";
  }

  const title = update.title !== undefined ? maskLiveStepText(update.title, maskOptions) : undefined;
  const detail = update.detail !== undefined ? maskLiveStepText(update.detail, maskOptions) : undefined;
  const output = update.output !== undefined ? maskLiveStepText(update.output, maskOptions) : undefined;
  return compact({
    phase: "ended" as const,
    stepId: meta.stepId,
    kind: meta.kind,
    status,
    serviceConfirmedDone,
    title: title && title.length > 0 ? title : undefined,
    detail: detail && detail.length > 0 ? detail : undefined,
    output: output && output.length > 0 ? output : undefined,
    endedAt,
    meta,
  });
}

function isTerminalStatus(status: LiveStepStatus): boolean {
  return status === "done" || status === "failed" || status === "stopped";
}

function parseMs(iso: string | undefined): number | null {
  if (!iso) return null;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : null;
}

interface MutableStep {
  stepId: string;
  attemptId?: string;
  kind: LiveStepKind;
  tool: string;
  title: string;
  detail?: string;
  saw?: string;
  status: LiveStepStatus;
  serviceConfirmedDone: boolean;
  startedAt?: ISODate;
  endedAt?: ISODate;
  costSatang: number | null;
  tokens: number | null;
  reason?: string;
  member?: string;
  page?: LiveStepPageKind;
  refId?: string;
  sources?: readonly LiveStepSourceRef[];
  customerMasked: boolean;
  askedMember?: string;
  mailMessageId?: string;
  partId?: string;
  eventCount: number;
}

function mergeMeta(target: MutableStep, meta: LiveStepMeta): void {
  if (meta.member && !target.member) target.member = meta.member;
  if (meta.page && !target.page) target.page = meta.page;
  if (meta.refId && !target.refId) target.refId = meta.refId;
  if (meta.sources && meta.sources.length > 0 && !target.sources) target.sources = meta.sources;
  if (meta.customerMasked) target.customerMasked = true;
  if (meta.reason && !target.reason) target.reason = meta.reason;
  if (meta.costSatang !== undefined && target.costSatang === null) target.costSatang = meta.costSatang;
  if (meta.tokens !== undefined && target.tokens === null) target.tokens = meta.tokens;
  if (meta.askedMember && !target.askedMember) target.askedMember = meta.askedMember;
  if (meta.mailMessageId && !target.mailMessageId) target.mailMessageId = meta.mailMessageId;
  if (meta.partId && !target.partId) target.partId = meta.partId;
  if (target.member && target.tool === target.kind) target.tool = `${target.member} · ${target.kind}`;
}

/// Folds a stream of raw task log entries into deduplicated, fail-closed `LiveStepRecord`s.
///
/// - Duplicate reports for the same `(attemptId, stepId)` fold into ONE step (preserving first-seen order).
/// - Once a step settles to a terminal status (`done`, `failed`, `stopped`), duplicate or late events
///   never create a second step and never revert it back to `running` or overwrite the first verdict.
/// - Any step left `running` when its attempt is no longer live becomes `waiting` (when the attempt
///   ended `awaiting_owner`) or `stopped` (for every other ending, including `done` — because the
///   service never confirmed that specific step finished).
export function foldLiveSteps(entries: readonly FoldLiveStepsEntry[], options: FoldLiveStepsOptions = {}): LiveStepRecord[] {
  const byKey = new Map<string, MutableStep>();
  const order: string[] = [];

  for (const entry of entries) {
    const decoded = decodeLiveStepEvent(entry.event, options.mask);
    if (!decoded) continue;
    const key = `${entry.attemptId ?? ""}::${decoded.stepId}`;
    const eventAt = typeof entry.at === "string" && Number.isFinite(Date.parse(entry.at)) ? entry.at : undefined;
    let current = byKey.get(key);

    if (!current) {
      if (order.length >= MAX_LIVE_STEPS) continue;
      const startTs = decoded.phase === "started" ? (decoded.startedAt ?? eventAt) : undefined;
      const endTs = decoded.phase === "ended" ? (decoded.endedAt ?? eventAt) : undefined;
      const created: MutableStep = {
        stepId: decoded.stepId,
        ...(entry.attemptId ? { attemptId: entry.attemptId } : {}),
        kind: decoded.kind,
        tool: decoded.meta.member ? `${decoded.meta.member} · ${decoded.kind}` : decoded.kind,
        title: decoded.title ?? decoded.kind,
        ...(decoded.detail ? { detail: decoded.detail } : {}),
        ...(decoded.phase === "ended" && decoded.output ? { saw: decoded.output } : {}),
        status: decoded.phase === "started" ? "running" : decoded.status,
        serviceConfirmedDone: decoded.phase === "ended" ? decoded.serviceConfirmedDone : false,
        ...(startTs !== undefined ? { startedAt: startTs } : {}),
        ...(endTs !== undefined ? { endedAt: endTs } : {}),
        costSatang: decoded.meta.costSatang ?? null,
        tokens: decoded.meta.tokens ?? null,
        customerMasked: decoded.meta.customerMasked === true,
        eventCount: 1,
      };
      mergeMeta(created, decoded.meta);
      byKey.set(key, created);
      order.push(key);
      continue;
    }

    current.eventCount += 1;

    if (decoded.phase === "started") {
      // Idempotent duplicate start or late start after end: keep original start time and never
      // mutate or regress an already-settled terminal step.
      const startTs = decoded.startedAt ?? eventAt;
      if (!current.startedAt && startTs !== undefined) current.startedAt = startTs;
      if (!isTerminalStatus(current.status)) {
        mergeMeta(current, decoded.meta);
        if (current.title === current.kind && decoded.title) current.title = decoded.title;
        if (!current.detail && decoded.detail) current.detail = decoded.detail;
      }
      continue;
    }

    // End event: settle-once guard MUST run BEFORE mergeMeta so late conflicting or duplicate end
    // reports never pollute a settled step's reason, sources, title, or detail.
    if (isTerminalStatus(current.status)) continue;

    // Never regress a waiting step back to running on an unknown end status.
    if (current.status === "waiting" && decoded.status === "running") continue;

    mergeMeta(current, decoded.meta);
    current.status = decoded.status;
    current.serviceConfirmedDone = decoded.serviceConfirmedDone;
    if (decoded.title) current.title = decoded.title;
    if (decoded.detail) current.detail = decoded.detail;
    if (decoded.output) current.saw = decoded.output;
    if (decoded.meta.reason) current.reason = decoded.meta.reason;
    const endTs = decoded.endedAt ?? eventAt;
    if (isTerminalStatus(decoded.status) && !current.endedAt && endTs !== undefined) {
      current.endedAt = endTs;
    }
  }

  return order.map((key): LiveStepRecord => {
    const step = byKey.get(key)!;
    const attemptInfo = (step.attemptId ? options.attemptOutcomes?.get(step.attemptId) : undefined) ?? options.fallbackAttempt;
    let status = step.status;
    let serviceConfirmedDone = step.serviceConfirmedDone;

    // Fail-closed: if the attempt is no longer live and this step never received a terminal service end,
    // NEVER promote it to `done` — mark it `waiting` (awaiting owner) or `stopped`.
    if (status === "running" && attemptInfo && !attemptInfo.live) {
      status = attemptInfo.outcome === "awaiting_owner" ? "waiting" : "stopped";
      serviceConfirmedDone = false;
    }
    if (status !== "done") serviceConfirmedDone = false;

    const startMs = parseMs(step.startedAt);
    const endMs = parseMs(step.endedAt) ?? (status === "running" && options.nowMs !== undefined ? options.nowMs : null);
    const ms = startMs !== null && endMs !== null && endMs >= startMs ? endMs - startMs : -1;

    return compact({
      stepId: step.stepId,
      attemptId: step.attemptId,
      kind: step.kind,
      tool: step.tool,
      title: step.title,
      detail: step.detail,
      saw: step.saw,
      status,
      serviceConfirmedDone,
      startedAt: step.startedAt,
      endedAt: step.endedAt,
      ms,
      costSatang: step.costSatang,
      tokens: step.tokens,
      reason: step.reason,
      member: step.member,
      page: step.page,
      refId: step.refId,
      sources: step.sources,
      customerMasked: step.customerMasked,
      askedMember: step.askedMember,
      mailMessageId: step.mailMessageId,
      partId: step.partId,
      eventCount: step.eventCount,
    });
  });
}
