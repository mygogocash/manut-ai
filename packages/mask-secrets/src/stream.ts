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
}

interface KeptHoldRule {
  pattern: string;
  flags: string;
  mode: "word" | "line" | "multiline";
  holdLines: number;
  trigger?: (table: StreamMaskerSpec) => RegExp;
}

interface SplitHoldRule {
  pattern: string;
  holdLines: number;
}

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
  });

  const codePointFacts = (cp: number): PatternFacts => ({
    maxLineBreaks: cp === 0x0a ? 1 : 0,
    matchesAsciiSpace: cp === 0x20 || cp === 0x09,
    matchesNonAscii: cp > 0x7f,
    usesLineAnchor: false,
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
    let hasSpace = false;
    let hasTab = false;
    let hasNonAscii = false;
    let coversAllNonAscii = false;

    const markCp = (cp: number) => {
      if (cp === 0x0a) hasLf = true;
      if (cp === 0x20) hasSpace = true;
      if (cp === 0x09) hasTab = true;
      if (cp > 0x7f) hasNonAscii = true;
    };

    const markRange = (lo: number, hi: number) => {
      if (lo <= 0x0a && 0x0a <= hi) hasLf = true;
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
      if (ch === "s") {
        hasLf = true;
        hasSpace = true;
        hasTab = true;
        hasNonAscii = true;
      } else if (ch === "S") {
        hasNonAscii = true;
      } else if (ch === "D" || ch === "W") {
        hasLf = true;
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
        maxLineBreaks: hasLf ? 0 : 1,
        matchesAsciiSpace: !hasSpace || !hasTab,
        matchesNonAscii: !coversAllNonAscii,
        usesLineAnchor: false,
      };
    }
    return {
      maxLineBreaks: hasLf ? 1 : 0,
      matchesAsciiSpace: hasSpace || hasTab,
      matchesNonAscii: hasNonAscii,
      usesLineAnchor: false,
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
      return { maxLineBreaks: 0, matchesAsciiSpace: false, matchesNonAscii: false, usesLineAnchor: true };
    }
    if (ch === ".") {
      i += 1;
      return { maxLineBreaks: dotAll ? 1 : 0, matchesAsciiSpace: true, matchesNonAscii: true, usesLineAnchor: false };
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
        return { maxLineBreaks: 1, matchesAsciiSpace: true, matchesNonAscii: true, usesLineAnchor: false };
      }
      if (esc === "S") {
        i += 1;
        return { maxLineBreaks: 0, matchesAsciiSpace: false, matchesNonAscii: true, usesLineAnchor: false };
      }
      const cp = readEscapeCodePoint();
      return cp === null ? emptyFacts() : codePointFacts(cp);
    }
    i += 1;
    return codePointFacts(ch.charCodeAt(0));
  };

  const parseSeq = (): PatternFacts => {
    const acc = emptyFacts();
    while (i < source.length) {
      const ch = source.charAt(i);
      if (ch === "|" || ch === ")") break;
      const atom = parseAtom();
      const maxRepeat = parseQuantifier();
      if (maxRepeat === 0) continue;
      if (atom.maxLineBreaks > 0) {
        acc.maxLineBreaks = maxRepeat === Infinity ? Infinity : acc.maxLineBreaks + atom.maxLineBreaks * maxRepeat;
      }
      acc.matchesAsciiSpace = acc.matchesAsciiSpace || atom.matchesAsciiSpace;
      acc.matchesNonAscii = acc.matchesNonAscii || atom.matchesNonAscii;
      acc.usesLineAnchor = acc.usesLineAnchor || atom.usesLineAnchor;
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
    }
    return acc;
  };

  return parseAlt();
}

// ---------------------------------------------------------------------------
// Hold rules bound to every pattern in `secrets.json`
// ---------------------------------------------------------------------------

const WHOLE_BLOCK_PATTERN =
  "-{4,5} ?BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)? ?-{4,5}(?:[^`$()|;&<>{}]*?-{4,5} ?END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)? ?-{4,5}|(?:\\r?\\n[A-Za-z0-9+/=]{16,})*)";

const SPLIT_HOLD_RULES: readonly SplitHoldRule[] = [
  { pattern: "\\b(?:gh[pousr]_)([A-Za-z0-9]+(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[A-Za-z0-9]+){1,4})", holdLines: 4 },
  { pattern: "\\b(?:glpat-)([A-Za-z0-9_-]+(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[A-Za-z0-9_-]+){1,4})", holdLines: 4 },
];

const TOKENS_HOLD_LINES = 4;
const TOKENS_PATTERN =
  "\\b{prefixes}(?:[A-Za-z0-9_-]{8,}(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[a-z_-]*[A-Z0-9][a-z_-]*[A-Z0-9][A-Za-z0-9_-]*){0,4}|[a-z_-]*[A-Z0-9][A-Za-z0-9_-]*(?:(?:[ \\t]?\\r?\\n[ \\t]?|[ \\t])[a-z_-]*[A-Z0-9][a-z_-]*[A-Z0-9][A-Za-z0-9_-]*){1,4})";

