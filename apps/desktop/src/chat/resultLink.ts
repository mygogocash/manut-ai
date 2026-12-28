// Reopen a draft, artifact, or build from its originating conversation (UX X01, #1125).
//
// Models lightweight, read-only inline result links with owner, timestamp, status, next action, saved-version matching,
// and version comparison. Never copies private draft body text into secondary storage, never publishes, recreates, or
// sends on navigation, and never implies an already-sent external action was undone.
//
// Every cache and sessionStorage record is keyed strictly by workspace `shopId` (CodeRabbit rule 5), bounded by named
// constants (rule 6), and cleared on deliberate sign-out via `draftGen` / `onDraftGen`.
import { draftGen, onDraftGen } from "../app/draftScope";
import { maskSecrets } from "../lib/secrets";
import type { JobRow, JobStage } from "../runtime/mission";
import type { SourceReturnTarget } from "../pages/tasksProjection";

export type ResultLinkKind = "draft" | "artifact" | "build" | "outcome";

export type ResultAvailability = "available" | "edited_later" | "missing" | "revoked" | "history_missing";

export type ResultNextAction = "reopen" | "compare" | "request_revision" | "view_activity";

/** Lightweight version metadata for read-only comparison (never stores full private body copies). */
export interface ResultVersionRef {
  readonly versionId: string;
  readonly label: string;
  readonly at: number;
  readonly summary: string;
  readonly saved: boolean;
  readonly current?: boolean;
}

/** Originating conversation link to one existing draft, artifact, build, or outcome. */
export interface ResultLinkRecord {
  readonly id: string;
  readonly shopId: string;
  readonly kind: ResultLinkKind;
  readonly title: string;
  readonly owner: string;
  readonly at: number;
  readonly stage: JobStage;
  readonly source: SourceReturnTarget;
  readonly savedVersionId: string | null;
  readonly latestVersionId: string | null;
  readonly versions: readonly ResultVersionRef[];
  /** True when the underlying job completed an external delivery (e.g. sent), so UI never implies undo. */
  readonly externalActionNote: boolean;
}

export interface ResultResolutionContext {
  readonly shopId: string;
  readonly authorized: boolean;
  readonly resultExists: boolean;
  readonly historyPresent: boolean;
  readonly latestVersionId?: string | null;
  readonly versions?: readonly ResultVersionRef[];
}

export interface ResolvedResultLink {
  readonly record: ResultLinkRecord;
  readonly availability: ResultAvailability;
  readonly nextAction: ResultNextAction;
  readonly targetVersionId: string | null;
  readonly canOpen: boolean;
  readonly canCompare: boolean;
  readonly canRequestRevision: boolean;
}

/** Explicit read-only navigation verdict: opening a result never publishes, recreates, or sends it. */
export interface ReopenNavigationGuard {
  readonly allowed: boolean;
  readonly reason: "ok" | "revoked" | "missing";
  readonly targetId: string | null;
  readonly versionId: string | null;
  readonly publishes: false;
  readonly recreates: false;
  readonly sends: false;
}

export const MAX_RESULT_LINK_SHOPS = 20;
export const MAX_RESULT_LINKS_PER_SHOP = 40;
export const MAX_REVISION_DRAFT_CHARS = 240;

const STORAGE_KEY = "manut.resultLinks.v1";
const ACCEPTED_STORAGE_KEY = "manut.resultAccepted.v1";

interface StoredAcceptedEntry {
  readonly versionId: string;
  readonly versions: readonly ResultVersionRef[];
}

interface StoredIndexEntry {
  readonly id: string;
  readonly kind: ResultLinkKind;
  readonly title: string;
  readonly owner: string;
  readonly at: number;
  readonly stage: JobStage;
  readonly source: SourceReturnTarget;
  readonly savedVersionId: string | null;
}

const byShop = new Map<string, Map<string, ResultLinkRecord>>();
const acceptedByShop = new Map<string, Map<string, StoredAcceptedEntry>>();
let trackedGen = draftGen();

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    byShop.clear();
    acceptedByShop.clear();
    clearStoredIndex();
    trackedGen = gen;
  }
}

function clearStoredIndex(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(ACCEPTED_STORAGE_KEY);
  } catch {
    // Tests or restricted webviews may disallow sessionStorage.
  }
}

/** Drop all in-memory and sessionStorage result link indexes (deliberate sign-out and tests). */
export function clearResultLinks(): void {
  byShop.clear();
  acceptedByShop.clear();
  clearStoredIndex();
  trackedGen = draftGen();
}

