// Local state, server-switch probe (/v1/health), trigger detection, cadence enforcement, and byte-exact transport
// for private problem reports sent to the Manut team (item 402).
//
// Invariants enforced here:
// - Closed lists, format validation, cadence caps (<= 3 offers/session, same problem once per 24h), and scrubbing
//   all come from `@manut/report-rules`.
// - Fail-closed server availability gate: unless Connected AND `GET /v1/health` reports `reports: "on"`, the offer,
//   Settings section, search entries, and card stay completely hidden and refuse to open or send.
// - Nothing is ever sent before the person clicks Send on `TeamReportCard`, and the HTTP body equals the card's
//   preview byte for byte.
// - Every draft carries a random per-submission `reportId` (rotated when edited) so retrying an unconfirmed send
//   never stores a duplicate on the server.
// - Setting preference to "never" clears any waiting offer, closes any open card, advances the generation counter,
//   and refuses any waiting send so nothing ever leaves after "Never" is chosen.
// - Deliberate sign-out clears local sent copies and active UI while keeping `"never"` fail-closed.
// - A newer unsupported storage version fails closed as "never" and refuses to overwrite saved state.
import { useSyncExternalStore } from "react";
import {
  appendSentCopy,
  createReportId,
  emptyReportLocalState,
  isValidReportId,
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
import { readRuntimeSetting, type RuntimeSetting } from "../runtime/setting";
import { LinkDown, shellFetch, type FetchLike } from "../runtime/http/shell";
import type { AppState, ChatItem } from "../state/types";

export const TEAM_REPORTS_STORAGE_KEY = "manut.teamReports.v1";
export const APP_VERSION = typeof conf.version === "string" && conf.version ? conf.version : "0.0.0";

export type ReportSendError =
  | "not_connected"
  | "disabled"
  | "rate_limited"
  | "unconfirmed"
  | "failed"
  | "never";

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
  /** True only when Connected AND the API's `/v1/health` reports `reports: "on"`. Fail-closed `false` otherwise. */
  readonly available: boolean;
  readonly local: ReportLocalState;
  readonly unsupportedVersion: boolean;
  readonly sessionOfferCount: number;
  readonly waitingOffer: PendingReportOffer | null;
  readonly activeCard: ActiveReportCard | null;
}

interface InternalStore {
  available: boolean;
  availableOrigin: string | null;
  probedOrigin: string | null;
  probeInFlightOrigin: string | null;
  probePromise: Promise<boolean> | null;
  probeGeneration: number;
  local: ReportLocalState;
  unsupportedVersion: boolean;
  /** True when the person switched to "never" in this window and `localStorage.setItem` threw, so later reads keep failing closed. */
  localNeverUnsaved: boolean;
  sessionOfferCount: number;
  waitingOffer: PendingReportOffer | null;
  activeCard: ActiveReportCard | null;
  generation: number;
  /** Monotonic counter incremented solely on deliberate sign-out so an in-flight POST never writes back after sign-out. */
  signOutGeneration: number;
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
  if (!storage) return { local: emptyReportLocalState(), unsupportedVersion: false };
  let raw: string | null = null;
  try {
    raw = storage.getItem(TEAM_REPORTS_STORAGE_KEY);
  } catch {
    // Fail closed to "never" when storage cannot be read so an unreadable preference never prompts.
    return { local: emptyReportLocalState("never"), unsupportedVersion: false };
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
  if (!storage) return true;
  try {
    storage.setItem(TEAM_REPORTS_STORAGE_KEY, JSON.stringify(local));
    return true;
  } catch {
    return false;
  }
}

function mergeOfferedAt(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): Record<string, number> {
  const merged: Record<string, number> = { ...a };
  for (const [key, at] of Object.entries(b)) {
    const existing = Object.hasOwn(merged, key) ? merged[key] : undefined;
    if (existing === undefined || at > existing) {
      merged[key] = at;
    }
  }
  return merged;
}

function initInternal(): InternalStore {
  const loaded = loadFromStorage();
  return {
    available: false,
    availableOrigin: null,
    probedOrigin: null,
    probeInFlightOrigin: null,
    probePromise: null,
    probeGeneration: 0,
    local: loaded.local,
    unsupportedVersion: loaded.unsupportedVersion,
    localNeverUnsaved: false,
    sessionOfferCount: 0,
    waitingOffer: null,
    activeCard: null,
    generation: 0,
    signOutGeneration: 0,
  };
}

let store: InternalStore = initInternal();

function emit(): void {
  snapshotCache = null;
  for (const fn of listeners) fn();
}

function computeAvailableNow(): boolean {
  const origin = reportApiOrigin();
  return origin !== null && store.available && store.availableOrigin === origin;
}

/** Whether problem reports may be shown right now (Connected AND `/v1/health` reported `reports: "on"`). */
export function isTeamReportsAvailable(): boolean {
  return computeAvailableNow();
}

/** Explicitly sets server availability (for unit tests and deterministic harness control). */
export function setTeamReportsAvailability(enabled: boolean, origin: string | null = reportApiOrigin()): void {
  const nextAvailable = Boolean(enabled && origin !== null);
  const nextOrigin = nextAvailable ? origin : null;
  const changed = store.available !== nextAvailable || store.availableOrigin !== nextOrigin;
  store.available = nextAvailable;
  store.availableOrigin = nextOrigin;
  store.probedOrigin = origin;
  store.probeInFlightOrigin = null;
  store.probePromise = null;
  store.probeGeneration += 1;
  let clearedUi = false;
  if (!nextAvailable && (store.waitingOffer !== null || store.activeCard !== null)) {
    store.waitingOffer = null;
    store.activeCard = null;
    store.generation += 1;
    clearedUi = true;
  }
  if (changed || clearedUi) emit();
}

/** Reads `reports: "on" | "off"` from a parsed `/v1/health` JSON response; fails closed to `false`. */
export function reportsEnabledFromHealth(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    (body as { reports?: unknown }).reports === "on"
  );
}

