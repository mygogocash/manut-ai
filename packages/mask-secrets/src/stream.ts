// Streaming secret masker derived directly from `secrets.json`, the shared pattern table used by `maskSecrets`.
//
// Plain lines stream out word-by-word (releasing after ASCII space/tab, or after any non-ASCII code point so Thai and CJK
// prose flow smoothly) ONLY while nothing on the line can start or continue a pattern in `secrets.json`. Whenever a line
// matches a pattern trigger, the masker holds the line until it ends, holds multi-line patterns across as many lines as
// their regex reads across (`login`/`password` across 1 line break, split tokens across 4 line breaks), and holds private
// key blocks (`-----BEGIN ... PRIVATE KEY-----` and `---- BEGIN SSH2 ... PRIVATE KEY ----`) until their matching END line
// (or a shell-break character that terminates the block pattern, or stream end). At most `STREAM_MASK_HOLD_MAX` (32 KiB of
// UTF-8) is ever held: past that cap the masker emits one mask line and emits nothing more until the stream ends.
//
// Only the held buffer is ever passed to `maskSecrets`, never the full accumulated answer.
import spec from "./secrets.json";
import { MASK, maskSecrets } from "./index";

/** Maximum UTF-8 bytes held back by the streaming masker before expiring to a single mask line. */
export const STREAM_MASK_HOLD_MAX = 32 * 1024;

/** Stateful incremental masker for streamed answers. */
export interface StreamMasker {
  /** Feeds the next streamed chunk and returns any masked text safe to emit immediately. */
  push(chunk: string): string;
  /** Signals end-of-stream and flushes any remaining held text, masked. Idempotent once flushed. */
  flush(): string;
  /** True once the held buffer exceeded `maxHoldBytes` and expired to a single mask line. */
  readonly expired: boolean;
}

/** Subset of `secrets.json` inspected by `auditStreamMaskerSpec`. */
export interface StreamMaskerSpec {
  whole: readonly (readonly (string | number)[])[];
  split: readonly (readonly (string | number)[])[];
  prefixes: string;
  tokens: string;
  names: string;
  kept: readonly (readonly string[])[];
  assigned: string;
  blockBegin: string;
  blockEnd: string;
}

interface PatternFacts {
  maxLineBreaks: number;
  matchesAsciiSpace: boolean;
  matchesNonAscii: boolean;
  usesLineAnchor: boolean;
  isCrOnly: boolean;
  trailingCr: boolean;
  isLfOnly: boolean;
  isEndAnchor: boolean;
}

interface TriggerMatcher {
  readonly key: string;
  earliest(line: string): number;
  test(line: string): boolean;
}

interface KeptHoldRule {
  pattern: string;
  flags: string;
  mode: "word" | "line" | "multiline";
  holdLines: number;
  trigger?: (table: StreamMaskerSpec) => TriggerMatcher;
}

interface SplitHoldRule {
  pattern: string;
  holdLines: number;
  trigger: TriggerMatcher;
}

// ---------------------------------------------------------------------------
// Trigger helpers (guaranteed linear-time matching, single source of truth)
// ---------------------------------------------------------------------------

function regexTrigger(key: string, rx: RegExp): TriggerMatcher {
  return {
    key,
    earliest(line: string): number {
      const m = rx.exec(line);
      return m ? m.index : Infinity;
    },
    test(line: string): boolean {
      return rx.test(line);
    },
  };
}

/** Linear-time finder for the earliest `\b[a-z][a-z0-9+.-]*://` URI scheme start in `line` (or `Infinity`), avoiding
 *  quadratic regex backtracking on inputs like `"a-".repeat(15000) + " ://"`. Every character is scanned at most twice. */
