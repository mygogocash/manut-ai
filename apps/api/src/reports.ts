/// Public problem-report intake (`POST /v1/reports`) and operator read-only list (`GET /v1/admin/reports`,
/// `POST /v1/admin/reports/prune`; item 402).
///
/// Security and privacy guarantees:
/// - `POST /v1/reports` sits behind its own switch (`reports`, default off in every environment) and its own
///   per-source rate limiter (`REPORT_LIMITER`, enforced by `ingressRateGate` before reading the body or waking AUTH).
/// - When `reports` is off, `POST /v1/reports` returns null so the Worker answers `404 not_found` without reading
///   or storing anything.
/// - Takes no sign-in, enforces the exact v1 format and 4 KB UTF-8 body cap (`@manut/report-rules`), keeps no IP
///   address, workspace id, or device id, and re-scrubs as defense-in-depth before storing.
/// - Reported text is inert data: nothing here hands a report to a model, a coding agent, or an issue tracker.
import { parseReportJson, REPORT_MAX_BODY_BYTES, scrubValidatedReport } from "@manut/report-rules";
import { readBodyBytes } from "./body";
import { testWorker } from "./test-origin";

export const REPORTS_PATH = "/v1/reports";
export const ADMIN_REPORTS_PATH = "/v1/admin/reports";
export const ADMIN_REPORTS_PRUNE_PATH = "/v1/admin/reports/prune";

export interface ReportsEnv {
  AUTH: DurableObjectNamespace;
  PUBLIC_API_ORIGIN?: string;
  TEST_JWKS_JSON?: string;
  TEST_EMAIL_OUTBOX?: string;
}

type ReportsFlags = () => Promise<{ reports: boolean }>;

const decoder = new TextDecoder();

function noStoreJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/** Separate `AuthObject` instance dedicated to reports so unauthenticated intake never contends with sign-in/session traffic. */
function reportsStub(env: ReportsEnv): DurableObjectStub {
  return env.AUTH.get(env.AUTH.idFromName("reports"));
}

/**
 * Runs the 90-day report text retention sweep against the reports Durable Object (used by cron and admin prune).
 * Swallows storage or transport errors (as `pruneOwnerLine` does) so a reports outage can never stop the owners'
 * morning LINE briefs during the shared `scheduled()` cron run.
 */
export async function pruneExpiredReports(env: ReportsEnv, nowMs: number): Promise<number> {
  try {
    const response = await reportsStub(env).fetch(
      new Request("https://auth/reports/prune", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nowMs }),
      }),
    );
    if (!response.ok) return 0;
    const data = await response.json<{ pruned?: unknown }>();
    return typeof data.pruned === "number" ? data.pruned : 0;
  } catch {
    return 0;
  }
}

/**
 * Handles `POST /v1/reports` (unauthenticated, behind `REPORT_LIMITER` and the `reports` switch) and
 * `GET /v1/admin/reports` / `POST /v1/admin/reports/prune` (behind `adminGate`).
 */
export async function reportsRoute(
  request: Request,
  url: URL,
  env: ReportsEnv,
  flags: ReportsFlags,
): Promise<Response | null> {
  if (url.pathname === REPORTS_PATH) {
    if (request.method !== "POST") return null;
    if (!(await flags()).reports) return null;

    const rawBytes = await readBodyBytes(request, REPORT_MAX_BODY_BYTES);
    if (!rawBytes.ok) return noStoreJson({ error: rawBytes.error }, rawBytes.status);
    const rawText = decoder.decode(rawBytes.value);
    const parsed = parseReportJson(rawText);
    if (!parsed.ok) {
      const status = parsed.error === "body_too_large" ? 413 : 400;
      return noStoreJson({ error: parsed.error }, status);
    }

    // Re-scrub as defense-in-depth and forward ONLY the validated report object (never IP, headers, or tenant ids).
    const clean = scrubValidatedReport(parsed.report);
    const stored = await reportsStub(env).fetch(
      new Request("https://auth/reports/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ report: clean, nowMs: Date.now() }),
      }),
    );
    const body = await stored.json();
    return noStoreJson(body, stored.status);
  }

  if (url.pathname === ADMIN_REPORTS_PATH && request.method === "GET") {
    const query = new URLSearchParams();
    const before = url.searchParams.get("before");
    if (before !== null) {
      if (!/^\d{1,12}$/.test(before)) return noStoreJson({ error: "invalid_query" }, 400);
      query.set("before", before);
    }
    const limit = url.searchParams.get("limit");
    if (limit !== null) {
      if (!/^\d{1,3}$/.test(limit)) return noStoreJson({ error: "invalid_query" }, 400);
      query.set("limit", limit);
    }
    // Optional clock override only on the local test Worker so 90-day expiry can be verified deterministically.
    const nowOverride = url.searchParams.get("nowMs");
    if (nowOverride !== null && testWorker(env) && /^\d{1,15}$/.test(nowOverride)) {
      query.set("nowMs", nowOverride);
    }
    const qs = query.toString();
    const response = await reportsStub(env).fetch(
      new Request(`https://auth/reports/list${qs ? `?${qs}` : ""}`, { method: "GET" }),
    );
    return noStoreJson(await response.json(), response.status);
  }

  if (url.pathname === ADMIN_REPORTS_PRUNE_PATH && request.method === "POST") {
    let nowMs = Date.now();
    if (testWorker(env) && request.body !== null) {
      const rawBytes = await readBodyBytes(request, 1024);
      if (!rawBytes.ok) return noStoreJson({ error: rawBytes.error }, rawBytes.status);
      if (rawBytes.value.byteLength > 0) {
        try {
          const parsed = JSON.parse(decoder.decode(rawBytes.value)) as { nowMs?: unknown };
          if (typeof parsed.nowMs === "number" && Number.isFinite(parsed.nowMs) && parsed.nowMs > 0) {
            nowMs = Math.floor(parsed.nowMs);
          }
        } catch {
          return noStoreJson({ error: "invalid_json" }, 400);
        }
      }
    }
    const response = await reportsStub(env).fetch(
      new Request("https://auth/reports/prune", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nowMs }),
      }),
    );
    return noStoreJson(await response.json(), response.status);
  }

  return null;
}
