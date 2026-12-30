import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  appendSentCopy,
  buildReportPayload,
  createReportId,
  DEFAULT_REPORT_PREFERENCE,
  emptyReportLocalState,
  isKnownReportModel,
  isReportArea,
  isReportStuckAt,
  isReportTextExpired,
  isReportType,
  isValidReportId,
  KNOWN_REPORT_MODELS,
  parseReport,
  parseReportJson,
  parseReportLocalState,
  readReportPreferenceFailClosed,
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
  scrubErrorCode,
  scrubReportModel,
  scrubReportText,
  scrubValidatedReport,
  serializeReport,
  shouldOfferReport,
  truncateClean,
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

    // Error code: 64 allowed, 65 refused, secret / phone / ID / order number refused.
    expect(parseReport(validReport({ errorCode: "e".repeat(REPORT_MAX_ERROR_CODE_CHARS) })).ok).toBe(true);
    expect(parseReport(validReport({ errorCode: "e".repeat(REPORT_MAX_ERROR_CODE_CHARS + 1) }))).toEqual({
      ok: false,
      error: "invalid_error_code",
      field: "errorCode",
    });
    for (const badCode of [
      "sk-ant-" + "api03-secret1234567890",
      "0812345678",
      "E:1100701234560",
      "ORDER_NOT_FOUND:261227ABCD1234",
      "INV-6912-0044",
      "E_99999",
    ]) {
      expect(scrubErrorCode(badCode), badCode).toBeNull();
      expect(parseReport(validReport({ errorCode: badCode })), badCode).toEqual({
        ok: false,
        error: "invalid_error_code",
        field: "errorCode",
      });
    }
    expect(scrubErrorCode("provider_429")).toBe("provider_429");
    expect(scrubErrorCode("err_Niran", { people: ["Niran Wattana"] })).toBeNull();

    // buildReportPayload fails closed on free words in closed lists.
    expect(() =>
      buildReportPayload({ type: "bug" as never, area: "other", stuckAt: "chat" }),
    ).toThrow(RangeError);

    // Model: only allowlisted known model names pass; custom names, URLs, paths, and secrets are dropped/refused.
    expect(scrubReportModel("gpt-6.1-terra")).toBe("gpt-6.1-terra");
    expect(scrubReportModel("  CLAUDE-SONNET-5-6  ")).toBe("claude-sonnet-5-6");
    expect(scrubReportModel("my-shop-baan-kafe-gpt")).toBeNull();
    expect(
      buildReportPayload({
        type: "did_wrong",
        area: "other",
        stuckAt: "chat",
        model: "my-shop-baan-kafe-gpt",
        expected: "ok",
        happened: "ok",
      }).report.model,
    ).toBeNull();
    for (const badModel of [
      "my-shop-baan-kafe-gpt",
      "https://user:pass@model.example.test/v1",
      "/Users/me/model.gguf",
      "custom-private-fine-tune",
    ]) {
      expect(isKnownReportModel(badModel), badModel).toBe(false);
      expect(parseReport(validReport({ model: badModel })), badModel).toEqual({
        ok: false,
        error: "invalid_model",
        field: "model",
      });
    }

    // Every model shipped in packages/model-catalog/src/catalog.json must be in KNOWN_REPORT_MODELS.
    const catalog = JSON.parse(
      readFileSync(fileURLToPath(new URL("../../model-catalog/src/catalog.json", import.meta.url)), "utf8"),
    ) as { providers: { models?: { id: string }[] }[] };
    for (const provider of catalog.providers) {
      for (const m of provider.models ?? []) {
        expect(KNOWN_REPORT_MODELS, m.id).toContain(m.id);
      }
    }

    // Optional random reportId: valid rep_<32-hex> round-trips; sequential or free-text values are refused.
    const rid = createReportId();
    expect(isValidReportId(rid)).toBe(true);
    const withId = buildReportPayload({
      reportId: rid,
      type: "did_wrong",
      area: "other",
      stuckAt: "chat",
      expected: "a",
      happened: "b",
    });
    expect(withId.report.reportId).toBe(rid);
    expect(parseReportJson(withId.wire)).toEqual({ ok: true, report: withId.report });
    for (const badId of ["rep_1", "rep_00000001_abcd1234", "workspace-secret-id", ""]) {
      expect(parseReport({ ...validReport(), reportId: badId }), badId).toEqual({
        ok: false,
        error: "invalid_report_id",
        field: "reportId",
      });
    }

    // Every boundary range in packages/mask-secrets/src/secrets.json's "hidden" table must be both stripped by
    // scrubReportText and rejected by parseReport (`invalid_text`).
    const secretsConfig = JSON.parse(
      readFileSync(fileURLToPath(new URL("../../mask-secrets/src/secrets.json", import.meta.url)), "utf8"),
    ) as { hidden: [string, string][] };
    for (const [loHex, hiHex] of secretsConfig.hidden) {
      for (const hex of loHex === hiHex ? [loHex] : [loHex, hiHex]) {
        const cp = Number.parseInt(hex, 16);
        const ch = String.fromCodePoint(cp);
        expect(scrubReportText(`a${ch}b`).text, `U+${hex}`).toBe("ab");
        expect(parseReport(validReport({ happened: `a${ch}b` })), `U+${hex}`).toEqual({
          ok: false,
          error: "invalid_text",
          field: "happened",
        });
      }
    }
    // Lone surrogates and CR are also refused on the wire.
    for (const badText of ["bad\rtext", "bad\uD800text", "bad\uDC00text"]) {
      expect(parseReport(validReport({ happened: badText })), JSON.stringify(badText)).toEqual({
        ok: false,
        error: "invalid_text",
        field: "happened",
      });
    }

    // Fullwidth ASCII bypasses (email, API tokens incl. AQ. keys, JWT, credential URLs, paths, query strings, long runs).
    const toFullwidth = (s: string) =>
      Array.from(s, (ch) => {
        const c = ch.charCodeAt(0);
        return c >= 0x21 && c <= 0x7e ? String.fromCharCode(c + 0xfee0) : ch;
      }).join("");
    const fwEmail = "somchai\uFF20example.com";
    expect(scrubReportText(fwEmail).text).toBe("[redacted]");
    expect(scrubReportText(toFullwidth("somchai@example.com")).text).toBe("[redacted]");
    const fakeSk = "sk" + "-proj-" + "AbCdEfGhIjKlMnOpQrStUvWx";
    expect(scrubReportText(toFullwidth(fakeSk)).text).toBe("[redacted]");
    const fakeAq = "A" + "Q." + "AbCdEfGhIjKlMnOp.QrSt1234";
    expect(scrubReportText(fakeAq).text).toBe("[redacted]");
    expect(scrubReportText(toFullwidth(fakeAq)).text).toBe("[redacted]");
    const fakeJwt = "eyJ" + "hbGciOiJIUzI1NiJ9." + "eyJzdWIiOiIxMjM0NSJ9." + "signaturepart123456";
    expect(scrubReportText(toFullwidth(fakeJwt)).text).toBe("[redacted]");
    expect(scrubReportText(toFullwidth("https://alice:topsecret@api.example.com/v1")).text).toBe("[redacted]");
    expect(scrubReportText(toFullwidth("/Users/owner/secret.txt")).text).toBe("[redacted]");
    expect(scrubReportText("https://example.com/hook\uFF1Ftoken=secret123").text).toBe("https://example.com/hook?[redacted]");
    expect(scrubReportText(toFullwidth("a9K2mP7qR4xT8vW1zB5nL3cD6fG0hJ2y")).text).toBe("[redacted]");

    // Thai/PII delimiter, LINE, passport/CVV/OTP, province+postal, non-http URL query, and honorific coverage.
    for (const [sample, leak] of [
      ["โทร 081/234-5678", "234"],
      ["โทร 081_234_5678", "234"],
      ["โทร 081,234,5678", "234"],
      ["เลขบัตร 1_1004_00123_45_6", "1004"],
      ["เลขบัตร 1/1004/00123/45/6", "1004"],
      ["ทักไลน์ somchai ได้เลย", "somchai"],
      ["ไลน์คือ somchai", "somchai"],
      ["line is somchai", "somchai"],
      ["passport AA1234567", "AA1234567"],
      ["พาสปอร์ต AB987654", "AB987654"],
      ["cvv 419", "419"],
      ["cvc 882", "882"],
      ["pass: MyShopSecret99", "MyShopSecret99"],
      ["OTP: A9K2M1", "A9K2M1"],
      ["รหัสยืนยัน AB1234", "AB1234"],
      ["ส่งไป เชียงใหม่ 50000", "50000"],
      ["ws://relay.example.com/live?token=secret1", "secret1"],
      ["wss://relay.example.com/live#secret2", "secret2"],
      ["ftp://files.example.com/a?key=secret3", "secret3"],
      ["example.com/api?api_key=secret4", "secret4"],
    ] as const) {
      expect(scrubReportText(sample).text, sample).not.toContain(leak);
    }
    // Honorific stripping expands bare names for known people/customers.
    expect(scrubReportText("หมวยและตี๋ถามเรื่องบิล", { customers: ["เจ๊หมวย", "เฮียตี๋", "ดร.วิชัย", "ด.ช.นนท์"] }).text).toBe(
      "[redacted]และ[redacted]ถามเรื่องบิล",
    );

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
      model: "anthropic/claude-sonnet-5.6",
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
      model: "anthropic/claude-sonnet-5.6",
      expected: "😀".repeat(400),
      happened: "😀".repeat(400),
      workaround: "😀".repeat(400),
    });
    expect(utf8ByteLength(emoji.wire)).toBeLessThanOrEqual(REPORT_MAX_BODY_BYTES);
    expect(parseReportJson(emoji.wire).ok).toBe(true);

    // Worst-case 300 4-byte emoji + max-length errorCode/appVersion/model still fits under 4 KB with zero torn tags.
    const maxSized = buildReportPayload({
      reportId: createReportId(),
      type: "explained_wrongly",
      area: "returns_disputes",
      stuckAt: "google_sheets",
      errorCode: "e".repeat(64),
      appVersion: "2.0.0-alpha.12345678901234567890",
      model: "anthropic/claude-sonnet-5.6",
      expected: "😀".repeat(300),
      happened: "😀".repeat(300),
      workaround: `${"😀".repeat(288)} 081-234-5678`,
    });
    expect(utf8ByteLength(maxSized.wire)).toBeLessThanOrEqual(REPORT_MAX_BODY_BYTES);
    expect(maxSized.wire).not.toContain("081");
    expect(maxSized.wire).not.toMatch(/\[reda(?!cted\])/);
    expect(parseReportJson(maxSized.wire).ok).toBe(true);

    // Cutting right through a `[redacted]` tag drops the partial tag cleanly.
    const torn = truncateClean("hello [redacted]", 11);
    expect(torn).toEqual({ text: "hello", truncated: true });
    expect(torn.text).not.toMatch(/\[reda(?!cted\])/);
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
    expect(
      shouldOfferReport({
        preference: "ask",
        sessionOfferCount: Number.NaN,
        problemKey: key,
        offeredAtByProblem: {},
        nowMs: now,
      }),
    ).toEqual({ offer: false, reason: "session_cap" });
  });

  it("reads v1 local state, refuses newer versions with fail-closed never, and keeps preference when one copy is corrupt", () => {
    const base = emptyReportLocalState();
    const withSent = {
      ...base,
      offeredAtByProblem: recordProblemOffer(base.offeredAtByProblem, "job_failed:other:other:chat:none", 1000),
      sent: appendSentCopy(base.sent, { id: "rep-1", sentAtMs: 2000, report: validReport() }),
    };
    const parsed = parseReportLocalState(JSON.stringify(withSent));
    expect(parsed).toEqual({ ok: true, state: withSent, droppedCopies: 0 });

    expect(parseReportLocalState(JSON.stringify({ ...withSent, version: REPORT_LOCAL_STORE_VERSION + 1 }))).toEqual({
      ok: false,
      error: "unsupported_version",
      fallbackPreference: "never",
    });

    // A corrupt sent copy is dropped without resetting the person's "never" preference back to "ask".
    const neverWithCorruptCopy = JSON.stringify({
      version: REPORT_LOCAL_STORE_VERSION,
      preference: "never",
      offeredAtByProblem: {},
      sent: [
        { version: 1, id: "bad", sentAtMs: 1, report: { bogus: 1 } },
        withSent.sent[0],
      ],
    });
    const salvaged = parseReportLocalState(neverWithCorruptCopy);
    expect(salvaged.ok).toBe(true);
    if (salvaged.ok) {
      expect(salvaged.state.preference).toBe("never");
      expect(salvaged.state.sent).toHaveLength(1);
      expect(salvaged.droppedCopies).toBe(1);
    }

    // A sent copy or embedded report carrying a newer version MUST be refused fail-closed rather than silently dropped.
    const newerCopy = JSON.stringify({
      version: REPORT_LOCAL_STORE_VERSION,
      preference: "ask",
      offeredAtByProblem: {},
      sent: [{ version: REPORT_LOCAL_STORE_VERSION + 1, id: "newer", sentAtMs: 2, report: validReport() }],
    });
    expect(parseReportLocalState(newerCopy)).toEqual({
      ok: false,
      error: "unsupported_version",
      fallbackPreference: "never",
    });
    const newerEmbeddedReport = JSON.stringify({
      version: REPORT_LOCAL_STORE_VERSION,
      preference: "ask",
      offeredAtByProblem: {},
      sent: [{ version: 1, id: "newer-rep", sentAtMs: 2, report: { ...validReport(), version: REPORT_FORMAT_VERSION + 1 } }],
    });
    expect(parseReportLocalState(newerEmbeddedReport)).toEqual({
      ok: false,
      error: "unsupported_version",
      fallbackPreference: "never",
    });

    // Fail-closed preference reader: null (fresh computer) -> "ask", corrupt or newer -> "never".
    expect(readReportPreferenceFailClosed(null)).toBe("ask");
    expect(readReportPreferenceFailClosed(neverWithCorruptCopy)).toBe("never");
    expect(readReportPreferenceFailClosed(newerCopy)).toBe("never");
    expect(readReportPreferenceFailClosed("{not json")).toBe("never");
    expect(readReportPreferenceFailClosed(JSON.stringify({ version: 2, preference: "ask", offeredAtByProblem: {}, sent: [] }))).toBe("never");
  });
});

