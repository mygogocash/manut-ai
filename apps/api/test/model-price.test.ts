import { describe, expect, it } from "vitest";
import {
  attachmentInputTokens,
  type AttachmentMeasure,
  IMAGE_TOKEN_CEILING,
  MAX_IMAGE_EDGE_PX,
  MAX_PDF_PAGES,
  PDF_PAGE_TOKENS,
  bangkokMonth,
  ceilSatang,
  costMillisatang,
  DEFAULT_CAP_SATANG,
  DEFAULT_SATANG_PER_USD,
  effectiveCap,
  estimateInputTokens,
  floorSatang,
  gatewaySettings,
  isMonth,
  MAX_CAP_SATANG,
  MODEL_PRICES,
  priceOf,
  worstCaseMillisatang,
} from "../src/model-price";
import { standInProvider, type ChatRequest } from "../src/model-provider";

// Every amount below is worked out by hand from the published per-million-token
// prices, so a change to the arithmetic shows up as a changed number rather than
// as a test that recomputes the same formula.

const haiku = MODEL_PRICES["claude-haiku-5-5"]!;
const sonnet = MODEL_PRICES["claude-sonnet-5-5"]!;
const opus = MODEL_PRICES["claude-opus-5-5"]!;

describe("the price table", () => {
  it("prices the current models per million tokens, in millionths of a dollar", () => {
    expect(haiku).toEqual({
      inputMicrosUsd: 100_000,
      outputMicrosUsd: 500_000,
      longPrompt: { overInputTokens: 100_000, inputMicrosUsd: 500_000, outputMicrosUsd: 2_500_000 },
    });
    expect(sonnet).toEqual({ inputMicrosUsd: 2_000_000, outputMicrosUsd: 10_000_000 });
    expect(opus).toEqual({ inputMicrosUsd: 4_000_000, outputMicrosUsd: 20_000_000 });
  });

  it("knows only the models it lists", () => {
    expect(priceOf("claude-sonnet-5-5")).toBe(sonnet);
    for (const model of ["gpt-5", "claude-sonnet-5-5-20260401", "constructor", "toString", "__proto__", ""]) {
      expect(priceOf(model)).toBeNull();
    }
  });
});

describe("integer price arithmetic", () => {
  it("converts tokens to millisatang exactly", () => {
    // 1,000 input and 500 output tokens on Sonnet 5.5 cost $0.007: ฿0.245 at ฿35 a dollar.
    expect(costMillisatang(sonnet, { inputTokens: 1_000, outputTokens: 500 }, 3_500)).toBe(24_500);
    // 100,000 input tokens on Haiku 5.5 cost $0.01: ฿0.35.
    expect(costMillisatang(haiku, { inputTokens: 100_000, outputTokens: 0 }, 3_500)).toBe(35_000);
    expect(costMillisatang(opus, { inputTokens: 0, outputTokens: 0 }, 3_500)).toBe(0);
  });

  it("rounds any fraction of a millisatang up, in Manut AI's favour", () => {
    // One Haiku input token costs 0.35 millisatang, and three cost 1.05.
    expect(costMillisatang(haiku, { inputTokens: 1, outputTokens: 0 }, 3_500)).toBe(1);
    expect(costMillisatang(haiku, { inputTokens: 3, outputTokens: 0 }, 3_500)).toBe(2);
    // One Sonnet input token at ฿33.01 a dollar costs 6.602 millisatang.
    expect(costMillisatang(sonnet, { inputTokens: 1, outputTokens: 0 }, 3_301)).toBe(7);
  });

  it("stays exact where the intermediate product passes Number.MAX_SAFE_INTEGER", () => {
    // 1,000,001 input and 16,000 output tokens on Opus 5.5 cost $4.320004, which is
    // ฿151.20014 at ฿35. On the way, tokens × micros × satang reaches about 1.5e16.
    expect(costMillisatang(opus, { inputTokens: 1_000_001, outputTokens: 16_000 }, 3_500)).toBe(15_120_014);
  });

  it("charges the whole call at Haiku's long-prompt price once the prompt passes 100,000 tokens", () => {
    // 100,000 × $0.10 + 1,000 × $0.50 per million tokens: $0.0105, ฿0.3675.
    expect(costMillisatang(haiku, { inputTokens: 100_000, outputTokens: 1_000 }, 3_500)).toBe(36_750);
    // 100,001 × $0.50 + 1,000 × $2.50 per million tokens: $0.0525005, ฿1.8375175.
    expect(costMillisatang(haiku, { inputTokens: 100_001, outputTokens: 1_000 }, 3_500)).toBe(183_752);
  });

  it("refuses counts and rates that are not whole, non-negative and safe", () => {
    for (const tokens of [
      { inputTokens: -1, outputTokens: 0 },
      { inputTokens: 1.5, outputTokens: 0 },
      { inputTokens: 0, outputTokens: Number.NaN },
      { inputTokens: Number.MAX_SAFE_INTEGER + 1, outputTokens: 0 },
    ]) {
      expect(() => costMillisatang(sonnet, tokens, 3_500)).toThrow(RangeError);
    }
    expect(() => costMillisatang(sonnet, { inputTokens: 1, outputTokens: 1 }, 35.5)).toThrow(RangeError);
    expect(() => costMillisatang(sonnet, { inputTokens: 1, outputTokens: 1 }, 0)).toThrow(RangeError);
  });

  it("shows whole satang rounded up, and what is left rounded down", () => {
    expect([0, 1, 999, 1_000, 1_001, 24_500].map(ceilSatang)).toEqual([0, 1, 1, 1, 2, 25]);
    expect([0, 1, 999, 1_000, 1_001, 24_500].map(floorSatang)).toEqual([0, 0, 0, 1, 1, 24]);
  });
});

