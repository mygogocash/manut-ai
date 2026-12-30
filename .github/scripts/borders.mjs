// Architectural border check (item 389, docs/decisions/389-border-check.md): keeps one part of Manut AI from
// reaching round another by accident. Pure Node with zero external dependencies, run by `pnpm test` (and ready to wire
// into CI's script-test step and lint job).
//
// Rules enforced:
//   1. `model-api-host`: a model maker's API address stands in one place on each side (`apps/api/src/model-provider.ts`
//      and `packages/model-catalog/src/catalog.json`). Shipped code only; tests and fixtures are outside this rule.
//   2. `package-app-import` / `package-app-import-test`: a package's shipped code never imports from an app (zero
//      exceptions); the five existing test files under `packages/*/test` that import from an app are listed in
//      `borders-exceptions.json`.
//   3. `line-module-import`: LINE modules (`connectors/line`, `owner-line*`) are imported only by the listed shipped
//      files in `apps/api/src`. Tests and fixtures are outside this rule.
//   4. `shop-job-kind`: `daily_summary`, `books_sheet`, and `price_sheet` are written in shipped code only in the
//      canonical register (`packages/shop-jobs/src/register.ts`) and the listed files (`reply`, `post`, and `page` are
//      ordinary words and left out). Tests and fixtures are outside this rule.
//
// Exceptions live in `.github/scripts/borders-exceptions.json`. The check fails when an unlisted file breaks a rule
// and also when a listed file no longer breaks it, so the exceptions list can only shrink.
//
// Usage:
//   node .github/scripts/borders.mjs [--root <dir>] [--exceptions <file>]
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(here, "..", "..");
export const DEFAULT_EXCEPTIONS_PATH = join(here, "borders-exceptions.json");

/** Named bounds so a huge or cyclical tree fails closed rather than looping or exhausting memory. */
export const MAX_FILES = 25_000;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** The two fixed homes permitted to name a model maker's API address. */
export const ALLOWED_MODEL_API_FILES = Object.freeze([
  "apps/api/src/model-provider.ts",
  "packages/model-catalog/src/catalog.json",
]);

/** The canonical register permitted to declare shop job kind ids. */
export const ALLOWED_SHOP_JOB_REGISTER_FILES = Object.freeze([
  "packages/shop-jobs/src/register.ts",
]);

/** The only rule ids that may carry shrinkable exceptions in `borders-exceptions.json`. */
export const EXCEPTION_RULES = Object.freeze([
  "package-app-import-test",
  "line-module-import",
  "shop-job-kind",
]);

/** Rule metadata so every failure names the rule and what to do instead. */
export const RULES = Object.freeze({
  "model-api-host": {
    summary: "Model maker API addresses belong only in apps/api/src/model-provider.ts or packages/model-catalog/src/catalog.json.",
    instead: "Route model calls through apps/api/src/model-provider.ts (via model-gateway.ts) on the API side or read provider hosts from packages/model-catalog/src/catalog.json.",
  },
  "package-app-import": {
    summary: "Shipped code under packages/ must not import from apps/.",
    instead: "Move the shared code into a package under packages/ or pass it in through a port or parameter.",
  },
  "package-app-import-test": {
    summary: "Package tests should not add new imports from apps/.",
    instead: "Keep package tests self-contained or move shared test fixtures/constants into packages/.",
  },
  "line-module-import": {
    summary: "LINE modules (connectors/line, owner-line*) may only be imported by the existing boundary files in apps/api/src.",
    instead: "Keep LINE transport behind the existing apps/api/src boundary and pass channel-neutral messages or ports instead.",
  },
  "shop-job-kind": {
    summary: "Shop job kinds (daily_summary, books_sheet, price_sheet) belong in packages/shop-jobs/src/register.ts and must not spread to new shipped files.",
    instead: "Read shop job metadata from packages/shop-jobs/src/register.ts or handle job kinds inside the existing job modules instead of hard-coding shop job kind names.",
  },
});

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "dist",
  "build",
  ".next",
  ".wrangler",
  ".turbo",
  "coverage",
  "test-results",
  "playwright-report",
]);

const JS_TS_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const MODEL_SCAN_EXTS = new Set([...JS_TS_EXTS, ".rs", ".swift", ".py", ".sh", ".json", ".jsonc", ".toml", ".yaml", ".yml"]);
const JOB_SCAN_EXTS = new Set([...JS_TS_EXTS, ".rs", ".swift"]);

