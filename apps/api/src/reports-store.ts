/// Storage inside `AuthObject` for anonymous reports to the Manut team (`POST /v1/reports`,
/// `GET /v1/admin/reports`, `POST /v1/admin/reports/prune`; item 402).
///
/// Privacy invariants enforced here:
/// - No IP address, workspace id, device id, user id, or request header is ever accepted or stored.
/// - Every record carries `version: 1`; readers refuse any newer version rather than misinterpreting it.
/// - Items are ordered strictly by a monotonically increasing sequence number (`seq`), never by wall-clock time.
/// - After `REPORT_RETENTION_DAYS` (90 days), report texts are deleted while aggregate counts (`reports:counts`)
///   remain intact.
import {
  createReportId,
  isReportArea,
  isReportStuckAt,
  isReportType,
  isReportTextExpired,
  isValidReportId,
  parseReport,
  REPORT_FORMAT_VERSION,
  scrubValidatedReport,
  type ManutReport,
  type ReportArea,
  type ReportStuckAt,
  type ReportType,
} from "@manut/report-rules";

export const REPORTS_STORE_VERSION = 1 as const;
/** Maximum individual report text records kept in Durable Object storage; oldest texts drop while counts remain. */
export const MAX_STORED_REPORT_TEXTS = 2_000;
/** Global daily submission cap across all callers so no flood can fill the store or poison aggregate counts. */
export const MAX_DAILY_REPORTS = 500;
/** Maximum UTC calendar days kept in `counts.byDay`; total/byType/byArea/byStuckAt always retain full totals. */
export const MAX_COUNT_DAYS = 366;
export const DEFAULT_REPORTS_PAGE_LIMIT = 50;
export const MAX_REPORTS_PAGE_LIMIT = 100;
const MAX_PRUNE_BATCH = MAX_STORED_REPORT_TEXTS + 500;

const SEQ_KEY = "reports:seq";
const COUNTS_KEY = "reports:counts";
const ITEM_PREFIX = "reports:item:";
const DEDUP_PREFIX = "reports:dedup:";
/** How long a client submission id (`reportId`) is remembered to deduplicate retries after a lost response (24 hours). */
/** Retention window for per-submission deduplication keys (`reports:dedup:*`, 24 hours). */
export const DEDUP_RETENTION_MS = 24 * 60 * 60 * 1000;

interface DedupRecord {
  readonly id: string;
  readonly receivedAtMs: number;
}

/** Aggregate counts kept permanently even after 90-day report text deletion. */
export interface ReportCounts {
  readonly version: typeof REPORTS_STORE_VERSION;
  readonly total: number;
  readonly byType: Readonly<Record<string, number>>;
  readonly byArea: Readonly<Record<string, number>>;
  readonly byStuckAt: Readonly<Record<string, number>>;
  readonly byDay: Readonly<Record<string, number>>;
}

/** One stored report row (contains no IP, workspace id, device id, or sign-in identity). */
export interface StoredReport {
  readonly version: typeof REPORTS_STORE_VERSION;
  readonly seq: number;
  readonly id: string;
  readonly receivedAt: string;
  readonly receivedAtMs: number;
  readonly type: ReportType;
  readonly area: ReportArea;
  readonly stuckAt: ReportStuckAt;
  readonly errorCode: string | null;
  readonly appVersion: string;
  readonly model: string | null;
  readonly expected: string;
  readonly happened: string;
  readonly workaround: string;
}

export interface ReportsPage {
  readonly version: typeof REPORTS_STORE_VERSION;
  readonly items: readonly StoredReport[];
  readonly counts: ReportCounts;
  readonly nextCursor: string | null;
}

function emptyCounts(): ReportCounts {
  return {
    version: REPORTS_STORE_VERSION,
    total: 0,
    byType: {},
    byArea: {},
    byStuckAt: {},
    byDay: {},
  };
}

function itemKey(seq: number): string {
  return `${ITEM_PREFIX}${String(seq).padStart(12, "0")}`;
}

function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function readCounts(raw: unknown): ReportCounts {
  if (raw === undefined || raw === null) return emptyCounts();
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("corrupt_report_counts");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== "number" || !Number.isInteger(obj.version) || obj.version < 1) {
    throw new Error("corrupt_report_counts");
  }
  if (obj.version > REPORTS_STORE_VERSION) {
    throw new Error("unsupported_report_counts_version");
  }
  const total = typeof obj.total === "number" && Number.isFinite(obj.total) && obj.total >= 0 ? obj.total : 0;
  const copyMap = (v: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[k] = n;
    }
    return out;
  };
  return {
    version: REPORTS_STORE_VERSION,
    total,
    byType: copyMap(obj.byType),
    byArea: copyMap(obj.byArea),
    byStuckAt: copyMap(obj.byStuckAt),
    byDay: copyMap(obj.byDay),
  };
}

