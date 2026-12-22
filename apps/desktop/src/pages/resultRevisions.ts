// Result revisions, comparison, and monotonic acceptance (UX D01, #1158).
//
// Extends the result entry from #1125 into Artifacts (MadeList / ArtifactsPage) while keeping chat, task, and
// results aligned on the exact accepted version across reloads.
//
// Key invariants:
// - Monotonic revision guard: a delayed response for an older rev (e.g. v1) never overwrites a newer rev (e.g. v2).
// - Stale decision guard: accepting from an outdated view (`seenLatestRev < latestRev`) refuses the write and opens
//   the latest comparison instead of silently accepting an old version.
// - Single acceptance: two reviewers or repeated clicks on the same version record strictly one acceptance.
// - Failed revision safety: a failed revision retains the last usable result intact.
// - Acceptance boundary: accepting keeps the version locally and NEVER shares, publishes, or activates routines.
// - Unavailable/restricted source: explains the gap without leaking restricted content.
// - No duplicate artifact storage: sessionStorage stores lightweight workspace-scoped metadata only (never full bodies),
//   bounded by named constants and cleared on deliberate sign-out via `draftGen` / `onDraftGen`.
import { draftGen, onDraftGen } from "../app/draftScope";
import { maskSecrets } from "../lib/secrets";
import { syncAcceptedResultVersion, type ResultVersionRef } from "../chat/resultLink";
import type { MadeBody, MadeItem, MadeKind } from "../runtime/made";

export type RevisionStatus = "draft" | "accepted" | "superseded" | "failed";

export type ReviewEventKind =
  | "created"
  | "revision_requested"
  | "revision_ready"
  | "revision_failed"
  | "stale_response_ignored"
  | "stale_decision_blocked"
  | "accepted";

export interface RevisionSourceRef {
  readonly bot: string;
  readonly jobId: string | null;
  readonly chatKey: string;
  readonly available: boolean;
  readonly authorized: boolean;
  /** Short authorized evidence summary; always null when unavailable or unauthorized. */
  readonly evidenceSummary: string | null;
}

export interface ResultRevisionEntry {
  readonly rev: number;
  readonly versionId: string;
  readonly label: string;
  readonly at: number;
  readonly author: string;
  readonly status: RevisionStatus;
  readonly summary: string;
  readonly requestNote: string | null;
  /** In-memory display preview for comparison; intentionally omitted from sessionStorage to avoid duplicating storage. */
  readonly previewText?: string;
}

export interface ReviewEvent {
  readonly id: string;
  readonly kind: ReviewEventKind;
  readonly at: number;
  readonly actor: string;
  readonly rev: number;
  readonly detail: string;
}

/** Explicit boundary: accepting a result revision never shares, publishes, or activates routines. */
export interface AcceptanceBoundary {
  readonly shared: false;
  readonly published: false;
  readonly routineActivated: false;
}

export const ACCEPTANCE_BOUNDARY: AcceptanceBoundary = Object.freeze({
  shared: false,
  published: false,
  routineActivated: false,
});

export interface ResultRevisionThread {
  readonly shopId: string;
  readonly itemId: string;
  readonly title: string;
  readonly kind: MadeKind;
  readonly member: string;
  readonly source: RevisionSourceRef;
  readonly latestRev: number;
  readonly latestUsableRev: number;
  readonly acceptedRev: number | null;
  readonly pendingRequestForRev: number | null;
  readonly revisions: readonly ResultRevisionEntry[];
  readonly reviewHistory: readonly ReviewEvent[];
}

export type ApplyRevisionOutcome =
  | { readonly applied: true; readonly state: ResultRevisionThread; readonly revision: ResultRevisionEntry }
  | { readonly applied: false; readonly reason: "stale_response" | "duplicate_rev" | "wrong_shop"; readonly state: ResultRevisionThread };

