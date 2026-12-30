// Validation, cleaning and error wording for a chat thread's title (item 366), shared by Practice, Connected and the
// sidebar's in-place rename field so every surface enforces the exact same limits before anything is sent.
import { maskSecrets } from "@manut/mask-secrets";
import { t } from "../i18n";

/** The longest title a person may give a chat by hand (code points), matching apps/api `MAX_TITLE_CHARS`. */
export const MAX_CHAT_TITLE = 80;

/** The longest title a model writes automatically (code points), matching `title_run.rs` `TITLE_MAX` and API `AUTO_TITLE_MAX_CHARS`. */
export const AUTO_TITLE_MAX = 60;

/** Control characters and Unicode line/paragraph separators refused in a chat title so every title stays on one line. */
const TITLE_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/** Strips invisible formatting marks (zero-width spaces, direction overrides, BOM, soft hyphen, tag chars) from model titles. */
function stripInvisibleMarks(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    const hidden =
      cp === 0x00ad || cp === 0x034f || cp === 0x061c || cp === 0x180e ||
      (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2060 && cp <= 0x2064) || (cp >= 0x2066 && cp <= 0x206f) ||
      cp === 0xfeff || (cp >= 0xfff9 && cp <= 0xfffb) || (cp >= 0xe0000 && cp <= 0xe007f);
    if (!hidden) out += ch;
  }
  return out;
}

export type ChatTitleProblem = "empty" | "too_long" | "one_line";

/** Checks a person's typed chat title: trimmed, non-empty, single line without control characters, and at most `MAX_CHAT_TITLE` code points. */
export function chatTitleToSend(value: unknown): { ok: true; title: string } | { ok: false; code: ChatTitleProblem } {
  if (typeof value !== "string") return { ok: false, code: "empty" };
  const title = value.trim();
  if (!title) return { ok: false, code: "empty" };
  if (TITLE_REFUSED.test(title)) return { ok: false, code: "one_line" };
  if ([...title].length > MAX_CHAT_TITLE) return { ok: false, code: "too_long" };
  return { ok: true, title };
}

/** Masks secrets in a manual title before cutting back to `MAX_CHAT_TITLE` code points, so redaction can never leave a partial secret. */
export function maskChatTitle(title: string): string {
  return [...maskSecrets(title)].slice(0, MAX_CHAT_TITLE).join("").trim();
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isTagLeadByte(code: number): boolean {
  return isAsciiAlpha(code) || code === 0x21 /* ! */ || code === 0x3f /* ? */;
}

/** Strips HTML comments, Markdown autolinks (`<scheme:...>`), and HTML tags in a single linear pass,
 *  re-checking buffered `<` and `</` prefixes so nested markup such as `<<script>script>` or `</<b>script>`
 *  can never reassemble into a tag or comment after inner markup is removed. */
function stripAngleMarkup(line: string): string {
  const out: string[] = [];
  let i = 0;
  const len = line.length;

  const skipComment = (start: number): number => {
    const close = line.indexOf("-->", start);
    return close === -1 ? len : close + 3;
  };

  const skipTag = (start: number): number => {
    const close = line.indexOf(">", start);
    return close === -1 ? len : close + 1;
  };

  while (i < len) {
    if (line.startsWith("<!--", i)) {
      i = skipComment(i + 4);
    } else if (line.charCodeAt(i) === 0x3c /* < */ && i + 1 < len) {
      const next = line.charCodeAt(i + 1);
      if (isTagLeadByte(next)) {
        i = skipTag(i + 2);
      } else if (next === 0x2f /* / */ && i + 2 < len && isTagLeadByte(line.charCodeAt(i + 2))) {
        i = skipTag(i + 3);
      } else {
        out.push("<");
        i += 1;
        continue;
      }
    } else {
      out.push(line.charAt(i));
      i += 1;
      continue;
    }

    while (i < len && out.length > 0) {
      const last = out[out.length - 1];
      if (last === "<") {
        if (line.startsWith("!--", i)) {
          out.pop();
          i = skipComment(i + 3);
        } else if (isTagLeadByte(line.charCodeAt(i))) {
          out.pop();
          i = skipTag(i + 1);
        } else if (line.charCodeAt(i) === 0x2f /* / */ && i + 1 < len && isTagLeadByte(line.charCodeAt(i + 1))) {
          out.pop();
          i = skipTag(i + 2);
        } else {
          break;
        }
      } else if (last === "/" && out.length >= 2 && out[out.length - 2] === "<" && isTagLeadByte(line.charCodeAt(i))) {
        out.pop();
        out.pop();
        i = skipTag(i + 1);
      } else {
        break;
      }
    }
  }

  return out.join("");
}

/** Cleans a model-written short title to plain words on one line (mirroring `title_run.rs` and `apps/api/src/chat-store.ts`),
 *  masking secrets before truncating to `max` code points. Returns `""` when nothing usable remains. */
export function cleanChatAutoTitle(raw: string, max = AUTO_TITLE_MAX): string {
  const plainLine = (line: string): string => {
    const withoutMarkdown = stripInvisibleMarks(line)
      .replace(/[\p{Cc}\p{Zl}\p{Zp}\t]+/gu, " ")
      .replace(/!\[[^\]\n]*\]\([^)\n]*\)?/g, "")
      .replace(/!\[[^\]\n]*\](?:\[[^\]\n]*\])?/g, "")
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)?/g, "$1")
      .replace(/\[([^\]\n]*)\]\[[^\]\n]*\]/g, "$1");
    return stripAngleMarkup(withoutMarkdown)
      .replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:mailto|data|javascript|file|vbscript):|(?:^|[\s(])\/\/)[^\s<>()[\]]*/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  };
  const first = raw.split(/\r?\n/).map(plainLine).find((l) => l.length > 0) ?? "";
  if (!first) return "";
  let s = first.replace(/^[#*\s]+/, "").replace(/\*+$/, "").trim();
  for (const [open, close] of [['"', '"'], ["'", "'"], ["“", "”"], ["「", "」"], ["`", "`"]] as const) {
    if ([...s].length > 1 && s.startsWith(open) && s.endsWith(close)) {
      s = s.slice(open.length, s.length - close.length).trim();
    }
  }
  s = s.replace(/[.。]+$/, "").trim();
  if (!s) return "";
  const masked = maskSecrets(s).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  if (!masked) return "";
  const chars = [...masked];
  return chars.length <= max ? masked : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/** Human-readable words for a chat title validation problem. */
export function chatTitleProblemWords(code: ChatTitleProblem): string {
  if (code === "empty") return t("row.renameEmpty");
  if (code === "one_line") return t("row.renameOneLine");
  return t("row.renameTooLong", { max: MAX_CHAT_TITLE });
}
