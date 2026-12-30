// Manut AI's reviewed catalogue of services and tools for ready-made connections (item 416, docs/connections.md).
// Both TypeScript (this package) and the desktop shell (apps/desktop/src-tauri/src/connections/catalog.rs via
// include_str!) read `catalog.json` beside this file and run the same shared test table in `test/catalog.cases.json`.
// Nothing in this package makes a network call or stores any credential.
import rawCatalog from "./catalog.json";

export const CATALOG_VERSION = 1;
export const MAX_SERVICE_ID_LEN = 32;
export const MAX_SERVICE_NAME_LEN = 80;
export const MAX_HOST_LEN = 253;
export const MAX_HOST_LABEL_LEN = 63;
export const MAX_URL_LEN = 2048;
export const MAX_SCOPE_LEN = 128;
export const MAX_NOTE_TEXT_LEN = 500;
export const MAX_SERVER_NAME_LEN = 64;
export const MAX_DESCRIPTION_CHARS = 200;
export const MAX_CARD_CHARS = 200;
export const MAX_RESULT_FIELD_LEN = 128;
export const MAX_ARG_NAME_LEN = 64;
export const MAX_SCHEMA_DEPTH = 4;
export const MAX_SERVICE_TOOLS_CHARS = 8_000;
export const ISSUER_PLACEHOLDER_PREFIX = "UNVERIFIED:";
export const CARD_LANGS = ["en", "th", "ja", "ko", "zh"] as const;

export type ServiceState = "off" | "trial" | "on";
export type SignInKind = "register" | "own_client";
export type ToolClass = "read" | "write";
export type ToolAccess = ToolClass | "never";
export type CardLang = (typeof CARD_LANGS)[number];
export type CardText = Readonly<Record<CardLang, string>>;
export type PropertyType = "string" | "integer" | "number" | "boolean" | "array" | "object";
export type EnumPrimitive = string | number | boolean;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface Note {
  readonly text: string;
  readonly source: string;
  readonly readAt: string;
}

export interface PropertySchema {
  readonly type: PropertyType;
  readonly description?: string;
  readonly enum?: readonly EnumPrimitive[];
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly items?: PropertySchema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly properties?: Readonly<Record<string, PropertySchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
}

export interface InputSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, PropertySchema>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

export interface Tool {
  readonly serverName: string;
  readonly class: ToolClass;
  readonly enabled: boolean;
  readonly description: string;
  readonly input: InputSchema;
  readonly fixed: Readonly<Record<string, JsonValue>>;
  readonly resultFields: readonly string[];
  readonly card: CardText;
}

export interface Service {
  readonly id: string;
  readonly name: string;
  readonly state: ServiceState;
  readonly address: string | null;
  readonly allowedHosts: readonly string[];
  readonly issuer: string;
  readonly signIn: SignInKind;
  readonly scopes: readonly string[];
  readonly planNote: Note | null;
  readonly termsNote: Note | null;
  readonly dataNote: Note | null;
  readonly tools: readonly Tool[];
}

export interface Catalog {
  readonly version: 1;
  readonly services: readonly Service[];
}

const SERVICE_STATES: readonly ServiceState[] = ["off", "trial", "on"];
const SIGN_IN_KINDS: readonly SignInKind[] = ["register", "own_client"];
const TOOL_CLASSES: readonly ToolClass[] = ["read", "write"];
const PROPERTY_TYPES: readonly PropertyType[] = ["string", "integer", "number", "boolean", "array", "object"];

const ROOT_KEYS = new Set(["version", "services"]);
const SERVICE_KEYS = new Set([
  "id",
  "name",
  "state",
  "address",
  "allowedHosts",
  "issuer",
  "signIn",
  "scopes",
  "planNote",
  "termsNote",
  "dataNote",
  "tools",
]);
const NOTE_KEYS = new Set(["text", "source", "readAt"]);
const TOOL_KEYS = new Set([
  "serverName",
  "class",
  "enabled",
  "description",
  "input",
  "fixed",
  "resultFields",
  "card",
]);
const INPUT_KEYS = new Set(["type", "properties", "required", "additionalProperties"]);
const PROPERTY_KEYS = new Set([
  "type",
  "description",
  "enum",
  "pattern",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "items",
  "minItems",
  "maxItems",
  "properties",
  "required",
  "additionalProperties",
]);
const CARD_KEYS = new Set<string>(CARD_LANGS);

const SERVICE_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ISSUER_PLACEHOLDER_RE = /^UNVERIFIED:[a-z0-9][a-z0-9_-]{0,63}$/;
const SCOPE_RE = /^[\x21\x23-\x5B\x5D-\x7E]{1,128}$/;
const RESULT_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const ARG_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9][a-z0-9-]{0,57}[a-z0-9]|xn--[a-z0-9])$/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const URL_PATH_RE = /^\/[A-Za-z0-9._~/-]*$/;
const ENGLISH_SHOP_RE = /\bshops?\b/i;

const LOCAL_TLDS = new Set([
  "localhost",
  "local",
  "localdomain",
  "internal",
  "arpa",
  "lan",
  "home",
  "corp",
  "intranet",
]);

const RESERVED_ARG_NAMES = new Set(["__proto__", "prototype", "constructor"]);

