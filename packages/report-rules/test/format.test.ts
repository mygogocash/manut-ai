import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  appendSentCopy,
  buildReportPayload,
  DEFAULT_REPORT_PREFERENCE,
  emptyReportLocalState,
  isReportArea,
  isReportStuckAt,
  isReportTextExpired,
  isReportType,
  parseReport,
  parseReportJson,
  parseReportLocalState,
  recordProblemOffer,
  REPORT_AREAS,
  REPORT_FORMAT_VERSION,
  REPORT_LOCAL_STORE_VERSION,
  REPORT_MAX_BODY_BYTES,
  REPORT_MAX_ERROR_CODE_CHARS,
  REPORT_MAX_OFFERS_PER_SESSION,
  REPORT_MAX_TEXT_CHARS,
  REPORT_RETENTION_DAYS,
  REPORT_SAME_PROBLEM_COOLDOWN_MS,
  REPORT_STUCK_AT,
  REPORT_TYPES,
  reportProblemKey,
  scrubReportText,
  scrubValidatedReport,
  serializeReport,
  shouldOfferReport,
  utf8ByteLength,
  type ManutReport,
} from "../src/index";

const validReport = (over: Partial<ManutReport> = {}): ManutReport => ({
  version: REPORT_FORMAT_VERSION,
  type: "did_wrong",
  area: "fees_profit",
  stuckAt: "spreadsheet",
  errorCode: "parse_failed",
  appVersion: "0.1.2",
  model: "claude-sonnet-5-5",
  expected: "Expected fee summary by channel.",
  happened: "Fee column was summed twice.",
  workaround: "Calculated in a separate sheet.",
  ...over,
});

describe("closed lists", () => {
  it("accepts every defined id and refuses free words and prototype names", () => {
    expect(REPORT_TYPES).toEqual(["cannot_do", "did_wrong", "unclear", "explained_wrongly", "other"]);
    expect(REPORT_AREAS).toEqual([
      "returns_disputes",
      "fees_profit",
      "shipping",
      "platform_rules",
      "back_office",
      "stock_chat",
      "sales_drop",
      "tax_invoices",
      "packing_staff",
      "other",
    ]);
    expect(REPORT_STUCK_AT.length).toBeGreaterThanOrEqual(6);

    for (const v of REPORT_TYPES) expect(isReportType(v)).toBe(true);
    for (const v of REPORT_AREAS) expect(isReportArea(v)).toBe(true);
    for (const v of REPORT_STUCK_AT) expect(isReportStuckAt(v)).toBe(true);

    for (const bad of ["", "custom_type", "toString", "__proto__", "constructor", null, 123, {}]) {
      expect(isReportType(bad)).toBe(false);
      expect(isReportArea(bad)).toBe(false);
      expect(isReportStuckAt(bad)).toBe(false);
    }
  });
});