export type AcceptRevisionOutcome =
  | {
      readonly ok: true;
      readonly status: "accepted" | "already_accepted";
      readonly state: ResultRevisionThread;
      readonly acceptedRev: number;
      readonly boundary: AcceptanceBoundary;
    }
  | {
      readonly ok: false;
      readonly status: "stale_decision";
      readonly state: ResultRevisionThread;
      readonly openCompare: { readonly leftRev: number; readonly rightRev: number };
      readonly boundary: AcceptanceBoundary;
    }
  | {
      readonly ok: false;
      readonly status: "unavailable" | "wrong_shop";
      readonly state: ResultRevisionThread;
      readonly boundary: AcceptanceBoundary;
    };

export type SourceEvidenceView =
  | {
      readonly status: "authorized";
      readonly bot: string;
      readonly jobId: string | null;
      readonly chatKey: string;
      readonly evidenceSummary: string | null;
      readonly canReturn: true;
    }
  | {
      readonly status: "unavailable" | "restricted";
      readonly bot: null;
      readonly jobId: null;
      readonly chatKey: null;
      readonly evidenceSummary: null;
      readonly canReturn: false;
    };

export interface RevisionDiffLine {
  readonly kind: "same" | "removed" | "added";
  readonly text: string;
}

export const MAX_REVISION_SHOPS = 20;
export const MAX_REVISION_ITEMS_PER_SHOP = 60;
export const MAX_REVISIONS_PER_ITEM = 20;
export const MAX_REVIEW_HISTORY = 30;
export const MAX_CHANGE_NOTE_CHARS = 280;
export const MAX_SUMMARY_CHARS = 220;
export const MAX_DIFF_LINES = 60;

const STORAGE_KEY = "manut.resultRevisions.v1";

interface StoredRevisionEntry {
  readonly rev: number;
  readonly versionId: string;
  readonly label: string;
  readonly at: number;
  readonly author: string;
  readonly status: RevisionStatus;
  readonly summary: string;
  readonly requestNote: string | null;
}

interface StoredRevisionThread {
  readonly itemId: string;
  readonly title: string;
  readonly kind: MadeKind;
  readonly member: string;
  readonly source: RevisionSourceRef;
  readonly latestRev: number;
  readonly latestUsableRev: number;
  readonly acceptedRev: number | null;
  readonly pendingRequestForRev: number | null;
  readonly revisions: readonly StoredRevisionEntry[];
  readonly reviewHistory: readonly ReviewEvent[];
}

const byShop = new Map<string, Map<string, ResultRevisionThread>>();
let trackedGen = draftGen();

export const versionIdOf = (rev: number): string => `rev-${Math.max(1, Math.trunc(rev))}`;
export const versionLabelOf = (rev: number): string => `v${Math.max(1, Math.trunc(rev))}`;
/** Normalize millisecond or second timestamps into Unix seconds (matching MadeItem.at and dayText). */
const toUnixSeconds = (value: number): number => (value > 1_000_000_000_000 ? Math.floor(value / 1000) : Math.floor(value));

function cleanText(raw: string, maxChars: number): string {
  const masked = maskSecrets(raw).replace(/\s+/g, " ").trim();
  if (masked.length <= maxChars) return masked;
  return `${masked.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function cleanMultiline(raw: string, maxChars: number): string {
  const masked = maskSecrets(raw).replace(/\r\n/g, "\n").trim();
  if (masked.length <= maxChars) return masked;
  return `${masked.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function appendHistory(history: readonly ReviewEvent[], next: ReviewEvent): ReviewEvent[] {
  const combined = [...history, next];
  if (combined.length <= MAX_REVIEW_HISTORY) return combined;
  return combined.slice(combined.length - MAX_REVIEW_HISTORY);
}

function boundRevisions(revisions: readonly ResultRevisionEntry[], acceptedRev: number | null): ResultRevisionEntry[] {
  if (revisions.length <= MAX_REVISIONS_PER_ITEM) return [...revisions];
  const sorted = [...revisions].sort((a, b) => a.rev - b.rev);
  const kept = new Map<number, ResultRevisionEntry>();
  const first = sorted[0];
  if (first) kept.set(first.rev, first);
  if (acceptedRev !== null) {
    const acc = sorted.find((r) => r.rev === acceptedRev);
    if (acc) kept.set(acc.rev, acc);
  }
  for (let i = sorted.length - 1; i >= 0 && kept.size < MAX_REVISIONS_PER_ITEM; i -= 1) {
    const entry = sorted[i];
    if (entry) kept.set(entry.rev, entry);
  }
  return [...kept.values()].sort((a, b) => a.rev - b.rev);
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function clearStoredRevisions(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Non-fatal in restricted webviews or test environments.
  }
}

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    byShop.clear();
    clearStoredRevisions();
    trackedGen = gen;
  }
}