/**
 * Probes `GET <origin>/v1/health` when Connected to check whether the server's `reports` switch is on.
 * In Practice mode, clears availability immediately with zero network requests.
 */
export async function probeTeamReportsAvailability(customFetch?: FetchLike): Promise<boolean> {
  const origin = reportApiOrigin();
  if (!origin) {
    setTeamReportsAvailability(false, null);
    return false;
  }
  const probeGen = ++store.probeGeneration;
  store.probeInFlightOrigin = origin;

  const run = (async (): Promise<boolean> => {
    let enabled = false;
    try {
      const url = `${origin}/v1/health`;
      let status: number;
      let text: string;
      if (customFetch) {
        const answer = await customFetch(url, { method: "GET", headers: {} });
        status = answer.status;
        text = await answer.text();
      } else if (inTauriShell()) {
        const answer = await shellFetch()(url, { method: "GET", headers: {} });
        status = answer.status;
        text = await answer.text();
      } else {
        const response = await fetch(url, {
          method: "GET",
          headers: {},
          credentials: "omit",
          cache: "no-store",
        });
        status = response.status;
        text = await response.text();
      }
      if (status === 200) {
        enabled = reportsEnabledFromHealth(JSON.parse(text) as unknown);
      }
    } catch {
      enabled = false;
    }

    // Drop stale probe results if mode/origin changed or a newer probe superseded this one.
    if (store.probeGeneration !== probeGen || reportApiOrigin() !== origin) {
      return computeAvailableNow();
    }
    store.probedOrigin = origin;
    store.probeInFlightOrigin = null;
    store.probePromise = null;
    const prev = store.available && store.availableOrigin === origin;
    store.available = enabled;
    store.availableOrigin = enabled ? origin : null;
    let clearedUi = false;
    if (!enabled && (store.waitingOffer !== null || store.activeCard !== null)) {
      store.waitingOffer = null;
      store.activeCard = null;
      store.generation += 1;
      clearedUi = true;
    }
    if (prev !== enabled || clearedUi) emit();
    return enabled;
  })();

  store.probePromise = run;
  return run;
}

