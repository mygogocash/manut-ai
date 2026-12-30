// Incremental Markdown stabilizer and 40ms paint-frame coalescer for streamed chat answers.
// Renders completed words and Thai/CJK paragraphs smoothly without waiting for newlines,
// while holding back only layout-thrashing incomplete constructs at the very tail:
//   1. Incomplete code-fence opener lines (e.g. trailing ```ts before its newline, or lone ` / `` at line start).
//   2. Incomplete GFM table headers (pipe line awaiting separator) and partial trailing table rows without a newline.
//   3. Dangling unclosed inline tokens at EOF (`[label](partial-url`, unmatched `**`, `~~`, or backtick).
// Always flushes 100% of buffered text verbatim when `complete` is true so zero trailing characters are ever dropped.

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/;
const PARTIAL_FENCE_PREFIX_RE = /^ {0,3}(?:`{1,2}|~{1,2})$/;
const TABLE_SEP_CELL_RE = /^:?-{3,}:?$/;
const PARTIAL_TABLE_SEP_RE = /^[:\-| \t]+$/;
const INLINE_HOLD_MAX_CHARS = 40;

function isClosingFenceLine(line: string, char: string, minLen: number): boolean {
  let i = 0;
  let spaces = 0;
  while (i < line.length && line[i] === " " && spaces < 3) {
    i += 1;
    spaces += 1;
  }
  let run = 0;
  while (i < line.length && line[i] === char) {
    i += 1;
    run += 1;
  }
  if (run < minLen) return false;
  while (i < line.length) {
    if (line[i] !== " " && line[i] !== "\t") return false;
    i += 1;
  }
  return true;
}

/** Default coalescing window (ms) so rapid server deltas never thrash text selection or mobile Safari layout. */
export const STREAM_PAINT_MS = 40;

function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let buf = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      buf += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(buf.trim());
      buf = "";
    } else {
      buf += trimmed[i];
    }
  }
  cells.push(buf.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  if (!trimmed.includes("|") && !/^:?-{3,}:?$/.test(trimmed)) return false;
  const cells = splitTableCells(trimmed);
  return cells.length > 0 && cells.every((c) => TABLE_SEP_CELL_RE.test(c));
}

function countUnescapedPipes(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\" && line[i + 1] === "|") {
      i += 1;
      continue;
    }
    if (line[i] === "|") count += 1;
  }
  return count;
}

function isCandidateTableHeader(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  // Require leading pipe (`| A | B`) or at least two unescaped pipes (`A | B | C`) so ordinary prose (`A | B`) is never held back.
  return trimmed.startsWith("|") || countUnescapedPipes(trimmed) >= 2;
}

/** Finds the byte offset within a single non-fenced trailing line where a dangling unclosed inline construct starts,
 *  or `line.length` when the entire line is safe to paint immediately. */
function stableInlineEnd(line: string): number {
  let i = 0;
  let unclosedStart: number | null = null;
  let unclosedKind: "link" | "delim" | null = null;
  let hasCloseBracket = true;

  while (i < line.length) {
    const ch = line[i];

    // Escaped ASCII punctuation.
    if (ch === "\\" && i + 1 < line.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(line[i + 1] ?? "")) {
      i += 2;
      continue;
    }

    // Inline code span (`...`).
    if (ch === "`") {
      let len = 1;
      while (line[i + len] === "`") len += 1;
      const ticks = "`".repeat(len);
      const end = line.indexOf(ticks, i + len);
      if (end > i) {
        i = end + len;
        continue;
      }
      // Unclosed backtick run at the tail.
      if (line.length - i <= INLINE_HOLD_MAX_CHARS) {
        unclosedStart = i;
        unclosedKind = "delim";
      }
      break;
    }

    // Markdown link [label](url).
    if (ch === "[") {
      if (hasCloseBracket) {
        const closeBracket = line.indexOf("]", i + 1);
        if (closeBracket === -1) {
          hasCloseBracket = false;
        } else if (closeBracket > i) {
          if (line[closeBracket + 1] === "(") {
            const closeParen = line.indexOf(")", closeBracket + 2);
            if (closeParen > closeBracket + 1) {
              i = closeParen + 1;
              continue;
            }
            // Unclosed `[label](partial-url` at EOF: hold back from `[` until `)` arrives.
            unclosedStart = i;
            unclosedKind = "link";
            break;
          }
          // `[label]` right at EOF could be waiting for `(url)`.
          if (closeBracket === line.length - 1) {
            unclosedStart = i;
            unclosedKind = "link";
            break;
          }
        }
      }
      i += 1;
      continue;
    }

    // Strong (**...**).
    if (ch === "*" && line[i + 1] === "*") {
      const end = line.indexOf("**", i + 2);
      if (end > i + 2) {
        const inner = line.slice(i + 2, end);
        if (!inner.startsWith(" ") && !inner.endsWith(" ")) {
          i = end + 2;
          continue;
        }
      }
      if (line.length - i <= INLINE_HOLD_MAX_CHARS) {
        unclosedStart = i;
        unclosedKind = "delim";
        break;
      }
      i += 2;
      continue;
    }

    // Strikethrough (~~...~~).
    if (ch === "~" && line[i + 1] === "~") {
      const end = line.indexOf("~~", i + 2);
      if (end > i + 2) {
        i = end + 2;
        continue;
      }
      if (line.length - i <= INLINE_HOLD_MAX_CHARS) {
        unclosedStart = i;
        unclosedKind = "delim";
        break;
      }
      i += 2;
      continue;
    }

    // Trailing lone `*` or `~` at very EOF could be the first byte of `**` or `~~`.
    if ((ch === "*" || ch === "~") && i === line.length - 1) {
      unclosedStart = i;
      unclosedKind = "delim";
      break;
    }

    i += 1;
  }

  return unclosedStart !== null && unclosedKind !== null ? unclosedStart : line.length;
}