const ASSIGNED_PATTERN = "\\b([a-z0-9_.-]*{names})=[^\\s\\\"'<>&;,)\\]]+";

const namesTrigger = (table: StreamMaskerSpec): RegExp => new RegExp(table.names, "i");

/** Every `kept` entry in `secrets.json`, bound by its exact source and flags to its hold rule. Adding a new `kept` pattern
 *  to `secrets.json` without registering its hold rule here causes `auditStreamMaskerSpec` (and the test suite) to fail. */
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
    trigger: () => /\b(?:(?:proxy-)?authorization|x-api-key|x-goog-api-key|api-key|x-auth-token|x-access-token|private-token)\b/i,
  },
  {
    pattern: "(\\bBearer[ \\t]+)([A-Za-z0-9._~+/-]{16,}=*)()",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => /\bBearer\b/,
  },
  {
    pattern: "(\\b(?:set-)?cookie[\\\"']?[ \\t]*:[ \\t]*[\\\"']?)([^\\s;=\\\"']+=[^\\r\\n\\\"']+)()",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: () => /\b(?:set-)?cookie\b/i,
  },
  {
    pattern: "(\\b[a-z][a-z0-9+.-]*://[^\\s:/@\\\"'<>]*:)([^\\s@/\\\"'<>]+)(@)",
    flags: "i",
    mode: "line",
    holdLines: 0,
    trigger: () => /\b[a-z][a-z0-9+.-]*:\/\//i,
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
    trigger: () => /"key"/,
  },
  {
    pattern: "(\\blogin[ \\t]+[^\\s]+(?:[ \\t]+|[ \\t]*\\r?\\n[ \\t]*)password[ \\t]+)([^\\s]+)()",
    flags: "",
    mode: "multiline",
    holdLines: 1,
    trigger: () => /\blogin\b/,
  },
  {
    pattern: "(\\bcurl\\b[^\\r\\n;&|]*?[ \\t](?:-u[ \\t]*|--user[ \\t=]+)[\\\"']?[^\\s:\\\"']+:)([^\\s\\\"'@]+)()",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => /\bcurl\b/,
  },
  {
    pattern: "(\\bmysql(?:dump|admin|import|show|check)?\\b[^\\r\\n;&|]*?[ \\t]-p)([^\\s\\\"';&|]+)()",
    flags: "",
    mode: "line",
    holdLines: 0,
    trigger: () => /\bmysql(?:dump|admin|import|show|check)?\b/,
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
// Precompiled streaming triggers derived from `secrets.json`
// ---------------------------------------------------------------------------

const utf8 = new TextEncoder();
const BLOCK_BEGIN_ALL = new RegExp(spec.blockBegin, "g");
const BLOCK_END_ALL = new RegExp(spec.blockEnd, "g");
const BLOCK_SHELL_BREAK = /[`$()|;&<>{}]/;
const BLOCK_BASE64_TAIL = /^(?:\r?\n[A-Za-z0-9+/=]{16,})*/;
const BLOCK_LINE_TRIGGER = /-{4,5}/;
const PREFIX_TRIGGER = new RegExp(`\\b${spec.prefixes}[A-Za-z0-9_-]`);
const LOGIN_TRIGGER = /\blogin\b/;
const LINE_START_PREFIX = /^[ \t]*(?:-[ \t]*)?$/;

/** Single-line triggers compiled once from `secrets.json` (`KEPT_HOLD_RULES` + `whole[0]` dash opener + `tokens`/`split`). */
const LINE_TRIGGERS: readonly RegExp[] = [
  BLOCK_LINE_TRIGGER,
  PREFIX_TRIGGER,
  new RegExp(spec.names, "i"),
  /\b(?:(?:proxy-)?authorization|x-api-key|x-goog-api-key|api-key|x-auth-token|x-access-token|private-token)\b/i,
  /\bBearer\b/,
  /\b(?:set-)?cookie\b/i,
  /\b[a-z][a-z0-9+.-]*:\/\//i,
  /"key"/,
  LOGIN_TRIGGER,
  /\bcurl\b/,
  /\bmysql(?:dump|admin|import|show|check)?\b/,
];

/** Earliest start index of any hold trigger within `line`, or `Infinity` if none can start on `line`. */
function earliestTriggerIndex(line: string): number {
  let earliest = Infinity;
  for (const rx of LINE_TRIGGERS) {
    const m = rx.exec(line);
    if (m && m.index < earliest) earliest = m.index;
  }
  return earliest;
}

/** How many additional complete lines after `line` must be held together with `line` so no multi-line pattern can span out. */
function multiLineHoldFor(line: string): number {
  if (PREFIX_TRIGGER.test(line)) return TOKENS_HOLD_LINES;
  if (LOGIN_TRIGGER.test(line)) return 1;
  return 0;
}

/** Whether `text` currently leaves a `whole[0]` private key block open (a BEGIN marker whose END has not yet arrived and
 *  that has not been terminated by a shell-break character outside its base64 tail). */
function hasOpenKeyBlock(text: string): boolean {
  if (!text.includes("PRIVATE KEY")) return false;
  let pos = 0;
  while (pos < text.length) {
    BLOCK_BEGIN_ALL.lastIndex = pos;
    const begin = BLOCK_BEGIN_ALL.exec(text);
    if (!begin) return false;
    const afterBegin = begin.index + begin[0].length;
    BLOCK_END_ALL.lastIndex = afterBegin;
    const end = BLOCK_END_ALL.exec(text);
    const tail = text.slice(afterBegin);
    const brkOffset = tail.search(BLOCK_SHELL_BREAK);
    const brk = brkOffset < 0 ? -1 : afterBegin + brkOffset;
    if (end && (brk < 0 || end.index < brk)) {
      pos = end.index + end[0].length;
      continue;
    }
    if (brk >= 0) {
      // Branch 1 (`[^`$()|;&<>{}]*?END`) cannot cross `brk`; Branch 2 (`(?:\r?\n[A-Za-z0-9+/=]{16,})*`) ends before `brk`.
      const b64 = BLOCK_BASE64_TAIL.exec(text.slice(afterBegin, brk));
      pos = afterBegin + (b64 ? b64[0].length : 0);
      continue;
    }
    return true;
  }
  return false;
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
 *  releases leading whitespace/YAML list dashes at the start of a line. */
