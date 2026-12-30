// Lifted from T3 Code (pingdotgg/t3code, packages/shared/src/telemetryScrub.ts, commit
// 3fd3773d7fbd77f9c52a99f2aea0563bd8cdb146), MIT License, Copyright (c) 2026 T3 Tools Inc.
//
// Adaptation for Manut AI: the four RegExp negative lookbehinds in the upstream source are replaced with explicit
// preceding-character boundary checks (advancing `lastIndex` by 1 on boundary rejection so overlapping occurrences are
// still found) for macOS 11 WKWebView compatibility (checked by bundleCompatibility.test.ts). Helper functions are
// exported for reuse by `scrub.ts`.

export const FEEDBACK_TEXT_MAX_CHARS = 300;

export const REDACTED = "[redacted]";

/** One half-open UTF-16 range `[start, end)` to replace with `REDACTED`. */
export type RedactSpan = readonly [start: number, end: number];

/** Escapes special RegExp syntax characters in a literal string. */
export const escapeRegExp = (value: string): string => value.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

export const TOKEN_PREFIX =
  /\b(?:AQ\.[A-Za-z0-9_.-]{8,}|(?:sk-|sk_(?:live|test)_|pk_(?:live|test)_|rk_(?:live|test)_|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|xapp-|npm_|hf_|re_|lin_api_|cfut_|AIza|AKIA|ASIA)[A-Za-z0-9_-]{8,})/gu;