const CREDENTIAL_KEY_PARTS = [
  "secret",
  "apikey",
  "token",
  "password",
  "passwd",
  "clientid",
  "privatekey",
  "accesskey",
  "credential",
  "authorization",
  "bearer",
  "cookie",
] as const;

const THAI_POLITE_PARTICLES = ["ค่ะ", "คะ", "ครับ"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertOnlyKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>, label: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`catalog: unknown field ${label}.${key}`);
    }
  }
}

function hasControlOrBom(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0xfeff) return true;
  }
  return false;
}

function isTrimmed(value: string): boolean {
  return value.length > 0 && value.trim() === value;
}

function charCount(value: string): number {
  return [...value].length;
}

function assertText(value: unknown, label: string, maxChars: number): string {
  if (typeof value !== "string" || !isTrimmed(value) || hasControlOrBom(value)) {
    throw new Error(`catalog: invalid ${label}`);
  }
  if (charCount(value) > maxChars) {
    throw new Error(`catalog: ${label} exceeds ${maxChars} characters`);
  }
  return value;
}

function isSafeInt(value: unknown, ptr: string, floatPaths?: ReadonlySet<string>): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && !Object.is(value, -0) && !floatPaths?.has(ptr);
}

function isSafeNonNegInt(value: unknown, ptr: string, floatPaths?: ReadonlySet<string>): value is number {
  return isSafeInt(value, ptr, floatPaths) && value >= 0;
}

function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

/**
 * Walks a valid RFC 8259 JSON string and returns the set of JSON Pointer paths whose raw numeric token
 * used floating-point / exponent syntax (`.`, `e`, `E`) or `-0`, matching `serde_json`'s integer checks.
 */
function collectFloatLiteralPaths(json: string): Set<string> {
  const floats = new Set<string>();
  const len = json.length;
  let i = 0;

  const skipWs = () => {
    while (i < len) {
      const c = json.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i += 1;
      else break;
    }
  };

  const scanString = (): string => {
    const start = i;
    i += 1; // opening '"'
    while (i < len) {
      const c = json.charCodeAt(i);
      if (c === 0x5c) {
        i += 2;
      } else if (c === 0x22) {
        i += 1;
        return JSON.parse(json.slice(start, i)) as string;
      } else {
        i += 1;
      }
    }
    throw new Error("catalog: invalid JSON");
  };

  const scanValue = (ptr: string): void => {
    skipWs();
    if (i >= len) return;
    const ch = json[i];
    if (ch === "{") {
      i += 1;
      skipWs();
      if (json[i] === "}") {
        i += 1;
        return;
      }
      while (i < len) {
        skipWs();
        const key = scanString();
        skipWs();
        i += 1; // ':'
        scanValue(`${ptr}/${escapeJsonPointer(key)}`);
        skipWs();
        if (json[i] === ",") {
          i += 1;
          continue;
        }
        if (json[i] === "}") {
          i += 1;
          return;
        }
        return;
      }
    } else if (ch === "[") {
      i += 1;
      skipWs();
      if (json[i] === "]") {
        i += 1;
        return;
      }
      let idx = 0;
      while (i < len) {
        scanValue(`${ptr}/${idx}`);
        idx += 1;
        skipWs();
        if (json[i] === ",") {
          i += 1;
          continue;
        }
        if (json[i] === "]") {
          i += 1;
          return;
        }
        return;
      }
    } else if (ch === '"') {
      scanString();
    } else if (ch === "t") {
      i += 4;
    } else if (ch === "f") {
      i += 5;
    } else if (ch === "n") {
      i += 4;
    } else {
      const start = i;
      while (i < len) {
        const c = json[i];
        if (c && /[0-9eE.+-]/.test(c)) i += 1;
        else break;
      }
      const token = json.slice(start, i);
      if (token.includes(".") || token.includes("e") || token.includes("E") || token === "-0") {
        floats.add(ptr);
      } else {
        floats.delete(ptr);
      }
    }
  };

  scanValue("");
  return floats;
}

const NON_PORTABLE_REGEX_ESCAPES = new Set(["d", "D", "w", "W", "s", "S", "b", "B", "A", "z", "p", "P"]);

/**
 * Checks that `pattern` stays inside the portable linear regex subset shared by JS `RegExp` and Rust `regex`:
 * refuses lookarounds, inline flags, backreferences (`\1`-`\9`, `\k<...>`), Unicode-vs-ASCII divergent or
 * Rust-only shorthand escapes (`\d`/`\D`/`\w`/`\W`/`\s`/`\S`/`\b`/`\B`/`\A`/`\z`/`\p`/`\P`), unescaped
 * leading `]` or nested `[` / set operators (`&&`, `--`, `~~`) in character classes, and unclosed classes.
 */
