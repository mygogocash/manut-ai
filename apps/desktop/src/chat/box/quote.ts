// The pure part of how a note quotes what it is about (chat/box/carry.ts): cut at a length and written as quoted lines. It holds no chip and
// no store, so the code that shows a picked element (code/designFrame.tsx), in the main window and in a lane's own window (item 163h), says
// it the same way and the same words go out.
import { t } from "../../i18n";

/** The longest selection a note quotes, in characters; the rest is cut with a line that says how much. */
export const QUOTE_MAX = 3_000;

/** The selection as a note quotes it: line ends made plain, blank lines at either end gone, and cut at QUOTE_MAX (never inside
 *  a character made of two code units) with `more` saying how many characters were left out. */
export function cutQuote(selection: string): { quote: string; more: number } {
  const clean = selection.replace(/\r\n?/g, "\n").replace(/^\s*\n/, "").replace(/\n\s*$/, "").replace(/[ \t]+$/gm, "");
  if (clean.length <= QUOTE_MAX) return { quote: clean, more: 0 };
  let at = QUOTE_MAX;
  const code = clean.charCodeAt(at - 1);
  if (code >= 0xd800 && code <= 0xdbff) at -= 1;
  return { quote: clean.slice(0, at), more: clean.length - at };
}

/** A note as it goes out: its quoted lines (an empty line as `>` alone), the place first when it has one, the cut line when it was cut,
 *  then the note after the person's word for it. */
export function quoteLines(c: { quote: string; more: number; note: string }, place?: string): string {
  const lines = c.quote.split("\n").map((l) => (l.trim() ? `> ${l}` : ">"));
  // the place goes first, as a line of the quote, so a message read back (`splitSent`) keeps it with the lines it names
  if (place) lines.unshift(`> ${place}`);
  if (c.more > 0) lines.push(`> ${t("carry.cut", { n: c.more.toLocaleString("en-US") })}`);
  if (c.note) lines.push(t("carry.noteLine", { note: c.note }));
  return lines.join("\n");
}