describe("scrubber regressions (customers, Unicode spaces, long digits, quotes, LINE, money)", () => {
  it("redacts the 1,000th customer and flags namesTruncated past MAX_KNOWN_VALUES", () => {
    const customers = Array.from({ length: 1000 }, (_, i) => `คุณลูกค้าก${i}ทดสอบ นามสกุล${i}`);
    const res = scrubReportText("ลูกค้า ลูกค้าก999ทดสอบ นามสกุล999 โทรมา", {
      workspaces: ["ร้านทดสอบ"],
      people: ["คุณกิตติ แสงทอง"],
      customers,
    });
    expect(res.namesTruncated).toBe(false);
    expect(res.text).not.toContain("ลูกค้าก999ทดสอบ");
    expect(res.text).not.toContain("นามสกุล999");

    const huge = Array.from({ length: 10_050 }, (_, i) => `UniqueName_${i}_XYZ`);
    const capped = scrubReportText("hello", { extra: huge });
    expect(capped.namesTruncated).toBe(true);
  });

  it("redacts NBSP, narrow NBSP, variation selectors, CGJ, slash phones, 20+ digit runs, and truncated phone edges", () => {
    for (const [text, forbidden] of [
      ["ลูกค้า 081\u00A0234\u00A05678", "234"],
      ["081\u202F234\u202F5678", "5678"],
      ["081/234/5678", "5678"],
      ["081\u034F234\u034F5678", "5678"],
      ["081\uFE0F234\uFE0F5678", "5678"],
      ["ได้ 1,250\u00A0บาท", "1,250"],
      ["฿1\u00A0250", "250"],
      ["ส่ง 11007012345600812345678 มา", "11007"],
      ["cust1100701234560 ในไฟล์", "1100701234560"],
      ["ได้ 84,500 และส่งของ 1,250.-", "84,500"],
      ["ส่งของ 1,250.-", "1,250"],
      [`${"ก".repeat(287)} 081-234-56789012`, "081-234"],
    ] as const) {
      const out = scrubReportText(text).text;
      expect(out, text).not.toContain(forbidden);
      expect(scrubReportText(out).text, `idempotent: ${text}`).toBe(out);
    }
  });

  it("redacts unclosed quotes, quoted spaces, is-connectors, bare Thai password label, and natural LINE mentions", () => {
    for (const [text, forbidden] of [
      ["password: 'hunter2", "hunter2"],
      ["customer_id='cust_99", "cust_99"],
      ['"shopId": "shop napa 991"', "shop napa 991"],
      ["my pin is 1234 and otp is 998877", "1234"],
      ["my pin is 1234 and otp is 998877", "998877"],
      ["รหัส: abc123", "abc123"],
      ["ทักไลน์ somchai99", "somchai99"],
      ["แอดไลน์มาที่ somchai99", "somchai99"],
      ["add my line somchai99", "somchai99"],
    ] as const) {
      const out = scrubReportText(text).text;
      expect(out, text).not.toContain(forbidden);
      expect(scrubReportText(out).text, `idempotent: ${text}`).toBe(out);
    }
  });

  it("handles Thai double SARA E, full-width names, non-money Thai units, [redacted]/ชิ้น, and lone surrogates", () => {
    const ctx = { people: ["คุณกิตติพงษ์ แสงทอง", "Niran Wattana"] };
    expect(scrubReportText("ติดต่อ เเสงทอง และ Ｎｉｒａｎ", ctx).text).not.toMatch(/แสงทอง|เเสงทอง|Niran|Ｎｉｒａｎ/i);
    expect(scrubReportText("ยอด 3 ชิ้น และ 10,000 แถว").text).toBe("ยอด 3 ชิ้น และ 10,000 แถว");
    expect(scrubReportText("ราคา ฿500/ชิ้น ลูกค้าบอกว่าแพง").text).toBe("ราคา [redacted]/ชิ้น ลูกค้าบอกว่าแพง");
    expect(scrubReportText("วันที่ 2026-12-27 10:30 เกิดข้อผิดพลาด").text).toBe("วันที่ 2026-12-27 10:30 เกิดข้อผิดพลาด");
    const cleanSurrogate = scrubReportText("ข้อความ\uD800ทดสอบ").text;
    expect(cleanSurrogate).toBe("ข้อความทดสอบ");
    expect(parseReport(validReport({ happened: cleanSurrogate })).ok).toBe(true);
  });
});