export function checkPortableRegex(pattern: string): string | null {
  let inClass = false;
  let classStart = false;
  let sawCaret = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) return "trailing escape";
      if (NON_PORTABLE_REGEX_ESCAPES.has(next)) {
        return `\\${next} is not permitted in portable regex patterns`;
      }
      if (!inClass && ((next >= "1" && next <= "9") || next === "k")) {
        return "backreferences are not permitted";
      }
      i += 1;
      classStart = false;
      continue;
    }
    if (inClass) {
      if (ch === "]") {
        if (classStart) {
          return "unescaped ] at start of character class; use \\]";
        }
        inClass = false;
        sawCaret = false;
      } else if (ch === "^" && classStart && !sawCaret) {
        sawCaret = true;
      } else if (ch === "[") {
        return "unescaped [ inside character class; use \\[";
      } else if ((ch === "&" || ch === "-" || ch === "~") && pattern[i + 1] === ch) {
        return "character-class set operators (&&, --, ~~) are not permitted";
      } else {
        classStart = false;
      }
      continue;
    }
    if (ch === "[") {
      inClass = true;
      classStart = true;
      sawCaret = false;
      continue;
    }
    if (ch === "(" && pattern[i + 1] === "?") {
      if (pattern[i + 2] !== ":") {
        return "only non-capturing (?:...) groups are permitted";
      }
    }
  }
  if (inClass) return "unclosed character class";
  return null;
}

/** Whether `issuer` is an explicit unverified placeholder (`UNVERIFIED:<slug>`), accepted only while state is not `on`. */
export function isIssuerPlaceholder(issuer: string): boolean {
  return ISSUER_PLACEHOLDER_RE.test(issuer);
}

/** Whether `host` is a canonical lowercase public DNS host (no IPv4/IPv6, no local/reserved domain, no port or userinfo). */
export function isValidPublicHost(host: string): boolean {
  if (host.length === 0 || host.length > MAX_HOST_LEN) return false;
  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length === 0 || label.length > MAX_HOST_LABEL_LEN || !HOST_LABEL_RE.test(label)) {
      return false;
    }
  }
  const tld = labels[labels.length - 1];
  if (!tld || !TLD_RE.test(tld) || LOCAL_TLDS.has(tld)) return false;
  return true;
}

/** Parses a strict HTTPS URL with no userinfo, port, query, fragment, backslash or dot-segments, on a public non-IP host. */
function parseStrictHttpsUrl(value: unknown, label: string): { url: string; host: string; path: string } {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_URL_LEN) {
    throw new Error(`catalog: invalid ${label}`);
  }
  if (!value.startsWith("https://") || hasControlOrBom(value)) {
    throw new Error(`catalog: ${label} must be https`);
  }
  if (/\s/.test(value) || value.includes("\\") || value.includes("?") || value.includes("#")) {
    throw new Error(`catalog: ${label} forbids whitespace, backslashes, queries and fragments`);
  }
  const rest = value.slice("https://".length);
  const slash = rest.indexOf("/");
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? "" : rest.slice(slash);
  if (
    authority.length === 0 ||
    authority.includes("@") ||
    authority.includes(":") ||
    authority.includes("[") ||
    authority.includes("]")
  ) {
    throw new Error(`catalog: ${label} forbids userinfo, ports and IP literals`);
  }
  if (!isValidPublicHost(authority)) {
    throw new Error(`catalog: ${label} has invalid or local host ${authority}`);
  }
  if (path.length > 0) {
    if (!URL_PATH_RE.test(path) || path.includes("//")) {
      throw new Error(`catalog: ${label} has invalid path`);
    }
    const segments = path.slice(1).split("/");
    if (segments.some((seg) => seg === "." || seg === "..")) {
      throw new Error(`catalog: ${label} forbids dot path segments`);
    }
  }
  return { url: value, host: authority, path };
}

/** Whether `date` is an exact `YYYY-MM-DD` real Gregorian calendar date. */
export function isValidDate(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const limit = daysInMonth[month - 1];
  return limit !== undefined && day <= limit;
}

/** Whether `text` contains a standalone Thai polite particle (`ค่ะ`, `คะ`, `ครับ`, not followed by another Thai character). */
export function hasThaiPoliteParticle(text: string): boolean {
  for (const particle of THAI_POLITE_PARTICLES) {
    let at = text.indexOf(particle);
    while (at !== -1) {
      const next = text.codePointAt(at + particle.length);
      if (next === undefined || next < 0x0e00 || next > 0x0e7f) {
        return true;
      }
      at = text.indexOf(particle, at + 1);
    }
  }
  return false;
}

/** Whether English card text uses the retired word "shop". */
export function hasEnglishShopWord(text: string): boolean {
  return ENGLISH_SHOP_RE.test(text);
}

/** Whether a parameter or fixed-argument name looks like a secret, key, token or client id. */
export function isCredentialFieldName(name: string): boolean {
  const norm = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return CREDENTIAL_KEY_PARTS.some((part) => norm.includes(part));
}

function assertValidArgName(name: string, label: string): void {
  if (
    name.length === 0 ||
    name.length > MAX_ARG_NAME_LEN ||
    !ARG_NAME_RE.test(name) ||
    RESERVED_ARG_NAMES.has(name) ||
    isCredentialFieldName(name)
  ) {
    throw new Error(`catalog: invalid or forbidden argument name ${label}.${name}`);
  }
}

function parseNote(raw: unknown, label: string): Note {
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  assertOnlyKeys(raw, NOTE_KEYS, label);
  const text = assertText(raw.text, `${label}.text`, MAX_NOTE_TEXT_LEN);
  const { url: source } = parseStrictHttpsUrl(raw.source, `${label}.source`);
  if (typeof raw.readAt !== "string" || !isValidDate(raw.readAt)) {
    throw new Error(`catalog: ${label}.readAt is missing or impossible`);
  }
  return Object.freeze({ text, source, readAt: raw.readAt });
}

