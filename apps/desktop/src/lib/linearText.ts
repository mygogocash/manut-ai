// Linear-time string trimming and markdown-link stripping helpers used in place of polynomial-backtracking regexes
// (such as `/\/+$/`, `/[\\/]+$/`, `/^-+|-+$/g`, and `/!?\[([^\]]*)\]\([^)]*\)/g`).

/** Drops every trailing character present in `chars` in O(n) time without regex backtracking. */
export function trimEndChars(s: string, chars: string): string {
  let end = s.length;
  while (end > 0 && chars.includes(s.charAt(end - 1))) end -= 1;
  return end === s.length ? s : s.slice(0, end);
}

/** Drops every trailing whitespace or character in `extraChars` in O(n) time (equivalent to `/[\s<extra>]+$/u`). */
export function trimEndWhitespaceAndChars(s: string, extraChars: string): string {
  let end = s.length;
  while (end > 0) {
    const ch = s.charAt(end - 1);
    if (extraChars.includes(ch) || /\s/.test(ch)) end -= 1;
    else break;
  }
  return end === s.length ? s : s.slice(0, end);
}

/** Drops every leading and trailing character present in `chars` in O(n) time without regex backtracking. */
export function trimChars(s: string, chars: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && chars.includes(s.charAt(start))) start += 1;
  while (end > start && chars.includes(s.charAt(end - 1))) end -= 1;
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

/** Strips `[text](url)` (and `![text](url)` when `allowImages` is true) down to `text` in O(n) time. */
export function stripMarkdownLinks(s: string, allowImages = false): string {
  let out = "";
  let pos = 0;
  let lastEmit = 0;
  while (pos < s.length) {
    const open = s.indexOf("[", pos);
    if (open < 0) break;
    const closeBracket = s.indexOf("]", open + 1);
    if (closeBracket < 0) break;
    if (s.charCodeAt(closeBracket + 1) !== 40) {
      // Every '[' inside (open, closeBracket) shares the same first ']', so none of them can match either.
      pos = closeBracket + 1;
      continue;
    }
    const closeParen = s.indexOf(")", closeBracket + 2);
    if (closeParen < 0) break;
    const hasBang = allowImages && open > 0 && s.charCodeAt(open - 1) === 33 && open - 1 >= lastEmit;
    const matchStart = hasBang ? open - 1 : open;
    out += s.slice(lastEmit, matchStart) + s.slice(open + 1, closeBracket);
    lastEmit = closeParen + 1;
    pos = lastEmit;
  }
  return lastEmit === 0 ? s : out + s.slice(lastEmit);
}

/** Linear-time fence-opener parser equivalent to `/^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*(.*?)\s*$/`. */
export function parseFenceLine(line: string): { fence: string; info: string; rest: string } | null {
  const trimmed = line.trimEnd();
  if (trimmed.includes("\n") || trimmed.includes("\r") || trimmed.includes("\u2028") || trimmed.includes("\u2029")) return null;
  const n = trimmed.length;
  let i = 0;
  while (i < n && i < 3 && trimmed.charCodeAt(i) === 32) i += 1;
  const ch = trimmed[i];
  if (ch !== "`" && ch !== "~") return null;
  const fStart = i;
  while (i < n && trimmed[i] === ch) i += 1;
  if (i - fStart < 3) return null;
  const fence = trimmed.slice(fStart, i);
  while (i < n && (trimmed.charCodeAt(i) === 32 || trimmed.charCodeAt(i) === 9)) i += 1;
  const infoStart = i;
  while (i < n && trimmed.charAt(i) !== "`" && !/\s/.test(trimmed.charAt(i))) i += 1;
  const info = trimmed.slice(infoStart, i);
  while (i < n && (trimmed.charCodeAt(i) === 32 || trimmed.charCodeAt(i) === 9)) i += 1;
  return { fence, info, rest: trimmed.slice(i) };
}

/** Case-insensitive ASCII suffix check ending at `end` in `s`, without `.toLowerCase()` allocation or Unicode length shifts. */
export function endsWithAsciiCI(s: string, end: number, lowerAscii: string): boolean {
  const len = lowerAscii.length;
  if (end < len) return false;
  const start = end - len;
  for (let i = 0; i < len; i += 1) {
    let c = s.charCodeAt(start + i);
    if (c >= 65 && c <= 90) c += 32;
    if (c !== lowerAscii.charCodeAt(i)) return false;
  }
  return true;
}
