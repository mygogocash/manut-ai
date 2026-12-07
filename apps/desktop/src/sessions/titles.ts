// A session's name in SESSIONS, in this order: what the person typed when renaming it, the title the agent
// gave its conversation (Claude Code's own title, a Codex thread name, a Hermes session title), a short
// summary of the person's first real message made here on this computer, and last the folder. No model is
// asked for a title: the summary is plain text work.

import { stripMarkdownLinks, trimEndWhitespaceAndChars } from "../lib/linearText";

/** Longest summary, in characters as a person counts them (an emoji or a Hangul syllable is one). */
export const TITLE_MAX = 40;

const CLIP_TRAILING_PUNCT = ",;:\u3001\uff0c\u2014\u2013-";
const FIRST_TRAILING_PUNCT = ",;:\u3001\uff0c";

/** Linear-time match of the first sentence or clause boundary (replaces back-tracking /^(.+?)(?:([.!?]+)(?=\s|$)|...)/u). */
function firstSentenceBoundary(line: string): { head: string; punct: string } | null {
  const n = line.length;
  if (n === 0) return null;
  const firstStep = (line.codePointAt(0) ?? 0) > 0xffff ? 2 : 1;
  for (let i = firstStep; i < n; ) {
    const ch = line[i];
    if (ch === "." || ch === "!" || ch === "?") {
      let end = i + 1;
      while (end < n && (line[end] === "." || line[end] === "!" || line[end] === "?")) end += 1;
      if (end === n || /\s/.test(line[end])) return { head: line.slice(0, i), punct: line.slice(i, end) };
      i = end;
      continue;
    }
    if (ch === "\u3002" || ch === "\uff01" || ch === "\uff1f") {
      let end = i + 1;
      while (end < n && (line[end] === "\u3002" || line[end] === "\uff01" || line[end] === "\uff1f")) end += 1;
      return { head: line.slice(0, i), punct: line.slice(i, end) };
    }
    if (ch === ";" || ch === "\uff1b") return { head: line.slice(0, i), punct: "" };
    if (/\s/.test(ch) && i + 2 < n && (line[i + 1] === "\u2014" || line[i + 1] === "\u2013" || line[i + 1] === "-") && /\s/.test(line[i + 2])) {
      return { head: line.slice(0, i), punct: "" };
    }
    i += (line.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
  }
  return null;
}

const graphemer =
  typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const graphemes = (s: string): string[] => (graphemer ? Array.from(graphemer.segment(s), (x) => x.segment) : Array.from(s));

/** Has a letter or a digit in some script: a line of only emoji, punctuation or symbols says nothing. */
const wordy = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** `s` cut to `max` characters: at the last space when there is one in the second half, else mid-word (Japanese
 *  and Chinese have no spaces), then an ellipsis. Never splits an emoji or a Hangul syllable. */
export function clipTitle(s: string, max = TITLE_MAX): string {
  const g = graphemes(s);
  if (g.length <= max) return s;
  const head = g.slice(0, max - 1);
  // the head already ends at a word when the next character is a space
  const space = g[max - 1] === " " ? head.length : head.lastIndexOf(" ");
  const kept = (space >= Math.floor((max - 1) / 2) ? head.slice(0, space) : head).join("");
  return `${trimEndWhitespaceAndChars(kept, CLIP_TRAILING_PUNCT)}…`;
}

/**
 * The person's message as a short session name: no code blocks, links, `@file` references or a leading
 * `/command`; the first line that has words, and of it the first sentence or clause; at most TITLE_MAX
 * characters, cut at a word. "" when nothing worth a name is left (a bare command, a link, an emoji).
 */
export function promptTitle(raw: string, max = TITLE_MAX): string {
  let t = String(raw ?? "").replace(/\r\n?/g, "\n");
  t = t.replace(/(```|~~~)[\s\S]*?(\1|$)/g, "\n"); // fenced code, an unclosed fence to the end
  t = stripMarkdownLinks(t, true); // [text](url) -> text
  t = t.replace(/<?\b(?:https?|ftp|file):\/\/[^\s>]+>?/gi, " ").replace(/\bwww\.\S+/gi, " ");
  t = t.replace(/(^|\s)@\S+/g, "$1"); // @src/app.ts, @file:notes.md
  t = t.replace(/(^|\n)[ \t]*\/[A-Za-z][\w:.-]*/g, "$1"); // /review, /compact at a line's start
  t = t.replace(/`([^`\n]*)`/g, "$1");
  const line = t
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s*(?:#{1,6}|>+|[-*+•]|\d+[.)])\s+/u, "")
        .replace(/[*_~]{2,}/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .find(wordy);
  if (!line) return "";
  // the first sentence or clause: up to . ! ? before a space or the end, a CJK full-stop/bang/query anywhere, or ; / a spaced dash
  const m = firstSentenceBoundary(line);
  const stop = (m?.punct ?? "").match(/[!?！？]/u)?.[0] ?? "";
  let first = m ? m.head + stop : line;
  first = trimEndWhitespaceAndChars(first, FIRST_TRAILING_PUNCT).trim();
  if (!wordy(first)) first = line;
  return clipTitle(first, max);
}

/** Where a session's name came from. */
export type TitleSource = "person" | "model" | "agent" | "prompt" | "folder";

/** The name a session shows, by the order above, and where it came from. */
export function pickTitle(
  s: { title?: string; modelTitle?: string; agentTitle?: string; promptTitle?: string },
  folder: string,
): { title: string; source: TitleSource } {
  const clean = (v?: string) => (v ?? "").replace(/\s+/g, " ").trim();
  if (clean(s.title)) return { title: clean(s.title), source: "person" };
  // a title the person's chosen model wrote (Settings › Titles and words) is a proposal: it stands in for the agent's and the summary, never for a name the person gave
  if (clean(s.modelTitle)) return { title: clean(s.modelTitle), source: "model" };
  if (clean(s.agentTitle)) return { title: clean(s.agentTitle), source: "agent" };
  if (clean(s.promptTitle)) return { title: clean(s.promptTitle), source: "prompt" };
  return { title: folder, source: "folder" };
}

// ---- names the person gave (this computer only) ---------------------------------------------

export const TITLES_KEY = "manut.sessions.titles";
export const TITLES_MAX = 200;
export const NAME_MAX = 80;

/** Saved names by `<agent>:<agent session id>`: the agent's own conversation id outlives manut's row, so a
 *  name stays with the conversation (a Restart, a Claude Code `--resume`). */
export function parseTitles(raw: string | null): Record<string, string> {
  try {
    const v = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [k, t] of Object.entries(v)) if (typeof t === "string" && t.trim() && k) out[k] = t.slice(0, NAME_MAX);
    return out;
  } catch {
    return {};
  }
}

/** `map` with `key` set to `title` (moved to the newest end) or removed (`null`), oldest dropped past TITLES_MAX. */
export function putTitle(map: Record<string, string>, key: string, title: string | null): Record<string, string> {
  const next = { ...map };
  delete next[key];
  if (title) next[key] = title;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - TITLES_MAX))) delete next[k];
  return next;
}