/** Returns the longest layout-stable prefix of `raw` while streaming (`complete === false`), or the complete exact string
 *  when `complete === true`. Never drops any trailing characters once settled. */
export function stabilizeStreamingMarkdown(raw: string, complete: boolean): string {
  if (complete || raw === "") return raw;

  const normalized = raw.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const lastIdx = lines.length - 1;
  const endsWithNewline = normalized.endsWith("\n");

  // Track block state (fenced code blocks and GFM tables) across every completed line before `lastIdx`.
  let openFence: { char: string; len: number } | null = null;
  let inTable = false;
  let pendingTableHeaderIdx: number | null = null;

  for (let idx = 0; idx < lastIdx; idx += 1) {
    const line = lines[idx]!;
    if (openFence) {
      if (isClosingFenceLine(line, openFence.char, openFence.len)) openFence = null;
      continue;
    }
    const fence = FENCE_OPEN_RE.exec(line);
    if (fence) {
      inTable = false;
      pendingTableHeaderIdx = null;
      const run = fence[1]!;
      openFence = { char: run[0]!, len: run.length };
      continue;
    }
    if (pendingTableHeaderIdx !== null) {
      if (isTableSeparator(line)) {
        inTable = true;
        pendingTableHeaderIdx = null;
        continue;
      }
      // Line after candidate header was not a table separator; it is ordinary text.
      pendingTableHeaderIdx = null;
    }
    if (inTable) {
      if (!line.trim() || !line.includes("|")) {
        inTable = false;
      } else {
        continue;
      }
    }
    if (isCandidateTableHeader(line)) {
      // Only treat the immediately preceding line before the trailing fragment as a pending table header
      // when there is no subsequent non-separator line yet.
      if (idx === lastIdx - 1) {
        pendingTableHeaderIdx = idx;
      } else if (isTableSeparator(lines[idx + 1]!)) {
        // Handled on next iteration when idx advances.
        pendingTableHeaderIdx = idx;
      }
    }
  }

  const tail = lines[lastIdx]!;

  // 1. Inside an open fenced code block: stream body lines immediately inside a synthesized closing fence,
  //    holding back only a lone partial closing fence (e.g. `` `` `` on the last line before the third backtick).
  if (openFence) {
    const closeFence = openFence.char.repeat(openFence.len);
    if (!endsWithNewline && PARTIAL_FENCE_PREFIX_RE.test(tail) && tail.trim()[0] === openFence.char) {
      return `${lines.slice(0, lastIdx).join("\n")}\n${closeFence}`;
    }
    const body = endsWithNewline ? normalized.slice(0, -1) : normalized;
    return `${body}\n${closeFence}`;
  }

  // 2. Trailing line after a completed candidate table header line: hold the candidate header while the next line is
  //    empty (waiting for `| --- |`) or still typing a separator (`| ---`).
  if (pendingTableHeaderIdx !== null) {
    if (tail === "" || PARTIAL_TABLE_SEP_RE.test(tail)) {
      return pendingTableHeaderIdx === 0 ? "" : lines.slice(0, pendingTableHeaderIdx).join("\n");
    }
  }

  // 3. Actively inside a GFM table: hold an incomplete trailing row until it closes with `|` or a newline arrives.
  if (inTable && !endsWithNewline && tail.includes("|") && !tail.trim().endsWith("|")) {
    return lines.slice(0, lastIdx).join("\n");
  }

  if (endsWithNewline) return normalized;

  // 4. Incomplete fence opener at the start of the trailing line (no newline yet).
  if (FENCE_OPEN_RE.test(tail) || PARTIAL_FENCE_PREFIX_RE.test(tail)) {
    return lastIdx === 0 ? "" : lines.slice(0, lastIdx).join("\n");
  }

  // 5. Candidate table header still being typed on the trailing line (only when not already inside a GFM table).
  if (!inTable && isCandidateTableHeader(tail)) {
    return lastIdx === 0 ? "" : lines.slice(0, lastIdx).join("\n");
  }

  // 6. Dangling unclosed inline Markdown tokens at EOF on the trailing line.
  const cut = stableInlineEnd(tail);
  if (cut < tail.length) {
    const prefix = lastIdx === 0 ? "" : `${lines.slice(0, lastIdx).join("\n")}\n`;
    return `${prefix}${tail.slice(0, cut)}`;
  }

  return normalized;
}