describe("scrubber properties and macOS 11 compatibility", () => {
  it("is idempotent over Thai, digit, separator, quote, and name combinations", () => {
    const context = {
      workspaces: ["ร้านมะลิทดสอบ", "Demo Studio"],
      people: ["สมชาย ทดสอบ"],
      customers: ["นิดา ตัวอย่าง"],
    };
    const atom = fc.oneof(
      fc.constantFrom(
        "ก", "ข", " ", "\u00A0", "\n", "-", "/", ".", ":", "'", '"', "฿", "บาท", ".-",
        "081-234-5678", "081-234-56789012", "1,250", "500/ชิ้น", "ยอด ", "ชิ้น", "สมชาย", "นิดา",
        "รหัส: abc123", "ทักไลน์ demo99", "2026-12-27 10:30", "\u200B", "\uD800",
      ),
      fc.string({ maxLength: 20 }),
    );
    fc.assert(
      fc.property(fc.array(atom, { maxLength: 30 }).map((parts) => parts.join("")), (input) => {
        const once = scrubReportText(input, context).text;
        const twice = scrubReportText(once, context).text;
        expect(twice).toBe(once);
        expect(Array.from(once).length).toBeLessThanOrEqual(REPORT_MAX_TEXT_CHARS);
      }),
      { numRuns: 200 },
    );
  });

  it("scrubs Thai street and postal addresses while keeping normal Thai problem descriptions intact", () => {
    const bkk = scrubReportText(
      "ส่งพัสดุไปบ้านเลขที่ 88/9 ซอยสุขุมวิท 21 แขวงคลองเตยเหนือ เขตวัฒนา กรุงเทพฯ 10110 แล้วใบปะหน้าตกขอบ",
    );
    expect(bkk.redacted).toBe(true);
    expect(bkk.text).not.toContain("88/9");
    expect(bkk.text).not.toContain("สุขุมวิท");
    expect(bkk.text).not.toContain("คลองเตยเหนือ");
    expect(bkk.text).not.toContain("วัฒนา");
    expect(bkk.text).not.toContain("10110");
    expect(bkk.text).toContain("ใบปะหน้าตกขอบ");

    const provincial = scrubReportText(
      "พิมพ์ที่อยู่ 123/4 หมู่ 5 ถ.นิมมานเหมินท์ ต.สุเทพ อ.เมือง จ.เชียงใหม่ 50200 ไม่ครบ",
    );
    expect(provincial.redacted).toBe(true);
    expect(provincial.text).not.toContain("123/4");
    expect(provincial.text).not.toContain("นิมมานเหมินท์");
    expect(provincial.text).not.toContain("สุเทพ");
    expect(provincial.text).not.toContain("เชียงใหม่");
    expect(provincial.text).not.toContain("50200");

    // Non-address Thai problem descriptions must survive unredacted.
    const clean = scrubReportText("สรุปยอดขายแยกช่องทางในตารางไม่ตรงกับที่คาดไว้");
    expect(clean.redacted).toBe(false);
    expect(clean.text).toBe("สรุปยอดขายแยกช่องทางในตารางไม่ตรงกับที่คาดไว้");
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
