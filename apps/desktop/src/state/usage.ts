// What a turn used, as its runtime reports it, and what a chat's turns add up to (item 247). The runtime's word is read
// strictly: a count that is not a whole, non-negative number is left out rather than guessed, so a chat never shows a
// cost or a token count that nobody reported. Money is integer satang and is never turned into a float here.
import type { TurnUsage } from "../lib/protocol";

/** What a chat's turns used since it was opened in this app: the turns that reported anything, their tokens when any reported
 *  tokens, and their cost in integer satang when any reported a cost. */
export interface ChatSpent {
  turns: number;
  tokens?: number;
  costSatang?: number;
}

const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** A runtime's `usage` on `turn.end`, read strictly; null when it says nothing this build can read. */
export function readUsage(raw: unknown): TurnUsage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const u: TurnUsage = {};
  if (whole(r.input_tokens)) u.input_tokens = r.input_tokens;
  if (whole(r.output_tokens)) u.output_tokens = r.output_tokens;
  if (whole(r.cost_satang)) u.cost_satang = r.cost_satang;
  return Object.keys(u).length ? u : null;
}

/** The tokens a turn used, input and output together; null when it reported neither. */
export function usageTokens(u: TurnUsage): number | null {
  if (u.input_tokens === undefined && u.output_tokens === undefined) return null;
  return (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
}

/** A chat's tally with one more turn's usage added. A sum that would pass the largest safe integer is kept as it was, so the
 *  line never shows a number that lost its last digits. */
export function addUsage(spent: ChatSpent | undefined, u: TurnUsage): ChatSpent {
  const next: ChatSpent = { ...(spent ?? { turns: 0 }), turns: (spent?.turns ?? 0) + 1 };
  const tokens = usageTokens(u);
  const add = (a: number | undefined, b: number) => (Number.isSafeInteger((a ?? 0) + b) ? (a ?? 0) + b : a);
  if (tokens !== null) next.tokens = add(spent?.tokens, tokens);
  if (u.cost_satang !== undefined) next.costSatang = add(spent?.costSatang, u.cost_satang);
  return next;
}
