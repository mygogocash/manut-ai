// Manut AI's one catalogue of AI providers, wire shapes, key prefixes, stop codes and token prices (item 394).
// Both the desktop page (TypeScript) and the desktop shell (Rust, via include_str!) read `catalog.json` beside this
// file and run the same `test/catalog.cases.json` table, so adding a provider is one catalogue row with no new
// provider branches in own_key.rs, ownKey.ts or BuddyAiPage.tsx.
import rawCatalog from "./catalog.json";

export type WireFormat = "anthropic_messages" | "openai_chat" | "gemini_native" | "ollama_chat";
export type LimitReaderKind = "none" | "openrouter_key" | "deepseek_balance";
export type KeyCharSet = "alnum_dash_underscore" | "alnum_dash_underscore_dot";
export type ModelLevel = "save_money" | "recommended" | "strongest";
export type TokenLimitField = "max_completion_tokens" | "max_tokens";
export type ReasoningKind = "openai_effort" | "anthropic_effort" | "gemini_level" | "deepseek_thinking";

export interface KeyPrefixSpec {
  readonly prefix: string;
  readonly certain: boolean;
}

export interface AuthSpec {
  readonly kind: "header" | "none";
  readonly header?: string;
  readonly prefix?: string;
  readonly extraHeaders: Readonly<Record<string, string>>;
}

export interface PathsSpec {
  readonly chat: string;
  readonly models: string;
  readonly test?: string;
  readonly limit?: string;
  readonly responses?: string;
}

export interface DataNoteSpec {
  readonly id: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
  readonly summary: string;
}

export interface RequestOptionsSpec {
  readonly tokenLimitField: TokenLimitField;
  readonly storeFalse: boolean;
  readonly includeUsage: boolean;
  readonly extraBody: Readonly<Record<string, unknown>>;
}

export interface StopCodesSpec {
  readonly sourceUrl: string;
  readonly checkedAt: string;
  readonly noCreditHttp: readonly number[];
  readonly noCreditMatches: readonly string[];
  readonly declinedMatches: readonly string[];
  readonly temporary402Matches: readonly string[];
}

export interface LongPromptPrice {
  readonly overInputTokens: number;
  readonly inputMicrosUsd: number;
  readonly outputMicrosUsd: number;
}

export interface ReasoningSpec {
  readonly kind: ReasoningKind;
  readonly value: string;
  readonly enabled?: boolean;
}

export interface ModelSpec {
  readonly id: string;
  readonly name: string;
  readonly level: ModelLevel;
  readonly inputMicrosUsd: number;
  readonly outputMicrosUsd: number;
  readonly longPrompt?: LongPromptPrice;
  readonly maxOutputTokens: number;
  readonly contextTokens: number;
  readonly reasoning?: ReasoningSpec;
  readonly sourceUrl: string;
  readonly checkedAt: string;
}

export interface ProviderSpec {
  readonly id: string;
  readonly name: string;
  readonly wire: WireFormat;
  readonly host: string;
  readonly local: boolean;
  readonly paths: PathsSpec;
  readonly auth: AuthSpec;
  readonly keyPrefixes: readonly KeyPrefixSpec[];
  readonly refusedPrefixes: readonly string[];
  readonly keyChars: KeyCharSet;
  readonly keyHintPrefix: string;
  readonly keyPage: string;
  readonly limitPage: string;
  readonly limitReader: LimitReaderKind;
  readonly dataNote: DataNoteSpec;
  readonly requestOptions: RequestOptionsSpec;
  readonly stopCodes: StopCodesSpec;
  readonly defaultModel: string;
  readonly models: readonly ModelSpec[];
}

export interface Catalog {
  readonly version: number;
  readonly checkedAt: string;
  readonly providers: readonly ProviderSpec[];
}

/** Bounds matching own_key.rs so key shape validation stays identical across page and shell. */
export const MIN_KEY_LENGTH = 20;
export const MAX_KEY_LENGTH = 512;
export const MILLISATANG_PER_SATANG = 1_000;
export const DEFAULT_SATANG_PER_USD = 3_500;