describe("versioned wire format and strict validation", () => {
  it("round-trips a canonical serialized report byte for byte", () => {
    const built = buildReportPayload({
      type: "cannot_do",
      area: "tax_invoices",
      stuckAt: "pdf",
      errorCode: "pdf_table_miss",
      appVersion: "0.1.2",
      model: "claude-sonnet-5-5",
      expected: "อ่านตารางใบกำกับภาษีได้ครบ",
      happened: "อ่านตกแถวสุดท้าย",
      workaround: "คัดลอกตารางเอง",
    });
    const parsed = parseReportJson(built.wire);
    expect(parsed).toEqual({ ok: true, report: built.report });
    if (parsed.ok) {
      expect(serializeReport(parsed.report)).toBe(built.wire);
    }
  });

  it("refuses any version newer than v1 even when extra fields are present", () => {
    expect(parseReport({ ...validReport(), version: 2, futureField: "x" })).toEqual({
      ok: false,
      error: "unsupported_version",
      field: "version",
    });
    expect(parseReport({ ...validReport(), version: 99 })).toEqual({
      ok: false,
      error: "unsupported_version",
      field: "version",
    });
    for (const bad of [0, -1, 1.5, "1", null, undefined]) {
      expect(parseReport({ ...validReport(), version: bad as never })).toEqual({
        ok: false,
        error: "invalid_version",
        field: "version",
      });
    }
  });

  it("refuses free words in every closed list", () => {
    expect(parseReport({ ...validReport(), type: "bug" as never })).toEqual({
      ok: false,
      error: "invalid_type",
      field: "type",
    });
    expect(parseReport({ ...validReport(), area: "marketing" as never })).toEqual({
      ok: false,
      error: "invalid_area",
      field: "area",
    });
    expect(parseReport({ ...validReport(), stuckAt: "fax" as never })).toEqual({
      ok: false,
      error: "invalid_stuck_at",
      field: "stuckAt",
    });
  });

  it("refuses extra/unknown fields, missing fields, and non-objects", () => {
    expect(parseReport({ ...validReport(), workspaceId: "ws-1" })).toEqual({
      ok: false,
      error: "unknown_field",
      field: "workspaceId",
    });
    expect(parseReport({ ...validReport(), ip: "198.51.100.1" })).toEqual({
      ok: false,
      error: "unknown_field",
      field: "ip",
    });
    const { workaround: _drop, ...missing } = validReport();
    expect(parseReport(missing)).toEqual({
      ok: false,
      error: "missing_field",
      field: "workaround",
    });
    for (const bad of [null, "text", 42, []]) {
      expect(parseReport(bad)).toEqual({ ok: false, error: "not_object" });
    }
  });

  it("enforces every named limit and limit + 1", () => {
    // 300 code points allowed, 301 refused.
    expect(parseReport(validReport({ expected: "ก".repeat(REPORT_MAX_TEXT_CHARS) })).ok).toBe(true);
    expect(parseReport(validReport({ expected: "ก".repeat(REPORT_MAX_TEXT_CHARS + 1) }))).toEqual({
      ok: false,
      error: "text_too_long",
      field: "expected",
    });
    expect(parseReport(validReport({ happened: "a".repeat(REPORT_MAX_TEXT_CHARS + 1) }))).toEqual({
      ok: false,
      error: "text_too_long",
      field: "happened",
    });
    expect(parseReport(validReport({ workaround: "a".repeat(REPORT_MAX_TEXT_CHARS + 1) }))).toEqual({
      ok: false,
      error: "text_too_long",
      field: "workaround",
    });

    // Error code: 64 allowed, 65 refused, secret refused.
    expect(parseReport(validReport({ errorCode: "e".repeat(REPORT_MAX_ERROR_CODE_CHARS) })).ok).toBe(true);
    expect(parseReport(validReport({ errorCode: "e".repeat(REPORT_MAX_ERROR_CODE_CHARS + 1) }))).toEqual({
      ok: false,
      error: "invalid_error_code",
      field: "errorCode",
    });
    expect(parseReport(validReport({ errorCode: "sk-ant-api03-secret1234567890" }))).toEqual({
      ok: false,
      error: "invalid_error_code",
      field: "errorCode",
    });

    // Model: valid id allowed, URL / path / secret refused.
    expect(parseReport(validReport({ model: "https://user:pass@model.example.test/v1" }))).toEqual({
      ok: false,
      error: "invalid_model",
      field: "model",
    });
    expect(parseReport(validReport({ model: "/Users/me/model.gguf" }))).toEqual({
      ok: false,
      error: "invalid_model",
      field: "model",
    });

    // Disallowed control / bidi characters refused on the wire.
    expect(parseReport(validReport({ happened: "bad\u202Etext" }))).toEqual({
      ok: false,
      error: "invalid_text",
      field: "happened",
    });

    // Raw JSON body limit: 4096 bytes accepted (with harmless whitespace), 4097 bytes refused BEFORE JSON.parse.
    const base = serializeReport(validReport());
    const padToLimit = base + " ".repeat(REPORT_MAX_BODY_BYTES - utf8ByteLength(base));
    expect(utf8ByteLength(padToLimit)).toBe(REPORT_MAX_BODY_BYTES);
    expect(parseReportJson(padToLimit).ok).toBe(true);
    expect(parseReportJson(`${padToLimit} `)).toEqual({ ok: false, error: "body_too_large" });
    expect(parseReportJson("{not json")).toEqual({ ok: false, error: "invalid_json" });
  });

  it("keeps worst-case 300-char Thai and 4-byte emoji payloads within 4096 UTF-8 bytes", () => {
    const thai = buildReportPayload({
      type: "explained_wrongly",
      area: "returns_disputes",
      stuckAt: "google_sheets",
      errorCode: "e".repeat(64),
      appVersion: "2.0.0-alpha.12345",
      model: "openrouter/qwen/qwen3-coder",
      expected: "ก".repeat(500),
      happened: "ข".repeat(500),
      workaround: "ค".repeat(500),
    });
    expect(utf8ByteLength(thai.wire)).toBeLessThanOrEqual(REPORT_MAX_BODY_BYTES);
    expect(parseReportJson(thai.wire).ok).toBe(true);

    const emoji = buildReportPayload({
      type: "explained_wrongly",
      area: "returns_disputes",
      stuckAt: "google_sheets",
      errorCode: "e".repeat(64),
      appVersion: "2.0.0-alpha.12345",
      model: "a".repeat(120),
      expected: "😀".repeat(400),
      happened: "😀".repeat(400),
      workaround: "😀".repeat(400),
    });
    expect(utf8ByteLength(emoji.wire)).toBeLessThanOrEqual(REPORT_MAX_BODY_BYTES);
    expect(parseReportJson(emoji.wire).ok).toBe(true);
  });

  it("re-scrubs validated reports idempotently", () => {
    const built = buildReportPayload({
      type: "did_wrong",
      area: "shipping",
      stuckAt: "line",
      expected: "คำนวณค่าส่งให้ถูก",
      happened: "ส่งไปเบอร์ 081-234-5678 ยอด ฿1,250.50",
      workaround: "",
    });
    expect(scrubValidatedReport(built.report)).toEqual(built.report);
  });

  it("checks the 90-day text retention boundary", () => {
    const start = Date.UTC(2026, 0, 1, 0, 0, 0);
    const ninetyDays = REPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    expect(isReportTextExpired(start, start + ninetyDays - 1)).toBe(false);
    expect(isReportTextExpired(start, start + ninetyDays)).toBe(true);
  });
});