describe("the worst case reserved before a call", () => {
  const request: ChatRequest = {
    model: "claude-sonnet-5-5",
    system: "You are Nam, the shop's sales chat.",
    messages: [
      { role: "user", content: "มีไซซ์ M ไหมคะ" },
      { role: "assistant", content: "มีค่ะ" },
      { role: "user", content: "ราคาเท่าไหร่" },
    ],
    maxOutputTokens: 400,
  };

  it("counts every UTF-8 byte as a token, plus room for the request's own framing", () => {
    const bytes = new TextEncoder().encode(`${request.system}มีไซซ์ M ไหมคะมีค่ะราคาเท่าไหร่`).byteLength;
    // 512 tokens for the request and 16 for each message, whatever the provider adds around them.
    expect(estimateInputTokens(request)).toBe(bytes + 512 + 3 * 16);
  });

  it("is the input estimate plus the whole output allowance, at the model's price", () => {
    expect(worstCaseMillisatang(sonnet, request, 3_500)).toBe(
      costMillisatang(sonnet, { inputTokens: estimateInputTokens(request), outputTokens: 400 }, 3_500),
    );
  });

  it("is never below what the stand-in provider then reports", async () => {
    const result = await standInProvider().complete(request);
    expect(costMillisatang(sonnet, result.usage, 3_500)).toBeLessThanOrEqual(worstCaseMillisatang(sonnet, request, 3_500));
  });
});

