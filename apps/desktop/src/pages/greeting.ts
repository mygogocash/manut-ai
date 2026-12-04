// The new-chat screen's greeting (docs/design/redesign/flows/chat.md, "Start a new chat", item 324): the part of the day and
// the person's name, as the page's heading. Pure, so a test reads every rule without a page.
import { t, type Key } from "../i18n";

export type DayPart = "morning" | "afternoon" | "evening";

/** The part of the day at `hour` (0 to 23, local time). The greeting changes at 05:00, 12:00 and 18:00, so someone opening the
 *  app after midnight is still in the evening until five. */
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}

/** The longest name the greeting holds whole. A longer one is cut to its first word, so the greeting never needs a third line;
 *  one word that is longer still is held to two lines by the page (home.css). */
export const NAME_MAX = 24;

/** How many characters `s` is as a person sees it written: grapheme clusters, so a Thai letter with its vowel and tone marks
 *  above it, or an emoji made of several code points, counts as one. */
export function seenLength(s: string): number {
  let n = 0;
  for (const _ of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)) n += 1;
  return n;
}

/** The name the greeting uses: the person's own as the first-run setup took it, its spaces made single, cut to the first word
 *  past NAME_MAX characters as they are seen (`seenLength`). "" when there is none. */
export function greetName(person: string): string {
  const name = person.trim().replace(/\s+/g, " ");
  if (seenLength(name) <= NAME_MAX) return name;
  return name.split(" ")[0];
}

/** Each part of the day's line, with the person's name and without one (before the first-run setup took a name). */
const LINES: Record<DayPart, { named: Key; plain: Key }> = {
  morning: { named: "nc.hi.morning", plain: "nc.hi.morning0" },
  afternoon: { named: "nc.hi.afternoon", plain: "nc.hi.afternoon0" },
  evening: { named: "nc.hi.evening", plain: "nc.hi.evening0" },
};

/** The greeting for `hour` and `person`: "Afternoon, Fronk. What can I help with?" It is worked out when the screen opens, not
 *  as the clock moves, so the heading never changes under the person's eyes. */
export function greeting(hour: number, person: string): string {
  const name = greetName(person);
  const line = LINES[dayPart(hour)];
  return name ? t(line.named, { name }) : t(line.plain);
}