describe("offer cadence and versioned local state", () => {
  it("defaults to ask, blocks everything on never, caps at 3 per session, and deduplicates same problem for 24h", () => {
    expect(DEFAULT_REPORT_PREFERENCE).toBe("ask");
    const now = Date.UTC(2026, 11, 27, 10, 0, 0);
    const key = reportProblemKey({
      trigger: "job_failed",
      type: "did_wrong",
      area: "fees_profit",
      stuckAt: "spreadsheet",
      errorCode: "E_PARSE",
    });

    expect(
      shouldOfferReport({ preference: "never", sessionOfferCount: 0, problemKey: key, offeredAtByProblem: {}, nowMs: now }),
    ).toEqual({ offer: false, reason: "preference_never" });

    expect(
      shouldOfferReport({
        preference: "ask",
        sessionOfferCount: REPORT_MAX_OFFERS_PER_SESSION - 1,
        problemKey: key,
        offeredAtByProblem: {},
        nowMs: now,
      }),
    ).toEqual({ offer: true });

    expect(
      shouldOfferReport({
        preference: "ask",
        sessionOfferCount: REPORT_MAX_OFFERS_PER_SESSION,
        problemKey: key,
        offeredAtByProblem: {},
        nowMs: now,
      }),
    ).toEqual({ offer: false, reason: "session_cap" });

    const recorded = recordProblemOffer({}, key, now);
    expect(
      shouldOfferReport({
        preference: "ask",
        sessionOfferCount: 1,
        problemKey: key,
        offeredAtByProblem: recorded,
        nowMs: now + REPORT_SAME_PROBLEM_COOLDOWN_MS - 1,
      }),
    ).toEqual({ offer: false, reason: "daily_cooldown" });

    expect(
      shouldOfferReport({
        preference: "ask",
        sessionOfferCount: 1,
        problemKey: key,
        offeredAtByProblem: recorded,
        nowMs: now + REPORT_SAME_PROBLEM_COOLDOWN_MS,
      }),
    ).toEqual({ offer: true });
  });

  it("reads v1 local state and refuses newer versions", () => {
    const base = emptyReportLocalState();
    const withSent = {
      ...base,
      offeredAtByProblem: recordProblemOffer(base.offeredAtByProblem, "job_failed:other:other:chat:none", 1000),
      sent: appendSentCopy(base.sent, { id: "rep-1", sentAtMs: 2000, report: validReport() }),
    };
    const parsed = parseReportLocalState(JSON.stringify(withSent));
    expect(parsed).toEqual({ ok: true, state: withSent });

    expect(parseReportLocalState(JSON.stringify({ ...withSent, version: REPORT_LOCAL_STORE_VERSION + 1 }))).toEqual({
      ok: false,
      error: "unsupported_version",
    });
    expect(
      parseReportLocalState(
        JSON.stringify({ ...withSent, sent: [{ ...withSent.sent[0], version: REPORT_LOCAL_STORE_VERSION + 1 }] }),
      ),
    ).toEqual({
      ok: false,
      error: "unsupported_version",
    });
  });
});

describe("scrubber properties and macOS 11 compatibility", () => {
  it("is idempotent over arbitrary text including Thai, digits, symbols, and known names", () => {
    const context = {
      workspaces: ["ร้านมะลิทดสอบ", "Demo Studio"],
      people: ["สมชาย ทดสอบ"],
      customers: ["นิดา ตัวอย่าง"],
    };
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), (input) => {
        const once = scrubReportText(input, context).text;
        const twice = scrubReportText(once, context).text;
        expect(twice).toBe(once);
        expect(Array.from(once).length).toBeLessThanOrEqual(REPORT_MAX_TEXT_CHARS);
      }),
      { numRuns: 150 },
    );
  });

  it("contains zero RegExp lookbehind tokens in shipped src/ files (macOS 11 WKWebView)", () => {
    const srcDir = fileURLToPath(new URL("../src", import.meta.url));
    const files = readdirSync(srcDir).filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const code = readFileSync(`${srcDir}/${file}`, "utf8");
      expect(code, `${file} contains positive lookbehind`).not.toContain("(?<=");
      expect(code, `${file} contains negative lookbehind`).not.toContain("(?<!");
    }
  });
});