describe("the worst case of a picture or a PDF (item 238j)", () => {
  it("holds a picture at width × height ÷ 750 tokens, rounded up, plus its block", () => {
    expect(attachmentInputTokens({ kind: "image", widthPx: 1_000, heightPx: 750 })).toBe(1_000 + 16);
    // 1,001 pixels is 1.33 tokens, held as 2.
    expect(attachmentInputTokens({ kind: "image", widthPx: 1_001, heightPx: 1 })).toBe(2 + 16);
  });

  it("holds a picture larger than the provider reads at the ceiling, not at its full size", () => {
    // 2,500 × 1,500 is exactly 5,000 tokens; one pixel column more would be 5,002.
    expect(attachmentInputTokens({ kind: "image", widthPx: 2_500, heightPx: 1_500 })).toBe(5_000 + 16);
    expect(attachmentInputTokens({ kind: "image", widthPx: 2_501, heightPx: 1_500 })).toBe(5_000 + 16);
    // A phone's 12-megapixel photo would be 16,258 tokens by its pixels.
    expect(attachmentInputTokens({ kind: "image", widthPx: 4_032, heightPx: 3_024 })).toBe(IMAGE_TOKEN_CEILING + 16);
    expect(attachmentInputTokens({ kind: "image", widthPx: MAX_IMAGE_EDGE_PX, heightPx: MAX_IMAGE_EDGE_PX })).toBe(5_016);
  });

  it("holds each page of a PDF as its text and its picture", () => {
    expect(PDF_PAGE_TOKENS).toBe(4_000 + 5_000);
    expect(attachmentInputTokens({ kind: "pdf", pages: 1 })).toBe(9_000 + 16);
    expect(attachmentInputTokens({ kind: "pdf", pages: MAX_PDF_PAGES })).toBe(90_000 + 16);
  });

  it("refuses a measure outside the gateway's limits instead of pricing it", () => {
    for (const [widthPx, heightPx] of [[0, 10], [10, 0], [8_001, 10], [10, 8_001], [1.5, 10], [Number.NaN, 10], [-1, 10]]) {
      expect(() => attachmentInputTokens({ kind: "image", widthPx: widthPx!, heightPx: heightPx! })).toThrow("invalid_image_size");
    }
    for (const pages of [0, 11, 2.5, Number.NaN, -1]) {
      expect(() => attachmentInputTokens({ kind: "pdf", pages })).toThrow("invalid_pdf_pages");
    }
    // A kind the gateway does not carry, an SVG among them, has no price.
    expect(() => attachmentInputTokens({ kind: "svg" } as unknown as AttachmentMeasure)).toThrow("invalid_attachment");
  });

  const empty: ChatRequest = { model: "claude-opus-5-5", messages: [{ role: "user", content: "" }], maxOutputTokens: 1_024 };

  it("adds every file to the call's input before pricing it once", () => {
    // 528 tokens of framing and 90,016 of a ten-page PDF, and 1,024 out, on Opus at ฿35 a dollar:
    // 90,544 × $4 + 1,024 × $20 per million = $0.382656, which is 1,339,296 millisatang.
    expect(worstCaseMillisatang(opus, empty, 3_500, [{ kind: "pdf", pages: 10 }])).toBe(1_339_296);
    expect(worstCaseMillisatang(opus, empty, 3_500, [])).toBe(worstCaseMillisatang(opus, empty, 3_500));
  });

  it("carries a call past Haiku's long-prompt price when the files do", () => {
    // 528 + 2 × 90,016 = 180,560 tokens in, over 100,000, so the whole call is at $0.50 and $2.50:
    // 180,560 × $0.50 + 1,024 × $2.50 per million = $0.09284, which is 324,940 millisatang.
    const pdf: AttachmentMeasure = { kind: "pdf", pages: 10 };
    expect(worstCaseMillisatang(haiku, { ...empty, model: "claude-haiku-5-5" }, 3_500, [pdf, pdf])).toBe(324_940);
  });
});

describe("months in Bangkok", () => {
  it("turns at midnight in Bangkok, seven hours ahead of UTC", () => {
    expect(bangkokMonth(Date.UTC(2026, 10, 30, 16, 59, 59, 999))).toBe("2026-11");
    expect(bangkokMonth(Date.UTC(2026, 10, 30, 17, 0, 0, 0))).toBe("2026-12");
    // Already 1 November in Bangkok while it is still 31 October in UTC.
    expect(bangkokMonth(Date.UTC(2026, 9, 31, 17, 0, 0, 0))).toBe("2026-11");
  });

  it("turns the year with the month", () => {
    expect(bangkokMonth(Date.UTC(2026, 11, 31, 16, 59, 59, 999))).toBe("2026-12");
    expect(bangkokMonth(Date.UTC(2026, 11, 31, 17, 0, 0, 0))).toBe("2027-01");
  });

  it("reads only a real year and month", () => {
    expect(["2026-11", "2027-01", "1999-12"].every(isMonth)).toBe(true);
    expect(["2026-13", "2026-00", "2026-1", "26-11", "2026-11-01", "", " 2026-11"].some(isMonth)).toBe(false);
  });
});

