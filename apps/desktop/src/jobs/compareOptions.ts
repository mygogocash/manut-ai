// Stable option identity, explicit selection, and inspectable unsent handoff previews for comparing parallel agent
// results (UX E10, #1124).
//
// Invariants:
// - Assigns stable option letters (`A`, `B`, `C`, ...) keyed strictly by `laneId` (never by display order, title, or
//   model) so 3 identical titles and 2 identical models stay distinct across reorder and restart.
// - Keeps helper tasks strictly separate from comparison options (they never claim option letters or become targets).
// - Zero automatic winner, zero merged work, zero auto-launch/send/approval, and zero cross-lane context bleed.
// - Bounded in-memory + sessionStorage cache (`MAX_COMPARE_JOBS = 40`), cleared on deliberate sign-out (`onDraftGen`)
//   and workspace switch (`onShopMoved`).
import { useSyncExternalStore } from "react";
import { draftGen, onDraftGen, onShopMoved } from "../app/draftScope";
import { changes } from "../lib/changes";
import { maskSecrets } from "../lib/secrets";
import type { AnswerState } from "./gathered";

/** Maximum comparison jobs kept in memory/sessionStorage before FIFO eviction. */
export const MAX_COMPARE_JOBS = 40;
/** Maximum length of the optional unsent handoff preview note. */
export const MAX_HANDOFF_PREVIEW = 600;
const STORAGE_KEY = "manut.compareOptions.v1";

/** Convert zero-based index to spreadsheet-style stable option letter: 0 -> "A", 1 -> "B", ..., 26 -> "AA". */
export function indexToOptionLetter(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Short deterministic identifier derived from an existing lane ID so identical titles/models remain distinguishable. */
export function shortLaneId(laneId: string): string {
  const clean = laneId.trim();
  if (clean.length <= 8) return clean;
  return clean.slice(-6);
}

export interface CompareOptionSource {
  id: string;
  agent: string;
  model: string;
  title: string;
  branch: string;
  startedAt?: number;
  state: AnswerState;
  answer?: string;
  filesCount?: number;
  pendingApproval?: boolean;
  accessRevoked?: boolean;
  isHelper?: boolean;
}

export interface CompareOption {
  letter: string;
  laneId: string;
  shortId: string;
  jobId: string;
  agent: string;
  model: string;
  title: string;
  branch: string;
  state: AnswerState;
  answer: string;
  filesCount: number;
  pendingApproval: boolean;
  accessRevoked: boolean;
  outputUnavailable: boolean;
  isHelper: false;
}

export interface HelperTaskSummary {
  laneId: string;
  shortId: string;
  title: string;
  isHelper: true;
}

export type HandoffBlockedReason = "access_revoked" | "pending_approval" | "output_unavailable" | "helper_task";

export interface CompareHandoffPreview {
  jobId: string;
  letter: string;
  laneId: string;
  shortId: string;
  agent: string;
  model: string;
  branch: string;
  filesCount: number;
  existingDraft: string;
  targetDraftIntact: boolean;
  otherOptionLetters: string[];
  helperCount: number;
  pendingApproval: boolean;
  outputUnavailable: boolean;
  accessRevoked: boolean;
  blockedReason: HandoffBlockedReason | null;
  draftNote: string;
}

export interface LaneCompareBadge {
  jobId: string;
  letter: string;
  selected: boolean;
}

interface StoredJobState {
  /** Mapping from `laneId` -> stable option letter (`"A"`, `"B"`, ...). Never reassigned on reorder or restart. */
  letters: Record<string, string>;
  /** Explicitly chosen lane ID, or null (never automatically chosen). */
  selectedLaneId: string | null;
}

interface StoredPayload {
  gen: number;
  jobs: Record<string, StoredJobState>;
}

const jobRegistry = new Map<string, StoredJobState>();
let badgeSnapshot: ReadonlyMap<string, LaneCompareBadge> = new Map();
const bus = changes();

function rebuildBadges(): void {
  const next = new Map<string, LaneCompareBadge>();
  for (const [jobId, st] of jobRegistry) {
    for (const [laneId, letter] of Object.entries(st.letters)) {
      next.set(laneId, { jobId, letter, selected: st.selectedLaneId === laneId });
    }
  }
  badgeSnapshot = next;
}

function persistRegistry(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    const jobs: Record<string, StoredJobState> = {};
    for (const [k, v] of jobRegistry) jobs[k] = v;
    const payload: StoredPayload = { gen: draftGen(), jobs };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage may be unavailable in restricted contexts; in-memory registry still serves the active session.
  }
}