/** Clear all in-memory and sessionStorage revision metadata (deliberate sign-out and tests). */
export function clearResultRevisions(): void {
  byShop.clear();
  clearStoredRevisions();
  trackedGen = draftGen();
}

onDraftGen(clearResultRevisions);

function readStorageMap(): Record<string, StoredRevisionThread[]> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredRevisionThread[]>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function toStoredThread(thread: ResultRevisionThread): StoredRevisionThread {
  return {
    itemId: thread.itemId,
    title: thread.title,
    kind: thread.kind,
    member: thread.member,
    source: thread.source,
    latestRev: thread.latestRev,
    latestUsableRev: thread.latestUsableRev,
    acceptedRev: thread.acceptedRev,
    pendingRequestForRev: thread.pendingRequestForRev,
    revisions: thread.revisions.map((r) => ({
      rev: r.rev,
      versionId: r.versionId,
      label: r.label,
      at: r.at,
      author: r.author,
      status: r.status,
      summary: r.summary,
      requestNote: r.requestNote,
    })),
    reviewHistory: thread.reviewHistory,
  };
}

function persistMetadataIndex(): void {
  try {
    const merged = readStorageMap();
    for (const [shopId, items] of byShop) {
      merged[shopId] = [...items.values()].map(toStoredThread);
    }
    const keys = Object.keys(merged);
    if (keys.length > MAX_REVISION_SHOPS) {
      for (const drop of keys.slice(0, keys.length - MAX_REVISION_SHOPS)) {
        delete merged[drop];
      }
    }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Non-fatal when sessionStorage is unavailable or full.
  }
}

function hydrateShopFromStorage(shopId: string): Map<string, ResultRevisionThread> | null {
  const stored = readStorageMap()[shopId];
  if (!Array.isArray(stored)) return null;
  const map = new Map<string, ResultRevisionThread>();
  for (const raw of stored.slice(-MAX_REVISION_ITEMS_PER_SHOP)) {
    if (!raw || typeof raw.itemId !== "string" || !Array.isArray(raw.revisions) || raw.revisions.length === 0) continue;
    const revisions: ResultRevisionEntry[] = raw.revisions
      .filter((r) => r && typeof r.rev === "number" && r.rev >= 1)
      .slice(-MAX_REVISIONS_PER_ITEM)
      .map((r) => ({
        rev: Math.trunc(r.rev),
        versionId: versionIdOf(r.rev),
        label: versionLabelOf(r.rev),
        at: typeof r.at === "number" ? toUnixSeconds(r.at) : 0,
        author: cleanText(String(r.author || ""), 80),
        status: r.status,
        summary: cleanText(String(r.summary || ""), MAX_SUMMARY_CHARS),
        requestNote: r.requestNote ? cleanText(String(r.requestNote), MAX_CHANGE_NOTE_CHARS) : null,
      }));
    if (revisions.length === 0) continue;
    const safeSource: RevisionSourceRef = {
      bot: typeof raw.source?.bot === "string" ? raw.source.bot : "",
      jobId: typeof raw.source?.jobId === "string" ? raw.source.jobId : null,
      chatKey: typeof raw.source?.chatKey === "string" ? raw.source.chatKey : "",
      available: Boolean(raw.source?.available),
      authorized: Boolean(raw.source?.authorized),
      evidenceSummary:
        raw.source?.available && raw.source?.authorized && typeof raw.source?.evidenceSummary === "string"
          ? cleanText(raw.source.evidenceSummary, MAX_SUMMARY_CHARS)
          : null,
    };
    map.set(raw.itemId, {
      shopId,
      itemId: raw.itemId,
      title: cleanText(String(raw.title || raw.itemId), 160),
      kind: raw.kind,
      member: cleanText(String(raw.member || ""), 80),
      source: safeSource,
      latestRev: Math.max(1, Math.trunc(raw.latestRev || revisions[revisions.length - 1]!.rev)),
      latestUsableRev: Math.max(1, Math.trunc(raw.latestUsableRev || revisions[0]!.rev)),
      acceptedRev: typeof raw.acceptedRev === "number" ? Math.trunc(raw.acceptedRev) : null,
      pendingRequestForRev: typeof raw.pendingRequestForRev === "number" ? Math.trunc(raw.pendingRequestForRev) : null,
      revisions,
      reviewHistory: Array.isArray(raw.reviewHistory) ? raw.reviewHistory.slice(-MAX_REVIEW_HISTORY) : [],
    });
  }
  setBoundedMap(byShop, shopId, map, MAX_REVISION_SHOPS);
  return map;
}

