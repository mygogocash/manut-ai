// Context-gated `@` file mentions for coding chats, strictly confined to the opened lane folder.
// Fail-closed: missing/invalid workspace roots, path traversals, control/bidi characters, `.git`,
// `node_modules`, environment files (`.env*`, `.dev.vars*`), private keys, and credential files are always refused.
import { maskSecrets } from "@manut/mask-secrets";
import { codeRanges } from "../chat/parts/skillTokens";
import { rankFiles, relativeFile } from "../code/fileRead";

/** Maximum raw entries examined from a folder listing before bounding. */
export const AT_FILES_MAX_CANDIDATES = 20_000;
/** Maximum suggestions shown in the `@` file dropdown at once. */
export const AT_FILES_MAX_RESULTS = 12;
/** Maximum query length accepted after `@`. */
export const AT_FILE_QUERY_MAX = 256;
/** Maximum accepted relative path length. */
export const AT_FILE_PATH_MAX = 4096;

/** C0, DEL, C1, and Unicode bidi override/isolate control characters refused in paths and queries. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const QUOTED_MENTION = /(?:^|\s)@"([^"\r\n]*)$/;
const PLAIN_MENTION = /(?:^|\s)@([\p{L}\p{M}\p{N}._/\-+[\]()]*)$/u;

const BLOCKED_DIR_SEGMENTS = new Set([".git", ".ssh", ".aws", ".gnupg", ".kube", "node_modules", "secrets", "credentials"]);
const BLOCKED_BASENAME_PREFIXES = [".env", ".dev.vars", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"] as const;
const BLOCKED_BASENAMES = new Set([".npmrc", ".netrc", ".pypirc", ".dockercfg", ".htpasswd", ".pgpass"]);
const BLOCKED_KEY_EXTS = [".pem", ".key", ".p8", ".p12", ".pfx", ".jks", ".keystore", ".kdbx", ".ovpn", ".ppk"] as const;
const BACKUP_SUFFIX = /(?:~|\.(?:bak|old|orig|backup|tmp|swp))+$/i;

/** Normalize a POSIX (`/a/b`) or Windows (`C:\a\b`, `C:/a/b`) absolute workspace root, or return null if invalid. */
function normalizeWorkspaceRoot(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > AT_FILE_PATH_MAX || CONTROL_CHARS.test(trimmed)) return null;

  // POSIX absolute root (rejects bare `/`, UNC `//server/share`, and backslashes).
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.includes("\\")) return null;
    const stripped = trimmed.replace(/\/+$/, "");
    if (!stripped || stripped === "/") return null;
    const parts = stripped.slice(1).split("/");
    if (parts.some((seg) => !seg || seg === "." || seg === "..")) return null;
    return `/${parts.join("/")}`;
  }

  // Windows drive-letter root (`C:\folder` or `C:/folder`; rejects bare `C:`, `C:\`, UNC `\\server\share`).
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    const norm = trimmed.replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm.length <= 2) return null;
    const rest = norm.slice(3);
    if (!rest) return null;
    const parts = rest.split("/");
    if (parts.some((seg) => !seg || seg === "." || seg === ".." || seg.includes(":"))) return null;
    return `${norm.slice(0, 2)}/${parts.join("/")}`;
  }

  return null;
}

/** True when `path` points to an environment file, private key, credential/secret file, or sensitive folder. */
export function isSecretFilePath(path: string): boolean {
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i].toLowerCase();
    if (BLOCKED_DIR_SEGMENTS.has(seg)) return true;
    if (i > 0 && parts[i - 1].toLowerCase() === ".docker" && seg === "config.json") return true;
    if (i === parts.length - 1) {
      if (BLOCKED_BASENAME_PREFIXES.some((prefix) => seg.startsWith(prefix))) return true;
      if (seg.includes("credential") || seg.includes("secret")) return true;
      if (BLOCKED_BASENAMES.has(seg)) return true;
      if (/^service[-_]?account.*\.json$/.test(seg)) return true;
      const stem = seg.replace(BACKUP_SUFFIX, "");
      if (BLOCKED_KEY_EXTS.some((ext) => seg.endsWith(ext) || stem.endsWith(ext))) return true;
    }
  }
  return false;
}

function isPlainSafeRelative(path: string): boolean {
  if (!path || path.length > AT_FILE_PATH_MAX || CONTROL_CHARS.test(path) || path.includes('"')) return false;
  if (path.startsWith("/") || path.startsWith("~") || path.includes("\\")) return false;
  if (!relativeFile(path)) return false;
  if (isSecretFilePath(path)) return false;
  if (maskSecrets(path) !== path) return false;
  return true;
}

/** Fail-closed check that `path` is a non-secret relative file strictly inside `workspaceDir`. */
export function isSafeWorkspaceFile(workspaceDir: string | null | undefined, path: string): boolean {
  return normalizeWorkspaceRoot(workspaceDir) !== null && isPlainSafeRelative(path);
}