function parsePropertySchema(
  raw: unknown,
  label: string,
  depth: number,
  ptr: string,
  floatPaths?: ReadonlySet<string>,
): PropertySchema {
  if (depth > MAX_SCHEMA_DEPTH) throw new Error(`catalog: ${label} exceeds max schema depth`);
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  assertOnlyKeys(raw, PROPERTY_KEYS, label);
  if (typeof raw.type !== "string" || !PROPERTY_TYPES.includes(raw.type as PropertyType)) {
    throw new Error(`catalog: ${label}.type is invalid`);
  }
  const type = raw.type as PropertyType;

  let description: string | undefined;
  if (raw.description !== undefined) {
    description = assertText(raw.description, `${label}.description`, MAX_DESCRIPTION_CHARS);
  }

  let enumValues: readonly EnumPrimitive[] | undefined;
  if (raw.enum !== undefined) {
    if (type === "array" || type === "object") {
      throw new Error(`catalog: ${label}.enum is only allowed on scalar types`);
    }
    if (!Array.isArray(raw.enum) || raw.enum.length === 0) {
      throw new Error(`catalog: ${label}.enum must be a non-empty array`);
    }
    const seen = new Set<string>();
    const checked: EnumPrimitive[] = [];
    for (let idx = 0; idx < raw.enum.length; idx += 1) {
      const item = raw.enum[idx];
      if (type === "string") {
        if (typeof item !== "string" || hasControlOrBom(item)) throw new Error(`catalog: ${label}.enum entry invalid`);
      } else if (type === "integer") {
        if (!isSafeInt(item, `${ptr}/enum/${idx}`, floatPaths)) {
          throw new Error(`catalog: ${label}.enum entry must be an integer`);
        }
      } else if (type === "number") {
        if (typeof item !== "number" || !Number.isFinite(item)) {
          throw new Error(`catalog: ${label}.enum entry must be a finite number`);
        }
      } else if (typeof item !== "boolean") {
        throw new Error(`catalog: ${label}.enum entry must be a boolean`);
      }
      const key = `${typeof item}:${typeof item === "number" ? canonicalNumber(item) : JSON.stringify(item)}`;
      if (seen.has(key)) throw new Error(`catalog: ${label}.enum has duplicate value`);
      seen.add(key);
      checked.push(item);
    }
    enumValues = Object.freeze(checked);
  }

  let pattern: string | undefined;
  if (raw.pattern !== undefined) {
    if (type !== "string") throw new Error(`catalog: ${label}.pattern is only allowed on strings`);
    if (typeof raw.pattern !== "string" || raw.pattern.length === 0 || hasControlOrBom(raw.pattern)) {
      throw new Error(`catalog: ${label}.pattern is invalid`);
    }
    const regexProblem = checkPortableRegex(raw.pattern);
    if (regexProblem !== null) {
      throw new Error(`catalog: ${label}.pattern is not portable (${regexProblem})`);
    }
    try {
      new RegExp(raw.pattern);
    } catch {
      throw new Error(`catalog: ${label}.pattern is not a valid regex`);
    }
    pattern = raw.pattern;
  }

  let minLength: number | undefined;
  if (raw.minLength !== undefined) {
    if (type !== "string" || !isSafeNonNegInt(raw.minLength, `${ptr}/minLength`, floatPaths)) {
      throw new Error(`catalog: ${label}.minLength is invalid`);
    }
    minLength = raw.minLength;
  }

  let maxLength: number | undefined;
  if (raw.maxLength !== undefined) {
    if (type !== "string" || !isSafeNonNegInt(raw.maxLength, `${ptr}/maxLength`, floatPaths)) {
      throw new Error(`catalog: ${label}.maxLength is invalid`);
    }
    maxLength = raw.maxLength;
  }
  if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
    throw new Error(`catalog: ${label}.minLength exceeds maxLength`);
  }

  let minimum: number | undefined;
  if (raw.minimum !== undefined) {
    if (type === "integer") {
      if (!isSafeInt(raw.minimum, `${ptr}/minimum`, floatPaths)) {
        throw new Error(`catalog: ${label}.minimum must be an integer`);
      }
    } else if (type === "number") {
      if (typeof raw.minimum !== "number" || !Number.isFinite(raw.minimum)) {
        throw new Error(`catalog: ${label}.minimum must be a finite number`);
      }
    } else {
      throw new Error(`catalog: ${label}.minimum is only allowed on numeric types`);
    }
    minimum = raw.minimum;
  }

  let maximum: number | undefined;
  if (raw.maximum !== undefined) {
    if (type === "integer") {
      if (!isSafeInt(raw.maximum, `${ptr}/maximum`, floatPaths)) {
        throw new Error(`catalog: ${label}.maximum must be an integer`);
      }
    } else if (type === "number") {
      if (typeof raw.maximum !== "number" || !Number.isFinite(raw.maximum)) {
        throw new Error(`catalog: ${label}.maximum must be a finite number`);
      }
    } else {
      throw new Error(`catalog: ${label}.maximum is only allowed on numeric types`);
    }
    maximum = raw.maximum;
  }
  if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
    throw new Error(`catalog: ${label}.minimum exceeds maximum`);
  }

  let items: PropertySchema | undefined;
  let minItems: number | undefined;
  let maxItems: number | undefined;
  if (type === "array") {
    if (raw.items === undefined) throw new Error(`catalog: ${label}.items is required for array`);
    items = parsePropertySchema(raw.items, `${label}.items`, depth + 1, `${ptr}/items`, floatPaths);
    if (raw.minItems !== undefined) {
      if (!isSafeNonNegInt(raw.minItems, `${ptr}/minItems`, floatPaths)) {
        throw new Error(`catalog: ${label}.minItems is invalid`);
      }
      minItems = raw.minItems;
    }
    if (raw.maxItems !== undefined) {
      if (!isSafeNonNegInt(raw.maxItems, `${ptr}/maxItems`, floatPaths)) {
        throw new Error(`catalog: ${label}.maxItems is invalid`);
      }
      maxItems = raw.maxItems;
    }
    if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
      throw new Error(`catalog: ${label}.minItems exceeds maxItems`);
    }
  } else if (raw.items !== undefined || raw.minItems !== undefined || raw.maxItems !== undefined) {
    throw new Error(`catalog: ${label} array keywords are only allowed on arrays`);
  }

  let properties: Readonly<Record<string, PropertySchema>> | undefined;
  let required: readonly string[] | undefined;
  let additionalProperties: false | undefined;
  if (type === "object") {
    const nested = parseObjectSchemaFields(raw, label, depth, ptr, floatPaths);
    properties = nested.properties;
    required = nested.required;
    additionalProperties = false;
  } else if (raw.properties !== undefined || raw.required !== undefined || raw.additionalProperties !== undefined) {
    throw new Error(`catalog: ${label} object keywords are only allowed on objects`);
  }

  return Object.freeze({
    type,
    ...(description !== undefined ? { description } : {}),
    ...(enumValues !== undefined ? { enum: enumValues } : {}),
    ...(pattern !== undefined ? { pattern } : {}),
    ...(minLength !== undefined ? { minLength } : {}),
    ...(maxLength !== undefined ? { maxLength } : {}),
    ...(minimum !== undefined ? { minimum } : {}),
    ...(maximum !== undefined ? { maximum } : {}),
    ...(items !== undefined ? { items } : {}),
    ...(minItems !== undefined ? { minItems } : {}),
    ...(maxItems !== undefined ? { maxItems } : {}),
    ...(properties !== undefined ? { properties } : {}),
    ...(required !== undefined ? { required } : {}),
    ...(additionalProperties !== undefined ? { additionalProperties } : {}),
  });
}

