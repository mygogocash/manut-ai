/// What a model call costs, in money Manut AI can count exactly. Every price is
/// an integer, every step is integer arithmetic, and every rounding goes up, so
/// the meter can overstate what a shop's calls cost but never understate it.
///
/// - Prices are US dollars per million tokens, written in millionths of a dollar
///   ("micros"): $2.00 per million tokens is 2_000_000.
/// - The exchange rate is satang per US dollar, a whole number (฿35.00 is 3_500).
/// - Spend is kept in millisatang, thousandths of a satang. Rounding each call up
///   to a whole satang would overstate a small call by most of a satang, which
///   adds up over a month of short chats; a thousandth of a satang is below the
///   price of a single token on every model here. People are shown whole satang.
///
/// The products on the way (tokens × micros × satang) pass 2^53 on a large call,
/// so they are BigInt; only the result, which is small, becomes a number.

import { attachmentLine } from "./model-attachment";
import type { ChatRequest } from "./model-provider";

export const MILLISATANG_PER_SATANG = 1_000;

export type ModelPrice = {
  inputMicrosUsd: number;
  outputMicrosUsd: number;
  /// A higher price for the whole call once its prompt passes `overInputTokens`.
  longPrompt?: { overInputTokens: number; inputMicrosUsd: number; outputMicrosUsd: number };
};

/// Anthropic's first-party prices per million tokens (the `claude-api` skill's
/// model table, cached 3 November 2026; checked 23 November 2026). Only models
/// listed here can be called: a model the gateway cannot price, it cannot cap.
/// Claude Haiku 5.5's price covers prompts up to 100,000 tokens; above that the
/// whole call is charged at $0.50 and $2.50, the reading that costs more.
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze({
  "claude-haiku-5-5": {
    inputMicrosUsd: 100_000,
    outputMicrosUsd: 500_000,
    longPrompt: { overInputTokens: 100_000, inputMicrosUsd: 500_000, outputMicrosUsd: 2_500_000 },
  },
  "claude-sonnet-5-5": { inputMicrosUsd: 2_000_000, outputMicrosUsd: 10_000_000 },
  "claude-opus-5-5": { inputMicrosUsd: 4_000_000, outputMicrosUsd: 20_000_000 },
});

/// The model's price, or null for any model not in the table. An own-property
/// check, so `constructor` or `__proto__` never passes for a model.
export function priceOf(model: string): ModelPrice | null {
  return Object.hasOwn(MODEL_PRICES, model) ? (MODEL_PRICES[model] ?? null) : null;
}

export type TokenCounts = { inputTokens: number; outputTokens: number };

/// micros per dollar × tokens per million ÷ millisatang per satang.
const DIVISOR = (1_000_000n * 1_000_000n) / BigInt(MILLISATANG_PER_SATANG);

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/// What `tokens` cost at `price`, in millisatang, rounded up once for the whole call.
export function costMillisatang(price: ModelPrice, tokens: TokenCounts, satangPerUsd: number): number {
  if (!isCount(tokens.inputTokens) || !isCount(tokens.outputTokens)) throw new RangeError("invalid_token_count");
  if (!Number.isSafeInteger(satangPerUsd) || satangPerUsd <= 0) throw new RangeError("invalid_exchange_rate");
  const rates = price.longPrompt && tokens.inputTokens > price.longPrompt.overInputTokens ? price.longPrompt : price;
  const micros =
    BigInt(tokens.inputTokens) * BigInt(rates.inputMicrosUsd) + BigInt(tokens.outputTokens) * BigInt(rates.outputMicrosUsd);
  const cost = (micros * BigInt(satangPerUsd) + DIVISOR - 1n) / DIVISOR;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("cost_out_of_range");
  return Number(cost);
}

/// Whole satang, rounded up: what a person is shown for an amount spent. The
/// remainder is taken first, so the division is exact and no float rounds it.
export function ceilSatang(millisatang: number): number {
  const remainder = millisatang % MILLISATANG_PER_SATANG;
  const whole = (millisatang - remainder) / MILLISATANG_PER_SATANG;
  return remainder === 0 ? whole : whole + 1;
}

/// Whole satang, rounded down: what a person is shown for an amount still left.
export function floorSatang(millisatang: number): number {
  return (millisatang - (millisatang % MILLISATANG_PER_SATANG)) / MILLISATANG_PER_SATANG;
}

/// Room for what a provider wraps around the text it is sent: the request's own
/// framing and each message's role. Generous on purpose; they cost a fraction of
/// a satang and keep the estimate above the provider's own count.
const REQUEST_OVERHEAD_TOKENS = 512;
const MESSAGE_OVERHEAD_TOKENS = 16;