/** Format a bounded plain-text preview from a MadeBody for in-memory revision comparison. */
export function formatMadePreview(body: MadeBody | null): string {
  if (!body) return "";
  if (body.format === "rows") {
    return cleanMultiline(body.rows.map((r) => r.join(" | ")).join("\n"), 1200);
  }
  return cleanMultiline(body.text, 1200);
}

/** Seed v1 revision metadata from an existing MadeItem without duplicating artifact storage. */
export function createInitialRevisionThread(
  shopId: string,
  item: MadeItem,
  memberName: string,
  opts: { authorized?: boolean; nowMs?: number } = {},
): ResultRevisionThread {
  const authorized = opts.authorized ?? true;
  const available = item.chat !== null;
  const preview = formatMadePreview(item.body);
  const title = cleanText(item.title || item.id, 160);
  const author = cleanText(memberName || item.who, 80);
  const summaryLine = preview ? cleanText(preview.split("\n")[0] ?? title, MAX_SUMMARY_CHARS) : title;
  const accepted = item.status === "done" || item.status === "live";
  const atSec = toUnixSeconds(item.at);
  const v1: ResultRevisionEntry = {
    rev: 1,
    versionId: versionIdOf(1),
    label: versionLabelOf(1),
    at: atSec,
    author,
    status: accepted ? "accepted" : "draft",
    summary: summaryLine,
    requestNote: null,
    ...(preview ? { previewText: preview } : {}),
  };
  return {
    shopId,
    itemId: item.id,
    title,
    kind: item.kind,
    member: author,
    source: {
      bot: item.chat?.bot ?? "",
      jobId: item.chat?.job ?? null,
      chatKey: item.chat?.bot ?? "",
      available,
      authorized,
      evidenceSummary: available && authorized ? cleanText(`${author} · ${title}`, MAX_SUMMARY_CHARS) : null,
    },
    latestRev: 1,
    latestUsableRev: 1,
    acceptedRev: accepted ? 1 : null,
    pendingRequestForRev: null,
    revisions: [v1],
    reviewHistory: [
      {
        id: `ev-1-${atSec}`,
        kind: "created",
        at: opts.nowMs !== undefined ? toUnixSeconds(opts.nowMs) : atSec,
        actor: author,
        rev: 1,
        detail: summaryLine,
      },
    ],
  };
}

/** Record an owner change request against the current latest revision (masks secrets and bounds text). */
export function requestRevisionChange(
  thread: ResultRevisionThread,
  input: { note: string; actor: string; at: number },
): { readonly ok: true; readonly state: ResultRevisionThread; readonly nextRev: number; readonly cleanNote: string } | { readonly ok: false; readonly reason: "empty_note"; readonly state: ResultRevisionThread } {
  const cleanNote = cleanText(input.note, MAX_CHANGE_NOTE_CHARS);
  if (!cleanNote) {
    return { ok: false, reason: "empty_note", state: thread };
  }
  const nextRev = thread.latestRev + 1;
  const atSec = toUnixSeconds(input.at);
  const event: ReviewEvent = {
    id: `ev-req-${nextRev}-${input.at}`,
    kind: "revision_requested",
    at: atSec,
    actor: cleanText(input.actor || "Owner", 80),
    rev: nextRev,
    detail: cleanNote,
  };
  return {
    ok: true,
    nextRev,
    cleanNote,
    state: {
      ...thread,
      pendingRequestForRev: thread.latestRev,
      reviewHistory: appendHistory(thread.reviewHistory, event),
    },
  };
}

