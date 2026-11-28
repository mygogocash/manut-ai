// Search in Settings (item 167i): what a typed query is made of, and where a text holds its words. Pure, so a test reads every
// rule without a page. The rule that decides is the palette's own (`matches`: every word typed is somewhere in the text, in any
// case, plain matching on the words a person reads, in whatever language they are shown in); marking uses a pattern built from the
// same words, escaped and run with the flags `giu` over the text as drawn, never over a lowercased copy (a lowercase copy can be
// longer or shorter than the text for some letters, which would put every mark after it off, as item 150 found for its find).
// Thai and every other script go through the same way, since no step splits words or reads a space.
import { matches } from "../../palette/filter";

/** The words of a query, in the order typed: split on white space, none of them empty. */
export const termsOf = (query: string): string[] => query.split(/\s+/).filter(Boolean);

/** Whether a search is on: something other than white space is typed. */
export const searching = (query: string): boolean => termsOf(query).length > 0;

/** Whether `text` holds every word of `query`. A query with no words holds in every text. */
export const holds = (text: string, query: string): boolean => matches(text, query);

const SYNTAX = /[.*+?^${}()|[\]\\]/g;

/** A piece of a text and whether the query's words are in it. */
export interface Run {
  readonly text: string;
  readonly mark: boolean;
}

/** `text` cut into pieces, the places the query's words stand marked (words with only white space between them in the text are one). The longest word goes first in the pattern, so a word that
 *  begins another ("fon" and "font") never takes the other's place and leaves its end unmarked. No match, or no query, is one
 *  piece that is not marked. */
export function markRuns(text: string, query: string): Run[] {
  const words = [...new Set(termsOf(query))].sort((a, b) => b.length - a.length);
  if (!words.length || !text) return [{ text, mark: false }];
  let re: RegExp;
  try {
    re = new RegExp(words.map((w) => w.replace(SYNTAX, "\\$&")).join("|"), "giu");
  } catch {
    return [{ text, mark: false }];
  }
  const runs: Run[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    if (start > at) runs.push({ text: text.slice(at, start), mark: false });
    runs.push({ text: m[0], mark: true });
    at = start + m[0].length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), mark: false });
  if (!runs.length) return [{ text, mark: false }];
  // words typed one after another that stand one after another in the text are one mark, not a mark with a gap in it for each space
  const merged: Run[] = [];
  for (const run of runs) {
    const gap = merged[merged.length - 2];
    const between = merged[merged.length - 1];
    if (run.mark && gap?.mark && between && !between.mark && /^\s+$/.test(between.text)) {
      merged.splice(merged.length - 2, 2, { text: gap.text + between.text + run.text, mark: true });
    } else merged.push(run);
  }
  return merged;
}

/** A key's words with the `{slots}` it takes left out, so a slot's name ("{mod}", "{max}") is never found as a word. */
export const withoutSlots = (s: string): string => s.replace(/\{\w+\}/g, " ");
