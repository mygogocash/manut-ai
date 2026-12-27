// Local state, trigger detection, cadence enforcement, and byte-exact transport for private problem reports
// sent to the Manut team (item 402).
//
// Invariants enforced here:
// - Closed lists, format validation, cadence caps (<= 3 offers/session, same problem once per 24h), and scrubbing
//   all come from `@manut/report-rules`.
// - Nothing is ever sent before the person clicks Send on `TeamReportCard`, and the HTTP body equals the card's
//   preview byte for byte.
// - Setting preference to "never" clears any waiting offer, closes any open card, advances the generation counter,
//   and refuses any waiting send so nothing ever leaves after "Never" is chosen.
// - A newer unsupported storage version fails closed as "never" and refuses to overwrite saved state.
import { useSyncExternalStore } from "react";
import {
  appendSentCopy,
  emptyReportLocalState,
  parseReportLocalState,
  readReportPreferenceFailClosed,
  recordProblemOffer,
  reportProblemKey,
  scrubErrorCode,
  shouldOfferReport,
  type ManutReport,
  type ReportArea,
  type ReportDraft,
  type ReportLocalState,
  type ReportPreference,
  type ReportStuckAt,
  type ReportTrigger,
  type ReportType,
  type ScrubContext,
} from "@manut/report-rules";
import conf from "../../src-tauri/tauri.conf.json";
import { builtInOrigin, readRuntimeSetting } from "../runtime/setting";
import { shellFetch } from "../runtime/http/shell";
import type { AppState, ChatItem } from "../state/types";

export const TEAM_REPORTS_STORAGE_KEY = "manut.teamReports.v1";
export const APP_VERSION = typeof conf.version === "string" && conf.version ? conf.version : "0.0.0";

export type ReportSendError = "not_connected" | "disabled" | "rate_limited" | "failed" | "never";

export type ReportTransportResult =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: ReportSendError };

/** Delivers the exact UTF-8 JSON body shown on the report card to `POST /v1/reports` with no sign-in header. */
export type ReportTransport = (wireBody: string) => Promise<ReportTransportResult>;

export interface PendingReportOffer {
  readonly id: string;
  readonly trigger: ReportTrigger;
  readonly problemKey: string;
  readonly chatKey: string;
  readonly offeredAtMs: number;
  readonly draft: ReportDraft;
}

export interface ActiveReportCard {
  readonly draft: ReportDraft;
  readonly sending: boolean;
  readonly sent: boolean;
  readonly error: ReportSendError | null;
  readonly extraCustomers?: readonly string[];
}

export interface TeamReportSnapshot {
  readonly local: ReportLocalState;
  readonly unsupportedVersion: boolean;
  readonly sessionOfferCount: number;
  readonly waitingOffer: PendingReportOffer | null;
  readonly activeCard: ActiveReportCard | null;
}

interface InternalStore {
  local: ReportLocalState;
  unsupportedVersion: boolean;
  sessionOfferCount: number;
  waitingOffer: PendingReportOffer | null;
  activeCard: ActiveReportCard | null;
  generation: number;
}

const listeners = new Set<() => void>();
let snapshotCache: TeamReportSnapshot | null = null;

function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function loadFromStorage(storage: Storage | undefined = browserStorage()): {
  local: ReportLocalState;
  unsupportedVersion: boolean;
} {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(TEAM_REPORTS_STORAGE_KEY) ?? null;
  } catch {
    return { local: emptyReportLocalState(), unsupportedVersion: false };
  }
  if (raw === null) return { local: emptyReportLocalState(), unsupportedVersion: false };
  const parsed = parseReportLocalState(raw);
  if (!parsed.ok) {
    if (parsed.error === "unsupported_version") {
      return {
        local: emptyReportLocalState("never"),
        unsupportedVersion: true,
      };
    }
    return {
      local: emptyReportLocalState(readReportPreferenceFailClosed(raw)),
      unsupportedVersion: false,
    };
  }
  return { local: parsed.state, unsupportedVersion: false };
}

function saveToStorage(local: ReportLocalState, storage: Storage | undefined = browserStorage()): boolean {
  try {
    storage?.setItem(TEAM_REPORTS_STORAGE_KEY, JSON.stringify(local));
    return true;
  } catch {
    return false;
  }
}