function earliestSchemeIndex(line: string): number {
  let searchFrom = 0;
  while (searchFrom < line.length) {
    const sep = line.indexOf("://", searchFrom);
    if (sep < 0) return Infinity;
    let j = sep - 1;
    let bestStart = -1;
    while (j >= 0) {
      const c = line.charCodeAt(j);
      const isLetter = (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
      const isSchemeChar =
        isLetter || (c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2d || c === 0x2e;
      if (!isSchemeChar) break;
      if (isLetter) {
        const prev = j > 0 ? line.charCodeAt(j - 1) : -1;
        const prevIsWord =
          (prev >= 0x41 && prev <= 0x5a) ||
          (prev >= 0x61 && prev <= 0x7a) ||
          (prev >= 0x30 && prev <= 0x39) ||
          prev === 0x5f;
        if (!prevIsWord) bestStart = j;
      }
      j -= 1;
    }
    if (bestStart >= 0) return bestStart;
    searchFrom = sep + 3;
  }
  return Infinity;
}

const schemeTrigger = (): TriggerMatcher => ({
  key: "uri-scheme",
  earliest: earliestSchemeIndex,
  test(line: string): boolean {
    return earliestSchemeIndex(line) !== Infinity;
  },
});

// ---------------------------------------------------------------------------
// Static JS regex analyzer (zero dependencies) used by `auditStreamMaskerSpec`
// ---------------------------------------------------------------------------

function expandTemplate(pattern: string, table: StreamMaskerSpec): string {
  return pattern.replaceAll("{names}", table.names).replaceAll("{prefixes}", table.prefixes);
}

function analyzePattern(source: string, flags: string): PatternFacts {
  let i = 0;
  const dotAll = flags.includes("s");

  const emptyFacts = (): PatternFacts => ({
    maxLineBreaks: 0,
    matchesAsciiSpace: false,
    matchesNonAscii: false,
    usesLineAnchor: false,
    isCrOnly: false,
    trailingCr: false,
    isLfOnly: false,
    isEndAnchor: false,
  });

  const codePointFacts = (cp: number): PatternFacts => ({
    maxLineBreaks: cp === 0x0a || cp === 0x0d ? 1 : 0,
    matchesAsciiSpace: cp === 0x20 || cp === 0x09,
    matchesNonAscii: cp > 0x7f,
    usesLineAnchor: false,
    isCrOnly: cp === 0x0d,
    trailingCr: cp === 0x0d,
    isLfOnly: cp === 0x0a,
    isEndAnchor: false,
  });

  const readEscapeCodePoint = (): number | null => {
    if (i >= source.length) return null;
    const ch = source.charAt(i);
    i += 1;
    switch (ch) {
      case "n": return 0x0a;
      case "r": return 0x0d;
      case "t": return 0x09;
      case "v": return 0x0b;
      case "f": return 0x0c;
      case "0": return 0x00;
      case "x": {
        const hex = source.slice(i, i + 2);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          i += 2;
          return Number.parseInt(hex, 16);
        }
        return ch.charCodeAt(0);
      }
      case "u": {
        if (source.charAt(i) === "{") {
          const end = source.indexOf("}", i + 1);
          if (end > i + 1) {
            const hex = source.slice(i + 1, end);
            if (/^[0-9a-fA-F]+$/.test(hex)) {
              i = end + 1;
              return Number.parseInt(hex, 16);
            }
          }
        }
        const hex = source.slice(i, i + 4);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          i += 4;
          return Number.parseInt(hex, 16);
        }
        return ch.charCodeAt(0);
      }
      default:
        return ch.charCodeAt(0);
    }
  };

  const parseCharClass = (): PatternFacts => {
    // Caller consumed '['.
    const negated = source.charAt(i) === "^";
    if (negated) i += 1;

    let hasLf = false;
    let hasCr = false;
    let hasSpace = false;
    let hasTab = false;
    let hasNonAscii = false;
    let coversAllNonAscii = false;
    let hasOther = false;

    const markCp = (cp: number) => {
      if (cp === 0x0a) hasLf = true;
      else if (cp === 0x0d) hasCr = true;
      else hasOther = true;
      if (cp === 0x20) hasSpace = true;
      if (cp === 0x09) hasTab = true;
      if (cp > 0x7f) hasNonAscii = true;
    };

    const markRange = (lo: number, hi: number) => {
      if (lo <= 0x0a && 0x0a <= hi) hasLf = true;
      if (lo <= 0x0d && 0x0d <= hi) hasCr = true;
      if (lo < 0x0a || hi > 0x0d || (lo <= 0x0b && hi >= 0x0b) || (lo <= 0x0c && hi >= 0x0c)) hasOther = true;
      if (lo <= 0x20 && 0x20 <= hi) hasSpace = true;
      if (lo <= 0x09 && 0x09 <= hi) hasTab = true;
      if (hi > 0x7f) hasNonAscii = true;
      if (lo <= 0x80 && hi >= 0xffff) coversAllNonAscii = true;
    };

    const readClassItem = (): { kind: "cp"; cp: number } | { kind: "shorthand"; ch: string } => {
      const ch = source.charAt(i);
      i += 1;
      if (ch === "\\" && i < source.length) {
        const next = source.charAt(i);
        if (next === "s" || next === "S" || next === "d" || next === "D" || next === "w" || next === "W") {
          i += 1;
          return { kind: "shorthand", ch: next };
        }
        const cp = readEscapeCodePoint();
        return { kind: "cp", cp: cp ?? 0 };
      }
      return { kind: "cp", cp: ch.charCodeAt(0) };
    };

    const applyShorthand = (ch: string) => {
      hasOther = true;
      if (ch === "s") {
        hasLf = true;
        hasCr = true;
        hasSpace = true;
        hasTab = true;
        hasNonAscii = true;
      } else if (ch === "S") {
        hasNonAscii = true;
      } else if (ch === "D" || ch === "W") {
        hasLf = true;
        hasCr = true;
        hasSpace = true;
        hasTab = true;
        hasNonAscii = true;
        coversAllNonAscii = true;
      }
    };

    while (i < source.length && source.charAt(i) !== "]") {
      const first = readClassItem();
      if (first.kind === "shorthand") {
        applyShorthand(first.ch);
        continue;
      }
      if (source.charAt(i) === "-" && i + 1 < source.length && source.charAt(i + 1) !== "]") {
        i += 1; // consume '-'
        const second = readClassItem();
        if (second.kind === "cp") {
          markRange(Math.min(first.cp, second.cp), Math.max(first.cp, second.cp));
        } else {
          markCp(first.cp);
          markCp("-".charCodeAt(0));
          applyShorthand(second.ch);
        }
      } else {
        markCp(first.cp);
      }
    }
    if (source.charAt(i) === "]") i += 1;

    if (negated) {
      return {
        maxLineBreaks: hasLf && hasCr ? 0 : 1,
        matchesAsciiSpace: !hasSpace || !hasTab,
        matchesNonAscii: !coversAllNonAscii,
        usesLineAnchor: false,
        isCrOnly: false,
        trailingCr: false,
        isLfOnly: false,
        isEndAnchor: false,
      };
    }
    const isCrOnly = hasCr && !hasLf && !hasOther;
    return {
      maxLineBreaks: hasLf || hasCr ? 1 : 0,
      matchesAsciiSpace: hasSpace || hasTab,
      matchesNonAscii: hasNonAscii,
      usesLineAnchor: false,
      isCrOnly,
      trailingCr: isCrOnly,
      isLfOnly: hasLf && !hasCr && !hasOther,
      isEndAnchor: false,
    };
  };

  const parseQuantifier = (): number => {
    const ch = source.charAt(i);
    if (ch === "*" || ch === "+") {
      i += 1;
      if (source.charAt(i) === "?") i += 1;
      return Infinity;
    }
    if (ch === "?") {
      i += 1;
      if (source.charAt(i) === "?") i += 1;
      return 1;
    }
    if (ch === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));
      if (m) {
        i += m[0].length;
        if (source.charAt(i) === "?") i += 1;
        if (m[2] === undefined) return Number.parseInt(m[1]!, 10);
        if (m[2] === "") return Infinity;
        return Number.parseInt(m[2], 10);
      }
    }
    return 1;
  };

  const parseAtom = (): PatternFacts => {
    const ch = source.charAt(i);
    if (ch === "(") {
      i += 1;
      if (source.charAt(i) === "?") {
        i += 1;
        const next = source.charAt(i);
        if (next === ":" || next === "=" || next === "!") {
          i += 1;
        } else if (next === "<") {
          i += 1;
          const after = source.charAt(i);
          if (after === "=" || after === "!") i += 1;
          else {
            const close = source.indexOf(">", i);
            if (close >= 0) i = close + 1;
          }
        }
      }
      const inner = parseAlt();
      if (source.charAt(i) === ")") i += 1;
      return inner;
    }
    if (ch === "[") {
      i += 1;
      return parseCharClass();
    }
    if (ch === "^" || ch === "$") {
      i += 1;
      return {
        maxLineBreaks: 0,
        matchesAsciiSpace: false,
        matchesNonAscii: false,
        usesLineAnchor: true,
        isCrOnly: false,
        trailingCr: false,
        isLfOnly: false,
        isEndAnchor: ch === "$",
      };
    }
    if (ch === ".") {
      i += 1;
      return {
        maxLineBreaks: dotAll ? 1 : 0,
        matchesAsciiSpace: true,
        matchesNonAscii: true,
        usesLineAnchor: false,
        isCrOnly: false,
        trailingCr: false,
        isLfOnly: false,
        isEndAnchor: false,
      };
    }
    if (ch === "\\") {
      i += 1;
      const esc = source.charAt(i);
      if (esc === "b" || esc === "B" || esc === "d" || esc === "w") {
        i += 1;
        return emptyFacts();
      }
      if (esc === "s" || esc === "D" || esc === "W") {
        i += 1;
        return {
          maxLineBreaks: 1,
          matchesAsciiSpace: true,
          matchesNonAscii: true,
          usesLineAnchor: false,
          isCrOnly: false,
          trailingCr: false,
          isLfOnly: false,
          isEndAnchor: false,
        };
      }
      if (esc === "S") {
        i += 1;
        return {
          maxLineBreaks: 0,
          matchesAsciiSpace: false,
          matchesNonAscii: true,
          usesLineAnchor: false,
          isCrOnly: false,
          trailingCr: false,
          isLfOnly: false,
          isEndAnchor: false,
        };
      }
      const cp = readEscapeCodePoint();
      return cp === null ? emptyFacts() : codePointFacts(cp);
    }
    i += 1;
    return codePointFacts(ch.charCodeAt(0));
  };

  const parseSeq = (): PatternFacts => {
    const items: { atom: PatternFacts; maxRepeat: number }[] = [];
    while (i < source.length) {
      const ch = source.charAt(i);
      if (ch === "|" || ch === ")") break;
      const atom = parseAtom();
      const maxRepeat = parseQuantifier();
      if (maxRepeat === 0) continue;
      items.push({ atom, maxRepeat });
    }
    const acc = emptyFacts();
    let lastHadTrailingCr = false;
    for (let idx = 0; idx < items.length; idx += 1) {
      const { atom, maxRepeat } = items[idx]!;
      acc.matchesAsciiSpace = acc.matchesAsciiSpace || atom.matchesAsciiSpace;
      acc.matchesNonAscii = acc.matchesNonAscii || atom.matchesNonAscii;
      acc.usesLineAnchor = acc.usesLineAnchor || atom.usesLineAnchor;

      // In `splitCompleteLines`, `\r\n` is a single line break (not two), and `\r?$` at end-of-line stays within the
      // same CRLF line without crossing into a second line (including when `\r?` sits at the end of a capture group).
      if (atom.trailingCr && maxRepeat === 1 && idx + 1 < items.length) {
        const next = items[idx + 1]!;
        if (next.atom.isLfOnly && next.maxRepeat === 1) {
          const reduced = Math.max(0, atom.maxLineBreaks - 1);
          acc.maxLineBreaks = acc.maxLineBreaks === Infinity ? Infinity : acc.maxLineBreaks + reduced + 1;
          lastHadTrailingCr = false;
          idx += 1;
          continue;
        }
        if (next.atom.isEndAnchor) {
          const reduced = Math.max(0, atom.maxLineBreaks - 1);
          acc.maxLineBreaks = acc.maxLineBreaks === Infinity ? Infinity : acc.maxLineBreaks + reduced;
          lastHadTrailingCr = false;
          continue;
        }
      }
      if (atom.maxLineBreaks > 0) {
        acc.maxLineBreaks = maxRepeat === Infinity ? Infinity : acc.maxLineBreaks + atom.maxLineBreaks * maxRepeat;
      }
      lastHadTrailingCr = atom.trailingCr && maxRepeat === 1;
    }
    acc.trailingCr = lastHadTrailingCr;
    if (items.length === 1 && items[0]!.maxRepeat === 1) {
      acc.isCrOnly = items[0]!.atom.isCrOnly;
      acc.isLfOnly = items[0]!.atom.isLfOnly;
      acc.isEndAnchor = items[0]!.atom.isEndAnchor;
    }
    return acc;
  };

  const parseAlt = (): PatternFacts => {
    const acc = parseSeq();
    while (source.charAt(i) === "|") {
      i += 1;
      const branch = parseSeq();
      acc.maxLineBreaks = Math.max(acc.maxLineBreaks, branch.maxLineBreaks);
      acc.matchesAsciiSpace = acc.matchesAsciiSpace || branch.matchesAsciiSpace;
      acc.matchesNonAscii = acc.matchesNonAscii || branch.matchesNonAscii;
      acc.usesLineAnchor = acc.usesLineAnchor || branch.usesLineAnchor;
      acc.isCrOnly = acc.isCrOnly && branch.isCrOnly;
      acc.trailingCr = acc.trailingCr && branch.trailingCr;
      acc.isLfOnly = acc.isLfOnly && branch.isLfOnly;
      acc.isEndAnchor = acc.isEndAnchor && branch.isEndAnchor;
    }
    return acc;
  };

  return parseAlt();
}