function safeSingleLineCut(line: string, atLineStart: boolean): number {
  const trig = earliestTriggerIndex(line);
  if (trig === 0) return 0;
  const limit = Math.min(line.length, trig);
  let cut = 0;
  for (let i = 0; i < limit; i += 1) {
    const code = line.charCodeAt(i);
    // Keep high surrogate paired with its low surrogate; never emit a split surrogate half.
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < limit) {
        const low = line.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          // Complete non-ASCII astral code point ends at `i + 2`.
          const candidate = i + 2;
          if (!atLineStart || !LINE_START_PREFIX.test(line.slice(0, candidate))) cut = candidate;
          i += 1;
        }
      }
      continue;
    }
    const isHorizSpace = code === 0x20 || code === 0x09;
    const isNonAscii = code > 0x7f;
    if (isHorizSpace || isNonAscii) {
      const candidate = i + 1;
      if (!atLineStart || !LINE_START_PREFIX.test(line.slice(0, candidate))) cut = candidate;
    }
  }
  return cut;
}

/** Creates a streaming secret masker derived from `secrets.json`. Holds at most `maxHoldBytes` (default 32 KiB UTF-8);
 *  past that limit emits one mask line and emits nothing more until stream end. */
export function createStreamMasker(options: { maxHoldBytes?: number } = {}): StreamMasker {
  const maxHoldBytes = options.maxHoldBytes ?? STREAM_MASK_HOLD_MAX;
  let held = "";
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

  const drainSafe = (): string => {
    let out = "";
    const { complete, tail } = splitCompleteLines(held);
    if (complete.length > 0) {
      // Find the largest complete-line boundary `p` where no earlier line's multi-line hold reaches `p` and no open key
      // block crosses `p`.
      const holds = complete.map(multiLineHoldFor);
      let maxReach = -1;
      let prefixText = "";
      let safeCount = 0;
      for (let i = 0; i < complete.length; i += 1) {
        prefixText += complete[i]!;
        maxReach = Math.max(maxReach, i + holds[i]!);
        const p = i + 1;
        if (maxReach < p && !hasOpenKeyBlock(prefixText)) {
          safeCount = p;
        }
      }
      if (safeCount > 0) {
        const rawHead = complete.slice(0, safeCount).join("");
        out += releasePrefix(rawHead);
        held = complete.slice(safeCount).join("") + tail;
      }
    }

    // Only stream word-by-word / char-by-char inside the current line when no earlier complete lines remain held.
    if (held.length > 0 && splitCompleteLines(held).complete.length === 0) {
      const cut = safeSingleLineCut(held, atLineStart);
      if (cut > 0) {
        const rawHead = held.slice(0, cut);
        out += releasePrefix(rawHead);
        held = held.slice(cut);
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
      held += chunk;
      let out = drainSafe();
      if (held.length > 0 && utf8.encode(held).byteLength > maxHoldBytes) {
        expired = true;
        held = "";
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
      if (expired || !held) {
        held = "";
        return "";
      }
      const raw = held;
      held = "";
      return releasePrefix(raw);
    },
  };
}