function initInternal(): InternalStore {
  const loaded = loadFromStorage();
  return {
    local: loaded.local,
    unsupportedVersion: loaded.unsupportedVersion,
    sessionOfferCount: 0,
    waitingOffer: null,
    activeCard: null,
    generation: 0,
  };
}

let store: InternalStore = initInternal();

function emit(): void {
  snapshotCache = null;
  for (const fn of listeners) fn();
}

export function getTeamReportSnapshot(): TeamReportSnapshot {
  if (!snapshotCache) {
    snapshotCache = {
      local: store.local,
      unsupportedVersion: store.unsupportedVersion,
      sessionOfferCount: store.sessionOfferCount,
      waitingOffer: store.waitingOffer,
      activeCard: store.activeCard,
    };
  }
  return snapshotCache;
}

export function subscribeTeamReports(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTeamReports(): TeamReportSnapshot {
  return useSyncExternalStore(subscribeTeamReports, getTeamReportSnapshot, getTeamReportSnapshot);
}

/** Reloads persisted state from `localStorage` and resets in-memory session state (for tests). */
export function resetTeamReportStore(storage?: Storage): void {
  const loaded = loadFromStorage(storage ?? browserStorage());
  store = {
    local: loaded.local,
    unsupportedVersion: loaded.unsupportedVersion,
    sessionOfferCount: 0,
    waitingOffer: null,
    activeCard: null,
    generation: store.generation + 1,
  };
  emit();
}

/** Updates preference (`"ask"` or `"never"`). Switching to `"never"` cancels waiting offers and open cards at once. */
export function setTeamReportPreference(preference: ReportPreference): boolean {
  if (store.unsupportedVersion) return false;
  const nextLocal: ReportLocalState = { ...store.local, preference };
  const kept = saveToStorage(nextLocal);
  if (!kept) return false;
  store.local = nextLocal;
  if (preference === "never") {
    store.waitingOffer = null;
    store.activeCard = null;
    store.generation += 1;
  }
  emit();
  return true;
}

export function defaultDraft(partial: Partial<ReportDraft> = {}): ReportDraft {
  return {
    type: partial.type ?? "did_wrong",
    area: partial.area ?? "other",
    stuckAt: partial.stuckAt ?? "chat",
    errorCode: partial.errorCode ?? null,
    appVersion: partial.appVersion ?? APP_VERSION,
    model: partial.model ?? null,
    expected: partial.expected ?? "",
    happened: partial.happened ?? "",
    workaround: partial.workaround ?? "",
  };
}

/**
 * Offers a report for a detected problem if preference is `"ask"`, session count < 3, and the same problem key
 * has not been offered within the last 24 hours on this computer.
 */
export function offerTeamReport(
  input: {
    trigger: ReportTrigger;
    problemKey: string;
    chatKey: string;
    draft?: Partial<ReportDraft>;
  },
  nowMs = Date.now(),
): boolean {
  if (store.unsupportedVersion) return false;
  if (store.activeCard !== null) return false;
  if (store.waitingOffer && store.waitingOffer.problemKey === input.problemKey) return false;
  const decision = shouldOfferReport({
    preference: store.local.preference,
    sessionOfferCount: store.sessionOfferCount,
    problemKey: input.problemKey,
    offeredAtByProblem: store.local.offeredAtByProblem,
    nowMs,
  });
  if (!decision.offer) {
    return false;
  }
  const nextLocal: ReportLocalState = {
    ...store.local,
    offeredAtByProblem: recordProblemOffer(store.local.offeredAtByProblem, input.problemKey, nowMs),
  };
  saveToStorage(nextLocal);
  store.local = nextLocal;
  store.sessionOfferCount += 1;
  store.waitingOffer = {
    id: `offer_${store.sessionOfferCount}_${nowMs}`,
    trigger: input.trigger,
    problemKey: input.problemKey,
    chatKey: input.chatKey,
    offeredAtMs: nowMs,
    draft: defaultDraft(input.draft),
  };
  emit();
  return true;
}

export function dismissWaitingReportOffer(): void {
  if (!store.waitingOffer) return;
  store.waitingOffer = null;
  emit();
}

export function openTeamReportCard(
  draft: Partial<ReportDraft> = {},
  opts: { extraCustomers?: readonly string[] } = {},
): boolean {
  if (store.unsupportedVersion || store.local.preference === "never") return false;
  const fromWaiting = store.waitingOffer?.draft;
  store.waitingOffer = null;
  store.activeCard = {
    draft: defaultDraft({ ...fromWaiting, ...draft }),
    sending: false,
    sent: false,
    error: null,
    ...(opts.extraCustomers ? { extraCustomers: opts.extraCustomers } : {}),
  };
  emit();
  return true;
}

export function updateActiveTeamReportDraft(patch: Partial<ReportDraft>): void {
  if (!store.activeCard || store.activeCard.sending || store.activeCard.sent) return;
  store.activeCard = {
    ...store.activeCard,
    draft: { ...store.activeCard.draft, ...patch },
    error: null,
  };
  emit();
}

export function closeTeamReportCard(): void {
  if (!store.activeCard) return;
  store.activeCard = null;
  store.generation += 1;
  emit();
}

export function deleteSentReportCopy(id: string): void {
  if (store.unsupportedVersion) return;
  const nextSent = store.local.sent.filter((item) => item.id !== id);
  if (nextSent.length === store.local.sent.length) return;
  const nextLocal: ReportLocalState = { ...store.local, sent: nextSent };
  saveToStorage(nextLocal);
  store.local = nextLocal;
  emit();
}

export function deleteAllSentReportCopies(): void {
  if (store.unsupportedVersion || store.local.sent.length === 0) return;
  const nextLocal: ReportLocalState = { ...store.local, sent: [] };
  saveToStorage(nextLocal);
  store.local = nextLocal;
  emit();
}

function inTauriShell(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function testTransportOverride(): ReportTransport | null {
  if (typeof window === "undefined" || inTauriShell()) return null;
  const candidate = (window as unknown as { __manutReportTransport?: unknown }).__manutReportTransport;
  return typeof candidate === "function" ? (candidate as ReportTransport) : null;
}

export function reportApiOrigin(): string | null {
  const setting = readRuntimeSetting();
  if (setting.mode === "connected") return setting.origin;
  return builtInOrigin();
}

/** Sends `wireBody` byte-for-byte to `POST /v1/reports` with no sign-in token. */
export async function defaultReportTransport(wireBody: string): Promise<ReportTransportResult> {
  const override = testTransportOverride();
  if (override) return override(wireBody);
  const origin = reportApiOrigin();
  if (!origin) return { ok: false, error: "not_connected" };
  const url = `${origin}/v1/reports`;
  try {
    let status: number;
    let text: string;
    if (inTauriShell()) {
      const answer = await shellFetch()(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: wireBody,
      });
      status = answer.status;
      text = await answer.text();
    } else {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "omit",
        cache: "no-store",
        body: wireBody,
      });
      status = response.status;
      text = await response.text();
    }
    if (status === 200 || status === 201) {
      let id = `local_${Date.now()}`;
      try {
        const parsed = JSON.parse(text) as { id?: unknown };
        if (typeof parsed.id === "string" && parsed.id) id = parsed.id;
      } catch {
        // Fallback id when response body is minimal.
      }
      return { ok: true, id };
    }
    if (status === 404) return { ok: false, error: "disabled" };
    if (status === 429) return { ok: false, error: "rate_limited" };
    return { ok: false, error: "failed" };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/**
 * Sends the exact `wireBody` shown in the report card. Re-checks `"never"` right before calling transport so
 * switching to Never while a card or offer was waiting sends nothing.
 */
export async function sendActiveTeamReport(
  wireBody: string,
  report: ManutReport,
  transport: ReportTransport = defaultReportTransport,
  nowMs = Date.now(),
): Promise<ReportTransportResult> {
  // Re-check persisted preference fail-closed right before sending.
  const persisted = loadFromStorage();
  if (
    store.unsupportedVersion ||
    persisted.unsupportedVersion ||
    store.local.preference === "never" ||
    persisted.local.preference === "never"
  ) {
    store.waitingOffer = null;
    store.activeCard = null;
    store.generation += 1;
    emit();
    return { ok: false, error: "never" };
  }
  if (!store.activeCard || store.activeCard.sending || store.activeCard.sent) {
    return { ok: false, error: "failed" };
  }
  const gen = store.generation;
  store.activeCard = { ...store.activeCard, sending: true, error: null };
  emit();

  const result = await transport(wireBody);
  // If preference flipped to "never" or the card closed while sending, do not reopen or claim sent.
  if (store.generation !== gen || !store.activeCard) return result;
  if (!result.ok) {
    store.activeCard = { ...store.activeCard, sending: false, error: result.error };
    emit();
    return result;
  }
  const nextLocal: ReportLocalState = {
    ...store.local,
    sent: appendSentCopy(store.local.sent, {
      id: result.id,
      sentAtMs: nowMs,
      report,
    }),
  };
  saveToStorage(nextLocal);
  store.local = nextLocal;
  store.activeCard = { ...store.activeCard, sending: false, sent: true, error: null };
  emit();
  return result;
}

/** Collects known workspace, people, and customer names from live app state for the scrubber. */
export function collectKnownScrubContext(
  state: AppState,
  customCharNames: readonly string[] = [],
  extraCustomers: readonly string[] = [],
): ScrubContext {
  const workspaces: string[] = [];
  const people: string[] = [];
  const customers: string[] = [];
  const add = (target: string[], raw: string | null | undefined, skipBrand = false) => {
    const v = raw?.trim();
    if (!v) return;
    if (skipBrand && /^(?:manut|manut ai|buddy)$/i.test(v)) return;
    target.push(v);
  };

  add(workspaces, state.ui.shop.shop);
  for (const r of state.shops.list) {
    add(workspaces, r.name);
    add(people, r.owner, true);
  }
  for (const r of state.shops.left) {
    add(workspaces, r.name);
    add(people, r.owner, true);
  }
  add(people, state.ui.shop.person, true);
  for (const b of state.bots) add(people, b.display_name, true);
  for (const c of customCharNames) add(people, c, true);

  for (const chat of Object.values(state.chats)) {
    for (const item of chat.items) {
      if (item.kind === "approval") {
        add(workspaces, item.shop?.name);
        add(people, item.shop?.owner, true);
        add(people, item.passedOn?.name, true);
        add(people, item.member, true);
        add(customers, item.recipient);
      }
    }
  }
  for (const list of Object.values(state.elsewhere)) {
    for (const away of list) add(customers, away.label);
  }
  for (const peek of Object.values(state.peeks)) {
    for (const msg of peek.messages) {
      if (msg.role !== "assistant") add(customers, msg.author);
    }
  }
  for (const name of extraCustomers) add(customers, name);

  return { workspaces, people, customers };
}

export interface DetectedChatReport {
  readonly itemId: string;
  readonly trigger: ReportTrigger;
  readonly problemKey: string;
  readonly draft: Partial<ReportDraft>;
}

const CORRECTION_PATTERNS = [
  /ผิดแล้ว/,
  /ไม่ถูกต้อง/,
  /ไม่ถูก/,
  /เข้าใจผิด/,
  /ตอบผิด/,
  /ไม่ใช่แบบนั้น/,
  /คิดผิด/,
  /แก้ใหม่/,
  /\bthat'?s wrong\b/i,
  /\byou got (?:it|that) wrong\b/i,
  /\bwrong answer\b/i,
  /\bnot what i asked\b/i,
  /\bincorrect\b/i,
];

const CANNOT_DO_PATTERNS = [
  /ยังทำไม่ได้/,
  /ทำไม่ได้/,
  /ยังไม่รองรับ/,
  /ไม่สามารถทำได้/,
  /ไม่สามารถดำเนินการ/,
  /\bi can'?t do that\b/i,
  /\bi cannot do that\b/i,
  /\bnot supported yet\b/i,
  /\bunable to do that\b/i,
  /\bcannot help with that\b/i,
];

function inferStuckAt(items: readonly ChatItem[]): ReportStuckAt {
  const recent = items.slice(-6);
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const item = recent[i];
    if (item.kind === "user" && item.files && item.files.length > 0) {
      for (const f of item.files) {
        if (f.kind === "image") return "photo";
        if (/\.(?:xlsx?|csv|ods)$/i.test(f.name)) return "spreadsheet";
        if (/\.pdf$/i.test(f.name)) return "pdf";
      }
    }
    if (item.kind === "user" || item.kind === "assistant") {
      const text = item.text;
      if (/google\s*sheets?/i.test(text)) return "google_sheets";
      if (/\b(?:xlsx?|csv|spreadsheet|excel)\b|สเปรดชีต|ตาราง/i.test(text)) return "spreadsheet";
      if (/\bline\b|ไลน์/i.test(text)) return "line";
      if (/\bbrowser\b|เบราว์เซอร์/i.test(text)) return "browser";
      if (/\bpdf\b/i.test(text)) return "pdf";
      if (/\bemail\b|อีเมล/i.test(text)) return "email";
    }
  }
  return "chat";
}