function parseObjectSchemaFields(
  raw: Record<string, unknown>,
  label: string,
  depth: number,
  ptr: string,
  floatPaths?: ReadonlySet<string>,
): { properties: Readonly<Record<string, PropertySchema>>; required: readonly string[] } {
  if (raw.additionalProperties !== false) {
    throw new Error(`catalog: ${label}.additionalProperties must be false`);
  }
  if (!isRecord(raw.properties)) {
    throw new Error(`catalog: ${label}.properties must be an object`);
  }
  const properties: Record<string, PropertySchema> = Object.create(null) as Record<string, PropertySchema>;
  const propNames = new Set<string>();
  for (const key of Object.keys(raw.properties)) {
    assertValidArgName(key, `${label}.properties`);
    properties[key] = parsePropertySchema(
      raw.properties[key],
      `${label}.properties.${key}`,
      depth + 1,
      `${ptr}/properties/${escapeJsonPointer(key)}`,
      floatPaths,
    );
    propNames.add(key);
  }
  const required: string[] = [];
  if (raw.required !== undefined) {
    if (!Array.isArray(raw.required)) throw new Error(`catalog: ${label}.required must be an array`);
    const seenReq = new Set<string>();
    for (const item of raw.required) {
      if (typeof item !== "string" || !propNames.has(item) || seenReq.has(item)) {
        throw new Error(`catalog: ${label}.required entry is unknown or duplicate`);
      }
      seenReq.add(item);
      required.push(item);
    }
  }
  return { properties: Object.freeze(properties), required: Object.freeze(required) };
}

function parseInputSchema(raw: unknown, label: string, ptr: string, floatPaths?: ReadonlySet<string>): InputSchema {
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  assertOnlyKeys(raw, INPUT_KEYS, label);
  if (raw.type !== "object") throw new Error(`catalog: ${label}.type must be object`);
  const { properties, required } = parseObjectSchemaFields(raw, label, 0, ptr, floatPaths);
  return Object.freeze({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  });
}

function parseFixedValue(raw: unknown, label: string, depth: number): JsonValue {
  if (depth > MAX_SCHEMA_DEPTH) throw new Error(`catalog: ${label} exceeds max depth`);
  if (raw === null || typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) throw new Error(`catalog: ${label} must be finite`);
    return raw;
  }
  if (typeof raw === "string") {
    if (hasControlOrBom(raw)) throw new Error(`catalog: ${label} contains control characters`);
    return raw;
  }
  if (Array.isArray(raw)) {
    return Object.freeze(raw.map((entry, idx) => parseFixedValue(entry, `${label}[${idx}]`, depth + 1)));
  }
  if (isRecord(raw)) {
    const out: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const key of Object.keys(raw)) {
      assertValidArgName(key, label);
      out[key] = parseFixedValue(raw[key], `${label}.${key}`, depth + 1);
    }
    return Object.freeze(out);
  }
  throw new Error(`catalog: ${label} has unsupported value`);
}

