// "Needs you": approvals and questions waiting on the person in any bot or SESSIONS chat, pinned above the BOTS list. One line
// ("2 need you · Friren: Allow rm -rf build/?", naming the newest ask); clicking it expands the list in place, pushing BOTS down (never over it, so the open bot stays in
// view): each ask with the bot's face, a type tag (Approve / Question), the ask on up to two lines, and its age. An
// item opens that bot's chat with the card scrolled into view and focused. ⌘J does the same for the next ask. Esc
// or a click outside closes the list. Past three asks the list ends on the third, whole, and a "+2 more" row shows
// the rest (then the list scrolls).

import { t } from "../i18n";

/** An ask as one plain line, with `code` spans set in mono instead of showing raw backticks. */
export function AskLine({ text }: { text: string }) {
  const parts = text.split("`");
  if (parts.length < 3 || parts.length % 2 === 0) return <>{text}</>;
  return <>{parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}</>;
}

/** "now", "40s", "3m", "2h". */
export function age(ts: number, nowMs: number): string {
  const s = Math.max(0, Math.floor(nowMs / 1000 - ts));
  if (s < 10) return t("time.nowShort");
  if (s < 60) return t("unit.s", { n: s });
  if (s < 3600) return t("unit.m", { n: Math.floor(s / 60) });
  return t("unit.h", { n: Math.floor(s / 3600) });
}

/** The collapsed strip's line: the count, then who asked last and the first words of that ask, so the person
 *  knows what waits without opening the list ("2 need you · Friren: Allow rm -rf build/?"). The ask is cut at
 *  `max` characters with an ellipsis; CSS cuts again when the sidebar is narrower. */
export function stripText(n: number, who: string, ask: string, max = 32): { count: string; rest: string } {
  const flat = ask.replace(/`/g, "").replace(/\s+/g, " ").trim();
  const words = flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
  return { count: n === 1 ? t("needs.one") : t("needs.many", { n }), rest: ` · ${who}: ${words}` };
}