/** Deduplicated availability check used by mounted Settings and Chat components when Connected. */
export function ensureTeamReportsAvailability(customFetch?: FetchLike): Promise<boolean> {
  const origin = reportApiOrigin();
  if (!origin) {
    if (store.available || store.availableOrigin !== null || store.waitingOffer !== null || store.activeCard !== null) {
      setTeamReportsAvailability(false, null);
    }
    return Promise.resolve(false);
  }
  if (store.probedOrigin === origin && store.probePromise === null) {
    return Promise.resolve(computeAvailableNow());
  }
  if (store.probePromise && store.probeInFlightOrigin === origin) {
    return store.probePromise;
  }
  return probeTeamReportsAvailability(customFetch);
}

/**
 * Re-reads shared `localStorage` so changes from another window ("never", sent copies, same-day cooldowns,
 * or a newer storage version) take effect immediately without clobbering across windows.
 */
export function syncTeamReportsFromStorage(storage: Storage | undefined = browserStorage()): void {
  if (!storage) return;
  const loaded = loadFromStorage(storage);
  if (loaded.unsupportedVersion) {
    if (
      !store.unsupportedVersion ||
      store.local.preference !== "never" ||
      store.waitingOffer !== null ||
      store.activeCard !== null
    ) {
      store.unsupportedVersion = true;
      store.local = emptyReportLocalState("never");
      store.waitingOffer = null;
      store.activeCard = null;
      store.generation += 1;
      emit();
    }
    return;
  }
  if (store.unsupportedVersion) return;

  const effectivePref: ReportPreference = store.localNeverUnsaved ? "never" : loaded.local.preference;
  const nextLocal: ReportLocalState =
    effectivePref === loaded.local.preference ? loaded.local : { ...loaded.local, preference: effectivePref };
  const changed = JSON.stringify(store.local) !== JSON.stringify(nextLocal);
  store.local = nextLocal;
  let clearedUi = false;
  if (nextLocal.preference === "never" && (store.waitingOffer !== null || store.activeCard !== null)) {
    store.waitingOffer = null;
    store.activeCard = null;
    store.generation += 1;
    clearedUi = true;
  }
  if (changed || clearedUi) emit();
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === null || e.key === TEAM_REPORTS_STORAGE_KEY) {
      syncTeamReportsFromStorage();
    }
  });
}