onDraftGen(clearResultLinks);

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function persistMetadataIndex(): void {
  try {
    let payload: Record<string, StoredIndexEntry[]> = {};
    const existingRaw = sessionStorage.getItem(STORAGE_KEY);
    if (existingRaw) {
      const parsed = JSON.parse(existingRaw) as Record<string, StoredIndexEntry[]>;
      if (parsed && typeof parsed === "object") payload = { ...parsed };
    }
    for (const [shopId, records] of byShop) {
      payload[shopId] = [...records.values()].map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        owner: r.owner,
        at: r.at,
        stage: r.stage,
        source: r.source,
        savedVersionId: r.savedVersionId,
      }));
    }
    const keys = Object.keys(payload);
    if (keys.length > MAX_RESULT_LINK_SHOPS) {
      for (const drop of keys.slice(0, keys.length - MAX_RESULT_LINK_SHOPS)) {
        delete payload[drop];
      }
    }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Non-fatal when sessionStorage is unavailable or quota-limited.
  }
}

function persistAcceptedIndex(): void {
  try {
    let payload: Record<string, Record<string, StoredAcceptedEntry>> = {};
    const existingRaw = sessionStorage.getItem(ACCEPTED_STORAGE_KEY);
    if (existingRaw) {
      const parsed = JSON.parse(existingRaw) as Record<string, Record<string, StoredAcceptedEntry>>;
      if (parsed && typeof parsed === "object") payload = { ...parsed };
    }
    for (const [shopId, entries] of acceptedByShop) {
      const out: Record<string, StoredAcceptedEntry> = {};
      for (const [id, entry] of entries) {
        out[id] = entry;
      }
      payload[shopId] = out;
    }
    const keys = Object.keys(payload);
    if (keys.length > MAX_RESULT_LINK_SHOPS) {
      for (const drop of keys.slice(0, keys.length - MAX_RESULT_LINK_SHOPS)) {
        delete payload[drop];
      }
    }
    sessionStorage.setItem(ACCEPTED_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Non-fatal when sessionStorage is unavailable or quota-limited.
  }
}

function hydrateAcceptedFromStorage(shopId: string): Map<string, StoredAcceptedEntry> | null {
  try {
    const raw = sessionStorage.getItem(ACCEPTED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, Record<string, StoredAcceptedEntry>>;
    const entries = parsed?.[shopId];
    if (!entries || typeof entries !== "object") return null;
    const map = new Map<string, StoredAcceptedEntry>();
    for (const [id, entry] of Object.entries(entries).slice(-MAX_RESULT_LINKS_PER_SHOP)) {
      if (!entry || typeof entry.versionId !== "string") continue;
      map.set(id, {
        versionId: entry.versionId,
        versions: Array.isArray(entry.versions)
          ? entry.versions.map((v) => ({
              versionId: String(v.versionId),
              label: String(v.label || v.versionId),
              at: Number(v.at) || 0,
              summary: maskSecrets(String(v.summary || "")),
              saved: Boolean(v.saved),
              ...(v.current !== undefined ? { current: Boolean(v.current) } : {}),
            }))
          : [],
      });
    }
    setBoundedMap(acceptedByShop, shopId, map, MAX_RESULT_LINK_SHOPS);
    return map;
  } catch {
    return null;
  }
}

/** Read the accepted version synced for `(shopId, id)` across chat, task, and Artifacts (UX D01, #1158). */
export function readAcceptedResultVersion(shopId: string, id: string): StoredAcceptedEntry | null {
  syncGen();
  if (!shopId || !id) return null;
  const map = acceptedByShop.get(shopId) ?? hydrateAcceptedFromStorage(shopId);
  return map?.get(id) ?? null;
}

/** Sync an accepted result version so History, Home, Tasks, and Artifacts reopen the exact accepted version after reload. */
export function syncAcceptedResultVersion(
  shopId: string,
  ids: readonly string[],
  acceptedVersionId: string,
  versions: readonly ResultVersionRef[] = [],
): void {
  syncGen();
  if (!shopId || !acceptedVersionId || ids.length === 0) return;
  const acceptedMap = acceptedByShop.get(shopId) ?? hydrateAcceptedFromStorage(shopId) ?? new Map<string, StoredAcceptedEntry>();
  const cleanVersions: ResultVersionRef[] = versions.map((v) => ({
    versionId: v.versionId,
    label: v.label,
    at: v.at,
    summary: maskSecrets(v.summary),
    saved: v.versionId === acceptedVersionId,
    current: v.current ?? v.versionId === acceptedVersionId,
  }));
  const linkMap = byShop.get(shopId) ?? hydrateFromStorage(shopId);
  let linkChanged = false;
  for (const id of ids) {
    if (!id) continue;
    setBoundedMap(acceptedMap, id, { versionId: acceptedVersionId, versions: cleanVersions }, MAX_RESULT_LINKS_PER_SHOP);
    const existing = linkMap?.get(id);
    if (existing && linkMap) {
      linkMap.set(id, {
        ...existing,
        savedVersionId: acceptedVersionId,
        latestVersionId: acceptedVersionId,
        versions: cleanVersions.length > 0 ? cleanVersions : existing.versions,
      });
      linkChanged = true;
    }
  }
  setBoundedMap(acceptedByShop, shopId, acceptedMap, MAX_RESULT_LINK_SHOPS);
  persistAcceptedIndex();
  if (linkChanged && linkMap) {
    setBoundedMap(byShop, shopId, linkMap, MAX_RESULT_LINK_SHOPS);
    persistMetadataIndex();
  }
}

function hydrateFromStorage(shopId: string): Map<string, ResultLinkRecord> | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, StoredIndexEntry[]>;
    const list = parsed[shopId];
    if (!Array.isArray(list)) return null;
    const map = new Map<string, ResultLinkRecord>();
    for (const item of list.slice(-MAX_RESULT_LINKS_PER_SHOP)) {
      if (!item || typeof item.id !== "string" || typeof item.title !== "string") continue;
      map.set(item.id, {
        id: item.id,
        shopId,
        kind: item.kind,
        title: maskSecrets(item.title),
        owner: maskSecrets(item.owner),
        at: item.at,
        stage: item.stage,
        source: item.source,
        savedVersionId: item.savedVersionId ?? null,
        latestVersionId: item.savedVersionId ?? null,
        versions: item.savedVersionId
          ? [{ versionId: item.savedVersionId, label: item.savedVersionId, at: item.at, summary: maskSecrets(item.title), saved: true, current: true }]
          : [],
        externalActionNote: item.stage === "sent" || item.stage === "checked",
      });
    }
    setBoundedMap(byShop, shopId, map, MAX_RESULT_LINK_SHOPS);
    return map;
  } catch {
    return null;
  }
}