const WIRES: readonly WireFormat[] = ["anthropic_messages", "openai_chat", "gemini_native", "ollama_chat"];
const LIMIT_READERS: readonly LimitReaderKind[] = ["none", "openrouter_key", "deepseek_balance"];
const KEY_CHARS: readonly KeyCharSet[] = ["alnum_dash_underscore", "alnum_dash_underscore_dot"];
const LEVELS: readonly ModelLevel[] = ["save_money", "recommended", "strongest"];
const TOKEN_FIELDS: readonly TokenLimitField[] = ["max_completion_tokens", "max_tokens"];
const REASONING_KINDS: readonly ReasoningKind[] = ["openai_effort", "anthropic_effort", "gemini_level", "deepseek_thinking"];

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLOUD_HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const IPV4_RE = /^\d+(?:\.\d+)+$/;
const LOOPBACK_IP_RE = /^127\.0\.0\.1(?::\d{1,5})?$/;
const SAFE_PATH_RE = /^\/[A-Za-z0-9/_.:?=&{}-]*$/;
const RESERVED_BODY_KEYS = new Set([
  "model",
  "stream",
  "messages",
  "system",
  "systemInstruction",
  "contents",
  "tools",
  "tool_choice",
  "functions",
  "function_call",
  "max_tokens",
  "max_completion_tokens",
  "generationConfig",
  "options",
]);
const ALNUM_DASH_UNDERSCORE_RE = /^[A-Za-z0-9_-]+$/;
const ALNUM_DASH_UNDERSCORE_DOT_RE = /^[A-Za-z0-9_.-]+$/;
const DIVISOR = (1_000_000n * 1_000_000n) / BigInt(MILLISATANG_PER_SATANG);

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function isPosInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

function assertString(v: unknown, label: string, allowEmpty = false): string {
  if (typeof v !== "string" || (!allowEmpty && v.length === 0)) throw new Error(`catalog: invalid ${label}`);
  return v;
}

function assertStringList(v: unknown, label: string): readonly string[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.length > 0)) {
    throw new Error(`catalog: invalid ${label}`);
  }
  return Object.freeze([...v]);
}

function assertSafePath(v: unknown, label: string): string {
  const path = assertString(v, label);
  if (!SAFE_PATH_RE.test(path) || path.includes("..") || path.includes("//")) {
    throw new Error(`catalog: unsafe ${label}`);
  }
  return path;
}

function assertHttpsOrEmpty(v: unknown, label: string): string {
  const url = assertString(v, label, true);
  if (url !== "" && !url.startsWith("https://")) throw new Error(`catalog: ${label} must be https`);
  return url;
}