function readStoredReport(raw: unknown): StoredReport | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== "number" || !Number.isInteger(obj.version) || obj.version < 1) return null;
  if (obj.version > REPORTS_STORE_VERSION) {
    throw new Error("unsupported_report_record_version");
  }
  if (
    typeof obj.seq !== "number" ||
    !Number.isInteger(obj.seq) ||
    obj.seq < 1 ||
    typeof obj.id !== "string" ||
    !obj.id ||
    typeof obj.receivedAt !== "string" ||
    typeof obj.receivedAtMs !== "number" ||
    !Number.isFinite(obj.receivedAtMs)
  ) {
    return null;
  }
  if (!isReportType(obj.type) || !isReportArea(obj.area) || !isReportStuckAt(obj.stuckAt)) return null;
  if (obj.errorCode !== null && typeof obj.errorCode !== "string") return null;
  if (typeof obj.appVersion !== "string") return null;
  if (obj.model !== null && typeof obj.model !== "string") return null;
  if (typeof obj.expected !== "string" || typeof obj.happened !== "string" || typeof obj.workaround !== "string") {
    return null;
  }
  return {
    version: REPORTS_STORE_VERSION,
    seq: obj.seq,
    id: obj.id,
    receivedAt: obj.receivedAt,
    receivedAtMs: obj.receivedAtMs,
    type: obj.type,
    area: obj.area,
    stuckAt: obj.stuckAt,
    errorCode: obj.errorCode,
    appVersion: obj.appVersion,
    model: obj.model,
    expected: obj.expected,
    happened: obj.happened,
    workaround: obj.workaround,
  };
}

function increment(map: Readonly<Record<string, number>>, key: string): Record<string, number> {
  const next: Record<string, number> = { ...map };
  next[key] = (Object.hasOwn(next, key) ? next[key]! : 0) + 1;
  return next;
}

function trimDays(byDay: Record<string, number>): Record<string, number> {
  const keys = Object.keys(byDay);
  if (keys.length <= MAX_COUNT_DAYS) return byDay;
  keys.sort();
  const kept = keys.slice(keys.length - MAX_COUNT_DAYS);
  const out: Record<string, number> = {};
  for (const k of kept) out[k] = byDay[k]!;
  return out;
}

/**
 * Deletes report text records older than 90 days in bounded batches, leaving aggregate counts (`reports:counts`)
 * untouched. Because items are keyed by monotonic `seq` in chronological order, stops early on the first valid
 * unexpired item so operator list reads avoid scanning all active records.
 */
export async function pruneExpiredReportTexts(storage: DurableObjectStorage, nowMs: number): Promise<number> {
  let pruned = 0;
  let after: string | undefined;
  while (pruned < MAX_PRUNE_BATCH) {
    const batch = await storage.list({
      prefix: ITEM_PREFIX,
      limit: Math.min(128, MAX_PRUNE_BATCH - pruned),
      ...(after ? { startAfter: after } : {}),
    });
    if (batch.size === 0) break;
    const toDelete: string[] = [];
    let hitUnexpired = false;
    for (const [key, value] of batch) {
      after = key;
      const item = readStoredReport(value);
      if (item === null || isReportTextExpired(item.receivedAtMs, nowMs)) {
        toDelete.push(key);
      } else {
        hitUnexpired = true;
        break;
      }
    }
    if (toDelete.length > 0) {
      await storage.delete(toDelete);
      pruned += toDelete.length;
    }
    if (hitUnexpired || batch.size < 128) break;
  }
  await pruneExpiredDedupKeys(storage, nowMs);
  return pruned;
}

/** Removes expired per-submission deduplication keys (`reports:dedup:*`) across paginated batches (bounded). */
async function pruneExpiredDedupKeys(storage: DurableObjectStorage, nowMs: number): Promise<void> {
  const MAX_PAGES = 16;
  let startAfter: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = await storage.list<DedupRecord>({
      prefix: DEDUP_PREFIX,
      limit: 128,
      ...(startAfter ? { startAfter } : {}),
    });
    if (batch.size === 0) break;
    const expired: string[] = [];
    let lastKey: string | undefined;
    for (const [key, value] of batch) {
      lastKey = key;
      if (
        !value ||
        typeof value !== "object" ||
        typeof value.receivedAtMs !== "number" ||
        !Number.isFinite(value.receivedAtMs) ||
        nowMs >= value.receivedAtMs + DEDUP_RETENTION_MS
      ) {
        expired.push(key);
      }
    }
    if (expired.length > 0) {
      await storage.delete(expired);
    }
    if (batch.size < 128 || !lastKey) break;
    startAfter = lastKey;
  }
}