function hydrateRegistry(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<StoredPayload>;
    if (parsed.gen !== draftGen() || !parsed.jobs || typeof parsed.jobs !== "object") return;
    for (const [jobId, st] of Object.entries(parsed.jobs)) {
      if (!st || typeof st !== "object" || !st.letters || typeof st.letters !== "object") continue;
      const letters: Record<string, string> = {};
      for (const [laneId, letter] of Object.entries(st.letters)) {
        if (typeof laneId === "string" && typeof letter === "string" && /^[A-Z]{1,3}$/.test(letter)) {
          letters[laneId] = letter;
        }
      }
      const sel = typeof st.selectedLaneId === "string" && st.selectedLaneId in letters ? st.selectedLaneId : null;
      if (jobRegistry.size < MAX_COMPARE_JOBS) {
        jobRegistry.set(jobId, { letters, selectedLaneId: sel });
      }
    }
    rebuildBadges();
  } catch {
    // Ignore corrupt storage and start from a clean registry.
  }
}

hydrateRegistry();

function enforceLimit(): void {
  while (jobRegistry.size > MAX_COMPARE_JOBS) {
    const oldest = jobRegistry.keys().next().value;
    if (oldest === undefined) break;
    jobRegistry.delete(oldest);
  }
}

function ensureJob(jobId: string): StoredJobState {
  const existing = jobRegistry.get(jobId);
  if (existing) return existing;
  const fresh: StoredJobState = { letters: {}, selectedLaneId: null };
  jobRegistry.set(jobId, fresh);
  enforceLimit();
  return fresh;
}

function nextUnusedLetter(used: ReadonlySet<string>): string {
  let i = 0;
  while (used.has(indexToOptionLetter(i))) i += 1;
  return indexToOptionLetter(i);
}

/** Assign stable option letters (`A`, `B`, ...) to main comparison lanes for `jobId`, keeping helper tasks separate.
 *  Display order follows `sources`, while letters remain permanently bound to each `laneId` across reorders and restarts. */
export function assignCompareOptions(
  jobId: string,
  sources: readonly CompareOptionSource[],
): { options: CompareOption[]; helpers: HelperTaskSummary[] } {
  const helpers: HelperTaskSummary[] = [];
  const mainSources: CompareOptionSource[] = [];
  for (const s of sources) {
    if (s.isHelper) {
      helpers.push({ laneId: s.id, shortId: shortLaneId(s.id), title: maskSecrets(s.title), isHelper: true });
    } else {
      mainSources.push(s);
    }
  }

  const job = ensureJob(jobId);
  const used = new Set(Object.values(job.letters));
  let changed = false;

  // Assign letters to any newly seen lane in deterministic (startedAt, laneId) order so UI reorder never swaps letters.
  const unassigned = mainSources
    .filter((s) => !(s.id in job.letters))
    .sort((a, b) => (a.startedAt ?? Number.MAX_SAFE_INTEGER) - (b.startedAt ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));

  for (const s of unassigned) {
    const letter = nextUnusedLetter(used);
    used.add(letter);
    job.letters[s.id] = letter;
    changed = true;
  }

  if (changed) {
    rebuildBadges();
    persistRegistry();
    bus.emit();
  }

  const options: CompareOption[] = mainSources.map((s) => {
    const answer = s.answer ?? "";
    const pendingApproval = Boolean(s.pendingApproval) || s.state === "waiting";
    const outputUnavailable = s.state !== "answered" || !answer.trim();
    return {
      letter: job.letters[s.id],
      laneId: s.id,
      shortId: shortLaneId(s.id),
      jobId,
      agent: maskSecrets(s.agent),
      model: maskSecrets(s.model),
      title: maskSecrets(s.title),
      branch: maskSecrets(s.branch),
      state: s.state,
      answer,
      filesCount: Math.max(0, Math.floor(s.filesCount ?? 0)),
      pendingApproval,
      accessRevoked: Boolean(s.accessRevoked),
      outputUnavailable,
      isHelper: false,
    };
  });

  return { options, helpers };
}