/** Apply a revision response monotonically: a delayed response for an older rev (e.g. v1) never overwrites v2. */
export function applyRevisionResponse(
  thread: ResultRevisionThread,
  response: {
    shopId: string;
    rev: number;
    summary: string;
    previewText?: string;
    author: string;
    requestNote?: string | null;
    at: number;
  },
): ApplyRevisionOutcome {
  if (response.shopId !== thread.shopId) {
    return { applied: false, reason: "wrong_shop", state: thread };
  }
  const rev = Math.trunc(response.rev);
  const atSec = toUnixSeconds(response.at);
  if (rev < thread.latestRev) {
    const ignored: ReviewEvent = {
      id: `ev-stale-res-${rev}-${response.at}`,
      kind: "stale_response_ignored",
      at: atSec,
      actor: cleanText(response.author || thread.member, 80),
      rev,
      detail: `${versionLabelOf(rev)} < ${versionLabelOf(thread.latestRev)}`,
    };
    return {
      applied: false,
      reason: "stale_response",
      state: {
        ...thread,
        reviewHistory: appendHistory(thread.reviewHistory, ignored),
      },
    };
  }
  if (rev === thread.latestRev || thread.revisions.some((r) => r.rev === rev)) {
    const duplicate: ReviewEvent = {
      id: `ev-dup-res-${rev}-${response.at}`,
      kind: "stale_response_ignored",
      at: atSec,
      actor: cleanText(response.author || thread.member, 80),
      rev,
      detail: versionLabelOf(rev),
    };
    return {
      applied: false,
      reason: "duplicate_rev",
      state: {
        ...thread,
        reviewHistory: appendHistory(thread.reviewHistory, duplicate),
      },
    };
  }
  const entry: ResultRevisionEntry = {
    rev,
    versionId: versionIdOf(rev),
    label: versionLabelOf(rev),
    at: atSec,
    author: cleanText(response.author || thread.member, 80),
    status: "draft",
    summary: cleanText(response.summary || thread.title, MAX_SUMMARY_CHARS),
    requestNote: response.requestNote ? cleanText(response.requestNote, MAX_CHANGE_NOTE_CHARS) : null,
    ...(response.previewText !== undefined ? { previewText: cleanMultiline(response.previewText, 1200) } : {}),
  };
  const nextRevisions = boundRevisions([...thread.revisions, entry], thread.acceptedRev);
  const readyEvent: ReviewEvent = {
    id: `ev-ready-${rev}-${response.at}`,
    kind: "revision_ready",
    at: atSec,
    actor: entry.author,
    rev,
    detail: entry.summary,
  };
  return {
    applied: true,
    revision: entry,
    state: {
      ...thread,
      latestRev: rev,
      latestUsableRev: rev,
      pendingRequestForRev: null,
      revisions: nextRevisions,
      reviewHistory: appendHistory(thread.reviewHistory, readyEvent),
    },
  };
}

/** Record a failed revision attempt while preserving the last usable and accepted result intact. */
export function recordRevisionFailure(
  thread: ResultRevisionThread,
  input: { requestedForRev: number; reason: string; actor: string; at: number },
): ResultRevisionThread {
  const detail = cleanText(input.reason || "Revision failed", MAX_SUMMARY_CHARS);
  const event: ReviewEvent = {
    id: `ev-fail-${input.requestedForRev}-${input.at}`,
    kind: "revision_failed",
    at: toUnixSeconds(input.at),
    actor: cleanText(input.actor || thread.member, 80),
    rev: input.requestedForRev,
    detail,
  };
  return {
    ...thread,
    pendingRequestForRev: null,
    reviewHistory: appendHistory(thread.reviewHistory, event),
  };
}