describe("the owner's settings", () => {
  it("falls back to the documented defaults when unset", () => {
    expect(DEFAULT_SATANG_PER_USD).toBe(3_500);
    expect(DEFAULT_CAP_SATANG).toBe(20_000);
    expect(gatewaySettings({})).toEqual({ ok: true, settings: { satangPerUsd: 3_500, defaultCapSatang: 20_000 } });
  });

  it("reads whole numbers of satang", () => {
    expect(gatewaySettings({ MODEL_SATANG_PER_USD: "3390", MODEL_DEFAULT_CAP_SATANG: "0" })).toEqual({
      ok: true,
      settings: { satangPerUsd: 3_390, defaultCapSatang: 0 },
    });
  });

  it("reads dev's cap of 350000 satang as the owner's $100 a month at the default rate (item 102l-4)", () => {
    // wrangler.jsonc's dev block sets MODEL_DEFAULT_CAP_SATANG to "350000" and leaves the rate unset (scripts/one-origin-contract.mjs
    // pins both), so the $100 holds only while the default rate is 3500 satang a dollar. If that default moves, this fails, and the
    // cap is worked out again instead of quietly meaning some other number of dollars.
    expect(DEFAULT_SATANG_PER_USD).toBe(3_500);
    expect(gatewaySettings({ MODEL_DEFAULT_CAP_SATANG: "350000" })).toEqual({
      ok: true,
      settings: { satangPerUsd: 3_500, defaultCapSatang: 100 * 3_500 },
    });
  });

  it("reads a var written as a bare number, as Wrangler binds it, the same as one in quotes", () => {
    // `"MODEL_SATANG_PER_USD": 3400` in wrangler.jsonc reaches the Worker as the number 3400, not the string.
    expect(gatewaySettings({ MODEL_SATANG_PER_USD: 3_400, MODEL_DEFAULT_CAP_SATANG: 20_000 })).toEqual({
      ok: true,
      settings: { satangPerUsd: 3_400, defaultCapSatang: 20_000 },
    });
    expect(gatewaySettings({ MODEL_DEFAULT_CAP_SATANG: 0 })).toEqual({
      ok: true,
      settings: { satangPerUsd: 3_500, defaultCapSatang: 0 },
    });
  });

  it("refuses a bare number or other value that is not a whole number in range", () => {
    // What else a JSON var can hold, as Wrangler binds it: a fraction, a number out of range, a boolean, null or an object.
    const odd = [33.9, 0, -1, Number.MAX_SAFE_INTEGER + 1, true, null, {}] as unknown as number[];
    for (const value of odd) {
      expect(gatewaySettings({ MODEL_SATANG_PER_USD: value })).toEqual({ ok: false, setting: "MODEL_SATANG_PER_USD" });
    }
    for (const value of [200.5, -1, MAX_CAP_SATANG + 1, false] as unknown as number[]) {
      expect(gatewaySettings({ MODEL_DEFAULT_CAP_SATANG: value })).toEqual({
        ok: false,
        setting: "MODEL_DEFAULT_CAP_SATANG",
      });
    }
  });

  it("names a setting it cannot read instead of guessing", () => {
    for (const value of ["", "33.90", "3,390", "0", "-1", "฿34", " 3390", "1e3"]) {
      expect(gatewaySettings({ MODEL_SATANG_PER_USD: value })).toEqual({ ok: false, setting: "MODEL_SATANG_PER_USD" });
    }
    for (const value of ["", "200.50", "-1", String(MAX_CAP_SATANG + 1)]) {
      expect(gatewaySettings({ MODEL_DEFAULT_CAP_SATANG: value })).toEqual({
        ok: false,
        setting: "MODEL_DEFAULT_CAP_SATANG",
      });
    }
  });

  it("lets a shop's override replace the default, an override of zero included", () => {
    expect(effectiveCap(null, 20_000)).toEqual({ capSatang: 20_000, source: "default" });
    const stored = { capSatang: 0, setAt: "2026-11-23T00:00:00.000Z", setBy: null };
    expect(effectiveCap(stored, 20_000)).toEqual({ capSatang: 0, source: "override" });
  });
});
