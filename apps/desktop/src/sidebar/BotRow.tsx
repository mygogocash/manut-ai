

import { fileName, splitMedia } from "../chat/parts/mediaLines";
import { stripMarkdownLinks } from "../lib/linearText";
import { termLinkText } from "../sessions/termShare";

/** Markdown-ish text to one plain line; a file the bot sent shows as its name, and an manut terminal link as that
 *  terminal's title (as its chip reads), never the raw `manut://terminal/…` address. */
export const plain = (raw: string) => {
  const { text, paths } = splitMedia(raw);
  return text ? flat(termLinkText(text)) : paths.map(fileName).join(", ");
};
const flat = (t: string) =>
  stripMarkdownLinks(
    t
      .replace(/```[\s\S]*?```/g, " ")
      // list markers at a line's start ("- Fix PR", "* a", "+ b", "1. c", "- [ ] task"): the preview read "…work: - Fi…"
      .replace(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
      .replace(/[`*_>#]/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