// ---------------------------------------------------------------------------
// Hold rules bound to every pattern in `secrets.json` (single source of truth)
// ---------------------------------------------------------------------------

const WHOLE_BLOCK_PATTERN =
  "-{4,5} ?BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)? ?-{4,5}(?:[^`$()|;&<>{}]*?-{4,5} ?END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)? ?-{4,5}|(?:\\r?\\n[A-Za-z0-9+/=]{16,})*)";

const SPLIT_HOLD_RULES: readonly SplitHoldRule[] = [
  {
    pattern: "\\b(?:gh[pousr]_)([A-Za-z0-9]+(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[A-Za-z0-9]+){1,4})",
    holdLines: 4,
    trigger: regexTrigger("split-gh", /\bgh[pousr]_/i),
  },
  {
    pattern: "\\b(?:glpat-)([A-Za-z0-9_-]+(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[A-Za-z0-9_-]+){1,4})",
    holdLines: 4,
    trigger: regexTrigger("split-glpat", /\bglpat-/i),
  },
];

const TOKENS_HOLD_LINES = 4;
const TOKENS_PATTERN =
  "\\b{prefixes}(?:[A-Za-z0-9_-]{8,}(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[a-z_-]*[A-Z0-9][a-z_-]*[A-Z0-9][A-Za-z0-9_-]*){0,4}|[a-z_-]*[A-Z0-9][A-Za-z0-9_-]*(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[a-z_-]*[A-Z0-9][a-z_-]*[A-Z0-9][A-Za-z0-9_-]*){1,4})";