/** Accept a specific revision with stale-decision guard, single-acceptance idempotence, and non-publishing boundary. */
export function acceptRevision(
  thread: ResultRevisionThread,
  input: { shopId: string; targetRev: number; seenLatestRev: number; reviewer: string; at: number },
): AcceptRevisionOutcome {
  if (input.shopId !== thread.shopId) {
    return { ok: false, status: "wrong_shop", state: thread, boundary: ACCEPTANCE_BOUNDARY };
  }
  const targetRev = Math.trunc(input.targetRev);
  const seenLatestRev = Math.trunc(input.seenLatestRev);
  const atSec = toUnixSeconds(input.at);
  if (seenLatestRev < thread.latestRev) {
    const blocked: ReviewEvent = {
      id: `ev-stale-dec-${targetRev}-${input.at}`,
      kind: "stale_decision_blocked",
      at: atSec,
      actor: cleanText(input.reviewer || "Owner", 80),
      rev: targetRev,
      detail: `${versionLabelOf(targetRev)} -> ${versionLabelOf(thread.latestRev)}`,
    };
    const leftRev = thread.revisions.some((r) => r.rev === targetRev) ? targetRev : thread.latestUsableRev;
    return {
      ok: false,
      status: "stale_decision",
      openCompare: { leftRev, rightRev: thread.latestRev },
      state: {
        ...thread,
        reviewHistory: appendHistory(thread.reviewHistory, blocked),
      },
      boundary: ACCEPTANCE_BOUNDARY,
    };
  }
  const target = thread.revisions.find((r) => r.rev === targetRev);
  if (!target || target.status === "failed") {
    return { ok: false, status: "unavailable", state: thread, boundary: ACCEPTANCE_BOUNDARY };
  }
  if (thread.acceptedRev === targetRev) {
    return {
      ok: true,
      status: "already_accepted",
      state: thread,
      acceptedRev: targetRev,
      boundary: ACCEPTANCE_BOUNDARY,
    };
  }
  const nextRevisions: ResultRevisionEntry[] = thread.revisions.map((r) => {
    if (r.rev === targetRev) return { ...r, status: "accepted" };
    if (r.status === "accepted") return { ...r, status: "superseded" };
    return r;
  });
  const acceptedEvent: ReviewEvent = {
    id: `ev-accept-${targetRev}-${input.at}`,
    kind: "accepted",
    at: atSec,
    actor: cleanText(input.reviewer || "Owner", 80),
    rev: targetRev,
    detail: versionLabelOf(targetRev),
  };
  return {
    ok: true,
    status: "accepted",
    acceptedRev: targetRev,
    boundary: ACCEPTANCE_BOUNDARY,
    state: {
      ...thread,
      acceptedRev: targetRev,
      revisions: nextRevisions,
      reviewHistory: appendHistory(thread.reviewHistory, acceptedEvent),
    },
  };
}

/** Resolve source return and authorized evidence: unavailable or restricted sources never leak private content. */
export function resolveSourceEvidence(
  thread: ResultRevisionThread,
  ctx: { shopId: string; authorized: boolean },
): SourceEvidenceView {
  if (!ctx.authorized || ctx.shopId !== thread.shopId || !thread.source.authorized) {
    return { status: "restricted", bot: null, jobId: null, chatKey: null, evidenceSummary: null, canReturn: false };
  }
  if (!thread.source.available || !thread.source.chatKey) {
    return { status: "unavailable", bot: null, jobId: null, chatKey: null, evidenceSummary: null, canReturn: false };
  }
  return {
    status: "authorized",
    bot: thread.source.bot,
    jobId: thread.source.jobId,
    chatKey: thread.source.chatKey,
    evidenceSummary: thread.source.evidenceSummary,
    canReturn: true,
  };
}