/** Drops oldest text rows beyond `MAX_STORED_REPORT_TEXTS` while keeping aggregate counts intact. */
async function enforceStoredTextCap(storage: DurableObjectStorage, latestSeq: number): Promise<void> {
  if (latestSeq <= MAX_STORED_REPORT_TEXTS) return;
  const cutoffKey = itemKey(latestSeq - MAX_STORED_REPORT_TEXTS + 1);
  for (let page = 0; page < 16; page += 1) {
    const old = await storage.list({ prefix: ITEM_PREFIX, end: cutoffKey, limit: 128 });
    if (old.size === 0) break;
    await storage.delete([...old.keys()]);
    if (old.size < 128) break;
  }
}

function noStoreJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Internal Durable Object router mounted in `AuthObject` under `/reports/*`.
 * - `POST /reports/submit`: persists one validated, re-scrubbed report and increments counts.
 * - `GET /reports/list`: prunes >90-day texts, returns newest-first page plus permanent aggregate counts.
 * - `POST /reports/prune`: runs the 90-day text retention sweep.
 */
export async function reportsAuthRoute(
  storage: DurableObjectStorage,
  request: Request,
  url: URL,
): Promise<Response> {
  if (url.pathname === "/reports/submit" && request.method === "POST") {
    let payload: { report?: unknown; nowMs?: unknown };
    try {
      payload = await request.json<{ report?: unknown; nowMs?: unknown }>();
    } catch {
      return noStoreJson({ error: "invalid_json" }, 400);
    }
    const parsed = parseReport(payload.report);
    if (!parsed.ok) return noStoreJson({ error: parsed.error }, 400);
    const nowMs =
      typeof payload.nowMs === "number" && Number.isFinite(payload.nowMs) && payload.nowMs > 0
        ? Math.floor(payload.nowMs)
        : Date.now();
    // Defense-in-depth scrub before persistence so no caller can ever store raw secrets or private Thai details.
    const clean: ManutReport = scrubValidatedReport(parsed.report);
    if (clean.version !== REPORT_FORMAT_VERSION) {
      return noStoreJson({ error: "unsupported_version" }, 400);
    }

    let id = "";
    let duplicate = false;
    let committedSeq = 0;
    try {
      const result = await storage.transaction(async (txn) => {
        const dedupKey = isValidReportId(clean.reportId) ? `${DEDUP_PREFIX}${clean.reportId}` : null;
        if (dedupKey) {
          const existing = await txn.get<DedupRecord>(dedupKey);
          if (
            existing &&
            typeof existing.id === "string" &&
            existing.id &&
            typeof existing.receivedAtMs === "number" &&
            Number.isFinite(existing.receivedAtMs) &&
            nowMs < existing.receivedAtMs + DEDUP_RETENTION_MS
          ) {
            return { limited: false as const, duplicate: true as const, id: existing.id, seq: 0 };
          }
        }
        const currentSeq = (await txn.get<number>(SEQ_KEY)) ?? 0;
        const counts = readCounts(await txn.get(COUNTS_KEY));
        const day = utcDay(nowMs);
        const dayCount = Object.hasOwn(counts.byDay, day) ? counts.byDay[day]! : 0;
        if (dayCount >= MAX_DAILY_REPORTS) {
          return { limited: true as const };
        }
        const nextSeq = currentSeq + 1;
        // Purely random id so the response never reveals how many reports the service has received.
        const nextId = createReportId();
        const record: StoredReport = {
          version: REPORTS_STORE_VERSION,
          seq: nextSeq,
          id: nextId,
          receivedAt: new Date(nowMs).toISOString(),
          receivedAtMs: nowMs,
          type: clean.type,
          area: clean.area,
          stuckAt: clean.stuckAt,
          errorCode: clean.errorCode,
          appVersion: clean.appVersion,
          model: clean.model,
          expected: clean.expected,
          happened: clean.happened,
          workaround: clean.workaround,
        };
        const nextCounts: ReportCounts = {
          version: REPORTS_STORE_VERSION,
          total: counts.total + 1,
          byType: increment(counts.byType, clean.type),
          byArea: increment(counts.byArea, clean.area),
          byStuckAt: increment(counts.byStuckAt, clean.stuckAt),
          byDay: trimDays(increment(counts.byDay, day)),
        };
        await txn.put(SEQ_KEY, nextSeq);
        await txn.put(COUNTS_KEY, nextCounts);
        await txn.put(itemKey(nextSeq), record);
        if (dedupKey) {
          await txn.put(dedupKey, { id: nextId, receivedAtMs: nowMs } satisfies DedupRecord);
        }
        return { limited: false as const, duplicate: false as const, id: nextId, seq: nextSeq };
      });
      if (result.limited) {
        return noStoreJson({ error: "daily_limit_reached" }, 429);
      }
      id = result.id;
      duplicate = result.duplicate;
      committedSeq = result.seq;
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg.includes("unsupported_")) return noStoreJson({ error: "unsupported_version" }, 409);
      return noStoreJson({ error: "storage_failed" }, 500);
    }

    // Best-effort post-commit trim: never turn an already-persisted report into a 500 error.
    if (!duplicate && committedSeq > MAX_STORED_REPORT_TEXTS) {
      try {
        await enforceStoredTextCap(storage, committedSeq);
      } catch {
        // Next submission or scheduled prune retries trimming safely.
      }
    }

    return noStoreJson({ ok: true, id }, duplicate ? 200 : 201);
  }

  if (url.pathname === "/reports/list" && request.method === "GET") {
    const nowParam = url.searchParams.get("nowMs");
    const nowMs =
      nowParam !== null && /^\d{1,15}$/.test(nowParam) ? Number(nowParam) : Date.now();
    const limitParam = url.searchParams.get("limit");
    const limit =
      limitParam !== null && /^\d{1,3}$/.test(limitParam)
        ? Math.max(1, Math.min(MAX_REPORTS_PAGE_LIMIT, Number(limitParam)))
        : DEFAULT_REPORTS_PAGE_LIMIT;
    const beforeParam = url.searchParams.get("before");
    let beforeSeq: number | null = null;
    if (beforeParam !== null) {
      if (!/^\d{1,12}$/.test(beforeParam)) return noStoreJson({ error: "invalid_query" }, 400);
      beforeSeq = Number(beforeParam);
      if (!Number.isSafeInteger(beforeSeq) || beforeSeq < 1) return noStoreJson({ error: "invalid_query" }, 400);
    }

    try {
      await pruneExpiredReportTexts(storage, nowMs);
      const counts = readCounts(await storage.get(COUNTS_KEY));
      const rows = await storage.list({
        prefix: ITEM_PREFIX,
        reverse: true,
        limit: limit + 1,
        ...(beforeSeq !== null ? { end: itemKey(beforeSeq) } : {}),
      });
      const items: StoredReport[] = [];
      for (const [, value] of rows) {
        const item = readStoredReport(value);
        if (item && !isReportTextExpired(item.receivedAtMs, nowMs)) {
          items.push(item);
        }
      }
      const hasMore = items.length > limit;
      const pageItems = hasMore ? items.slice(0, limit) : items;
      const last = pageItems.at(-1);
      const nextCursor = hasMore && last ? String(last.seq) : null;
      const page: ReportsPage = {
        version: REPORTS_STORE_VERSION,
        items: pageItems,
        counts,
        nextCursor,
      };
      return noStoreJson(page, 200);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg.includes("unsupported_")) return noStoreJson({ error: "unsupported_version" }, 409);
      return noStoreJson({ error: "storage_failed" }, 500);
    }
  }

  if (url.pathname === "/reports/prune" && request.method === "POST") {
    let nowMs = Date.now();
    try {
      const body = await request.json<{ nowMs?: unknown }>();
      if (typeof body.nowMs === "number" && Number.isFinite(body.nowMs) && body.nowMs > 0) {
        nowMs = Math.floor(body.nowMs);
      }
    } catch {
      // Empty body defaults to current time.
    }
    try {
      const pruned = await pruneExpiredReportTexts(storage, nowMs);
      return noStoreJson({ ok: true, pruned }, 200);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg.includes("unsupported_")) return noStoreJson({ error: "unsupported_version" }, 409);
      return noStoreJson({ error: "storage_failed" }, 500);
    }
  }

  return noStoreJson({ error: "method_not_allowed" }, 405);
}