function inferSafeErrorCode(raw: string | undefined): string | null {
  if (!raw) return null;
  const codeMatch = raw.match(/\b([A-Z][A-Z0-9_]{2,40}|ERR_[A-Z0-9_]{2,40}|[a-z][a-z0-9]*(?:_[a-z0-9]+){1,4})\b/);
  return codeMatch ? scrubErrorCode(codeMatch[1]) : null;
}

/**
 * Inspects settled chat timeline items for the 3 offer situations (`job_failed`, `answer_corrected`, `cannot_do`).
 * Never copies chat message text into the returned draft so private chat content never enters a report automatically.
 */
export function detectChatReportOffer(
  items: readonly ChatItem[] | undefined,
  meta: { appVersion?: string; model?: string | null } = {},
): DetectedChatReport | null {
  if (!items || items.length === 0) return null;
  const last = items[items.length - 1];
  const stuckAt = inferStuckAt(items);
  const appVersion = meta.appVersion ?? APP_VERSION;
  const model = meta.model ?? null;

  // 1. Job or turn failed.
  if (last.kind === "activity" && last.turn.outcome === "error") {
    const errorCode = inferSafeErrorCode(last.turn.error);
    return {
      itemId: last.id,
      trigger: "job_failed",
      problemKey: reportProblemKey({
        trigger: "job_failed",
        type: "did_wrong",
        area: "other",
        stuckAt,
        errorCode,
      }),
      draft: {
        type: "did_wrong" satisfies ReportType,
        area: "other" satisfies ReportArea,
        stuckAt,
        errorCode,
        appVersion,
        model,
      },
    };
  }
  if (last.kind === "assistant" && last.partial === "failed") {
    return {
      itemId: last.id,
      trigger: "job_failed",
      problemKey: reportProblemKey({
        trigger: "job_failed",
        type: "did_wrong",
        area: "other",
        stuckAt,
        errorCode: null,
      }),
      draft: { type: "did_wrong", area: "other", stuckAt, errorCode: null, appVersion, model },
    };
  }
  if (last.kind === "user" && last.error) {
    const errorCode = inferSafeErrorCode(last.error);
    return {
      itemId: last.id,
      trigger: "job_failed",
      problemKey: reportProblemKey({
        trigger: "job_failed",
        type: "did_wrong",
        area: "other",
        stuckAt,
        errorCode,
      }),
      draft: { type: "did_wrong", area: "other", stuckAt, errorCode, appVersion, model },
    };
  }

  // 2. Person corrected a previous answer.
  if (
    last.kind === "user" &&
    !last.posted &&
    !last.held &&
    !last.preparing &&
    items.length >= 2 &&
    items[items.length - 2]?.kind === "assistant" &&
    CORRECTION_PATTERNS.some((re) => re.test(last.text))
  ) {
    return {
      itemId: last.id,
      trigger: "answer_corrected",
      problemKey: reportProblemKey({
        trigger: "answer_corrected",
        type: "did_wrong",
        area: "other",
        stuckAt,
        errorCode: null,
      }),
      draft: { type: "did_wrong", area: "other", stuckAt, errorCode: null, appVersion, model },
    };
  }

  // 3. Manut stated it cannot do what was asked.
  if (
    last.kind === "assistant" &&
    !last.partial &&
    CANNOT_DO_PATTERNS.some((re) => re.test(last.text))
  ) {
    return {
      itemId: last.id,
      trigger: "cannot_do",
      problemKey: reportProblemKey({
        trigger: "cannot_do",
        type: "cannot_do",
        area: "other",
        stuckAt,
        errorCode: null,
      }),
      draft: { type: "cannot_do", area: "other", stuckAt, errorCode: null, appVersion, model },
    };
  }

  return null;
}