const ASSIGNED_PATTERN = "\\b([a-z0-9_.-]*{names})=[^\\s\\\"'<>&;,)\\]]+";

const namesTrigger = (table: StreamMaskerSpec): TriggerMatcher =>
  regexTrigger("secret-names", new RegExp(table.names, "i"));

/** Every `kept` entry in `secrets.json`, bound by its exact source and flags to its hold rule. Adding a new `kept` pattern
 *  to `secrets.json` without registering its hold rule here causes `auditStreamMaskerSpec` (and the test suite) to fail.
 *  Both `auditStreamMaskerSpec` and `createStreamMasker` consume this exact table directly. */
const KEPT_HOLD_RULES: readonly KeptHoldRule[] = [
  {
    pattern: "(\\b[a-z0-9_.-]*{names}[\\\"']?[ \\t]*[:=][ \\t]*\\\")((?:[^\\\"\\\\\\r\\n]|\\\\.)+)(\\\")",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: namesTrigger,
  },
  {
    pattern: "(\\b[a-z0-9_.-]*{names}[\\\"']?[ \\t]*[:=][ \\t]*')([^'\\r\\n]+)(')",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: namesTrigger,
  },
  {
    pattern: "(^[ \\t]*(?:-[ \\t]+)?[\\\"']?[a-z0-9_.-]*{names}[\\\"']?[ \\t]*:[ \\t]+)([^\\s\\\"'{}\\[\\]#](?:\\S*[^\\s;,])?)((?:[ \\t]+#[^\\r\\n\\u2028\\u2029]*)?[ \\t]*\\r?)$",
    flags: "im",
    mode: "line",
    holdLines: 0,
    trigger: namesTrigger,
  },
  {
    pattern: "(\\b(?:(?:proxy-)?authorization|x-api-key|x-goog-api-key|api-key|x-auth-token|x-access-token|private-token)[\\\"']?[ \\t]*[:=][ \\t]*[\\\"']?(?:(?:bearer|basic|token|bot|apikey)[ \\t]+)?)([^\\s\\\"',;]+)()",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: () => regexTrigger(
      "auth-headers",
      /\b(?:(?:proxy-)?authorization|x-api-key|x-goog-api-key|api-key|x-auth-token|x-access-token|private-token)\b/i,
    ),
  },
  {
    pattern: "(\\bBearer[ \\t]+)([A-Za-z0-9._~+/-]{16,}=*)()",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => regexTrigger("bearer", /\bBearer\b/),
  },
  {
    pattern: "(\\b(?:set-)?cookie[\\\"']?[ \\t]*:[ \\t]*[\\\"']?)([^\\s;=\\\"']+=[^\\r\\n\\\"']+)()",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: () => regexTrigger("cookie", /\b(?:set-)?cookie\b/i),
  },
  {
    pattern: "(\\b[a-z][a-z0-9+.-]*://[^\\s:/@\\\"'<>]*:)([^\\s@/\\\"'<>]+)(@)",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: schemeTrigger,
  },
  {
    pattern: "((?:^|[ \\t])--[a-z0-9-]*{names}[ \\t]+)([^\\s<>|&;-]\\S*)()",
    flags: "im",
    mode: "line",
    holdLines: 0,
    trigger: namesTrigger,
  },
  {
    pattern: "(^[ \\t]*[\\\"']?[a-z0-9_.-]*{names}[\\\"']?[ \\t]*=[ \\t]*)((?:[^\\s\\\"'`$(){}\\[\\];,<>|&#]*[0-9/+=][^\\s\\\"'`$(){}\\[\\];,<>|&#]*|[^\\s\\\"'`$(){}\\[\\];,<>|&#]{16,}))((?:[ \\t]+#[^\\r\\n\\u2028\\u2029]*)?[ \\t]*\\r?)$",
    flags: "im",
    mode: "line",
    holdLines: 0,
    trigger: namesTrigger,
  },
  {
    pattern: "(\\b[A-Z][A-Z0-9_]*_KEY=)([A-Za-z0-9+/=_-]{20,})()",
    flags: "",
    mode: "word",
    holdLines: 0,
  },
  {
    pattern: "(\\\"key\\\"[ \\t]*:[ \\t]*\\\")([A-Za-z0-9+/=_-]{16,})(\\\")",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => regexTrigger("json-key", /"key"/),
  },
  {
    pattern: "(\\blogin[ \\t]+[^\\s]+(?:[ \\t]+|[ \\t]*\\r?\\n[ \\t]*)password[ \\t]+)([^\\s]+)()",
    flags: "",
    mode: "multiline",
    holdLines: 1,
    trigger: () => regexTrigger("netrc-login", /\blogin\b/),
  },
  {
    pattern: "(\\bcurl\\b[^\\r\\n;&|]*?[ \\t](?:-u[ \\t]*|--user[ \\t=]+)[\\\"']?[^\\s:\\\"']+:)([^\\s\\\"'@]+)()",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => regexTrigger("curl", /\bcurl\b/),
  },
  {
    pattern: "(\\bmysql(?:dump|admin|import|show|check)?\\b[^\\r\\n;&|]*?[ \\t]-p)([^\\s\\\"';&|]+)()",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => regexTrigger("mysql", /\bmysql(?:dump|admin|import|show|check)?\b/),
  },
  {
    pattern: "(https://hooks\\.slack\\.com/(?:services|workflows|triggers)/)([A-Za-z0-9_/-]{20,})()",
    flags: "",
    mode: "word",
    holdLines: 0,
  },
  {
    pattern: "(https://(?:(?:canary|ptb)\\.)?discord(?:app)?\\.com/api/webhooks/)([0-9]{8,20}/[A-Za-z0-9_-]{20,})()",
    flags: "",
    mode: "word",
    holdLines: 0,
  },
];