/** Bounded linear-time line comparison between two revision previews (safe against large inputs). */
export function diffRevisionLines(leftText: string, rightText: string): RevisionDiffLine[] {
  const left = leftText ? leftText.split("\n").slice(0, MAX_DIFF_LINES) : [];
  const right = rightText ? rightText.split("\n").slice(0, MAX_DIFF_LINES) : [];
  const max = Math.max(left.length, right.length);
  const out: RevisionDiffLine[] = [];
  for (let i = 0; i < max && out.length < MAX_DIFF_LINES; i += 1) {
    const a = left[i];
    const b = right[i];
    if (a === b && a !== undefined) {
      out.push({ kind: "same", text: a });
      continue;
    }
    if (a !== undefined && out.length < MAX_DIFF_LINES) out.push({ kind: "removed", text: a });
    if (b !== undefined && out.length < MAX_DIFF_LINES) out.push({ kind: "added", text: b });
  }
  return out;
}

/** Save lightweight revision metadata for reload survival (workspace-scoped, bounded, zero body copy). */
export function rememberRevisionThread(shopId: string, thread: ResultRevisionThread): void {
  syncGen();
  if (!shopId || thread.shopId !== shopId || !thread.itemId) return;
  const map = byShop.get(shopId) ?? hydrateShopFromStorage(shopId) ?? new Map<string, ResultRevisionThread>();
  setBoundedMap(map, thread.itemId, thread, MAX_REVISION_ITEMS_PER_SHOP);
  setBoundedMap(byShop, shopId, map, MAX_REVISION_SHOPS);
  persistMetadataIndex();
}

/** Read a remembered revision thread strictly for `shopId` (hydrating metadata from sessionStorage on reload). */
export function readRevisionThread(shopId: string, itemId: string): ResultRevisionThread | null {
  syncGen();
  if (!shopId || !itemId) return null;
  const map = byShop.get(shopId) ?? hydrateShopFromStorage(shopId);
  return map?.get(itemId) ?? null;
}

/** Hydrate or initialize a revision thread for a live MadeItem, restoring v1 preview from live body without duplicating storage. */
export function hydrateRevisionThreadForItem(
  shopId: string,
  item: MadeItem,
  memberName: string,
  opts: { authorized?: boolean } = {},
): ResultRevisionThread {
  const existing = readRevisionThread(shopId, item.id);
  const fresh = createInitialRevisionThread(shopId, item, memberName, opts);
  if (!existing) return fresh;
  const v1Preview = formatMadePreview(item.body);
  const mergedRevisions: ResultRevisionEntry[] = existing.revisions.map((r) => {
    if (r.previewText !== undefined) return r;
    if (r.rev === 1 && v1Preview) return { ...r, previewText: v1Preview };
    if (r.requestNote && v1Preview) return { ...r, previewText: `${v1Preview}\n\n${r.requestNote}` };
    return { ...r, previewText: r.summary };
  });
  return {
    ...existing,
    title: fresh.title,
    member: fresh.member,
    source: {
      ...fresh.source,
      authorized: opts.authorized ?? existing.source.authorized,
      evidenceSummary: fresh.source.available && (opts.authorized ?? existing.source.authorized) ? fresh.source.evidenceSummary : null,
    },
    revisions: mergedRevisions,
  };
}

/** Sync the accepted version to resultLink.ts so Chat/History, Tasks, and Artifacts all reopen the same accepted version after reload. */
export function syncThreadAcceptanceToLinks(thread: ResultRevisionThread): void {
  if (thread.acceptedRev === null) return;
  const acceptedVersionId = versionIdOf(thread.acceptedRev);
  const ids = [thread.itemId, ...(thread.source.jobId ? [thread.source.jobId] : [])];
  const versions: ResultVersionRef[] = thread.revisions.map((r) => ({
    versionId: r.versionId,
    label: r.label,
    at: r.at,
    summary: r.summary,
    saved: r.rev === thread.acceptedRev,
    current: r.rev === thread.latestRev,
  }));
  syncAcceptedResultVersion(thread.shopId, ids, acceptedVersionId, versions);
}