/** Pure non-mutating letter lookup for SSR/unit rendering when caller wants options without mutating global storage. */
export function resolveStableLetters(
  sources: readonly Pick<CompareOptionSource, "id" | "startedAt" | "isHelper">[],
  existingLetters: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const letters: Record<string, string> = { ...existingLetters };
  const used = new Set(Object.values(letters));
  const unassigned = sources
    .filter((s) => !s.isHelper && !(s.id in letters))
    .sort((a, b) => (a.startedAt ?? Number.MAX_SAFE_INTEGER) - (b.startedAt ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
  for (const s of unassigned) {
    const letter = nextUnusedLetter(used);
    used.add(letter);
    letters[s.id] = letter;
  }
  return letters;
}

/** Record an explicit user decision for `jobId`; refuses helper tasks or lanes with revoked access. */
export function selectCompareOption(
  jobId: string,
  laneId: string | null,
  option?: Pick<CompareOption, "accessRevoked" | "isHelper">,
): boolean {
  if (laneId !== null && option && (option.accessRevoked || option.isHelper)) {
    return false;
  }
  const job = ensureJob(jobId);
  if (laneId !== null && !(laneId in job.letters)) return false;
  if (job.selectedLaneId === laneId) return true;
  job.selectedLaneId = laneId;
  rebuildBadges();
  persistRegistry();
  bus.emit();
  return true;
}

export function getSelectedCompareLane(jobId: string): string | null {
  return jobRegistry.get(jobId)?.selectedLaneId ?? null;
}

export function useSelectedCompareLane(jobId: string): string | null {
  return useSyncExternalStore(
    bus.subscribe,
    () => getSelectedCompareLane(jobId),
    () => getSelectedCompareLane(jobId),
  );
}

/** Reactive map of `laneId -> { jobId, letter, selected }` consumed by MenuLanes.tsx so sidebar badges match SideBySide. */
export function getCompareOptionMap(): ReadonlyMap<string, LaneCompareBadge> {
  return badgeSnapshot;
}

export function useCompareOptionMap(): ReadonlyMap<string, LaneCompareBadge> {
  return useSyncExternalStore(bus.subscribe, getCompareOptionMap, getCompareOptionMap);
}

/** Build an inspectable, unsent handoff preview for the selected option alone (zero cross-lane context crossing). */
export function buildCompareHandoffPreview(params: {
  selected: CompareOption;
  allOptions: readonly CompareOption[];
  helpers: readonly HelperTaskSummary[];
  existingDraft: string;
}): CompareHandoffPreview {
  const { selected, allOptions, helpers, existingDraft } = params;
  const otherOptionLetters = allOptions.filter((o) => o.laneId !== selected.laneId).map((o) => o.letter);

  let blockedReason: HandoffBlockedReason | null = null;
  if (selected.accessRevoked) blockedReason = "access_revoked";
  else if (selected.pendingApproval) blockedReason = "pending_approval";
  else if (selected.outputUnavailable) blockedReason = "output_unavailable";

  // Build an optional unsent note strictly from the selected option's own identity and first summary line (never other lanes).
  const firstLine = maskSecrets(selected.answer)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  const rawNote =
    blockedReason === null
      ? [
          `Continue from Option ${selected.letter} (${selected.agent}${selected.model ? `, ${selected.model}` : ""}, lane ${selected.shortId}).`,
          firstLine ? `Selected result summary: ${firstLine}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";
  const draftNote = rawNote.length > MAX_HANDOFF_PREVIEW ? `${rawNote.slice(0, MAX_HANDOFF_PREVIEW - 1).trimEnd()}…` : rawNote;

  return {
    jobId: selected.jobId,
    letter: selected.letter,
    laneId: selected.laneId,
    shortId: selected.shortId,
    agent: selected.agent,
    model: selected.model,
    branch: selected.branch,
    filesCount: selected.filesCount,
    existingDraft,
    targetDraftIntact: true,
    otherOptionLetters,
    helperCount: helpers.length,
    pendingApproval: selected.pendingApproval,
    outputUnavailable: selected.outputUnavailable,
    accessRevoked: selected.accessRevoked,
    blockedReason,
    draftNote,
  };
}

/** Append an optional unsent handoff note to a lane's existing draft without overwriting or sending anything. */
export function mergeUnsentHandoffDraft(existingDraft: string, handoffNote: string): string {
  const note = handoffNote.trim();
  if (!note) return existingDraft;
  if (!existingDraft.trim()) return note;
  if (existingDraft.includes(note)) return existingDraft;
  return `${existingDraft.trimEnd()}\n\n${note}`;
}

/** Clear all comparison option mappings and selections (used on sign-out, workspace switch, and test teardown). */
export function resetCompareOptions(): void {
  jobRegistry.clear();
  badgeSnapshot = new Map();
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors during cleanup.
    }
  }
  bus.emit();
}

/** Reload registry from sessionStorage (simulating restart in tests). */
export function reloadCompareOptionsFromStorage(): void {
  jobRegistry.clear();
  badgeSnapshot = new Map();
  hydrateRegistry();
  bus.emit();
}

onDraftGen(() => resetCompareOptions());
onShopMoved(() => resetCompareOptions());