/** Verifies structurally that every pattern in `table` (defaulting to `secrets.json`) is covered by a streaming hold rule
 *  whose line-span and boundary guarantees match the pattern's actual regular expression syntax. */
export function auditStreamMaskerSpec(table: StreamMaskerSpec = spec): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];

  // 1. `whole`: each entry is either the registered key block or a single-word ASCII-only token pattern.
  for (const [idx, entry] of table.whole.entries()) {
    const pattern = String(entry[0] ?? "");
    const flags = String(entry[1] ?? "");
    const kind = String(entry[2] ?? "");
    const facts = analyzePattern(expandTemplate(pattern, table), flags);
    if (kind === "block") {
      if (pattern !== WHOLE_BLOCK_PATTERN) {
        errors.push(`whole[${idx}] block pattern changed without updating stream hold rule`);
      }
      if (facts.maxLineBreaks !== Infinity) {
        errors.push(`whole[${idx}] block pattern expected unbounded line span`);
      }
    } else if (kind === "word") {
      if (facts.maxLineBreaks > 0 || facts.matchesAsciiSpace || facts.matchesNonAscii || facts.usesLineAnchor) {
        errors.push(`whole[${idx}] word pattern can cross word/ASCII/line boundaries without a dedicated hold rule`);
      }
    } else {
      errors.push(`whole[${idx}] uses unrecognized kind "${kind}" with no stream hold rule`);
    }
  }

  // 2. `split`: every split-token family must be registered and fit within its declared line hold.
  for (const [idx, entry] of table.split.entries()) {
    const pattern = String(entry[0] ?? "");
    const rule = SPLIT_HOLD_RULES.find((r) => r.pattern === pattern);
    if (!rule) {
      errors.push(`split[${idx}] has no stream hold rule`);
      continue;
    }
    const facts = analyzePattern(expandTemplate(pattern, table), "");
    if (facts.maxLineBreaks > rule.holdLines) {
      errors.push(`split[${idx}] reads across ${facts.maxLineBreaks} line breaks, exceeding holdLines=${rule.holdLines}`);
    }
  }

  // 3. `tokens`: must fit within `TOKENS_HOLD_LINES` and match the registered prefix-anchored structure.
  if (table.tokens !== TOKENS_PATTERN) {
    errors.push("tokens pattern changed without updating stream hold rule");
  } else {
    const facts = analyzePattern(expandTemplate(table.tokens, table), "");
    if (facts.maxLineBreaks > TOKENS_HOLD_LINES) {
      errors.push(`tokens reads across ${facts.maxLineBreaks} line breaks, exceeding TOKENS_HOLD_LINES=${TOKENS_HOLD_LINES}`);
    }
  }

  // 4. `kept`: every entry must have an explicit rule in KEPT_HOLD_RULES matching its exact source, flags, and syntax facts.
  for (const [idx, entry] of table.kept.entries()) {
    const pattern = entry[0] ?? "";
    const flags = entry[1] ?? "";
    const rule = KEPT_HOLD_RULES.find((r) => r.pattern === pattern && r.flags === flags);
    if (!rule) {
      errors.push(`kept[${idx}] has no stream hold rule`);
      continue;
    }
    const facts = analyzePattern(expandTemplate(pattern, table), flags);
    if (facts.maxLineBreaks > rule.holdLines) {
      errors.push(`kept[${idx}] reads across ${facts.maxLineBreaks} line breaks, exceeding holdLines=${rule.holdLines}`);
    }
    if (rule.mode === "word" && (facts.maxLineBreaks > 0 || facts.matchesAsciiSpace || facts.matchesNonAscii || facts.usesLineAnchor)) {
      errors.push(`kept[${idx}] marked word-only but regex crosses word/ASCII/line boundaries`);
    }
    if (rule.mode !== "word" && !rule.trigger) {
      errors.push(`kept[${idx}] requires a hold trigger regex`);
    }
  }

  // 5. `assigned`: single-line `{names}=...` pattern covered by the `{names}` line hold rule.
  if (table.assigned !== ASSIGNED_PATTERN) {
    errors.push("assigned pattern changed without updating stream hold rule");
  } else {
    const facts = analyzePattern(expandTemplate(table.assigned, table), "i");
    if (facts.maxLineBreaks > 0 || facts.matchesAsciiSpace || facts.usesLineAnchor) {
      errors.push("assigned pattern crosses spaces or line breaks without a matching hold rule");
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

// ---------------------------------------------------------------------------
// Precompiled triggers & multi-line holds derived directly from the hold tables
// ---------------------------------------------------------------------------

const BLOCK_BEGIN_ALL = new RegExp(spec.blockBegin, "g");
const BLOCK_END_ALL = new RegExp(spec.blockEnd, "g");
const BLOCK_SHELL_BREAK = /[`$()|;&<>{}]/;
const BLOCK_TRIGGER = regexTrigger("block-dash", /-{4,5}/);
const TOKENS_TRIGGER = regexTrigger("tokens-prefix", new RegExp(`\\b${spec.prefixes}[A-Za-z0-9_-]`));

/** Single-line triggers deduplicated directly from `KEPT_HOLD_RULES`, `SPLIT_HOLD_RULES`, `TOKENS_TRIGGER`, and `BLOCK_TRIGGER`. */
const LINE_TRIGGERS: readonly TriggerMatcher[] = (() => {
  const byKey = new Map<string, TriggerMatcher>();
  const add = (matcher: TriggerMatcher) => {
    if (!byKey.has(matcher.key)) byKey.set(matcher.key, matcher);
  };
  add(BLOCK_TRIGGER);
  add(TOKENS_TRIGGER);
  for (const rule of SPLIT_HOLD_RULES) add(rule.trigger);
  for (const rule of KEPT_HOLD_RULES) {
    if (rule.trigger) add(rule.trigger(spec));
  }
  return [...byKey.values()];
})();

/** Multi-line hold rules derived directly from `TOKENS_HOLD_LINES`, `SPLIT_HOLD_RULES`, and `KEPT_HOLD_RULES`. */
const MULTI_LINE_HOLDS: readonly { trigger: TriggerMatcher; holdLines: number }[] = (() => {
  const byKey = new Map<string, { trigger: TriggerMatcher; holdLines: number }>();
  const add = (trigger: TriggerMatcher, holdLines: number) => {
    if (holdLines <= 0) return;
    const prev = byKey.get(trigger.key);
    if (!prev || holdLines > prev.holdLines) byKey.set(trigger.key, { trigger, holdLines });
  };
  add(TOKENS_TRIGGER, TOKENS_HOLD_LINES);
  for (const rule of SPLIT_HOLD_RULES) add(rule.trigger, rule.holdLines);
  for (const rule of KEPT_HOLD_RULES) {
    if (rule.holdLines > 0 && rule.trigger) add(rule.trigger(spec), rule.holdLines);
  }
  return [...byKey.values()];
})();

/** Earliest start index of any hold trigger within `line`, or `Infinity` if none can start on `line`. */
function earliestTriggerIndex(line: string): number {
  let earliest = Infinity;
  for (const trigger of LINE_TRIGGERS) {
    const idx = trigger.earliest(line);
    if (idx < earliest) earliest = idx;
  }
  return earliest;
}

/** How many additional complete lines after `line` must be held together with `line` so no multi-line pattern can span out. */
function multiLineHoldFor(line: string): number {
  let hold = 0;
  for (const rule of MULTI_LINE_HOLDS) {
    if (rule.holdLines > hold && rule.trigger.test(line)) {
      hold = rule.holdLines;
    }
  }
  return hold;
}

/** Single-pass incremental key-block state transition over one complete `line` (`O(line.length)`).
 *  Because `spec.blockBegin`, `spec.blockEnd`, and `BLOCK_SHELL_BREAK` are all single-line patterns, maintaining this
 *  1-bit state across completed lines is exact and avoids re-scanning earlier lines. */
function advanceKeyBlockState(inBlock: boolean, line: string): boolean {
  const hasMarker = line.includes("PRIVATE KEY");
  if (!inBlock && !hasMarker) return false;
  let open = inBlock;
  let pos = 0;
  while (pos < line.length) {
    if (!open) {
      if (!hasMarker) return false;
      BLOCK_BEGIN_ALL.lastIndex = pos;
      const begin = BLOCK_BEGIN_ALL.exec(line);
      if (!begin) return false;
      open = true;
      pos = begin.index + begin[0].length;
    }
    let endIndex = -1;
    let endAfter = -1;
    if (hasMarker) {
      BLOCK_END_ALL.lastIndex = pos;
      const end = BLOCK_END_ALL.exec(line);
      if (end) {
        endIndex = end.index;
        endAfter = end.index + end[0].length;
      }
    }
    const brkOffset = line.slice(pos).search(BLOCK_SHELL_BREAK);
    const brk = brkOffset < 0 ? -1 : pos + brkOffset;
    if (endIndex >= 0 && (brk < 0 || endIndex < brk)) {
      open = false;
      pos = endAfter;
      continue;
    }
    if (brk >= 0) {
      // Neither branch of `whole[0]` can cross a shell-break character, nor can any nested BEGIN before `brk` escape it.
      open = false;
      pos = brk + 1;
      continue;
    }
    return true;
  }
  return open;
}

/** Exact UTF-8 byte length of `str` matching `TextEncoder.encode(str).byteLength`, with zero allocation. */
function utf8ByteLength(str: string): number {
  let bytes = 0;
  const n = str.length;
  for (let i = 0; i < n; i += 1) {
    const c = str.charCodeAt(i);
    if (c < 0x80) {
      bytes += 1;
    } else if (c < 0x800) {
      bytes += 2;
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Splits `text` into complete lines (each ending with `\r?\n` or a lone `\r` followed by a non-`\n` character) and the
 *  remaining incomplete tail (keeping a trailing `\r` in `tail` so a split `\r\n` is never broken across chunks). */
function splitCompleteLines(text: string): { complete: string[]; tail: string } {
  const complete: string[] = [];
  let start = 0;
  const n = text.length;
  for (let i = 0; i < n; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x0a) {
      complete.push(text.slice(start, i + 1));
      start = i + 1;
    } else if (code === 0x0d && i + 1 < n && text.charCodeAt(i + 1) !== 0x0a) {
      complete.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  return { complete, tail: text.slice(start) };
}

/** Masks `text` preserving the exact `^` (line-start) and `[ \t]` / non-word preceding context from already-emitted text
 *  without ever re-masking earlier emitted output. */
function maskWithContext(text: string, atLineStart: boolean, lastWasHorizSpace: boolean): string {
  if (!text) return "";
  if (atLineStart) return maskSecrets(text);
  const pad = lastWasHorizSpace ? "! " : "!";
  const out = maskSecrets(pad + text);
  return out.startsWith(pad) ? out.slice(pad.length) : out;
}

/** Whether `code` (a UTF-16 code unit) ends a JS line for `^` / `$` under the `m` flag. */
function isLineTerminatorCode(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
}

/** Finds the furthest safe cut index inside an incomplete single line `line`, releasing after ASCII space/tab or after any
 *  complete non-ASCII code point strictly before the earliest hold trigger. Never splits a UTF-16 surrogate pair and never
 *  releases leading `[ \t]*(?:-[ \t]*)?` at the start of a line or after a JS line separator (`U+2028`/`U+2029`).
 *  Runs in strict `O(line.length)` time via a 3-state line-start prefix DFA (zero substring slicing per char). */
function safeSingleLineCut(line: string, atLineStart: boolean): number {
  const trig = earliestTriggerIndex(line);
  if (trig === 0) return 0;
  const limit = Math.min(line.length, trig);
  let cut = 0;
  // 0 = leading `[ \t]*`, 1 = leading `[ \t]*-[ \t]*`, 2 = past line-start prefix.
  let prefixState: 0 | 1 | 2 = atLineStart ? 0 : 2;
  for (let i = 0; i < limit; i += 1) {
    const code = line.charCodeAt(i);
    // Keep high surrogate paired with its low surrogate; never emit a split surrogate half.
    if (isHighSurrogate(code)) {
      if (i + 1 < limit && isLowSurrogate(line.charCodeAt(i + 1))) {
        prefixState = 2;
        cut = i + 2;
        i += 1;
      }
      continue;
    }
    const isHorizSpace = code === 0x20 || code === 0x09;
    const isNonAscii = code > 0x7f;
    if (prefixState === 0) {
      if (isHorizSpace) continue;
      if (code === 0x2d) {
        prefixState = 1;
        continue;
      }
      prefixState = 2;
    } else if (prefixState === 1) {
      if (isHorizSpace) continue;
      prefixState = 2;
    }
    if (isHorizSpace || isNonAscii) {
      cut = i + 1;
      if (isLineTerminatorCode(code)) {
        prefixState = 0;
      }
    }
  }
  return cut;
}

/** Creates a streaming secret masker derived from `secrets.json`. Holds at most `maxHoldBytes` (default 32 KiB UTF-8);
 *  past that limit emits one mask line and emits nothing more until stream end. Non-finite or `<= 0` `maxHoldBytes`
 *  values fall back safely to `STREAM_MASK_HOLD_MAX`. */
export function createStreamMasker(options: { maxHoldBytes?: number } = {}): StreamMasker {
  const rawMax = options.maxHoldBytes;
  const maxHoldBytes =
    typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax >= 1
      ? Math.floor(rawMax)
      : STREAM_MASK_HOLD_MAX;

  let completeLines: string[] = [];
  let completeHolds: number[] = [];
  let inKeyBlock = false;
  let maxHoldReach = -1;
  let tail = "";
  let heldBytes = 0;
  let atLineStart = true;
  let lastWasHorizSpace = false;
  let expired = false;
  let flushed = false;
  let emittedAny = false;

  const updateBoundaryState = (rawEmitted: string): void => {
    if (!rawEmitted) return;
    emittedAny = true;
    const lastCode = rawEmitted.charCodeAt(rawEmitted.length - 1);
    if (isLineTerminatorCode(lastCode)) {
      atLineStart = true;
      lastWasHorizSpace = false;
    } else {
      atLineStart = false;
      lastWasHorizSpace = lastCode === 0x20 || lastCode === 0x09;
    }
  };

  const releasePrefix = (rawPrefix: string): string => {
    if (!rawPrefix) return "";
    const masked = maskWithContext(rawPrefix, atLineStart, lastWasHorizSpace);
    updateBoundaryState(rawPrefix);
    return masked;
  };

  const clearHeld = (): void => {
    completeLines = [];
    completeHolds = [];
    inKeyBlock = false;
    maxHoldReach = -1;
    tail = "";
    heldBytes = 0;
  };

  const ingestAndDrain = (chunk: string): string => {
    let out = "";
    // Adjust exact UTF-8 byte count when a surrogate pair is completed across chunk boundaries (3 + 3 -> 4 bytes).
    const joinsSurrogate =
      tail.length > 0 &&
      isHighSurrogate(tail.charCodeAt(tail.length - 1)) &&
      isLowSurrogate(chunk.charCodeAt(0));
    heldBytes += utf8ByteLength(chunk) - (joinsSurrogate ? 2 : 0);

    const combinedTail = tail + chunk;
    const { complete: newComplete, tail: nextTail } = splitCompleteLines(combinedTail);
    tail = nextTail;

    if (newComplete.length > 0) {
      let safeCount = 0;
      for (const ln of newComplete) {
        const idx = completeLines.length;
        const hold = multiLineHoldFor(ln);
        inKeyBlock = advanceKeyBlockState(inKeyBlock, ln);
        completeLines.push(ln);
        completeHolds.push(hold);
        maxHoldReach = Math.max(maxHoldReach, idx + hold);
        if (maxHoldReach < idx + 1 && !inKeyBlock) {
          safeCount = idx + 1;
        }
      }
      if (safeCount > 0) {
        const rawHead = completeLines.slice(0, safeCount).join("");
        out += releasePrefix(rawHead);
        heldBytes -= utf8ByteLength(rawHead);
        completeLines = completeLines.slice(safeCount);
        completeHolds = completeHolds.slice(safeCount);
        maxHoldReach = -1;
        for (let i = 0; i < completeHolds.length; i += 1) {
          maxHoldReach = Math.max(maxHoldReach, i + completeHolds[i]!);
        }
      }
    }

    // Stream word-by-word / char-by-char inside the incomplete tail only when no earlier complete lines remain held.
    if (completeLines.length === 0 && tail.length > 0) {
      const cut = safeSingleLineCut(tail, atLineStart);
      if (cut > 0) {
        const rawHead = tail.slice(0, cut);
        out += releasePrefix(rawHead);
        tail = tail.slice(cut);
        heldBytes -= utf8ByteLength(rawHead);
      }
    }

    return out;
  };

  return {
    get expired(): boolean {
      return expired;
    },
    push(chunk: string): string {
      if (expired || flushed || !chunk) return "";
      let out = ingestAndDrain(chunk);
      if (heldBytes > maxHoldBytes) {
        expired = true;
        clearHeld();
        const needsLeadingNewline = emittedAny && !atLineStart;
        out += needsLeadingNewline ? `\n${MASK}\n` : `${MASK}\n`;
        emittedAny = true;
        atLineStart = true;
        lastWasHorizSpace = false;
      }
      return out;
    },
    flush(): string {
      if (flushed) return "";
      flushed = true;
      if (expired || (completeLines.length === 0 && !tail)) {
        clearHeld();
        return "";
      }
      const raw = completeLines.length > 0 ? `${completeLines.join("")}${tail}` : tail;
      clearHeld();
      return releasePrefix(raw);
    },
  };
}