const APP_PACKAGES = new Set(["@manut/api", "@manut/desktop", "@manut/web", "@manut/phone"]);

/** Model provider API hosts (inference/API endpoints, distinct from marketing/docs/key-signup pages). */
const MODEL_API_PATTERN = new RegExp(
  String.raw`(?:^|[^a-z0-9-])(` +
    [
      String.raw`api\.openai\.com`,
      String.raw`api\.anthropic\.com`,
      String.raw`generativelanguage\.googleapis\.com`,
      String.raw`aiplatform\.googleapis\.com`,
      String.raw`openrouter\.ai/api`,
      String.raw`api\.x\.ai`,
      String.raw`api\.deepseek\.com`,
      String.raw`api\.groq\.com`,
      String.raw`api\.mistral\.ai`,
      String.raw`api\.cohere\.(?:com|ai)`,
      String.raw`api\.together\.xyz`,
      String.raw`api\.fireworks\.ai`,
      String.raw`api\.perplexity\.ai`,
      String.raw`api\.moonshot\.(?:cn|ai)`,
      String.raw`dashscope\.aliyuncs\.com`,
      String.raw`bedrock-runtime\.[a-z0-9-]+\.amazonaws\.com`,
      String.raw`api\.cerebras\.ai`,
    ].join("|") +
    String.raw`)(?=$|[^a-z0-9.-])`,
  "gi",
);

const SHOP_JOB_KIND_PATTERN = /\b(daily_summary|books_sheet|price_sheet)\b/g;

/** Extracts unique lowercased model provider API hosts from comment-stripped source text. */
export function findModelApiHosts(code) {
  MODEL_API_PATTERN.lastIndex = 0;
  const hosts = new Set();
  let m;
  while ((m = MODEL_API_PATTERN.exec(code)) !== null) hosts.add(m[1].toLowerCase());
  return [...hosts].sort();
}

/**
 * Opens a regular file without following symlinks, checks size on the open descriptor, and reads UTF-8 text.
 * Uses `O_NOFOLLOW | O_NONBLOCK` on POSIX so symlinks fail atomically and FIFOs cannot block before `fstatSync`;
 * on platforms without `O_NOFOLLOW` (Windows), verifies `lstatSync` after opening (and on `ENOENT` for dangling
 * symlinks) so symlinks are still refused without a check-before-open stat race.
 */
function readRegularFileNoFollow(filePath, { symlinkMessage, maxBytes, label }) {
  const noFollowSupported = constants.O_NOFOLLOW !== undefined;
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = openSync(filePath, flags);
  } catch (err) {
    if (err && (err.code === "ELOOP" || err.code === "EMLINK")) {
      throw new Error(symlinkMessage);
    }
    if (!noFollowSupported && err && err.code === "ENOENT") {
      let isLink = false;
      try {
        isLink = lstatSync(filePath).isSymbolicLink();
      } catch {
        // genuinely missing path; rethrow original ENOENT below
      }
      if (isLink) throw new Error(symlinkMessage);
    }
    throw err;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`refusing to read non-regular file: ${label}`);
    }
    if (!noFollowSupported) {
      const lst = lstatSync(filePath);
      if (lst.isSymbolicLink() || lst.dev !== st.dev || lst.ino !== st.ino) {
        throw new Error(symlinkMessage);
      }
    }
    if (maxBytes !== undefined && st.size > maxBytes) {
      throw new Error(`file ${label} (${st.size} bytes) exceeds MAX_FILE_BYTES (${maxBytes})`);
    }
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Whether a repo-relative POSIX path is a test or fixture file. Shipped Practice mocks (`runtime/mock/`) are NOT tests. */
export function isTestOrFixture(relPath) {
  return (
    // Top-level workspace test / e2e directories (`apps/<app>/test/`, `apps/<app>/e2e/`, `packages/<pkg>/test/`).
    /^(?:apps|packages)\/[^/]+\/(?:test|tests|e2e)\//.test(relPath) ||
    // Rust integration tests, fixture data, and crate tests under `apps/desktop/src-tauri/`.
    /^apps\/desktop\/src-tauri\/(?:tests|test-data)\//.test(relPath) ||
    /^apps\/desktop\/src-tauri\/crates\/[^/]+\/tests\//.test(relPath) ||
    /^apps\/desktop\/src-tauri\/src\/(?:[^/]+\/tests\/|[^/]+_fixtures\/)/.test(relPath) ||
    // Swift Package Manager test targets under `apps/phone/src-tauri/*/core/Tests/`.
    /^apps\/phone\/src-tauri\/[^/]+\/core\/Tests\//.test(relPath) ||
    // Explicitly named app-local `__fixtures__/` or `testkit/` directories (never exempt `packages/*/src/`).
    /^apps\/.+\/(?:__fixtures__|testkit)\//.test(relPath) ||
    // Explicit `.test.<ext>` / `.spec.<ext>` filenames across languages.
    /(?:\.test|\.spec)\.[^/]+$/.test(relPath) ||
    // Rust inline test modules ONLY (`tests.rs`, `*_test.rs`, `*_tests.rs`) — never match TS/JS `*_test(s).ts`.
    /(?:^|\/)(?:tests|[^/]+_tests?)\.rs$/.test(relPath)
  );
}