/** Save lightweight result-link metadata for reload survival (no private draft body stored). */
export function rememberResultLinks(shopId: string, records: readonly ResultLinkRecord[]): void {
  syncGen();
  if (!shopId || records.length === 0) return;
  const existing = byShop.get(shopId) ?? new Map<string, ResultLinkRecord>();
  for (const r of records) {
    if (r.shopId !== shopId || !r.id) continue;
    setBoundedMap(existing, r.id, r, MAX_RESULT_LINKS_PER_SHOP);
  }
  setBoundedMap(byShop, shopId, existing, MAX_RESULT_LINK_SHOPS);
  persistMetadataIndex();
}

/** Read remembered result links strictly for `shopId`, hydrating metadata after reload when needed. */
export function readResultLinks(shopId: string): ResultLinkRecord[] {
  syncGen();
  if (!shopId) return [];
  const map = byShop.get(shopId) ?? hydrateFromStorage(shopId);
  if (!map) return [];
  return [...map.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

/** Map a job stage + member into the right result link kind (draft, build, or outcome). */
export function resultKindForJob(job: Pick<JobRow, "bot" | "stage">): ResultLinkKind {
  if (job.bot === "kit") return "build";
  if (job.stage === "drafted") return "draft";
  return "outcome";
}

/** Build a clean, secret-masked ResultLinkRecord from an existing runtime JobRow. */
export function resultLinkFromJob(
  job: JobRow,
  shopId: string,
  ownerName: string,
  opts: {
    chatKey?: string;
    threadId?: string;
    savedVersionId?: string | null;
    latestVersionId?: string | null;
    versions?: readonly ResultVersionRef[];
  } = {},
): ResultLinkRecord {
  const synced = readAcceptedResultVersion(shopId, job.id);
  const title = maskSecrets(job.title || job.id).trim();
  const owner = maskSecrets(ownerName || job.bot).trim();
  const savedVersionId = synced?.versionId ?? (opts.savedVersionId !== undefined ? opts.savedVersionId : `rev-${job.rev ?? 1}`);
  const latestVersionId = synced?.versionId ?? (opts.latestVersionId !== undefined ? opts.latestVersionId : savedVersionId);
  const defaultVersions: ResultVersionRef[] = savedVersionId
    ? [
        {
          versionId: savedVersionId,
          label: savedVersionId,
          at: job.at,
          summary: title,
          saved: true,
          current: latestVersionId === savedVersionId,
        },
      ]
    : [];
  const versions = synced && synced.versions.length > 0 ? synced.versions : (opts.versions ?? defaultVersions);
  return {
    id: job.id,
    shopId,
    kind: resultKindForJob(job),
    title,
    owner,
    at: job.at,
    stage: job.stage,
    source: {
      shopId,
      chatKey: opts.chatKey ?? job.bot,
      ...(opts.threadId ? { threadId: opts.threadId } : {}),
    },
    savedVersionId,
    latestVersionId,
    versions,
    externalActionNote: job.stage === "sent" || job.stage === "checked",
  };
}

/** Resolve availability, version-edit drift, revocation, missing history, and legal next action. */
export function resolveResultLink(record: ResultLinkRecord, ctx: ResultResolutionContext): ResolvedResultLink {
  const synced = ctx.authorized && ctx.shopId === record.shopId ? readAcceptedResultVersion(record.shopId, record.id) : null;
  const versions = synced && synced.versions.length > 0 ? synced.versions : (ctx.versions ?? record.versions);
  const savedVersionId = synced?.versionId ?? record.savedVersionId;
  const latestVersionId = synced?.versionId ?? (ctx.latestVersionId !== undefined ? ctx.latestVersionId : record.latestVersionId);
  const merged: ResultLinkRecord = { ...record, savedVersionId, versions, latestVersionId };

  if (!ctx.authorized || ctx.shopId !== record.shopId) {
    return {
      record: merged,
      availability: "revoked",
      nextAction: "view_activity",
      targetVersionId: null,
      canOpen: false,
      canCompare: false,
      canRequestRevision: false,
    };
  }
  if (!ctx.resultExists) {
    return {
      record: merged,
      availability: "missing",
      nextAction: "request_revision",
      targetVersionId: null,
      canOpen: false,
      canCompare: false,
      canRequestRevision: true,
    };
  }
  if (!ctx.historyPresent) {
    return {
      record: merged,
      availability: "history_missing",
      nextAction: merged.savedVersionId ? "reopen" : "view_activity",
      targetVersionId: merged.savedVersionId,
      canOpen: true,
      canCompare: versions.length >= 2,
      canRequestRevision: true,
    };
  }
  if (merged.savedVersionId && latestVersionId && merged.savedVersionId !== latestVersionId) {
    return {
      record: merged,
      availability: "edited_later",
      nextAction: "compare",
      targetVersionId: merged.savedVersionId,
      canOpen: true,
      canCompare: versions.length >= 2,
      canRequestRevision: true,
    };
  }
  return {
    record: merged,
    availability: "available",
    nextAction: "reopen",
    targetVersionId: merged.savedVersionId ?? latestVersionId,
    canOpen: true,
    canCompare: versions.length >= 2,
    canRequestRevision: true,
  };
}

/** Guard opening a result link: strictly read-only (never publishes, recreates, or sends). */
export function openResultGuard(resolved: ResolvedResultLink, requestedVersionId?: string | null): ReopenNavigationGuard {
  if (resolved.availability === "revoked") {
    return {
      allowed: false,
      reason: "revoked",
      targetId: null,
      versionId: null,
      publishes: false,
      recreates: false,
      sends: false,
    };
  }
  if (resolved.availability === "missing" || !resolved.canOpen) {
    return {
      allowed: false,
      reason: "missing",
      targetId: null,
      versionId: null,
      publishes: false,
      recreates: false,
      sends: false,
    };
  }
  const versionId = requestedVersionId ?? resolved.targetVersionId;
  return {
    allowed: true,
    reason: "ok",
    targetId: resolved.record.id,
    versionId,
    publishes: false,
    recreates: false,
    sends: false,
  };
}

/** Build a secret-masked, bounded draft prompt for requesting a revision in the originating chat (never auto-sent). */
export function buildRevisionDraft(record: ResultLinkRecord, note?: string): string {
  const safeTitle = maskSecrets(record.title).replace(/\s+/g, " ").trim();
  const safeNote = note ? maskSecrets(note).replace(/\s+/g, " ").trim() : "";
  const versionTag = record.savedVersionId ? ` (${record.savedVersionId})` : "";
  const combined = safeNote
    ? `Revise "${safeTitle}"${versionTag}: ${safeNote}`
    : `Revise "${safeTitle}"${versionTag}: `;
  if (combined.length <= MAX_REVISION_DRAFT_CHARS) return combined;
  return `${combined.slice(0, MAX_REVISION_DRAFT_CHARS - 1).trimEnd()}…`;
}