function parseFixedObject(
  raw: unknown,
  inputProps: Readonly<Record<string, PropertySchema>>,
  label: string,
): Readonly<Record<string, JsonValue>> {
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  const out: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
  for (const key of Object.keys(raw)) {
    assertValidArgName(key, label);
    if (Object.hasOwn(inputProps, key)) {
      throw new Error(`catalog: ${label}.${key} overlaps with input`);
    }
    out[key] = parseFixedValue(raw[key], `${label}.${key}`, 1);
  }
  return Object.freeze(out);
}

function parseCard(raw: unknown, label: string): CardText {
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  assertOnlyKeys(raw, CARD_KEYS, label);
  const en = assertText(raw.en, `${label}.en`, MAX_CARD_CHARS);
  if (hasEnglishShopWord(en)) {
    throw new Error(`catalog: ${label}.en must not say "shop"`);
  }
  const th = assertText(raw.th, `${label}.th`, MAX_CARD_CHARS);
  if (hasThaiPoliteParticle(th)) {
    throw new Error(`catalog: ${label}.th must not contain Thai polite particles`);
  }
  const ja = assertText(raw.ja, `${label}.ja`, MAX_CARD_CHARS);
  const ko = assertText(raw.ko, `${label}.ko`, MAX_CARD_CHARS);
  const zh = assertText(raw.zh, `${label}.zh`, MAX_CARD_CHARS);
  return Object.freeze({ en, th, ja, ko, zh });
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalNumber(n: number): string {
  return Object.is(n, -0) ? "0" : JSON.stringify(n);
}

function canonicalEnumValue(value: EnumPrimitive): string {
  if (typeof value === "number") return canonicalNumber(value);
  return JSON.stringify(value);
}

function canonicalPropertyJson(schema: PropertySchema): string {
  const parts: string[] = [];
  if (schema.type === "object") {
    parts.push(`"additionalProperties":false`);
  }
  if (schema.description !== undefined) {
    parts.push(`"description":${JSON.stringify(schema.description)}`);
  }
  if (schema.enum !== undefined) {
    parts.push(`"enum":[${schema.enum.map(canonicalEnumValue).join(",")}]`);
  }
  if (schema.items !== undefined) {
    parts.push(`"items":${canonicalPropertyJson(schema.items)}`);
  }
  if (schema.maxItems !== undefined) {
    parts.push(`"maxItems":${canonicalNumber(schema.maxItems)}`);
  }
  if (schema.maxLength !== undefined) {
    parts.push(`"maxLength":${canonicalNumber(schema.maxLength)}`);
  }
  if (schema.maximum !== undefined) {
    parts.push(`"maximum":${canonicalNumber(schema.maximum)}`);
  }
  if (schema.minItems !== undefined) {
    parts.push(`"minItems":${canonicalNumber(schema.minItems)}`);
  }
  if (schema.minLength !== undefined) {
    parts.push(`"minLength":${canonicalNumber(schema.minLength)}`);
  }
  if (schema.minimum !== undefined) {
    parts.push(`"minimum":${canonicalNumber(schema.minimum)}`);
  }
  if (schema.pattern !== undefined) {
    parts.push(`"pattern":${JSON.stringify(schema.pattern)}`);
  }
  if (schema.properties !== undefined) {
    const props = schema.properties;
    const propKeys = Object.keys(props).sort(compareAscii);
    const entries: string[] = [];
    for (const k of propKeys) {
      const child = props[k];
      if (child !== undefined) {
        entries.push(`${JSON.stringify(k)}:${canonicalPropertyJson(child)}`);
      }
    }
    parts.push(`"properties":{${entries.join(",")}}`);
  }
  if (schema.required !== undefined && schema.required.length > 0) {
    parts.push(`"required":[${schema.required.map((r) => JSON.stringify(r)).join(",")}]`);
  }
  parts.push(`"type":${JSON.stringify(schema.type)}`);
  return `{${parts.join(",")}}`;
}

function canonicalInputJson(input: InputSchema): string {
  const propKeys = Object.keys(input.properties).sort(compareAscii);
  const entries: string[] = [];
  for (const k of propKeys) {
    const child = input.properties[k];
    if (child !== undefined) {
      entries.push(`${JSON.stringify(k)}:${canonicalPropertyJson(child)}`);
    }
  }
  const parts = [`"additionalProperties":false`, `"properties":{${entries.join(",")}}`];
  if (input.required.length > 0) {
    parts.push(`"required":[${input.required.map((r) => JSON.stringify(r)).join(",")}]`);
  }
  parts.push(`"type":"object"`);
  return `{${parts.join(",")}}`;
}

/** Canonical compact JSON of the model-visible part of a tool (`name`, `description`, `input`), matched by Rust. */
export function modelToolJson(tool: Pick<Tool, "serverName" | "description" | "input">): string {
  return `{"description":${JSON.stringify(tool.description)},"input":${canonicalInputJson(tool.input)},"name":${JSON.stringify(tool.serverName)}}`;
}

/** Total Unicode character count of every model-visible tool definition for a service. */
export function serviceToolChars(service: Pick<Service, "tools">): number {
  let total = 0;
  for (const tool of service.tools) {
    total += charCount(modelToolJson(tool));
  }
  return total;
}

function parseTool(raw: unknown, label: string, ptr: string, floatPaths?: ReadonlySet<string>): Tool {
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  assertOnlyKeys(raw, TOOL_KEYS, label);

  if (typeof raw.serverName !== "string" || !SERVER_NAME_RE.test(raw.serverName)) {
    throw new Error(`catalog: ${label}.serverName is invalid`);
  }
  const serverName = raw.serverName;

  if (typeof raw.class !== "string" || !TOOL_CLASSES.includes(raw.class as ToolClass)) {
    throw new Error(`catalog: ${label}.class is invalid`);
  }
  const toolClass = raw.class as ToolClass;

  if (typeof raw.enabled !== "boolean") {
    throw new Error(`catalog: ${label}.enabled must be boolean`);
  }
  const enabled = raw.enabled;

  const description = assertText(raw.description, `${label}.description`, MAX_DESCRIPTION_CHARS);
  const input = parseInputSchema(raw.input, `${label}.input`, `${ptr}/input`, floatPaths);
  const fixed = parseFixedObject(raw.fixed, input.properties, `${label}.fixed`);

  if (!Array.isArray(raw.resultFields)) {
    throw new Error(`catalog: ${label}.resultFields must be an array`);
  }
  const seenFields = new Set<string>();
  const resultFields: string[] = [];
  for (const field of raw.resultFields) {
    if (
      typeof field !== "string" ||
      field.length === 0 ||
      field.length > MAX_RESULT_FIELD_LEN ||
      !RESULT_FIELD_RE.test(field) ||
      seenFields.has(field)
    ) {
      throw new Error(`catalog: ${label}.resultFields entry is invalid or duplicate`);
    }
    seenFields.add(field);
    resultFields.push(field);
  }
  if (enabled && toolClass === "read" && resultFields.length === 0) {
    throw new Error(`catalog: ${label}.resultFields must be non-empty for enabled read tools`);
  }

  const card = parseCard(raw.card, `${label}.card`);

  return Object.freeze({
    serverName,
    class: toolClass,
    enabled,
    description,
    input,
    fixed,
    resultFields: Object.freeze(resultFields),
    card,
  });
}

function parseOptionalNote(raw: unknown, state: ServiceState, label: string): Note | null {
  if (raw === undefined || raw === null) {
    if (state !== "off") {
      throw new Error(`catalog: ${label} is required while state is ${state}`);
    }
    return null;
  }
  return parseNote(raw, label);
}

function parseService(raw: unknown, index: number, floatPaths?: ReadonlySet<string>): Service {
  const label = `services[${index}]`;
  const ptr = `/services/${index}`;
  if (!isRecord(raw)) throw new Error(`catalog: ${label} must be an object`);
  assertOnlyKeys(raw, SERVICE_KEYS, label);

  if (typeof raw.id !== "string" || !SERVICE_ID_RE.test(raw.id)) {
    throw new Error(`catalog: ${label}.id is invalid`);
  }
  const id = raw.id;
  const slabel = `service:${id}`;

  const name = assertText(raw.name, `${slabel}.name`, MAX_SERVICE_NAME_LEN);

  if (typeof raw.state !== "string" || !SERVICE_STATES.includes(raw.state as ServiceState)) {
    throw new Error(`catalog: ${slabel}.state is invalid`);
  }
  const state = raw.state as ServiceState;

  if (typeof raw.signIn !== "string" || !SIGN_IN_KINDS.includes(raw.signIn as SignInKind)) {
    throw new Error(`catalog: ${slabel}.signIn is invalid`);
  }
  const signIn = raw.signIn as SignInKind;

  if (!Array.isArray(raw.allowedHosts)) {
    throw new Error(`catalog: ${slabel}.allowedHosts must be an array`);
  }
  const hostSet = new Set<string>();
  const allowedHosts: string[] = [];
  for (const host of raw.allowedHosts) {
    if (typeof host !== "string" || !isValidPublicHost(host) || hostSet.has(host)) {
      throw new Error(`catalog: ${slabel}.allowedHosts entry is invalid or duplicate`);
    }
    hostSet.add(host);
    allowedHosts.push(host);
  }

  let address: string | null = null;
  if (raw.address === undefined || raw.address === null) {
    if (state !== "off") {
      throw new Error(`catalog: ${slabel}.address is required while state is ${state}`);
    }
  } else {
    const parsed = parseStrictHttpsUrl(raw.address, `${slabel}.address`);
    if (!hostSet.has(parsed.host)) {
      throw new Error(`catalog: ${slabel}.address host ${parsed.host} is not in allowedHosts`);
    }
    address = parsed.url;
  }

  if (typeof raw.issuer !== "string" || raw.issuer.length === 0) {
    throw new Error(`catalog: ${slabel}.issuer is required`);
  }
  if (isIssuerPlaceholder(raw.issuer)) {
    if (state === "on") {
      throw new Error(`catalog: ${slabel}.issuer cannot be a placeholder while state is on`);
    }
  } else {
    parseStrictHttpsUrl(raw.issuer, `${slabel}.issuer`);
  }
  const issuer = raw.issuer;

  if (!Array.isArray(raw.scopes)) {
    throw new Error(`catalog: ${slabel}.scopes must be an array`);
  }
  const seenScopes = new Set<string>();
  const scopes: string[] = [];
  for (const scope of raw.scopes) {
    if (typeof scope !== "string" || !SCOPE_RE.test(scope) || seenScopes.has(scope)) {
      throw new Error(`catalog: ${slabel}.scopes entry is invalid or duplicate`);
    }
    seenScopes.add(scope);
    scopes.push(scope);
  }
  if (state !== "off" && scopes.length === 0) {
    throw new Error(`catalog: ${slabel}.scopes must be non-empty while state is ${state}`);
  }

  const planNote = parseOptionalNote(raw.planNote, state, `${slabel}.planNote`);
  const termsNote = parseOptionalNote(raw.termsNote, state, `${slabel}.termsNote`);
  const dataNote = parseOptionalNote(raw.dataNote, state, `${slabel}.dataNote`);

  if (!Array.isArray(raw.tools)) {
    throw new Error(`catalog: ${slabel}.tools must be an array`);
  }
  const seenTools = new Set<string>();
  const tools: Tool[] = [];
  for (let i = 0; i < raw.tools.length; i += 1) {
    const tool = parseTool(raw.tools[i], `${slabel}.tools[${i}]`, `${ptr}/tools/${i}`, floatPaths);
    if (seenTools.has(tool.serverName)) {
      throw new Error(`catalog: ${slabel} defines tool ${tool.serverName} more than once`);
    }
    seenTools.add(tool.serverName);
    tools.push(tool);
  }

  const service: Service = Object.freeze({
    id,
    name,
    state,
    address,
    allowedHosts: Object.freeze(allowedHosts),
    issuer,
    signIn,
    scopes: Object.freeze(scopes),
    planNote,
    termsNote,
    dataNote,
    tools: Object.freeze(tools),
  });

  if (serviceToolChars(service) >= MAX_SERVICE_TOOLS_CHARS) {
    throw new Error(`catalog: ${slabel} tool definitions must stay under ${MAX_SERVICE_TOOLS_CHARS} characters`);
  }

  return service;
}

function parseCatalogWithPaths(raw: unknown, floatPaths?: ReadonlySet<string>): Catalog {
  if (!isRecord(raw)) throw new Error("catalog: root must be an object");
  assertOnlyKeys(raw, ROOT_KEYS, "root");
  if (!isSafeInt(raw.version, "/version", floatPaths) || raw.version !== CATALOG_VERSION) {
    throw new Error("catalog: unsupported version");
  }
  if (!Array.isArray(raw.services) || raw.services.length === 0) {
    throw new Error("catalog: services must be a non-empty array");
  }

  const seenIds = new Set<string>();
  const services: Service[] = [];
  for (let i = 0; i < raw.services.length; i += 1) {
    const service = parseService(raw.services[i], i, floatPaths);
    if (seenIds.has(service.id)) {
      throw new Error(`catalog: duplicate service id ${service.id}`);
    }
    seenIds.add(service.id);
    services.push(service);
  }

  return Object.freeze({
    version: CATALOG_VERSION,
    services: Object.freeze(services),
  });
}

/** Validates and freezes a parsed catalogue object, failing closed on any broken or unknown field. */
export function parseCatalog(raw: unknown): Catalog {
  return parseCatalogWithPaths(raw);
}

/** Parses and validates a raw JSON catalogue string. */
export function parseCatalogJson(json: string): Catalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("catalog: invalid JSON");
  }
  const floatPaths = collectFloatLiteralPaths(json);
  return parseCatalogWithPaths(parsed, floatPaths);
}

