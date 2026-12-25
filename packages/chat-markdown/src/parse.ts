// Pure, dependency-free Markdown block and inline parser built for streaming chat replies.
// Handles unclosed code fences and partial tables gracefully, rejects unsafe URL schemes,
// and treats raw HTML as plain text so callers never touch dangerouslySetInnerHTML.

export type TextAlign = "left" | "center" | "right";

export type InlineNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "strong"; readonly children: readonly InlineNode[] }
  | { readonly kind: "em"; readonly children: readonly InlineNode[]; readonly hangul: boolean }
  | { readonly kind: "strike"; readonly children: readonly InlineNode[] }
  | { readonly kind: "link"; readonly href: string; readonly label: readonly InlineNode[]; readonly bare: boolean };

export interface ListItemNode {
  readonly checked?: boolean;
  readonly children: readonly InlineNode[];
  readonly sublists?: readonly ListBlock[];
}

export interface ListBlock {
  readonly kind: "list";
  readonly ordered: boolean;
  readonly start: number;
  readonly items: readonly ListItemNode[];
}

export type BlockNode =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3 | 4; readonly children: readonly InlineNode[] }
  | { readonly kind: "paragraph"; readonly children: readonly InlineNode[] }
  | { readonly kind: "code"; readonly lang: string | null; readonly code: string; readonly closed: boolean }
  | { readonly kind: "blockquote"; readonly blocks: readonly BlockNode[] }
  | ListBlock
  | {
      readonly kind: "table";
      readonly headers: readonly (readonly InlineNode[])[];
      readonly alignments: readonly (TextAlign | undefined)[];
      readonly rows: readonly (readonly (readonly InlineNode[])[])[];
    }
  | { readonly kind: "hr" };

const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
const SAFE_SCHEME = /^(?:https?:|mailto:)/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/;
const HEADING = /^ {0,3}(#{1,4})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const HR = /^ {0,3}(?:(\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const UL_ITEM = /^([ \t]*)[-*+][ \t]+(.*)$/;
const OL_ITEM = /^([ \t]*)(\d{1,9})[.)][ \t]+(.*)$/;
const TASK_PREFIX = /^\[([ xX])\][ \t]+(.*)$/;
const TABLE_SEP = /^\|?(?:[ \t]*:?-{3,}:?[ \t]*\|?)+$/;
const BARE_URL = /https?:\/\/[^\s<>()]+/g;

/** Allows only http:, https:, and mailto: URLs; returns null for javascript:, data:, or malformed strings. */
export function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u0020]/.test(trimmed)) return null;
  if (!SAFE_SCHEME.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:"
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

function plainTextOf(nodes: readonly InlineNode[]): string {
  let out = "";
  for (const n of nodes) {
    if (n.kind === "text" || n.kind === "code") out += n.text;
    else if (n.kind === "link") out += plainTextOf(n.label);
    else out += plainTextOf(n.children);
  }
  return out;
}

function pushText(out: InlineNode[], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === "text") {
    out[out.length - 1] = { kind: "text", text: last.text + text };
    return;
  }
  out.push({ kind: "text", text });
}

