// Context-gated `@` file mentions for coding chats, strictly confined to the opened workspace folder.
// Fail-closed: missing/invalid workspace roots, path traversals, symlinks escaping the folder (or with
// unknown targets), `.git` metadata, and hidden environment/credential/key files are always refused.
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

/** Candidate entry supplied by a folder listing: either a workspace-relative path or structured metadata with symlink info. */
export type WorkspaceFileCandidate =
  | string
  | {
      readonly path: string;
      readonly realPath?: string;
      readonly isSymlink?: boolean;
    };

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const QUERY_CHAR = /^[A-Za-z0-9._/\-+[\]()]$/;
const SAFE_ENV_TEMPLATES = new Set([".env.example", ".env.sample", ".env.template"]);
const BLOCKED_DIR_SEGMENTS = new Set([".git", ".ssh", ".aws", ".gnupg", ".kube", "node_modules"]);
const BLOCKED_BASENAMES = new Set([
  ".env",
  ".envrc",
  ".dev.vars",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".dockercfg",
  ".htpasswd",
  ".pgpass",
  ".secrets",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
  "credentials.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
]);
const BLOCKED_KEY_EXTS = [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".kdbx", ".ovpn", ".ppk"];

/** Normalize an absolute workspace root path, or return null if missing, relative, or malformed. */
function normalizeAbsPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > AT_FILE_PATH_MAX || CONTROL_CHARS.test(trimmed) || trimmed.includes("\\")) return null;
  if (!trimmed.startsWith("/")) return null;
  const stripped = trimmed.replace(/\/+$/, "");
  if (!stripped || stripped === "/") return null;
  const parts = stripped.slice(1).split("/");
  if (parts.some((seg) => !seg || seg === "." || seg === "..")) return null;
  return `/${parts.join("/")}`;
}

/** True when `path` points to a hidden environment file, private key, credential store, or sensitive folder. */
export function isSecretFilePath(path: string): boolean {
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i].toLowerCase();
    if (BLOCKED_DIR_SEGMENTS.has(seg)) return true;
    if (i === parts.length - 1) {
      if (BLOCKED_BASENAMES.has(seg)) return true;
      if (seg.startsWith(".env.") && !SAFE_ENV_TEMPLATES.has(seg)) return true;
      if (seg.startsWith(".dev.vars.")) return true;
      if (/^service[-_]?account.*\.json$/.test(seg)) return true;
      if (BLOCKED_KEY_EXTS.some((ext) => seg.endsWith(ext))) return true;
    }
  }
  return false;
}

function isPlainSafeRelative(path: string): boolean {
  if (!path || path.length > AT_FILE_PATH_MAX || CONTROL_CHARS.test(path)) return false;
  if (path.startsWith("/") || path.startsWith("~") || path.includes("\\")) return false;
  if (!relativeFile(path)) return false;
  if (isSecretFilePath(path)) return false;
  if (maskSecrets(path) !== path) return false;
  return true;
}

/** Fail-closed check that `candidate` is a non-secret relative file strictly inside `workspaceDir`. */
export function isSafeWorkspaceFile(workspaceDir: string | null | undefined, candidate: WorkspaceFileCandidate): boolean {
  const root = normalizeAbsPath(workspaceDir);
  if (!root) return false;
  const rawPath = typeof candidate === "string" ? candidate : candidate.path;
  if (!isPlainSafeRelative(rawPath)) return false;

  if (typeof candidate !== "string") {
    if (candidate.isSymlink && !candidate.realPath) return false;
    if (candidate.realPath !== undefined) {
      const resolved = normalizeAbsPath(candidate.realPath);
      if (!resolved) return false;
      const prefix = `${root}/`;
      if (!resolved.startsWith(prefix)) return false;
      const targetRel = resolved.slice(prefix.length);
      if (!isPlainSafeRelative(targetRel)) return false;
    }
  }
  return true;
}

/** Return unique, strictly workspace-confined, non-secret relative paths from `candidates`, bounded to `AT_FILES_MAX_CANDIDATES`. */
export function sanitizeWorkspaceFiles(
  workspaceDir: string | null | undefined,
  candidates: readonly WorkspaceFileCandidate[],
): string[] {
  const root = normalizeAbsPath(workspaceDir);
  if (!root || !candidates.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const limit = Math.min(candidates.length, AT_FILES_MAX_CANDIDATES);
  for (let i = 0; i < limit; i += 1) {
    const entry = candidates[i];
    if (!isSafeWorkspaceFile(root, entry)) continue;
    const path = typeof entry === "string" ? entry : entry.path;
    if (seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

function insideRanges(ranges: readonly [number, number][], index: number): boolean {
  return ranges.some(([start, end]) => index >= start && index < end);
}

/** Detect an active `@` file mention at `caret`: strictly at the start of text/line or after whitespace,
 *  outside code spans/fences, and never inside emails, URLs, paths, or traversal queries. */
export function fileMentionAt(text: string, caret: number): { start: number; query: string } | null {
  const end = Math.max(0, Math.min(caret, text.length));
  let k = end;
  while (k > 0 && QUERY_CHAR.test(text[k - 1])) k -= 1;
  const start = k - 1;
  if (start < 0 || text[start] !== "@") return null;
  if (start > 0 && !/\s/.test(text[start - 1])) return null;
  if (insideRanges(codeRanges(text), start)) return null;

  // Reject if the token continues past the caret into an email or URL (e.g. `@user@host` or `@http://`).
  let tailEnd = end;
  while (tailEnd < text.length && !/\s/.test(text[tailEnd])) tailEnd += 1;
  const wholeToken = text.slice(k, tailEnd);
  if (wholeToken.includes("@") || wholeToken.includes(":") || wholeToken.includes("\\")) return null;

  const query = text.slice(k, end);
  if (query.length > AT_FILE_QUERY_MAX) return null;
  if (query.startsWith("/") || query.startsWith("~")) return null;
  if (query.split("/").some((seg) => seg === "..")) return null;

  return { start, query };
}

/** Filter and rank strictly workspace-confined, non-secret files matching `query`. */
export function matchWorkspaceFiles(
  workspaceDir: string | null | undefined,
  candidates: readonly WorkspaceFileCandidate[],
  query: string,
  recent: readonly string[] = [],
  limit = AT_FILES_MAX_RESULTS,
): string[] {
  if (
    query.length > AT_FILE_QUERY_MAX ||
    query.startsWith("/") ||
    query.startsWith("~") ||
    query.includes("\\") ||
    query.includes(":") ||
    CONTROL_CHARS.test(query) ||
    query.split("/").some((seg) => seg === "..")
  ) {
    return [];
  }
  const safe = sanitizeWorkspaceFiles(workspaceDir, candidates);
  if (!safe.length) return [];
  return rankFiles(safe, query, recent).slice(0, Math.max(0, limit));
}

/** Replace the `@` mention spanning `[start, caret)` (and the rest of that non-whitespace token) with `@<path> `.
 *  Returns null if `path` is not a safe file inside `workspaceDir`. */
export function putFileMention(
  text: string,
  start: number,
  caret: number,
  path: string,
  workspaceDir: string | null | undefined,
): { text: string; caret: number } | null {
  if (!isSafeWorkspaceFile(workspaceDir, path)) return null;
  let end = Math.max(start, Math.min(caret, text.length));
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  const put = `@${path} `;
  return {
    text: text.slice(0, start) + put + text.slice(end).replace(/^ /, ""),
    caret: start + put.length,
  };
}