/** The built-in reviewed catalogue loaded from `src/catalog.json`. */
export const CATALOG: Catalog = parseCatalog(rawCatalog);

/** Finds a service by exact id, or null when unlisted. */
export function findService(serviceId: string, catalog: Catalog = CATALOG): Service | null {
  return catalog.services.find((s) => s.id === serviceId) ?? null;
}

/** Finds a tool by exact service id and exact serverName, or null when unlisted. */
export function findTool(serviceId: string, toolName: string, catalog: Catalog = CATALOG): Tool | null {
  const service = findService(serviceId, catalog);
  if (!service) return null;
  return service.tools.find((t) => t.serverName === toolName) ?? null;
}

/** Returns `"read"`, `"write"`, or `"never"` for `(serviceId, toolName)`.
 *  An unknown service, an unknown tool, a service in `"off"` state, or a tool with `enabled: false` always gives `"never"`. */
export function classOf(serviceId: string, toolName: string, catalog: Catalog = CATALOG): ToolAccess {
  if (serviceId.length === 0 || toolName.length === 0) return "never";
  const service = findService(serviceId, catalog);
  if (!service || service.state === "off") return "never";
  const tool = service.tools.find((t) => t.serverName === toolName);
  if (!tool || !tool.enabled) return "never";
  return tool.class;
}
