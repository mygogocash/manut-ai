// Interview answers in the shape Hermes' clarify tool reads back (tools/clarify_tool.py `_clean_answer`).

/** The person's pick for one question: chosen labels plus an optional "Other" text. */
export interface Pick {
  chosen: string[];
  other: string;
}
export const EMPTY: Pick = { chosen: [], other: "" };

/** What Hermes reads back for a question:
 *  - Multi-select: a JSON array of chosen labels plus any trimmed "Other" note, or null when empty.
 *  - Single-select: the chosen label, the trimmed "Other" note, or `"<chosen>\n<other>"` when both are
 *    present so neither the selected option nor the typed comment is silently dropped, or null when skipped. */
export function answerOf(q: Pick, multi: boolean): string | null {
  const other = q.other.trim();
  if (multi) {
    const all = [...q.chosen, ...(other ? [other] : [])];
    return all.length ? JSON.stringify(all) : null;
  }
  const chosen = q.chosen.find((c) => c.trim().length > 0);
  if (chosen && other) return `${chosen}\n${other}`;
  if (other) return other;
  return chosen ?? null;
}