export const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gu;
export const CREDENTIAL_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@\S+/giu;
export const EMAIL = /[A-Za-z0-9.!#$%&'*+=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gu;

// A URL's query and fragment can name a project, a user or a token, so only the address stays.
const URL_QUERY_OR_HASH = /(\b(?:https?|wss?|ftp):\/\/[^\s?#]+)[?#][^\s"`<>]*/giu;
// Scheme-less host/path URLs carrying query or fragment tokens (`example.com/api?api_key=secret`).
const SCHEMELESS_URL_QUERY_OR_HASH =
  /(\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+\/[^\s?#]*)[?#][^\s"`<>]*/giu;
// The same for an address that a known value already replaced.
const REDACTED_URL_QUERY_OR_HASH = /(\[redacted\])[?#][^\s"`<>]+/gu;

// Where an absolute path starts: `/a/`, `~/` or `~\`, `file://`, a drive, UNC, or a redacted known prefix.
const pathStart = (outside: string, includeRedactedPrefix: boolean): string =>
  includeRedactedPrefix
    ? String.raw`(?:/[^${outside}/]*/|~[\\/]|file://|[A-Za-z]:[\\/]|\\\\|\[redacted\][\\/])`
    : String.raw`(?:/[^${outside}/]*/|~[\\/]|file://|[A-Za-z]:[\\/]|\\\\)`;

// A path inside quotes, spaces included, up to the quote that opened it.
const buildQuotedPath = (includeRedactedPrefix: boolean): RegExp =>
  new RegExp(
    ['"', "'", "`"]
      .map((quote) => String.raw`${quote}${pathStart(`${quote}\n`, includeRedactedPrefix)}[^${quote}\n]*${quote}`)
      .join("|"),
    "gu",
  );

const QUOTED_PATH_WITH_REDACTED = buildQuotedPath(true);
const QUOTED_PATH_WITHOUT_REDACTED = buildQuotedPath(false);

// Unquoted path triggers without lookbehind: each carries the character class that must NOT stand immediately before
// the match, matching T3 Code's PATH_START rules.
const PATH_TRIGGER_REDACTED = { re: /\[redacted\](?=:\/\/|[\\/])(?::\/\/)?/gu, forbidBefore: null } as const;
const PATH_TRIGGERS_BASE: readonly { readonly re: RegExp; readonly forbidBefore: RegExp | null }[] = [
  { re: /\/[^\s/\\"'`<>(){},;:|]+\/(?=\S)/gu, forbidBefore: /[\w.:/~-]/u },
  { re: /~[\\/]/gu, forbidBefore: /[\w~-]/u },
  { re: /\bfile:\/\//gu, forbidBefore: null },
  { re: /\b[A-Za-z]:[\\/]/gu, forbidBefore: null },
  { re: /\\\\[^\s\\/]+\\/gu, forbidBefore: /[\w\\]/u },
];
const PATH_TRIGGERS_ALL = [PATH_TRIGGER_REDACTED, ...PATH_TRIGGERS_BASE];

// Runs last: a long run that already holds a redaction goes whole, whatever is left of it.
const LONG_RUN = /(?:[A-Za-z0-9_+=-]|\[redacted\])+/gu;
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/u;

const entropy = (value: string): number => {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    bits -= probability * Math.log2(probability);
  }
  return bits;
};

// Long identifiers such as tool names have few digits; keys, hashes and ids have many.
const looksRandom = (value: string): boolean =>
  (value.match(/\d/gu)?.length ?? 0) >= 2 && /[A-Za-z]/u.test(value) && entropy(value) >= 3.5;

/** Replaces the union of all `[start, end)` spans in `text` with `REDACTED`, merging overlaps so nothing leaks. */
export function redactSpans(text: string, spans: readonly RedactSpan[]): string {
  if (spans.length === 0) return text;
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let result = "";
  let at = 0;
  for (const [start, end] of sorted) {
    if (end <= start) continue;
    if (start < at) {
      at = Math.max(at, end);
      continue;
    }
    result += `${text.slice(at, start)}${REDACTED}`;
    at = end;
  }
  return result + text.slice(at);
}

/** Collects all `[start, end)` spans matching any regex in `patterns`. */
export function matchPatternSpans(text: string, patterns: readonly RegExp[]): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match.index !== undefined && match[0].length > 0) {
        spans.push([match.index, match.index + match[0].length]);
      }
    }
  }
  return spans;
}

/** Replaces the union of what the patterns match, so overlaps redact whole. */
const redactAll = (text: string, patterns: readonly RegExp[]): string =>
  redactSpans(text, matchPatternSpans(text, patterns));

/**
 * Collects spans for known sensitive values matched as whole ASCII words without RegExp lookbehind.
 * Advances `lastIndex` by 1 when a match fails the left boundary so an overlapping later match (such as
 * `ab-ab` in `xab-ab-ab`) is still found, matching upstream lookbehind semantics.
 */
function matchKnownWordSpans(text: string, values: readonly string[]): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const value of values) {
    const pattern = new RegExp(`${escapeRegExp(value)}(?![A-Za-z0-9_])`, "gu");
    let match: RegExpExecArray | null = pattern.exec(text);
    while (match !== null) {
      const start = match.index;
      if (start > 0 && ASCII_WORD_CHAR.test(text[start - 1]!)) {
        pattern.lastIndex = start + 1;
      } else {
        spans.push([start, start + match[0].length]);
      }
      match = pattern.exec(text);
    }
  }
  return spans;
}

type TextReplacement = readonly [start: number, end: number, replacement: string];

function applyReplacements(text: string, edits: readonly TextReplacement[]): string {
  if (edits.length === 0) return text;
  const sorted = [...edits].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let result = "";
  let at = 0;
  for (const [start, end, replacement] of sorted) {
    if (end < start || start < at) continue;
    result += `${text.slice(at, start)}${replacement}`;
    at = end;
  }
  return result + text.slice(at);
}

const IDENTITY_PROJECT = (value: string): string => value;

/**
 * Strips URL query strings and fragments (including `ws://`, `wss://`, `ftp://`, scheme-less URLs, and after a
 * redacted URL prefix), optionally matching against a 1-to-1 length-preserving projection (for fullwidth ASCII).
 */
export function stripUrlQueryAndHashProjected(
  text: string,
  project: (value: string) => string = IDENTITY_PROJECT,
): string {
  let current = text;

  const proj1 = project(current);
  const schemeEdits: TextReplacement[] = [];
  for (const match of proj1.matchAll(URL_QUERY_OR_HASH)) {
    const start = match.index;
    const prefix = match[1];
    if (start === undefined || !prefix) continue;
    schemeEdits.push([start + prefix.length, start + match[0].length, `?${REDACTED}`]);
  }
  current = applyReplacements(current, schemeEdits);

  const proj2 = project(current);
  const bareEdits: TextReplacement[] = [];
  for (const match of proj2.matchAll(SCHEMELESS_URL_QUERY_OR_HASH)) {
    const start = match.index;
    const prefix = match[1];
    if (start === undefined || !prefix) continue;
    if (start >= 3 && proj2.slice(start - 3, start) === "://") continue;
    if (start > 0 && /[A-Za-z0-9_@/-]/u.test(proj2[start - 1]!)) continue;
    const qStart = start + prefix.length;
    const qEnd = start + match[0].length;
    if (proj2.slice(qStart, qEnd) === `?${REDACTED}`) continue;
    bareEdits.push([qStart, qEnd, `?${REDACTED}`]);
  }
  current = applyReplacements(current, bareEdits);

  const proj3 = project(current);
  const redactedEdits: TextReplacement[] = [];
  for (const match of proj3.matchAll(REDACTED_URL_QUERY_OR_HASH)) {
    const start = match.index;
    const prefix = match[1];
    if (start === undefined || !prefix) continue;
    redactedEdits.push([start + prefix.length, start + match[0].length, ""]);
  }
  return applyReplacements(current, redactedEdits);
}

/** Strips URL query strings and fragments (including after a redacted URL prefix). */
export function stripUrlQueryAndHash(text: string): string {
  return stripUrlQueryAndHashProjected(text, IDENTITY_PROJECT);
}

/**
 * Replaces quoted paths and unquoted paths to end-of-line without RegExp lookbehind, matching against a 1-to-1
 * length-preserving projection so fullwidth ASCII paths cannot bypass redaction.
 */
export function redactPathsProjected(
  text: string,
  includeRedactedPrefix = true,
  project: (value: string) => string = IDENTITY_PROJECT,
): string {
  const quoted = includeRedactedPrefix ? QUOTED_PATH_WITH_REDACTED : QUOTED_PATH_WITHOUT_REDACTED;
  const triggers = includeRedactedPrefix ? PATH_TRIGGERS_ALL : PATH_TRIGGERS_BASE;

  const proj1 = project(text);
  const quotedEdits: TextReplacement[] = [];
  for (const match of proj1.matchAll(quoted)) {
    const start = match.index;
    if (start === undefined || match[0].length < 2) continue;
    quotedEdits.push([start + 1, start + match[0].length - 1, REDACTED]);
  }
  const withQuoted = applyReplacements(text, quotedEdits);

  const lines = withQuoted.split("\n");
  const projLines = project(withQuoted).split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const projLine = projLines[i] ?? line;
    let earliest = -1;
    for (const { re, forbidBefore } of triggers) {
      re.lastIndex = 0;
      let match: RegExpExecArray | null = re.exec(projLine);
      while (match !== null) {
        const at = match.index;
        if (earliest !== -1 && at >= earliest) break;
        const ok = forbidBefore === null || at === 0 || !forbidBefore.test(projLine[at - 1]!);
        if (ok) {
          earliest = at;
          break;
        }
        // Advance past the rejected start by one character so a valid path later on the same line is still found.
        re.lastIndex = at + 1;
        match = re.exec(projLine);
      }
    }
    if (earliest !== -1) {
      lines[i] = `${line.slice(0, earliest)}${REDACTED}`;
    }
  }
  return lines.join("\n");
}

/**
 * Replaces quoted paths and unquoted paths to end-of-line without RegExp lookbehind.
 * When `includeRedactedPrefix` is false, `[redacted]/...` is not treated as a path start (so a redacted
 * amount like `[redacted]/ชิ้น` does not wipe the rest of the line).
 */
export function redactPaths(text: string, includeRedactedPrefix = true): string {
  return redactPathsProjected(text, includeRedactedPrefix, IDENTITY_PROJECT);
}

/** Redacts long runs of 32+ characters matched against a 1-to-1 length-preserving projection. */
export function redactLongRunsProjected(
  text: string,
  project: (value: string) => string = IDENTITY_PROJECT,
): string {
  const proj = project(text);
  const spans: RedactSpan[] = [];
  for (const match of proj.matchAll(LONG_RUN)) {
    const start = match.index;
    const run = match[0];
    if (start === undefined) continue;
    if (run.length >= 32 && (run.includes(REDACTED) || looksRandom(run))) {
      spans.push([start, start + run.length]);
    }
  }
  return redactSpans(text, spans);
}

/** Redacts long runs of 32+ characters that either contain a prior redaction or look high-entropy random. */
export function redactLongRuns(text: string): string {
  return redactLongRunsProjected(text, IDENTITY_PROJECT);
}

/**
 * Removes anything shaped like a secret, email address, or URL with credentials,
 * values the server knows are private to this caller, then file paths, and caps
 * the result at `maxChars` characters. `cut` says whether any text was dropped
 * to fit, by the scan window or the cap.
 */
export function scrubFeedbackText(
  text: string,
  sensitive: readonly string[],
  maxChars = FEEDBACK_TEXT_MAX_CHARS,
): { readonly text: string; readonly cut: boolean } {
  // Bounds the scrubbing cost; the margin keeps a secret that crosses the cap whole.
  const window = maxChars * 4;
  let scrubbed = "";
  let next: string | undefined;
  let count = 0;
  for (const char of text) {
    if (count++ === window) {
      next = char;
      break;
    }
    scrubbed += char;
  }
  // Every pattern below stays within one line, so only a match in the line the window cut can
  // reach past it. No pattern saw that line's rest, so none of the line is kept.
  if (next !== undefined && next !== "\n") {
    scrubbed = `${scrubbed.slice(0, scrubbed.lastIndexOf("\n") + 1)}${REDACTED}`;
  }
  // Values under three characters would redact ordinary words. A value that holds line breaks is
  // matched line by line, every line however short, so no known value can match across lines.
  const knownValues = [
    ...new Set(
      sensitive
        .map((value) => value.trim())
        .filter((value) => value.length >= 3)
        .flatMap((value) => value.split("\n").map((line) => line.trim()))
        .filter((line) => line.length > 0),
    ),
  ];
  // Secrets and known values on the original text, before either can break the other's match.
  const spans = [
    ...matchPatternSpans(scrubbed, [CREDENTIAL_URL, TOKEN_PREFIX, JWT, EMAIL]),
    ...matchKnownWordSpans(scrubbed, knownValues),
  ];
  scrubbed = redactLongRuns(redactPaths(stripUrlQueryAndHash(redactSpans(scrubbed, spans))));
  const chars = Array.from(scrubbed);
  return {
    text: chars.slice(0, maxChars).join(""),
    cut: next !== undefined || chars.length > maxChars,
  };
}

export const scrubFeedback = (
  text: string,
  sensitive: readonly string[],
  maxChars = FEEDBACK_TEXT_MAX_CHARS,
): string => scrubFeedbackText(text, sensitive, maxChars).text;

const LOCAL_MODEL_PATH = /^(?:file:\/\/|~[\\/]|\.\.?[\\/]|\/|[A-Za-z]:[\\/]|\\\\)/u;
const MODEL_FILE = /[\\/][^\\/]+\.(?:gguf|ggml|safetensors|onnx|pt|pth|ckpt|bin)$/iu;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu;
// The shape ingest keeps for a raw model: one identifier, so no sentence fits.
const MODEL_ID = /^[A-Za-z0-9_$][A-Za-z0-9_.:/+@-]{0,127}$/u;

/**
 * A custom model name for Full telemetry, or undefined when it cannot be sent. Routed IDs such as
 * `openrouter/qwen/qwen3-coder` pass. A local path keeps only its file name. URLs and names
 * with spaces, unusual characters or a secret-shaped part are dropped whole.
 */
export function scrubModelId(model: string): string | undefined {
  let id = model.trim();
  if (URL_SCHEME.test(id) && !id.startsWith("file://")) return undefined;
  if (LOCAL_MODEL_PATH.test(id) || MODEL_FILE.test(id)) {
    id = id.replaceAll("\\", "/").replace(/\/+$/u, "");
    id = id.slice(id.lastIndexOf("/") + 1);
  }
  if (!MODEL_ID.test(id) || id.includes("..") || id.includes("://")) return undefined;
  return redactAll(id, [TOKEN_PREFIX, JWT, EMAIL]) === id ? id : undefined;
}

/** Error names and tags can be set by libraries and can contain arbitrary text. */
export function scrubErrorTag(name: unknown): string {
  if (typeof name !== "string" || !/^[A-Za-z_$][\w$.]{0,63}$/u.test(name)) return "Error";
  return redactAll(name, [TOKEN_PREFIX, JWT]) === name ? name : "Error";
}

// A stack location: V8 writes `at fn (location)` or `at location`, and Safari and Firefox write
// `fn@location`.
const STACK_LOCATION = /^(?:at (?:.*\()?|[^\s@]*@)(\S+?):(\d{1,7})(?::\d+)?\)?$/u;
// The shapes ingest keeps: a workspace source file or a bundle chunk.
const APP_FILE =
  /(?:^|\/)((?:apps|packages)\/[a-z0-9-]{1,40}\/src\/[A-Za-z0-9_./-]{1,160}|(?:dist|assets)\/[A-Za-z0-9._-]{1,120})$/u;

/**
 * The T3 Code frames of an error's stack as `file:line`, never its message. A message can hold
 * lines shaped like frames, such as a stack a tool printed, so it is cut out by its own text
 * first. Only the frame lines at the end of what is left are read.
 */
export function extractAppStackFrames(error: unknown, maxFrames = 8): string[] {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  let stack = error.stack;
  const message = typeof error.message === "string" ? error.message : "";
  const messageAt = message === "" ? -1 : stack.indexOf(message);
  if (messageAt !== -1) {
    stack = stack.slice(messageAt + message.length);
  } else if (message !== "" && !STACK_LOCATION.test(stack.split("\n", 1)[0]!.trim())) {
    // A V8 header whose message we cannot find: its lines cannot be told from frames.
    return [];
  }
  const lines = stack.split("\n").map((line) => line.trim().replaceAll("\\", "/"));
  while (lines.at(-1) === "") lines.pop();
  let lastNonStack = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!STACK_LOCATION.test(lines[i]!)) {
      lastNonStack = i;
      break;
    }
  }
  const first = lastNonStack + 1;
  const frames: string[] = [];
  for (const line of lines.slice(first)) {
    if (frames.length >= maxFrames) break;
    const [, location = "", row] = STACK_LOCATION.exec(line) ?? [];
    // Dependency frames are not ours. A global install keeps our own bundle under node_modules.
    if (location.includes("/node_modules/") && !location.includes("/node_modules/t3/dist/")) {
      continue;
    }
    const file = APP_FILE.exec(location.replace(/[?#].*$/u, ""))?.[1];
    if (file === undefined || file.includes("..")) continue;
    const frame = `${file}:${row}`;
    if (frames.at(-1) !== frame) frames.push(frame);
  }
  return frames;
}