/** Validates and freezes a parsed catalogue object, failing closed on any missing or malformed field. */
export function parseCatalog(raw: unknown): Catalog {
  if (!isRecord(raw)) throw new Error("catalog: root must be an object");
  if (raw.version !== 1) throw new Error("catalog: unsupported version");
  const checkedAt = assertString(raw.checkedAt, "checkedAt");
  if (!DATE_RE.test(checkedAt)) throw new Error("catalog: invalid checkedAt");
  if (!Array.isArray(raw.providers) || raw.providers.length === 0) throw new Error("catalog: providers must be non-empty");

  const seenIds = new Set<string>();
  const providers: ProviderSpec[] = [];
  for (const entry of raw.providers) {
    if (!isRecord(entry)) throw new Error("catalog: provider must be an object");
    const id = assertString(entry.id, "provider.id");
    if (!PROVIDER_ID_RE.test(id) || seenIds.has(id)) throw new Error(`catalog: bad or duplicate provider id ${id}`);
    seenIds.add(id);

    const name = assertString(entry.name, `${id}.name`);
    const wire = assertString(entry.wire, `${id}.wire`) as WireFormat;
    if (!WIRES.includes(wire)) throw new Error(`catalog: unknown wire ${wire}`);

    const host = assertString(entry.host, `${id}.host`);
    const local = entry.local === true;
    if (local) {
      if (!LOOPBACK_IP_RE.test(host)) throw new Error(`catalog: local provider ${id} must use 127.0.0.1`);
      if (host.includes(":")) {
        const port = Number(host.slice("127.0.0.1:".length));
        if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error(`catalog: local provider ${id} port invalid`);
      }
    } else {
      if (
        !CLOUD_HOST_RE.test(host) ||
        !host.includes(".") ||
        host.includes("..") ||
        host === "localhost" ||
        host.endsWith(".localhost") ||
        IPV4_RE.test(host)
      ) {
        throw new Error(`catalog: invalid cloud host ${host}`);
      }
    }

    if (!isRecord(entry.paths)) throw new Error(`catalog: ${id}.paths must be an object`);
    const chatPath = assertSafePath(entry.paths.chat, `${id}.paths.chat`);
    const modelsPath = assertSafePath(entry.paths.models, `${id}.paths.models`);
    const testPath = entry.paths.test === undefined ? undefined : assertSafePath(entry.paths.test, `${id}.paths.test`);
    const limitPath = entry.paths.limit === undefined ? undefined : assertSafePath(entry.paths.limit, `${id}.paths.limit`);
    const responsesPath =
      entry.paths.responses === undefined ? undefined : assertSafePath(entry.paths.responses, `${id}.paths.responses`);
    const paths: PathsSpec = Object.freeze({
      chat: chatPath,
      models: modelsPath,
      ...(testPath !== undefined ? { test: testPath } : {}),
      ...(limitPath !== undefined ? { limit: limitPath } : {}),
      ...(responsesPath !== undefined ? { responses: responsesPath } : {}),
    });

    if (!isRecord(entry.auth)) throw new Error(`catalog: ${id}.auth must be an object`);
    const authKind = entry.auth.kind;
    if (authKind !== "header" && authKind !== "none") throw new Error(`catalog: ${id}.auth.kind invalid`);
    const extraHeadersRaw = entry.auth.extraHeaders ?? {};
    if (!isRecord(extraHeadersRaw)) throw new Error(`catalog: ${id}.auth.extraHeaders invalid`);
    const extraHeaders: Record<string, string> = {};
    for (const [hk, hv] of Object.entries(extraHeadersRaw)) {
      if (typeof hv !== "string" || !/^[A-Za-z0-9-]+$/.test(hk) || /[\r\n]/.test(hv)) {
        throw new Error(`catalog: ${id}.auth.extraHeaders invalid entry ${hk}`);
      }
      extraHeaders[hk] = hv;
    }
    let auth: AuthSpec;
    if (authKind === "header") {
      if (local) throw new Error(`catalog: local provider ${id} cannot send auth headers over plain http`);
      const header = assertString(entry.auth.header, `${id}.auth.header`);
      if (!/^[A-Za-z0-9-]+$/.test(header)) throw new Error(`catalog: ${id}.auth.header invalid`);
      const prefix = assertString(entry.auth.prefix ?? "", `${id}.auth.prefix`, true);
      if (/[\r\n"\\]/.test(prefix)) throw new Error(`catalog: ${id}.auth.prefix invalid`);
      auth = Object.freeze({ kind: "header", header, prefix, extraHeaders: Object.freeze(extraHeaders) });
    } else {
      auth = Object.freeze({ kind: "none", extraHeaders: Object.freeze(extraHeaders) });
    }

    if (!Array.isArray(entry.keyPrefixes)) throw new Error(`catalog: ${id}.keyPrefixes must be an array`);
    const keyPrefixes: KeyPrefixSpec[] = entry.keyPrefixes.map((kp) => {
      if (!isRecord(kp) || typeof kp.prefix !== "string" || kp.prefix.length === 0 || typeof kp.certain !== "boolean") {
        throw new Error(`catalog: ${id}.keyPrefixes entry invalid`);
      }
      return Object.freeze({ prefix: kp.prefix, certain: kp.certain });
    });
    const refusedPrefixes = entry.refusedPrefixes === undefined ? Object.freeze([]) : assertStringList(entry.refusedPrefixes, `${id}.refusedPrefixes`);
    const keyChars = assertString(entry.keyChars, `${id}.keyChars`) as KeyCharSet;
    if (!KEY_CHARS.includes(keyChars)) throw new Error(`catalog: ${id}.keyChars invalid`);
    const keyHintPrefix = assertString(entry.keyHintPrefix ?? "", `${id}.keyHintPrefix`, local);
    const keyPage = assertHttpsOrEmpty(entry.keyPage ?? "", `${id}.keyPage`);
    const limitPage = assertHttpsOrEmpty(entry.limitPage ?? "", `${id}.limitPage`);
    const limitReader = assertString(entry.limitReader, `${id}.limitReader`) as LimitReaderKind;
    if (!LIMIT_READERS.includes(limitReader)) throw new Error(`catalog: ${id}.limitReader invalid`);

    if (!isRecord(entry.dataNote)) throw new Error(`catalog: ${id}.dataNote invalid`);
    const dataNoteChecked = assertString(entry.dataNote.checkedAt, `${id}.dataNote.checkedAt`);
    if (!DATE_RE.test(dataNoteChecked)) throw new Error(`catalog: ${id}.dataNote.checkedAt invalid`);
    const dataNote: DataNoteSpec = Object.freeze({
      id: assertString(entry.dataNote.id, `${id}.dataNote.id`),
      sourceUrl: assertHttpsOrEmpty(entry.dataNote.sourceUrl, `${id}.dataNote.sourceUrl`),
      checkedAt: dataNoteChecked,
      summary: assertString(entry.dataNote.summary, `${id}.dataNote.summary`),
    });

    if (!isRecord(entry.requestOptions)) throw new Error(`catalog: ${id}.requestOptions invalid`);
    const tokenLimitField = assertString(entry.requestOptions.tokenLimitField, `${id}.requestOptions.tokenLimitField`) as TokenLimitField;
    if (!TOKEN_FIELDS.includes(tokenLimitField)) throw new Error(`catalog: ${id}.requestOptions.tokenLimitField invalid`);
    if (typeof entry.requestOptions.storeFalse !== "boolean" || typeof entry.requestOptions.includeUsage !== "boolean") {
      throw new Error(`catalog: ${id}.requestOptions flags invalid`);
    }
    const extraBodyRaw = entry.requestOptions.extraBody ?? {};
    if (!isRecord(extraBodyRaw)) throw new Error(`catalog: ${id}.requestOptions.extraBody invalid`);
    for (const key of Object.keys(extraBodyRaw)) {
      if (RESERVED_BODY_KEYS.has(key)) throw new Error(`catalog: ${id}.requestOptions.extraBody forbids ${key}`);
    }
    const requestOptions: RequestOptionsSpec = Object.freeze({
      tokenLimitField,
      storeFalse: entry.requestOptions.storeFalse,
      includeUsage: entry.requestOptions.includeUsage,
      extraBody: Object.freeze({ ...extraBodyRaw }),
    });

    if (!isRecord(entry.stopCodes)) throw new Error(`catalog: ${id}.stopCodes invalid`);
    const stopChecked = assertString(entry.stopCodes.checkedAt, `${id}.stopCodes.checkedAt`);
    if (!DATE_RE.test(stopChecked)) throw new Error(`catalog: ${id}.stopCodes.checkedAt invalid`);
    if (!Array.isArray(entry.stopCodes.noCreditHttp) || !entry.stopCodes.noCreditHttp.every((n) => isPosInt(n) && n >= 400 && n <= 599)) {
      throw new Error(`catalog: ${id}.stopCodes.noCreditHttp invalid`);
    }
    const stopCodes: StopCodesSpec = Object.freeze({
      sourceUrl: assertHttpsOrEmpty(entry.stopCodes.sourceUrl, `${id}.stopCodes.sourceUrl`),
      checkedAt: stopChecked,
      noCreditHttp: Object.freeze([...entry.stopCodes.noCreditHttp]),
      noCreditMatches: entry.stopCodes.noCreditMatches === undefined ? Object.freeze([]) : assertStringList(entry.stopCodes.noCreditMatches, `${id}.stopCodes.noCreditMatches`),
      declinedMatches: entry.stopCodes.declinedMatches === undefined ? Object.freeze([]) : assertStringList(entry.stopCodes.declinedMatches, `${id}.stopCodes.declinedMatches`),
      temporary402Matches: entry.stopCodes.temporary402Matches === undefined ? Object.freeze([]) : assertStringList(entry.stopCodes.temporary402Matches, `${id}.stopCodes.temporary402Matches`),
    });

    if (!Array.isArray(entry.models) || (!local && entry.models.length === 0)) {
      throw new Error(`catalog: ${id}.models invalid`);
    }
    const models: ModelSpec[] = entry.models.map((m) => {
      if (!isRecord(m)) throw new Error(`catalog: ${id}.models entry invalid`);
      const mid = assertString(m.id, `${id}.model.id`);
      const mname = assertString(m.name, `${id}.${mid}.name`);
      const level = assertString(m.level, `${id}.${mid}.level`) as ModelLevel;
      if (!LEVELS.includes(level)) throw new Error(`catalog: ${id}.${mid}.level invalid`);
      if (!isNonNegInt(m.inputMicrosUsd) || !isNonNegInt(m.outputMicrosUsd)) {
        throw new Error(`catalog: ${id}.${mid} prices invalid`);
      }
      if (!isPosInt(m.maxOutputTokens) || !isPosInt(m.contextTokens)) {
        throw new Error(`catalog: ${id}.${mid} token bounds invalid`);
      }
      const mChecked = assertString(m.checkedAt, `${id}.${mid}.checkedAt`);
      if (!DATE_RE.test(mChecked)) throw new Error(`catalog: ${id}.${mid}.checkedAt invalid`);

      let longPrompt: LongPromptPrice | undefined;
      if (m.longPrompt !== undefined) {
        if (
          !isRecord(m.longPrompt) ||
          !isPosInt(m.longPrompt.overInputTokens) ||
          !isNonNegInt(m.longPrompt.inputMicrosUsd) ||
          !isNonNegInt(m.longPrompt.outputMicrosUsd)
        ) {
          throw new Error(`catalog: ${id}.${mid}.longPrompt invalid`);
        }
        longPrompt = Object.freeze({
          overInputTokens: m.longPrompt.overInputTokens,
          inputMicrosUsd: m.longPrompt.inputMicrosUsd,
          outputMicrosUsd: m.longPrompt.outputMicrosUsd,
        });
      }

      let reasoning: ReasoningSpec | undefined;
      if (m.reasoning !== undefined) {
        if (!isRecord(m.reasoning)) throw new Error(`catalog: ${id}.${mid}.reasoning invalid`);
        const rKind = assertString(m.reasoning.kind, `${id}.${mid}.reasoning.kind`) as ReasoningKind;
        if (!REASONING_KINDS.includes(rKind)) throw new Error(`catalog: ${id}.${mid}.reasoning.kind invalid`);
        const rVal = assertString(m.reasoning.value, `${id}.${mid}.reasoning.value`, true);
        if (m.reasoning.enabled !== undefined && typeof m.reasoning.enabled !== "boolean") {
          throw new Error(`catalog: ${id}.${mid}.reasoning.enabled invalid`);
        }
        reasoning = Object.freeze({
          kind: rKind,
          value: rVal,
          ...(m.reasoning.enabled !== undefined ? { enabled: m.reasoning.enabled } : {}),
        });
      }

      return Object.freeze({
        id: mid,
        name: mname,
        level,
        inputMicrosUsd: m.inputMicrosUsd,
        outputMicrosUsd: m.outputMicrosUsd,
        ...(longPrompt !== undefined ? { longPrompt } : {}),
        maxOutputTokens: m.maxOutputTokens,
        contextTokens: m.contextTokens,
        ...(reasoning !== undefined ? { reasoning } : {}),
        sourceUrl: assertHttpsOrEmpty(m.sourceUrl, `${id}.${mid}.sourceUrl`),
        checkedAt: mChecked,
      });
    });

    const defaultModel = assertString(entry.defaultModel, `${id}.defaultModel`, local);
    if (!local && !models.some((m) => m.id === defaultModel)) {
      throw new Error(`catalog: ${id}.defaultModel ${defaultModel} not in models`);
    }

    providers.push(
      Object.freeze({
        id,
        name,
        wire,
        host,
        local,
        paths,
        auth,
        keyPrefixes: Object.freeze(keyPrefixes),
        refusedPrefixes,
        keyChars,
        keyHintPrefix,
        keyPage,
        limitPage,
        limitReader,
        dataNote,
        requestOptions,
        stopCodes,
        defaultModel,
        models: Object.freeze(models),
      }),
    );
  }

  return Object.freeze({
    version: 1,
    checkedAt,
    providers: Object.freeze(providers),
  });
}

/** The built-in catalogue loaded from catalog.json. */
export const CATALOG: Catalog = parseCatalog(rawCatalog);

/** Finds a provider row by id, or null when not listed in `catalog`. */
export function findProvider(id: string, catalog: Catalog = CATALOG): ProviderSpec | null {
  return catalog.providers.find((p) => p.id === id) ?? null;
}

/** Lists all provider ids in `catalog` order. */
export function providerIds(catalog: Catalog = CATALOG): readonly string[] {
  return catalog.providers.map((p) => p.id);
}

/** Returns the default model row for `provider`, preferring the `recommended` level when multiple levels share an id. */
export function defaultModelOf(provider: ProviderSpec): ModelSpec | null {
  return (
    provider.models.find((m) => m.id === provider.defaultModel && m.level === "recommended") ??
    provider.models.find((m) => m.id === provider.defaultModel) ??
    provider.models[0] ??
    null
  );
}

/** Returns the model row for a tier level, falling back to the default model if that level is absent. */
export function modelForLevel(provider: ProviderSpec, level: ModelLevel): ModelSpec | null {
  return provider.models.find((m) => m.level === level) ?? defaultModelOf(provider);
}

/** What prefix detection locally finds for a pasted key, before anything leaves the computer. */
export type PrefixDetection =
  | { kind: "certain"; provider: string }
  | { kind: "uncertain"; providers: readonly string[] }
  | { kind: "refused"; provider: string; prefix: string }
  | { kind: "unknown"; providers: readonly string[] };

/** Detects which provider(s) a key's prefix matches in `catalog`, using longest-prefix-first matching.
 *  Refused prefixes (such as admin keys) are checked first so they are never accepted as ordinary keys. */
export function detectKeyPrefix(key: string, catalog: Catalog = CATALOG): PrefixDetection {
  const trimmed = key.trim();
  if (!trimmed) return { kind: "unknown", providers: [] };

  // Check refused prefixes first (longest match wins).
  let refused: { provider: string; prefix: string } | null = null;
  for (const p of catalog.providers) {
    for (const prefix of p.refusedPrefixes) {
      if (trimmed.startsWith(prefix) && (!refused || prefix.length > refused.prefix.length)) {
        refused = { provider: p.id, prefix };
      }
    }
  }
  if (refused) return { kind: "refused", provider: refused.provider, prefix: refused.prefix };

  // Check certain prefixes next (longest match wins so `sk-ant-` beats `sk-`).
  let certain: { provider: string; prefix: string } | null = null;
  for (const p of catalog.providers) {
    for (const kp of p.keyPrefixes) {
      if (kp.certain && trimmed.startsWith(kp.prefix) && (!certain || kp.prefix.length > certain.prefix.length)) {
        certain = { provider: p.id, prefix: kp.prefix };
      }
    }
  }
  if (certain) return { kind: "certain", provider: certain.provider };

  // Collect all providers whose uncertain prefixes match.
  const uncertain: string[] = [];
  for (const p of catalog.providers) {
    if (p.keyPrefixes.some((kp) => !kp.certain && trimmed.startsWith(kp.prefix))) {
      uncertain.push(p.id);
    }
  }
  if (uncertain.length > 0) return { kind: "uncertain", providers: uncertain };
  return { kind: "unknown", providers: [] };
}

/** Whether `key` has a valid shape for `providerId` in `catalog`: length bounds, safe characters,
 *  matching prefix, not a refused admin prefix, and never matching another provider's certain prefix. */
export function validateKeyFormat(providerId: string, key: string, catalog: Catalog = CATALOG): boolean {
  const provider = findProvider(providerId, catalog);
  if (!provider) return false;
  if (provider.auth.kind === "none") return true;
  if (key.length < MIN_KEY_LENGTH || key.length > MAX_KEY_LENGTH) return false;
  const charRe = provider.keyChars === "alnum_dash_underscore_dot" ? ALNUM_DASH_UNDERSCORE_DOT_RE : ALNUM_DASH_UNDERSCORE_RE;
  if (!charRe.test(key)) return false;
  if (provider.refusedPrefixes.some((prefix) => key.startsWith(prefix))) return false;
  // Never send a key matching another provider's certain or refused prefix to this provider.
  for (const other of catalog.providers) {
    if (other.id === provider.id) continue;
    if (other.refusedPrefixes.some((prefix) => key.startsWith(prefix))) return false;
    if (other.keyPrefixes.some((kp) => kp.certain && key.startsWith(kp.prefix))) return false;
  }
  if (provider.keyPrefixes.length > 0 && !provider.keyPrefixes.some((kp) => key.startsWith(kp.prefix))) {
    return false;
  }
  return true;
}

/** Builds the compiled-in endpoint URL for `providerId` and endpoint `what` (`chat`, `models`, `test`, `limit`).
 *  `test` uses `paths.test` when set and falls back to `paths.models`.
 *  Cloud providers always use https://; only `local: true` providers on 127.0.0.1 use http://. */
export function endpointUrl(
  providerId: string,
  what: "chat" | "models" | "test" | "limit" | "responses",
  catalog: Catalog = CATALOG,
  modelId?: string,
): string | null {
  const provider = findProvider(providerId, catalog);
  if (!provider) return null;
  const rawPath =
    what === "chat"
      ? provider.paths.chat
      : what === "models"
        ? provider.paths.models
        : what === "test"
          ? (provider.paths.test ?? provider.paths.models)
          : what === "responses"
            ? provider.paths.responses
            : provider.paths.limit;
  if (!rawPath) return null;
  let path = rawPath;
  if (path.includes("{model}")) {
    const targetModel = modelId ?? provider.defaultModel;
    if (!targetModel || !/^[A-Za-z0-9._:/-]+$/.test(targetModel) || targetModel.includes("..")) return null;
    path = path.replaceAll("{model}", targetModel);
  }
  const scheme = provider.local ? "http" : "https";
  return `${scheme}://${provider.host}${path}`;
}

/** Exact integer cost in millisatang, rounded up once for the whole call (matches apps/api/src/model-price.ts). */
export function costMillisatang(
  model: Pick<ModelSpec, "inputMicrosUsd" | "outputMicrosUsd" | "longPrompt">,
  tokens: { inputTokens: number; outputTokens: number },
  satangPerUsd: number = DEFAULT_SATANG_PER_USD,
): number {
  if (!isNonNegInt(tokens.inputTokens) || !isNonNegInt(tokens.outputTokens)) {
    throw new RangeError("invalid_token_count");
  }
  if (!isPosInt(satangPerUsd)) {
    throw new RangeError("invalid_exchange_rate");
  }
  const rates =
    model.longPrompt && tokens.inputTokens > model.longPrompt.overInputTokens
      ? model.longPrompt
      : model;
  const micros =
    BigInt(tokens.inputTokens) * BigInt(rates.inputMicrosUsd) +
    BigInt(tokens.outputTokens) * BigInt(rates.outputMicrosUsd);
  const cost = (micros * BigInt(satangPerUsd) + DIVISOR - 1n) / DIVISOR;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("cost_out_of_range");
  return Number(cost);
}

/** Whole satang rounded up (for spend shown to the person). */
export function ceilSatang(millisatang: number): number {
  const remainder = millisatang % MILLISATANG_PER_SATANG;
  const whole = (millisatang - remainder) / MILLISATANG_PER_SATANG;
  return remainder === 0 ? whole : whole + 1;
}

/** Whole satang rounded down (for remaining budget shown to the person). */
export function floorSatang(millisatang: number): number {
  return (millisatang - (millisatang % MILLISATANG_PER_SATANG)) / MILLISATANG_PER_SATANG;
}