/**
 * Strips comments while preserving string literals, template literals, and regex literals so URLs like `"https://..."`
 * and patterns like `/https?:\/\//` stay intact while doc comments do not trigger false alarms.
 */
export function stripComments(source, ext) {
  if (ext === ".json") return source;
  if (ext === ".py" || ext === ".sh" || ext === ".yaml" || ext === ".yml" || ext === ".toml") {
    return stripHashComments(source, ext);
  }
  if (ext === ".rs") return stripRustComments(source);
  if (ext === ".swift") return stripSwiftComments(source);
  if (ext === ".jsonc") return stripJsoncComments(source);
  return stripJsTsComments(source);
}

const REGEX_PREV_KEYWORDS = new Set([
  "return", "case", "throw", "typeof", "void", "delete", "in", "instanceof", "new", "of", "yield", "await", "else", "do",
]);

const CONTROL_PAREN_KEYWORDS = new Set(["if", "while", "for", "with"]);

function canPrecedeRegex(prevToken) {
  if (!prevToken) return true;
  if (/^[([\{,;:=\!?&|^~+\-*%<>]$/.test(prevToken)) return true;
  return REGEX_PREV_KEYWORDS.has(prevToken);
}

function stripJsTsComments(src) {
  const n = src.length;
  let out = "";
  let i = 0;
  let prevToken = "";
  const templateBraceDepth = [];
  const parenControlStack = [];

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Resume template literal after closing `${...}` brace.
    if (ch === "}" && templateBraceDepth.length > 0 && templateBraceDepth[templateBraceDepth.length - 1] === 0) {
      templateBraceDepth.pop();
      out += ch;
      i += 1;
      // Continue reading template string body until next `` ` `` or `${`.
      while (i < n) {
        const tc = src[i];
        if (tc === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (tc === "`") {
          out += tc;
          i += 1;
          prevToken = "`";
          break;
        } else if (tc === "$" && src[i + 1] === "{") {
          out += "${";
          i += 2;
          templateBraceDepth.push(0);
          prevToken = "{";
          break;
        } else {
          out += tc;
          i += 1;
        }
      }
      continue;
    }

    // Line comment.
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    // Block comment.
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }

    // Single- or double-quoted string.
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const sc = src[i];
        if (sc === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (sc === quote) {
          out += sc;
          i += 1;
          break;
        } else if (sc === "\n") {
          out += sc;
          i += 1;
          break;
        } else {
          out += sc;
          i += 1;
        }
      }
      prevToken = quote;
      continue;
    }

    // Template literal.
    if (ch === "`") {
      out += ch;
      i += 1;
      while (i < n) {
        const tc = src[i];
        if (tc === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (tc === "`") {
          out += tc;
          i += 1;
          prevToken = "`";
          break;
        } else if (tc === "$" && src[i + 1] === "{") {
          out += "${";
          i += 2;
          templateBraceDepth.push(0);
          prevToken = "{";
          break;
        } else {
          out += tc;
          i += 1;
        }
      }
      continue;
    }

    // Regex literal when `/` cannot be division.
    if (ch === "/" && canPrecedeRegex(prevToken)) {
      out += ch;
      i += 1;
      let inClass = false;
      while (i < n) {
        const rc = src[i];
        if (rc === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (rc === "[" && !inClass) {
          inClass = true;
          out += rc;
          i += 1;
        } else if (rc === "]" && inClass) {
          inClass = false;
          out += rc;
          i += 1;
        } else if (rc === "/" && !inClass) {
          out += rc;
          i += 1;
          break;
        } else if (rc === "\n") {
          out += rc;
          i += 1;
          break;
        } else {
          out += rc;
          i += 1;
        }
      }
      prevToken = "/";
      continue;
    }

    if (ch === "{" && templateBraceDepth.length > 0) {
      templateBraceDepth[templateBraceDepth.length - 1] += 1;
    } else if (ch === "}" && templateBraceDepth.length > 0) {
      templateBraceDepth[templateBraceDepth.length - 1] -= 1;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < n && /[A-Za-z0-9_$]/.test(src[end])) end += 1;
      const word = src.slice(i, end);
      out += word;
      prevToken = word;
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < n && /[0-9a-fA-FxXoObB_.]/.test(src[end])) end += 1;
      out += src.slice(i, end);
      prevToken = "0";
      i = end;
      continue;
    }

    out += ch;
    if (ch === "(") {
      parenControlStack.push(CONTROL_PAREN_KEYWORDS.has(prevToken));
      prevToken = "(";
    } else if (ch === ")") {
      const wasControl = parenControlStack.length > 0 ? parenControlStack.pop() : false;
      // After `if (...)` / `while (...)` / `for (...)` / `with (...)`, a `/` begins a regex literal, not division.
      prevToken = wasControl ? ";" : ")";
    } else if (!/\s/.test(ch)) {
      prevToken = ch;
    }
    i += 1;
  }

  return out;
}

function stripJsoncComments(src) {
  const n = src.length;
  let out = "";
  let i = 0;
  while (i < n) {
    const ch = src[i];
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < n) {
        if (src[i] === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (src[i] === '"') {
          out += '"';
          i += 1;
          break;
        } else {
          out += src[i];
          i += 1;
        }
      }
    } else if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
    } else if (ch === "/" && src[i + 1] === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function matchRustCharLiteral(src, i) {
  // Handle byte-char (`b'...'`) and Unicode char (`'...'`) literals without swallowing lifetimes (`'static`, `'a`).
  const isByte = src[i] === "b" && src[i + 1] === "'" && (i === 0 || !/[A-Za-z0-9_]/.test(src[i - 1]));
  const startQuote = isByte ? i + 1 : i;
  if (src[startQuote] !== "'") return -1;
  const next = src[startQuote + 1];
  if (next === undefined || next === "\n" || next === "\r") return -1;
  if (next === "\\") {
    const rest = src.slice(startQuote, startQuote + 16);
    const esc = /^'\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})'/.exec(rest);
    return esc ? startQuote + esc[0].length : -1;
  }
  const cp = src.codePointAt(startQuote + 1);
  if (cp === undefined || next === "'") return -1;
  const step = cp > 0xffff ? 2 : 1;
  if (src[startQuote + 1 + step] === "'") {
    return startQuote + 1 + step + 1;
  }
  return -1;
}

function stripRustComments(src) {
  const n = src.length;
  let out = "";
  let i = 0;
  while (i < n) {
    const ch = src[i];
    // Char and byte-char literals (`'"'`, `'/'`, `'\''`, `b'"'`), leaving lifetimes (`'static`) untouched.
    if (ch === "'" || (ch === "b" && src[i + 1] === "'")) {
      const charEnd = matchRustCharLiteral(src, i);
      if (charEnd !== -1) {
        out += src.slice(i, charEnd);
        i = charEnd;
        continue;
      }
    }
    // Raw strings: r"...", r#"..."#, br#"..."#, cr#"..."#.
    const rawPrefix =
      (ch === "r" || ((ch === "b" || ch === "c") && src[i + 1] === "r")) &&
      (i === 0 || !/[A-Za-z0-9_]/.test(src[i - 1]));
    if (rawPrefix) {
      let j = ch === "r" ? i + 1 : i + 2;
      let hashes = 0;
      while (j < n && src[j] === "#") {
        hashes += 1;
        j += 1;
      }
      if (src[j] === '"') {
        const close = `"${"#".repeat(hashes)}`;
        const end = src.indexOf(close, j + 1);
        if (end !== -1) {
          out += src.slice(i, end + close.length);
          i = end + close.length;
          continue;
        }
      }
    }
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < n) {
        if (src[i] === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (src[i] === '"') {
          out += '"';
          i += 1;
          break;
        } else {
          out += src[i];
          i += 1;
        }
      }
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      let depth = 1;
      out += "  ";
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === "/" && src[i + 1] === "*") {
          depth += 1;
          out += "  ";
          i += 2;
        } else if (src[i] === "*" && src[i + 1] === "/") {
          depth -= 1;
          out += "  ";
          i += 2;
        } else {
          out += src[i] === "\n" ? "\n" : " ";
          i += 1;
        }
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripSwiftComments(src) {
  const n = src.length;
  let out = "";
  let i = 0;
  while (i < n) {
    const ch = src[i];
    // Swift raw strings (`#"..."#`, `##"..."##`, `#"""..."""#`).
    if (ch === "#") {
      let j = i;
      while (j < n && src[j] === "#") j += 1;
      const hashes = j - i;
      if (src.startsWith('"""', j)) {
        const close = `"""${"#".repeat(hashes)}`;
        const end = src.indexOf(close, j + 3);
        if (end !== -1) {
          out += src.slice(i, end + close.length);
          i = end + close.length;
          continue;
        }
      } else if (src[j] === '"') {
        const close = `"${"#".repeat(hashes)}`;
        const end = src.indexOf(close, j + 1);
        if (end !== -1) {
          out += src.slice(i, end + close.length);
          i = end + close.length;
          continue;
        }
      }
    }
    if (src.startsWith('"""', i)) {
      const end = src.indexOf('"""', i + 3);
      if (end !== -1) {
        out += src.slice(i, end + 3);
        i = end + 3;
        continue;
      }
    }
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < n) {
        if (src[i] === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (src[i] === '"') {
          out += '"';
          i += 1;
          break;
        } else {
          out += src[i];
          i += 1;
        }
      }
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      let depth = 1;
      out += "  ";
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === "/" && src[i + 1] === "*") {
          depth += 1;
          out += "  ";
          i += 2;
        } else if (src[i] === "*" && src[i + 1] === "/") {
          depth -= 1;
          out += "  ";
          i += 2;
        } else {
          out += src[i] === "\n" ? "\n" : " ";
          i += 1;
        }
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripHashComments(src, ext) {
  const isYaml = ext === ".yaml" || ext === ".yml";
  const isPython = ext === ".py";
  const n = src.length;
  let out = "";
  let i = 0;
  while (i < n) {
    const ch = src[i];
    // Python triple-quoted strings (`"""..."""` and `'''...'''`).
    if (isPython && (src.startsWith('"""', i) || src.startsWith("'''", i))) {
      const delim = src.slice(i, i + 3);
      out += delim;
      i += 3;
      while (i < n) {
        if (src[i] === "\\") {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (src.startsWith(delim, i)) {
          out += delim;
          i += 3;
          break;
        } else {
          out += src[i];
          i += 1;
        }
      }
      continue;
    }
    const prev = i > 0 ? src[i - 1] : "\n";
    const canStartQuote = !isYaml || /[\s:[\]{},]/.test(prev);
    if ((ch === "'" || ch === '"') && canStartQuote) {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        if (src[i] === "\\" && (quote === '"' || isPython)) {
          out += src.slice(i, i + 2);
          i += 2;
        } else if (isYaml && quote === "'" && src[i] === "'" && src[i + 1] === "'") {
          out += "''";
          i += 2;
        } else if (src[i] === quote) {
          out += quote;
          i += 1;
          break;
        } else if (src[i] === "\n" && isYaml) {
          out += "\n";
          i += 1;
          break;
        } else {
          out += src[i];
          i += 1;
        }
      }
      continue;
    }
    const canStartComment = !isYaml || i === 0 || prev === "\n" || prev === " " || prev === "\t";
    if (ch === "#" && canStartComment) {
      while (i < n && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Extracts static `import`/`export ... from`, side-effect `import`, dynamic `import()`, `require()`, `new URL(..., import.meta.url)`, and `import.meta.glob()`. */
export function extractImportSpecifiers(commentStrippedCode) {
  const found = [];
  const patterns = [
    // Side-effect `import "..."` (e.g. CSS or raw asset imports).
    /\bimport\s*["']([^"'\n]+)["']/g,
    // Static `import ... from "..."` and `export ... from "..."` (default, namespace, named, mixed, multiline, `type`).
    // Mutually exclusive clause branches bounded by `;` keep matching linear-time on large files.
    /\b(?:import|export)(?:\s+type)?(?:\s+[A-Za-z_$][\w$]*(?:\s*,\s*(?:\{[^};]*\}|\*\s*as\s+[A-Za-z_$][\w$]*))?\s+from|\s*\{[^};]*\}\s*from|\s*\*(?:\s*as\s+[A-Za-z_$][\w$]*)?\s+from)\s*["']([^"'\n]+)["']/g,
    // Dynamic `import(...)` and CommonJS `require(...)` (quotes or interpolation-free backticks, optional import attributes / trailing comma).
    /\b(?:import|require)\s*\(\s*(?:["']([^"'\n]+)["']|`([^`${}\n]+)`)\s*(?:,|\))/g,
    // Module-relative `new URL("...", import.meta.url)`.
    /\bnew\s+URL\s*\(\s*(?:["']([^"'\n]+)["']|`([^`${}\n]+)`)\s*,\s*import\.meta\.url\s*\)/g,
  ];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(commentStrippedCode)) !== null) {
      const spec = match[1] ?? match[2];
      if (spec) found.push([match.index, spec]);
    }
  }
  // Vite `import.meta.glob("..." | ["...", ...])`.
  const globRe = /\bimport\.meta\.glob\s*\(\s*(\[[^\]]*\]|["'][^"'\n]+["']|`[^`${}\n]+`)/g;
  const litRe = /["']([^"'\n]+)["']|`([^`${}\n]+)`/g;
  let globMatch;
  while ((globMatch = globRe.exec(commentStrippedCode)) !== null) {
    litRe.lastIndex = 0;
    let lit;
    while ((lit = litRe.exec(globMatch[1])) !== null) {
      const spec = lit[1] ?? lit[2];
      if (spec) found.push([globMatch.index + lit.index, spec]);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  return found.map(([, spec]) => spec);
}

function cleanSpecifier(spec) {
  return spec.replace(/[?#].*$/, "");
}

function resolveImportPath(relFile, spec) {
  const clean = cleanSpecifier(spec);
  if (clean.startsWith("./") || clean.startsWith("../") || clean === "." || clean === "..") {
    return posix.normalize(posix.join(posix.dirname(relFile), clean));
  }
  return clean;
}

function importsFromApp(relFile, spec) {
  const clean = cleanSpecifier(spec);
  const pkgRoot = clean.split("/").slice(0, 2).join("/");
  if (APP_PACKAGES.has(pkgRoot)) return true;
  if (clean.startsWith("/apps/") || clean === "/apps") return true;
  if (/^file:\/\/.*\/apps(?:\/|$)/.test(clean)) return true;
  const resolved = resolveImportPath(relFile, clean);
  return resolved === "apps" || resolved.startsWith("apps/");
}

function importsLineModule(relFile, spec) {
  const resolved = resolveImportPath(relFile, spec).replace(/\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/, "");
  if (
    resolved === "connectors/line" ||
    resolved.endsWith("/connectors/line") ||
    resolved.startsWith("connectors/line/") ||
    resolved.includes("/connectors/line/")
  ) {
    return true;
  }
  if (/(?:^|\/)owner-line(?:[^/]*)(?:\/|$)/.test(resolved)) return true;
  return false;
}

/** Validates the exceptions JSON object strictly: exact known keys, unique relative POSIX paths, no traversal. */
export function validateExceptions(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("borders-exceptions.json must be a JSON object keyed by rule id");
  }
  const keys = Object.keys(raw);
  for (const key of keys) {
    if (!EXCEPTION_RULES.includes(key)) {
      throw new Error(`unknown or non-exemptible rule in borders-exceptions.json: ${key}`);
    }
  }
  const validated = {};
  for (const rule of EXCEPTION_RULES) {
    const list = raw[rule];
    if (!Array.isArray(list)) {
      throw new Error(`borders-exceptions.json must provide an array for rule "${rule}"`);
    }
    const seen = new Set();
    const out = [];
    for (const entry of list) {
      if (typeof entry !== "string" || !entry.trim()) {
        throw new Error(`invalid path entry under "${rule}": ${JSON.stringify(entry)}`);
      }
      if (entry.startsWith("/") || entry.includes("\\") || entry.split("/").includes("..") || entry.split("/").includes(".")) {
        throw new Error(`exception path must be a normalized relative POSIX path under "${rule}": ${entry}`);
      }
      if (seen.has(entry)) {
        throw new Error(`duplicate exception path under "${rule}": ${entry}`);
      }
      seen.add(entry);
      out.push(entry);
    }
    validated[rule] = out;
  }
  return validated;
}

export function loadExceptions(path = DEFAULT_EXCEPTIONS_PATH) {
  const text = readRegularFileNoFollow(path, {
    symlinkMessage: `refusing to read symlinked exceptions file: ${path}`,
    maxBytes: MAX_FILE_BYTES,
    label: path,
  });
  const parsed = JSON.parse(text);
  return validateExceptions(parsed);
}

function collectFiles(root) {
  const files = [];
  for (const top of ["apps", "packages"]) {
    const start = join(root, top);
    let stat;
    try {
      stat = lstatSync(start);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) throw new Error(`refusing to traverse symlinked directory: ${top}`);
    if (!stat.isDirectory()) continue;

    const stack = [[start, top]];
    while (stack.length > 0) {
      const [absDir, relDir] = stack.pop();
      const entries = readdirSync(absDir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const abs = join(absDir, entry.name);
        const rel = `${relDir}/${entry.name}`;
        if (entry.isSymbolicLink()) {
          throw new Error(`refusing to traverse symlink inside scanned tree: ${rel}`);
        }
        if (entry.isDirectory()) {
          stack.push([abs, rel]);
        } else if (entry.isFile()) {
          files.push({ abs, rel, ext: extname(entry.name).toLowerCase() });
          if (files.length > MAX_FILES) {
            throw new Error(`scanned file count exceeded MAX_FILES (${MAX_FILES})`);
          }
        }
      }
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

/**
 * Runs all four architectural border checks against `root` with `exceptions`.
 * Fails if any non-exempt file breaks a rule, or if any listed exception no longer breaks its rule.
 */
export function checkBorders(root, exceptions) {
  const t0 = performance.now();
  const valid = validateExceptions(exceptions);
  const files = collectFiles(root);
  if (files.length === 0) {
    throw new Error(`no files found under apps/ or packages/ in ${root}`);
  }

  const allowedModelSet = new Set(ALLOWED_MODEL_API_FILES);
  const allowedShopJobRegisterSet = new Set(ALLOWED_SHOP_JOB_REGISTER_FILES);
  const excSets = Object.fromEntries(EXCEPTION_RULES.map((r) => [r, new Set(valid[r])]));
  const matchedExceptions = Object.fromEntries(EXCEPTION_RULES.map((r) => [r, new Set()]));
  const violations = [];

  for (const { abs, rel, ext } of files) {
    const isTest = isTestOrFixture(rel);
    const inPackages = rel.startsWith("packages/");
    const isPackageManifest = inPackages && /^packages\/[^/]+\/package\.json$/.test(rel);
    const needsModelScan = !isTest && MODEL_SCAN_EXTS.has(ext);
    const needsJsScan = JS_TS_EXTS.has(ext);
    const needsJobScan = !isTest && JOB_SCAN_EXTS.has(ext);

    if (!isPackageManifest && !needsModelScan && !needsJsScan && !needsJobScan) continue;

    const raw = readRegularFileNoFollow(abs, {
      symlinkMessage: `refusing to traverse symlink inside scanned tree: ${rel}`,
      maxBytes: MAX_FILE_BYTES,
      label: rel,
    });

    // Rule 2 (manifest check): no package manifest may depend on an app package (by name or `file:`/`link:` path).
    if (isPackageManifest) {
      let pkg;
      try {
        pkg = JSON.parse(raw);
      } catch {
        throw new Error(`could not parse ${rel}`);
      }
      const badDeps = [];
      for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
        const map = pkg?.[field];
        if (!map || typeof map !== "object") continue;
        for (const [dep, specVal] of Object.entries(map)) {
          if (APP_PACKAGES.has(dep) || (typeof specVal === "string" && /(?:^|[/:])apps(?:\/|$)/.test(specVal))) {
            badDeps.push(`${field}:${dep}`);
          }
        }
      }
      if (badDeps.length > 0) {
        violations.push({
          file: rel,
          rule: "package-app-import",
          detail: `depends on app package(s): ${badDeps.join(", ")}`,
          instead: RULES["package-app-import"].instead,
        });
      }
      continue;
    }

    const code = stripComments(raw, ext);

    // Rule 1: model maker API address in shipped code only in the two allowed files.
    if (needsModelScan && !allowedModelSet.has(rel)) {
      const hosts = findModelApiHosts(code);
      if (hosts.length > 0) {
        violations.push({
          file: rel,
          rule: "model-api-host",
          detail: `contains model provider API address(es): ${hosts.join(", ")}`,
          instead: RULES["model-api-host"].instead,
        });
      }
    }

    // Rules 2 and 3 examine JS/TS module specifiers.
    if (needsJsScan) {
      const specs = extractImportSpecifiers(code);

      if (inPackages) {
        const appSpecs = specs.filter((spec) => importsFromApp(rel, spec));
        if (appSpecs.length > 0) {
          if (!isTest) {
            violations.push({
              file: rel,
              rule: "package-app-import",
              detail: `imports from apps/: ${[...new Set(appSpecs)].join(", ")}`,
              instead: RULES["package-app-import"].instead,
            });
          } else if (excSets["package-app-import-test"].has(rel)) {
            matchedExceptions["package-app-import-test"].add(rel);
          } else {
            violations.push({
              file: rel,
              rule: "package-app-import-test",
              detail: `test imports from apps/: ${[...new Set(appSpecs)].join(", ")}`,
              instead: RULES["package-app-import-test"].instead,
            });
          }
        }
      }

      if (!isTest) {
        const lineSpecs = specs.filter((spec) => importsLineModule(rel, spec));
        if (lineSpecs.length > 0) {
          if (excSets["line-module-import"].has(rel)) {
            matchedExceptions["line-module-import"].add(rel);
          } else {
            violations.push({
              file: rel,
              rule: "line-module-import",
              detail: `imports LINE module(s): ${[...new Set(lineSpecs)].join(", ")}`,
              instead: RULES["line-module-import"].instead,
            });
          }
        }
      }
    }

    // Rule 4: shop job kind names in shipped code (allowed in the canonical register and listed exceptions).
    if (needsJobScan && !allowedShopJobRegisterSet.has(rel)) {
      SHOP_JOB_KIND_PATTERN.lastIndex = 0;
      const kinds = new Set();
      let m;
      while ((m = SHOP_JOB_KIND_PATTERN.exec(code)) !== null) kinds.add(m[1]);
      if (kinds.size > 0) {
        if (excSets["shop-job-kind"].has(rel)) {
          matchedExceptions["shop-job-kind"].add(rel);
        } else {
          violations.push({
            file: rel,
            rule: "shop-job-kind",
            detail: `writes shop job kind(s): ${[...kinds].sort().join(", ")}`,
            instead: RULES["shop-job-kind"].instead,
          });
        }
      }
    }
  }

  const stale = [];
  for (const rule of EXCEPTION_RULES) {
    for (const file of valid[rule]) {
      if (!matchedExceptions[rule].has(file)) {
        stale.push({
          file,
          rule,
          detail: "listed in borders-exceptions.json, but no longer breaks this rule (or no longer exists)",
          instead: `Remove "${file}" from "${rule}" in .github/scripts/borders-exceptions.json so the list stays tight.`,
        });
      }
    }
  }

  const elapsedMs = Math.round(performance.now() - t0);
  return {
    ok: violations.length === 0 && stale.length === 0,
    violations,
    stale,
    checkedFiles: files.length,
    elapsedMs,
  };
}

export function formatReport(result) {
  if (result.ok) {
    return `borders: ok (${result.checkedFiles} files scanned in ${result.elapsedMs} ms)`;
  }
  const lines = [`borders: FAILED (${result.violations.length} violation(s), ${result.stale.length} stale exception(s))`];
  for (const v of result.violations) {
    lines.push(`- [${v.rule}] ${v.file}: ${v.detail}`);
    lines.push(`  Instead: ${v.instead}`);
  }
  for (const s of result.stale) {
    lines.push(`- [stale:${s.rule}] ${s.file}: ${s.detail}`);
    lines.push(`  Instead: ${s.instead}`);
  }
  return lines.join("\n");
}

function parseArgs(argv) {
  let root = DEFAULT_ROOT;
  let exceptionsPath = DEFAULT_EXCEPTIONS_PATH;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && i + 1 < argv.length) {
      root = resolve(argv[++i]);
    } else if (arg === "--exceptions" && i + 1 < argv.length) {
      exceptionsPath = resolve(argv[++i]);
    } else {
      throw new Error(`usage: borders.mjs [--root <dir>] [--exceptions <file>] (unexpected: ${arg})`);
    }
  }
  return { root, exceptionsPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  try {
    const exceptions = loadExceptions(parsed.exceptionsPath);
    const result = checkBorders(parsed.root, exceptions);
    const report = formatReport(result);
    if (result.ok) {
      console.log(report);
    } else {
      console.error(report);
      process.exit(1);
    }
  } catch (error) {
    console.error(`borders: error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