function appendPlainWithBareUrls(out: InlineNode[], text: string): void {
  if (!text) return;
  BARE_URL.lastIndex = 0;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = BARE_URL.exec(text)) !== null) {
    if (m.index > lastIdx) pushText(out, text.slice(lastIdx, m.index));
    let url = m[0];
    let trailing = "";
    while (/[.,;:!?'"\]]$/.test(url)) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    const ok = safeHref(url);
    if (ok) out.push({ kind: "link", href: ok, label: [{ kind: "text", text: ok }], bare: true });
    else pushText(out, url);
    if (trailing) pushText(out, trailing);
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < text.length) pushText(out, text.slice(lastIdx));
}

/** Parses inline Markdown constructs (code spans, links, bold, italic, strike, bare URLs) in linear scan order. */
export function parseInline(input: string, depth = 0): readonly InlineNode[] {
  if (!input) return [];
  if (depth > 6) return [{ kind: "text", text: input }];
  const out: InlineNode[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    // Escaped ASCII punctuation.
    if (ch === "\\" && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(input[i + 1] ?? "")) {
      pushText(out, input[i + 1] ?? "");
      i += 2;
      continue;
    }

    // Inline code span with matching backtick fence count.
    if (ch === "`") {
      let len = 1;
      while (input[i + len] === "`") len += 1;
      const ticks = "`".repeat(len);
      const end = input.indexOf(ticks, i + len);
      if (end > i) {
        const inner = input.slice(i + len, end);
        out.push({ kind: "code", text: inner.startsWith(" ") && inner.endsWith(" ") && inner.length > 2 ? inner.slice(1, -1) : inner });
        i = end + len;
        continue;
      }
      pushText(out, ticks);
      i += len;
      continue;
    }

    // Markdown link [label](url).
    if (ch === "[") {
      const closeBracket = input.indexOf("]", i + 1);
      if (closeBracket > i && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const rawLabel = input.slice(i + 1, closeBracket);
          const rawUrl = input.slice(closeBracket + 2, closeParen);
          const href = safeHref(rawUrl);
          if (href) {
            out.push({ kind: "link", href, label: parseInline(rawLabel, depth + 1), bare: rawLabel.trim() === href });
            i = closeParen + 1;
            continue;
          }
          // Disallowed URL scheme renders the visible label plainly, never as a clickable link.
          for (const node of parseInline(rawLabel, depth + 1)) out.push(node);
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Strong (**text** or __text__)
    if ((ch === "*" || ch === "_") && input[i + 1] === ch) {
      const marker = ch + ch;
      const end = input.indexOf(marker, i + 2);
      if (end > i + 2) {
        const inner = input.slice(i + 2, end);
        if (!inner.startsWith(" ") && !inner.endsWith(" ")) {
          out.push({ kind: "strong", children: parseInline(inner, depth + 1) });
          i = end + 2;
          continue;
        }
      }
    }

    // Strikethrough (~~text~~)
    if (ch === "~" && input[i + 1] === "~") {
      const end = input.indexOf("~~", i + 2);
      if (end > i + 2) {
        out.push({ kind: "strike", children: parseInline(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // Emphasis (*text* or _text_) with Hangul slant guard.
    if (ch === "*" || (ch === "_" && (i === 0 || /\s/.test(input[i - 1] ?? "")))) {
      const end = input.indexOf(ch, i + 1);
      if (end > i + 1) {
        const inner = input.slice(i + 1, end);
        const validBoundary = ch === "*" || end + 1 >= input.length || /[\s.,;:!?)]/.test(input[end + 1] ?? "");
        if (validBoundary && !inner.startsWith(" ") && !inner.endsWith(" ")) {
          const children = parseInline(inner, depth + 1);
          out.push({ kind: "em", children, hangul: HANGUL.test(plainTextOf(children)) });
          i = end + 1;
          continue;
        }
      }
    }

    // Batch plain characters until the next potential markup token or URL.
    let next = i + 1;
    while (next < input.length) {
      const nc = input[next];
      if (nc === "\\" || nc === "`" || nc === "[" || nc === "*" || nc === "_" || nc === "~" || nc === "h") break;
      next += 1;
    }
    if (ch === "h" && input.slice(i).startsWith("http")) {
      BARE_URL.lastIndex = i;
      const m = BARE_URL.exec(input);
      if (m && m.index === i) {
        appendPlainWithBareUrls(out, m[0]);
        i += m[0].length;
        continue;
      }
    }
    pushText(out, input.slice(i, next));
    i = next;
  }

  return out;
}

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

function parseAlign(cell: string): TextAlign | undefined {
  const c = cell.trim();
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return undefined;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("-") && (trimmed.includes("|") || TABLE_SEP.test(trimmed)) && splitTableCells(trimmed).every((c) => /^:?-{3,}:?$/.test(c));
}

function isBlockStart(line: string): boolean {
  return (
    FENCE_OPEN.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    QUOTE.test(line) ||
    UL_ITEM.test(line) ||
    OL_ITEM.test(line)
  );
}

const MAX_BLOCK_DEPTH = 8;

/** Parses Markdown text into a flat, safe block AST suitable for streaming and completed replies. */
export function parseMarkdown(source: string, depth = 0): readonly BlockNode[] {
  if (depth > MAX_BLOCK_DEPTH) {
    return [{ kind: "paragraph", children: parseInline(source) }];
  }
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block (gracefully closes at EOF when still streaming).
    const fenceMatch = FENCE_OPEN.exec(line);
    if (fenceMatch) {
      const fence = fenceMatch[1] ?? "```";
      const fenceChar = fence[0] ?? "`";
      const info = (fenceMatch[2] ?? "").trim();
      const lang = info ? info.split(/\s+/)[0] ?? null : null;
      const bodyLines: string[] = [];
      i += 1;
      let closed = false;
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fence.length},}[ \\t]*$`);
      while (i < lines.length) {
        const cur = lines[i] ?? "";
        if (closeRe.test(cur)) {
          closed = true;
          i += 1;
          break;
        }
        bodyLines.push(cur);
        i += 1;
      }
      blocks.push({ kind: "code", lang, code: bodyLines.join("\n"), closed });
      continue;
    }

    // ATX heading (# to ####).
    const hMatch = HEADING.exec(line);
    if (hMatch) {
      const level = Math.min(4, Math.max(1, (hMatch[1] ?? "#").length)) as 1 | 2 | 3 | 4;
      blocks.push({ kind: "heading", level, children: parseInline((hMatch[2] ?? "").trim()) });
      i += 1;
      continue;
    }

    // Horizontal rule.
    if (HR.test(line)) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }

    // Blockquote.
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const q = QUOTE.exec(lines[i] ?? "");
        if (!q) break;
        inner.push(q[1] ?? "");
        i += 1;
      }
      blocks.push({ kind: "blockquote", blocks: parseMarkdown(inner.join("\n"), depth + 1) });
      continue;
    }

    // GFM table (header line + separator line + optional rows).
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1] ?? "")) {
      const headerCells = splitTableCells(line);
      const alignments = splitTableCells(lines[i + 1] ?? "").map(parseAlign);
      i += 2;
      const rows: (readonly InlineNode[])[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        const rawCells = splitTableCells(rowLine);
        const cells = headerCells.map((_, idx) => parseInline(rawCells[idx] ?? ""));
        rows.push(cells);
        i += 1;
      }
      blocks.push({
        kind: "table",
        headers: headerCells.map((c) => parseInline(c)),
        alignments,
        rows,
      });
      continue;
    }

    // Unordered, ordered, and GFM task lists.
    const ulMatch = UL_ITEM.exec(line);
    const olMatch = OL_ITEM.exec(line);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch && !ulMatch);
      const start = ordered ? Number.parseInt(olMatch?.[2] ?? "1", 10) || 1 : 1;
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const cur = lines[i] ?? "";
        const m = ordered ? OL_ITEM.exec(cur) : UL_ITEM.exec(cur);
        if (!m) break;
        let text = ordered ? (m[3] ?? "") : (m[2] ?? "");
        let checked: boolean | undefined;
        if (!ordered) {
          const task = TASK_PREFIX.exec(text);
          if (task) {
            checked = (task[1] ?? " ").toLowerCase() === "x";
            text = task[2] ?? "";
          }
        }
        items.push(checked === undefined ? { children: parseInline(text) } : { checked, children: parseInline(text) });
        i += 1;
      }
      blocks.push({ kind: "list", ordered, start, items });
      continue;
    }

    // Paragraph (absorbs consecutive non-block lines).
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      if (!next.trim() || isBlockStart(next)) break;
      if (next.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1] ?? "")) break;
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ kind: "paragraph", children: parseInline(paraLines.join("\n")) });
  }

  return blocks;
}