/** Return unique, strictly workspace-confined, non-secret relative paths from `candidates`, bounded to `AT_FILES_MAX_CANDIDATES`. */
export function sanitizeWorkspaceFiles(
  workspaceDir: string | null | undefined,
  candidates: readonly string[],
): string[] {
  if (normalizeWorkspaceRoot(workspaceDir) === null || !candidates.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const limit = Math.min(candidates.length, AT_FILES_MAX_CANDIDATES);
  for (let i = 0; i < limit; i += 1) {
    const path = candidates[i];
    if (!isPlainSafeRelative(path) || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

function insideRanges(ranges: readonly [number, number][], index: number): boolean {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function isInvalidQuery(query: string): boolean {
  return (
    query.length > AT_FILE_QUERY_MAX ||
    query.startsWith("/") ||
    query.startsWith("~") ||
    query.includes("\\") ||
    query.includes(":") ||
    query.includes("@") ||
    CONTROL_CHARS.test(query) ||
    query.split("/").some((seg) => seg === "..")
  );
}

/** Detect an active `@` file mention at `caret`: strictly at the start of text/line or after whitespace,
 *  outside code spans/fences, supporting Thai/CJK/Unicode and `@"quoted spaces` queries, and never
 *  firing inside emails, URLs, paths, or traversal queries. */
export function fileMentionAt(text: string, caret: number): { start: number; query: string; quoted: boolean } | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, end);

  const quotedMatch = QUOTED_MENTION.exec(before);
  if (quotedMatch) {
    const start = quotedMatch.index + (quotedMatch[0].startsWith("@") ? 0 : 1);
    if (insideRanges(codeRanges(text), start)) return null;
    const query = quotedMatch[1];
    if (isInvalidQuery(query)) return null;
    // Reject if the rest of the quoted segment before the closing quote/newline contains email/URL/escape chars.
    let tailEnd = end;
    while (tailEnd < text.length && text[tailEnd] !== '"' && text[tailEnd] !== "\r" && text[tailEnd] !== "\n") tailEnd += 1;
    const tail = text.slice(end, tailEnd);
    if (tail.includes("@") || tail.includes(":") || tail.includes("\\")) return null;
    return { start, query, quoted: true };
  }

  const plainMatch = PLAIN_MENTION.exec(before);
  if (!plainMatch) return null;
  const start = plainMatch.index + (plainMatch[0].startsWith("@") ? 0 : 1);
  if (insideRanges(codeRanges(text), start)) return null;

  // Reject if the token continues past the caret into an email or URL (e.g. `@user@host` or `@http://`).
  let tailEnd = end;
  while (tailEnd < text.length && !/\s/.test(text[tailEnd])) tailEnd += 1;
  const wholeToken = text.slice(start + 1, tailEnd);
  if (wholeToken.includes("@") || wholeToken.includes(":") || wholeToken.includes("\\")) return null;

  const query = plainMatch[1];
  if (isInvalidQuery(query)) return null;
  return { start, query, quoted: false };
}

/** Rank already-sanitized workspace files matching `query` (avoids re-sanitizing on every keystroke). */
export function matchSanitizedWorkspaceFiles(
  safePaths: readonly string[],
  query: string,
  recent: readonly string[] = [],
  limit = AT_FILES_MAX_RESULTS,
): string[] {
  if (!safePaths.length || isInvalidQuery(query)) return [];
  return rankFiles(safePaths, query, recent).slice(0, Math.max(0, limit));
}

/** Filter and rank strictly workspace-confined, non-secret files matching `query`. */
export function matchWorkspaceFiles(
  workspaceDir: string | null | undefined,
  candidates: readonly string[],
  query: string,
  recent: readonly string[] = [],
  limit = AT_FILES_MAX_RESULTS,
): string[] {
  if (isInvalidQuery(query)) return [];
  return matchSanitizedWorkspaceFiles(sanitizeWorkspaceFiles(workspaceDir, candidates), query, recent, limit);
}

/** Default highlighted option index when the person has not navigated the list:
 *  returns 0 only when a non-empty query is a prefix of the top item's file name or path;
 *  otherwise returns -1 so Enter sends normally while Arrow keys or Tab can still pick. */
export function defaultActiveFileIndex(items: readonly string[], query: string): number {
  const q = query.trim().toLowerCase();
  if (!q || !items.length) return -1;
  const top = items[0].toLowerCase();
  const slash = top.lastIndexOf("/");
  const base = slash >= 0 ? top.slice(slash + 1) : top;
  return base.startsWith(q) || top.startsWith(q) ? 0 : -1;
}

/** Replace the `@` mention spanning `[start, caret)` with `@<path> ` (or `@"<path>" ` when the path has spaces).
 *  Returns null if `path` is not a safe file inside `workspaceDir`. */
export function putFileMention(
  text: string,
  start: number,
  caret: number,
  path: string,
  workspaceDir: string | null | undefined,
  quoted = false,
): { text: string; caret: number } | null {
  if (!isSafeWorkspaceFile(workspaceDir, path)) return null;
  let end = Math.max(start, Math.min(caret, text.length));
  if (quoted) {
    let lineEnd = end;
    let firstQuote = -1;
    let quoteCount = 0;
    while (lineEnd < text.length && text[lineEnd] !== "\r" && text[lineEnd] !== "\n") {
      if (text[lineEnd] === '"') {
        if (firstQuote < 0) firstQuote = lineEnd;
        quoteCount += 1;
      }
      lineEnd += 1;
    }
    // Consume the closing quote only when quote parity on this line shows the `@"` mention is actually closed.
    if (firstQuote >= 0 && quoteCount % 2 === 1) {
      end = firstQuote + 1;
    } else {
      while (end < text.length && !/\s/.test(text[end])) end += 1;
    }
  } else {
    while (end < text.length && !/\s/.test(text[end])) end += 1;
  }
  const put = /\s/.test(path) ? `@"${path}" ` : `@${path} `;
  return {
    text: text.slice(0, start) + put + text.slice(end).replace(/^ /, ""),
    caret: start + put.length,
  };
}
