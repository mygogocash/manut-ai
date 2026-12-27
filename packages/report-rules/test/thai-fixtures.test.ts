import { describe, expect, it } from "vitest";
import {
  buildReportPayload,
  parseReportJson,
  projectForMatching,
  REPORT_MAX_BODY_BYTES,
  REPORT_MAX_TEXT_CHARS,
  scrubReportText,
  utf8ByteLength,
} from "../src/index";
import { THAI_FIXTURES } from "./thai-fixtures";

function isValidThaiCitizenIdChecksum(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += (digits.charCodeAt(i) - 48) * (13 - i);
  return (11 - (sum % 11)) % 10 === digits.charCodeAt(12) - 48;
}

describe("200 Thai fixtures with made-up private details", () => {
  it("contains at least 200 distinct Thai texts with unique ids and synthetic invalid-checksum 13-digit IDs", () => {
    expect(THAI_FIXTURES.length).toBeGreaterThanOrEqual(200);
    const ids = new Set(THAI_FIXTURES.map((f) => f.id));
    expect(ids.size).toBe(THAI_FIXTURES.length);
    const texts = new Set(THAI_FIXTURES.map((f) => f.text));
    expect(texts.size).toBe(THAI_FIXTURES.length);

    // Confirm no made-up 13-digit citizen ID in the fixtures passes the real Thai ID checksum.
    for (const fixture of THAI_FIXTURES) {
      const proj = projectForMatching(fixture.text.replaceAll("\u200B", ""));
      for (const m of proj.matchAll(/\d(?:[ -.]?\d){12}/gu)) {
        const digits = m[0].replace(/\D/gu, "");
        if (digits.length === 13 && !digits.startsWith("0")) {
          expect(isValidThaiCitizenIdChecksum(digits), `fixture #${fixture.id} has checksum-valid 13-digit ID ${digits}`).toBe(false);
        }
      }
      expect(fixture.text, `fixture #${fixture.id} uses unreserved domain`).not.toContain("example.co.th");
    }
  });

  it("removes every private detail from all 200 Thai texts, stays idempotent, and produces valid wire payloads", () => {
    for (const fixture of THAI_FIXTURES) {
      const result = scrubReportText(fixture.text, fixture.context);
      expect(Array.from(result.text).length, `fixture #${fixture.id} length`).toBeLessThanOrEqual(REPORT_MAX_TEXT_CHARS);
      expect(result.redacted, `fixture #${fixture.id} must record redaction`).toBe(true);

      for (const secret of fixture.forbidden) {
        expect(result.text, `fixture #${fixture.id} (${fixture.category}) leaked "${secret}" in "${result.text}"`).not.toContain(secret);
        expect(
          result.text.toLowerCase(),
          `fixture #${fixture.id} (${fixture.category}) leaked (case-insensitive) "${secret}" in "${result.text}"`,
        ).not.toContain(secret.toLowerCase());
      }

      if (fixture.keep) {
        for (const kept of fixture.keep) {
          expect(result.text, `fixture #${fixture.id} over-redacted "${kept}" in "${result.text}"`).toContain(kept);
        }
      }

      // Idempotency: re-scrubbing the output on the server changes nothing.
      const again = scrubReportText(result.text, fixture.context);
      expect(again.text, `fixture #${fixture.id} not idempotent`).toBe(result.text);
    }
  });

  it("builds valid <= 4 KB wire payloads from every Thai fixture", () => {
    for (const fixture of THAI_FIXTURES) {
      const built = buildReportPayload(
        {
          type: "did_wrong",
          area: "fees_profit",
          stuckAt: "chat",
          appVersion: "2.0.0",
          model: "claude-sonnet-5-5",
          expected: fixture.text,
          happened: fixture.text,
          workaround: "",
        },
        fixture.context,
      );
      expect(utf8ByteLength(built.wire), `fixture #${fixture.id} wire bytes`).toBeLessThanOrEqual(REPORT_MAX_BODY_BYTES);
      const parsed = parseReportJson(built.wire);
      expect(parsed.ok, `fixture #${fixture.id} parse failed`).toBe(true);
      for (const secret of fixture.forbidden) {
        expect(built.report.expected, `fixture #${fixture.id} expected leaked "${secret}"`).not.toContain(secret);
        expect(built.report.happened, `fixture #${fixture.id} happened leaked "${secret}"`).not.toContain(secret);
        expect(built.wire, `fixture #${fixture.id} wire leaked "${secret}"`).not.toContain(secret);
      }
    }
  });
});