export function getTeamReportSnapshot(): TeamReportSnapshot {
  const available = computeAvailableNow();
  if (!snapshotCache || snapshotCache.available !== available) {
    snapshotCache = {
      available,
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
    available: false,
    availableOrigin: null,
    probedOrigin: null,
    probeInFlightOrigin: null,
    probePromise: null,
    probeGeneration: store.probeGeneration + 1,
    local: loaded.local,
    unsupportedVersion: loaded.unsupportedVersion,
    localNeverUnsaved: false,
    sessionOfferCount: 0,
    waitingOffer: null,
    activeCard: null,
    generation: store.generation + 1,
    signOutGeneration: store.signOutGeneration + 1,
  };
  emit();
}

/**
 * Clears local copies of sent reports, waiting offers, and open cards on deliberate sign-out (`signOutClear.ts`).
 * Keeps the person's `"never"` preference intact (fail-closed), invalidates any in-flight report send write-back via
 * `signOutGeneration`, and resets server availability so the next session re-probes `/v1/health`.
 * Returns `false` if `localStorage.setItem` fails while clearing saved copies.
 */
export function clearTeamReportsOnSignOut(): boolean {
  syncTeamReportsFromStorage();
  store.waitingOffer = null;
  store.activeCard = null;
  store.sessionOfferCount = 0;
  store.available = false;
  store.availableOrigin = null;
  store.probedOrigin = null;
  store.probeInFlightOrigin = null;
  store.probePromise = null;
  store.probeGeneration += 1;
  store.generation += 1;
  store.signOutGeneration += 1;
  let ok = true;
  if (!store.unsupportedVersion && store.local.sent.length > 0) {
    const nextLocal: ReportLocalState = { ...store.local, sent: [] };
    ok = saveToStorage(nextLocal);
    if (ok) {
      store.local = nextLocal;
    }
  }
  emit();
  return ok;
}

/** Updates preference (`"ask"` or `"never"`). Switching to `"never"` cancels waiting offers and open cards at once,
 *  even if `localStorage.setItem` throws. */
export function setTeamReportPreference(preference: ReportPreference): boolean {
  syncTeamReportsFromStorage();
  if (store.unsupportedVersion) return false;
  const nextLocal: ReportLocalState = { ...store.local, preference };
  if (preference === "never") {
    store.local = nextLocal;
    store.waitingOffer = null;
    store.activeCard = null;
    store.generation += 1;
    const kept = saveToStorage(nextLocal);
    store.localNeverUnsaved = !kept;
    emit();
    return kept;
  }
  const kept = saveToStorage(nextLocal);
  if (!kept) return false;
  store.localNeverUnsaved = false;
  store.local = nextLocal;
  emit();
  return true;
}

export function defaultDraft(partial: Partial<ReportDraft> = {}): ReportDraft {
  return {
    reportId: isValidReportId(partial.reportId) ? partial.reportId : createReportId(),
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
 * Offers a report for a detected problem if Connected with `reports: "on"`, preference is `"ask"`,
 * session count < 3, and the same problem key has not been offered within the last 24 hours on this computer.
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
  if (!computeAvailableNow()) return false;
  syncTeamReportsFromStorage();
  if (store.unsupportedVersion || store.local.preference === "never") return false;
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
  if (!computeAvailableNow()) return false;
  syncTeamReportsFromStorage();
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
  // Rotate reportId whenever the person edits the draft so an edited report is treated as a fresh submission,
  // while retrying an unconfirmed send without editing reuses the exact same reportId for server deduplication.
  store.activeCard = {
    ...store.activeCard,
    draft: { ...store.activeCard.draft, ...patch, reportId: createReportId() },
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

/** Deletes one saved local copy from this computer. Returns `false` and keeps the copy visible if storage write fails. */
export function deleteSentReportCopy(id: string): boolean {
  syncTeamReportsFromStorage();
  if (store.unsupportedVersion) return false;
  const nextSent = store.local.sent.filter((item) => item.id !== id);
  if (nextSent.length === store.local.sent.length) return true;
  const nextLocal: ReportLocalState = { ...store.local, sent: nextSent };
  if (!saveToStorage(nextLocal)) return false;
  store.local = nextLocal;
  emit();
  return true;
}

/** Deletes all saved local copies from this computer. Returns `false` and keeps copies visible if storage write fails. */
export function deleteAllSentReportCopies(): boolean {
  syncTeamReportsFromStorage();
  if (store.unsupportedVersion) return false;
  if (store.local.sent.length === 0) return true;
  const nextLocal: ReportLocalState = { ...store.local, sent: [] };
  if (!saveToStorage(nextLocal)) return false;
  store.local = nextLocal;
  emit();
  return true;
}

function inTauriShell(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Returns the Connected API origin for `POST /v1/reports`, or `null` in Practice mode so Practice never touches the network. */
export function reportApiOrigin(
  setting: RuntimeSetting = readRuntimeSetting(),
  _builtIn?: string | null,
): string | null {
  return setting.mode === "connected" ? setting.origin : null;
}

/** Sends `wireBody` byte-for-byte to `POST /v1/reports` with no sign-in token. */
export async function defaultReportTransport(wireBody: string): Promise<ReportTransportResult> {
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
    if (status === 500 || status === 502 || status === 503 || status === 504) return { ok: false, error: "unconfirmed" };
    return { ok: false, error: "failed" };
  } catch (err) {
    // If the Tauri shell explicitly proved nothing left this computer (`unsent`), report a clean failure;
    // otherwise the server may already have stored the report while the answer was lost.
    if (err instanceof LinkDown && err.unsent) {
      return { ok: false, error: "failed" };
    }
    return { ok: false, error: "unconfirmed" };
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
  // Re-check persisted state fail-closed right before sending so another window's Never or v2 stops the send.
  syncTeamReportsFromStorage();
  if (store.unsupportedVersion || store.local.preference === "never") {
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
  const startSignOutGen = store.signOutGeneration;
  store.activeCard = { ...store.activeCard, sending: true, error: null };
  emit();

  const result = await transport(wireBody);
  if (!result.ok) {
    if (store.signOutGeneration !== startSignOutGen || store.generation !== gen || !store.activeCard) return result;
    store.activeCard = { ...store.activeCard, sending: false, error: result.error };
    emit();
    return result;
  }

  // Never write a signed-out person's report copy back to localStorage if deliberate sign-out ran while in flight.
  if (store.signOutGeneration !== startSignOutGen) {
    return result;
  }

  // Always record a server-confirmed send in local history even if the user switched to Never or closed the card
  // while in flight, while keeping the newer preference and leaving the closed card closed.
  const latest = loadFromStorage();
  if (latest.unsupportedVersion) {
    store.unsupportedVersion = true;
    store.local = emptyReportLocalState("never");
    store.waitingOffer = null;
    store.activeCard = null;
    store.generation += 1;
    emit();
    return result;
  }
  const currentPreference = getTeamReportSnapshot().local.preference;
  const mergedPreference: ReportPreference =
    store.localNeverUnsaved || currentPreference === "never" || latest.local.preference === "never"
      ? "never"
      : latest.local.preference;
  const nextLocal: ReportLocalState = {
    ...latest.local,
    preference: mergedPreference,
    offeredAtByProblem: mergeOfferedAt(latest.local.offeredAtByProblem, store.local.offeredAtByProblem),
    sent: appendSentCopy(latest.local.sent, {
      id: result.id,
      sentAtMs: nowMs,
      report,
    }),
  };
  saveToStorage(nextLocal);
  store.local = nextLocal;
  if (store.generation === gen && store.activeCard !== null) {
    store.activeCard = { ...store.activeCard, sending: false, sent: true, error: null };
  }
  emit();
  return result;
}

export interface RuntimePeopleNamesInput {
  readonly owner?: { readonly name?: string | null } | null;
  readonly helpers?: readonly { readonly name?: string | null }[];
  readonly invites?: readonly { readonly name?: string | null }[];
  readonly away?: { readonly name?: string | null } | null;
}

export interface RuntimeJobNamesInput {
  readonly recipients?: readonly { readonly name?: string | null }[];
}

/** Extracts known workspace people and customer recipient names from runtime `people.list` and `jobs.get` records. */
export function extractKnownNamesFromRuntime(
  people: RuntimePeopleNamesInput | null | undefined,
  jobs: readonly (RuntimeJobNamesInput | null | undefined)[] = [],
): { people: string[]; customers: string[] } {
  const peopleSet = new Set<string>();
  const customerSet = new Set<string>();
  const add = (target: Set<string>, raw: string | null | undefined, skipBrand = false) => {
    const v = raw?.trim();
    if (!v) return;
    if (skipBrand && /^(?:manut|manut ai|buddy)$/i.test(v)) return;
    target.add(v);
  };

  if (people) {
    add(peopleSet, people.owner?.name, true);
    for (const h of people.helpers ?? []) add(peopleSet, h.name, true);
    for (const inv of people.invites ?? []) add(peopleSet, inv.name, true);
    add(peopleSet, people.away?.name, true);
  }
  for (const job of jobs) {
    if (!job) continue;
    for (const r of job.recipients ?? []) add(customerSet, r.name);
  }
  return { people: [...peopleSet], customers: [...customerSet] };
}

/**
 * Runtime refusal codes that mean a source is legitimately absent for this account or bridge (not a transient read
 * failure): a helper cannot read owner-only `people.list`, a shop-less account has no shop list, a local bridge may
 * not implement `people.list`/`jobs.list`, and a job deleted between `jobs.list` and `jobs.get` returns `not_found`.
 */
const EXPECTED_ABSENT_SOURCE_CODES: ReadonlySet<string> = new Set([
  "unknown_op",
  "not_yet",
  "owner_only",
  "not_owner",
  "no_shop",
  "not_found",
]);

function isExpectedAbsentSourceError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && EXPECTED_ABSENT_SOURCE_CODES.has(code);
}

/**
 * Loads workspace helpers, invites, away cover, and recent job recipients without caching in the store.
 * Reports `failed: true` if any source fails unexpectedly (offline, unavailable, timeout, signed out) so
 * `TeamReportCard` pauses Send and offers Retry; expected non-error refusals (`owner_only`, `no_shop`, `unknown_op`,
 * `not_yet`, `not_found`) leave `failed: false` so helpers and bridges without those ops are not permanently blocked.
 */
export async function loadRuntimeKnownNames(
  sources: {
    readonly peopleList?: () => Promise<RuntimePeopleNamesInput>;
    readonly missionJobs?: () => Promise<{ readonly jobs: readonly { readonly id: string }[] }>;
    readonly missionJob?: (id: string) => Promise<RuntimeJobNamesInput>;
  },
  maxJobs = 12,
): Promise<{ people: string[]; customers: string[]; failed: boolean }> {
  let failed = false;
  const [people, jobsList] = await Promise.all([
    sources.peopleList
      ? sources.peopleList().catch((err: unknown) => {
          if (!isExpectedAbsentSourceError(err)) failed = true;
          return null;
        })
      : Promise.resolve(null),
    sources.missionJobs
      ? sources.missionJobs().catch((err: unknown) => {
          if (!isExpectedAbsentSourceError(err)) failed = true;
          return null;
        })
      : Promise.resolve(null),
  ]);
  const recentIds = (jobsList?.jobs ?? []).slice(0, maxJobs).map((j) => j.id);
  const jobs =
    sources.missionJob && recentIds.length > 0
      ? await Promise.all(
          recentIds.map((id) =>
            sources.missionJob!(id).catch((err: unknown) => {
              if (!isExpectedAbsentSourceError(err)) failed = true;
              return null;
            }),
          ),
        )
      : [];
  const extracted = extractKnownNamesFromRuntime(people, jobs);
  return { ...extracted, failed };
}

/** Collects known workspace, people, and customer names from live app state for the scrubber. */
export function collectKnownScrubContext(
  state: AppState,
  customCharNames: readonly string[] = [],
  extraCustomers: readonly string[] = [],
  extraPeople: readonly string[] = [],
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
  for (const p of extraPeople) add(people, p, true);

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
      if (/google\s*sheets|กูเกิลชีต/i.test(text)) return "google_sheets";
      if (/\bline\b|ไลน์/i.test(text)) return "line";
      if (/\bpdf\b|พีดีเอฟ/i.test(text)) return "pdf";
      if (/spreadsheet|excel|\.xlsx|\.csv|สเปรดชีต|ตาราง/i.test(text)) return "spreadsheet";
      if (/browser|เว็บ|เบราว์เซอร์/i.test(text)) return "browser";
      if (/photo|image|รูปภาพ|รูป/i.test(text)) return "photo";
      if (/email|e-mail|อีเมล/i.test(text)) return "email";
    }
  }
  return "chat";
}

const KNOWN_SAFE_ERROR_CODES: ReadonlySet<string> = new Set([
  "provider_unreachable",
  "rate_limited",
  "daily_limit_reached",
  "not_configured",
  "not_enabled",
  "not_connected",
  "feature_disabled",
  "allowance_used",
  "not_counted_in",
  "unauthorized",
  "forbidden",
  "not_found",
  "timeout",
  "timed_out",
  "network_error",
  "disconnected",
  "offline",
  "unavailable",
  "bad_response",
  "invalid_json",
  "body_too_large",
  "storage_failed",
  "unsupported_version",
  "conflict",
  "method_not_allowed",
  "turn_failed",
  "tool_failed",
  "model_error",
  "context_too_long",
  "upstream_error",
  "server_error",
  "internal_error",
  "quota_exceeded",
  "permission_denied",
  "approval_expired",
  "approval_denied",
  "budget_exceeded",
]);

function inferSafeErrorCode(raw: string | undefined): string | null {
  if (!raw) return null;
  // Strip URLs and filesystem paths first so folder or workspace names never become an error code.
  const withoutPaths = raw
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/(?:[A-Za-z]:\\|\/|~\/)[^\s"'<>|]+/g, " ");
  const explicitErr = withoutPaths.match(/\b(ERR_[A-Z0-9_]{2,40})\b/);
  if (explicitErr) return scrubErrorCode(explicitErr[1]);
  const tokens = withoutPaths.match(/\b[a-z][a-z0-9_]{2,40}\b/g);
  if (tokens) {
    for (const token of tokens) {
      if (KNOWN_SAFE_ERROR_CODES.has(token)) return scrubErrorCode(token);
    }
  }
  return null;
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