const encoder = new TextEncoder();

/// An upper bound on the call's input tokens: one per UTF-8 byte of the system
/// prompt and messages, plus the overheads above. A token always covers at
/// least one byte, so the provider's count stays below this; Thai text, three
/// bytes a character, is where the margin is smallest. A message with a file
/// also counts the material line sent before it (`attachmentLine`); the file
/// itself is counted from its measure (`attachmentInputTokens`), never its bytes.
export function estimateInputTokens(request: ChatRequest): number {
  let bytes = request.system === undefined ? 0 : encoder.encode(request.system).byteLength;
  for (const message of request.messages) {
    bytes += encoder.encode(message.content).byteLength;
    if (message.attachment !== undefined) bytes += encoder.encode(attachmentLine(message.attachment.measure.kind)).byteLength;
  }
  return bytes + REQUEST_OVERHEAD_TOKENS + MESSAGE_OVERHEAD_TOKENS * request.messages.length;
}

/// A picture or a PDF attached to a call, as the gateway measured it from the
/// file's own bytes (`docs/buddy-files.md`, "The worst cost"). Only the measures
/// reach the price: the bytes are never counted here, so nothing a person
/// attached is read by this module.
export type AttachmentMeasure =
  | { kind: "image"; widthPx: number; heightPx: number }
  | { kind: "pdf"; pages: number };

/// Anthropic's vision guide gives a picture's cost as about width × height ÷ 750
/// tokens (https://docs.claude.com/en/docs/build-with-claude/vision, "Calculate
/// image costs"). The division rounds up.
export const IMAGE_PIXELS_PER_TOKEN = 750;
/// The provider shrinks a picture past its largest size before reading it, so
/// what a picture costs stops growing there. The vision guide puts that near
/// 1,600 tokens (a long edge of 1,568 pixels, about 1.15 megapixels), and newer
/// models read larger pictures, up to about 4,800 tokens. 5,000 covers both with
/// room, so a large photo is held at this and never at its full pixel count.
export const IMAGE_TOKEN_CEILING = 5_000;
/// The PDF guide counts each page as its text, 1,500 to 3,000 tokens a page, and
/// the page again as a picture (https://docs.claude.com/en/docs/build-with-claude/pdf-support,
/// "Estimate your costs"). A dense page can pass the guide's range, so the text
/// is held at 4,000, a third above its top.
export const PDF_PAGE_TEXT_TOKENS = 4_000;
/// What each page is held at: its text and its picture at the largest size.
export const PDF_PAGE_TOKENS = PDF_PAGE_TEXT_TOKENS + IMAGE_TOKEN_CEILING;
/// Room for the block that carries each file in the request, as each message has.
export const ATTACHMENT_OVERHEAD_TOKENS = 16;
/// The largest picture the gateway takes, on either edge: the provider refuses
/// a larger one, and the bound keeps width × height a small safe integer.
export const MAX_IMAGE_EDGE_PX = 8_000;
/// The most pages of one PDF Buddy reads: 10 pages at 9,000 tokens each leave
/// room in the call for the chat's 48,000-token budget, and cover the receipts,
/// quotes and menus a shop sends. A longer document is a later call.
export const MAX_PDF_PAGES = 10;