/** Coalesces rapid streamed deltas so UI state paints at most once per `intervalMs` (default 40ms) on an animation frame,
 *  with immediate synchronous flush on terminal settle and clean cancellation on unmount. */
export interface StreamCoalescer {
  push(text: string): void;
  flushNow(): void;
  cancel(): void;
}

export function createStreamCoalescer(
  onFlush: (buffered: string) => void,
  options: { intervalMs?: number; now?: () => number } = {},
): StreamCoalescer {
  const intervalMs = options.intervalMs ?? STREAM_PAINT_MS;
  const clock = options.now ?? (() => Date.now());
  let latest = "";
  let dirty = false;
  let lastPaint = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;

  const clearScheduled = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const paint = () => {
    clearScheduled();
    if (!dirty) return;
    dirty = false;
    lastPaint = clock();
    onFlush(latest);
  };

  const scheduleFrame = () => {
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        paint();
      });
    } else {
      paint();
    }
  };

  return {
    push(text: string) {
      latest = text;
      dirty = true;
      if (timer !== null || rafId !== null) return;
      const elapsed = clock() - lastPaint;
      const wait = lastPaint === 0 ? 0 : Math.max(0, intervalMs - elapsed);
      if (wait === 0) {
        scheduleFrame();
      } else {
        timer = setTimeout(() => {
          timer = null;
          scheduleFrame();
        }, wait);
      }
    },
    flushNow() {
      clearScheduled();
      if (!dirty) return;
      dirty = false;
      lastPaint = clock();
      onFlush(latest);
    },
    cancel() {
      clearScheduled();
      dirty = false;
    },
  };
}