function isWhole(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

/// An upper bound on what one attached file adds to a call's input tokens. A
/// measure outside the gateway's own limits is refused rather than priced, so a
/// caller that skipped the limits cannot get a small hold for a large file.
export function attachmentInputTokens(measure: AttachmentMeasure): number {
  if (measure.kind === "image") {
    if (!isWhole(measure.widthPx, 1, MAX_IMAGE_EDGE_PX) || !isWhole(measure.heightPx, 1, MAX_IMAGE_EDGE_PX)) {
      throw new RangeError("invalid_image_size");
    }
    const pixels = measure.widthPx * measure.heightPx;
    const byPixels = (pixels - (pixels % IMAGE_PIXELS_PER_TOKEN)) / IMAGE_PIXELS_PER_TOKEN +
      (pixels % IMAGE_PIXELS_PER_TOKEN === 0 ? 0 : 1);
    return Math.min(byPixels, IMAGE_TOKEN_CEILING) + ATTACHMENT_OVERHEAD_TOKENS;
  }
  if (measure.kind === "pdf") {
    if (!isWhole(measure.pages, 1, MAX_PDF_PAGES)) throw new RangeError("invalid_pdf_pages");
    return measure.pages * PDF_PAGE_TOKENS + ATTACHMENT_OVERHEAD_TOKENS;
  }
  throw new RangeError("invalid_attachment");
}

/// What the call could cost at most: the input estimate, every attached file at
/// its own bound, and the whole output allowance, at the model's price. This is
/// what is reserved before the call. A file's tokens count in the same call as
/// the words, so they can carry it past Haiku's long-prompt price, which is
/// then charged for the whole call.
export function worstCaseMillisatang(
  price: ModelPrice,
  request: ChatRequest,
  satangPerUsd: number,
  attachments: readonly AttachmentMeasure[] = [],
): number {
  let inputTokens = estimateInputTokens(request);
  for (const measure of attachments) inputTokens += attachmentInputTokens(measure);
  // A file the request carries itself is held too, so no caller can forget to pass its measure (item 238j2).
  for (const message of request.messages) {
    if (message.attachment !== undefined) inputTokens += attachmentInputTokens(message.attachment.measure);
  }
  return costMillisatang(price, { inputTokens, outputTokens: request.maxOutputTokens }, satangPerUsd);
}

/// Bangkok is seven hours ahead of UTC all year: Thailand keeps no daylight
/// saving, so a fixed offset is exact and needs no time zone data.
const BANGKOK_OFFSET_MS = 7 * 3600 * 1000;

/// The calendar month in Bangkok at `ms`, as `YYYY-MM`. Months turn at midnight
/// Bangkok time, which is 17:00 UTC the day before.
export function bangkokMonth(ms: number): string {
  const shifted = new Date(ms + BANGKOK_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function isMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/// ฿35.00 a dollar until the owner sets MODEL_SATANG_PER_USD. Mid-market rates in
/// mid-November 2026 were about ฿33.3 to ฿34.0, and a card payment in dollars
/// costs a little more than mid-market, so this overstates rather than
/// understates. The owner's decision.
export const DEFAULT_SATANG_PER_USD = 3_500;
/// ฿200 a shop a month until the owner sets MODEL_DEFAULT_CAP_SATANG: about two
/// fifths of the pilot's ฿499 price. The owner's decision.
export const DEFAULT_CAP_SATANG = 20_000;
/// ฿10 million: far above any shop's month, and low enough that the cap in
/// millisatang stays a safe integer.
export const MAX_CAP_SATANG = 1_000_000_000;
const MAX_SATANG_PER_USD = 1_000_000;

export type GatewaySettings = { satangPerUsd: number; defaultCapSatang: number };

/// A Worker var holding a whole number between `min` and `max`. Unset means the
/// documented default. Wrangler binds a var written in quotes as a string and
/// one written as a bare number as that number (checked on 1 Dec 2026 with
/// Wrangler 4.168), so both are read on purpose: a string must be plain digits
/// and a number a safe integer. Anything else, a mistyped setting ("33.90",
/// "3,390", 33.9, true) among them, answers null, so it stops the gateway
/// instead of quietly pricing calls at some other number.
export function wholeSetting(raw: unknown, fallback: number, min: number, max: number): number | null {
  if (raw === undefined) return fallback;
  let value: number;
  if (typeof raw === "string") {
    if (!/^\d{1,10}$/.test(raw)) return null;
    value = Number(raw);
  } else if (typeof raw === "number" && Number.isSafeInteger(raw)) {
    value = raw;
  } else {
    return null;
  }
  return value >= min && value <= max ? value : null;
}

/// The owner's two settings as Wrangler hands them to the Worker: as written in `wrangler.jsonc`, a string in quotes or
/// a bare number.
export type GatewaySettingsEnv = {
  MODEL_SATANG_PER_USD?: string | number;
  MODEL_DEFAULT_CAP_SATANG?: string | number;
};

export function gatewaySettings(env: GatewaySettingsEnv): { ok: true; settings: GatewaySettings } | { ok: false; setting: string } {
  const satangPerUsd = wholeSetting(env.MODEL_SATANG_PER_USD, DEFAULT_SATANG_PER_USD, 1, MAX_SATANG_PER_USD);
  if (satangPerUsd === null) return { ok: false, setting: "MODEL_SATANG_PER_USD" };
  const defaultCapSatang = wholeSetting(env.MODEL_DEFAULT_CAP_SATANG, DEFAULT_CAP_SATANG, 0, MAX_CAP_SATANG);
  if (defaultCapSatang === null) return { ok: false, setting: "MODEL_DEFAULT_CAP_SATANG" };
  return { ok: true, settings: { satangPerUsd, defaultCapSatang } };
}

/// A shop's cap: its operator-set override when there is one, else the default.
/// An override of zero is a real cap that stops every call.
export function effectiveCap(
  override: { capSatang: number } | null | undefined,
  defaultCapSatang: number,
): { capSatang: number; source: "override" | "default" } {
  return override ? { capSatang: override.capSatang, source: "override" } : { capSatang: defaultCapSatang, source: "default" };
}
