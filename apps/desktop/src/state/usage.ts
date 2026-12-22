// What a turn used, as its runtime reports it, and what a chat's turns add up to (item 247). The runtime's word is read
// strictly: a count that is not a whole, non-negative number is left out rather than guessed, so a chat never shows a
// cost or a token count that nobody reported. Money is integer satang and is never turned into a float here.
import type { ModelCall, TurnUsage } from "../lib/protocol";

/** Maximum per-call trace rows kept on one turn (item 247c). */
export const MAX_TURN_CALLS = 100;
const MAX_CALL_TEXT = 120;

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

const cleanText = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return s ? s.slice(0, MAX_CALL_TEXT) : undefined;
};

/** One `model.call` event read strictly (item 247c): requires a non-empty `call_id` and at least one whole non-negative
 *  token count. Coding agents run on the person's own plan, so no cost or baht field is ever read. */
export function readModelCall(raw: unknown): ModelCall | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = cleanText(r.call_id);
  if (!id) return null;
  const input_tokens = whole(r.input_tokens) ? r.input_tokens : undefined;
  const output_tokens = whole(r.output_tokens) ? r.output_tokens : undefined;
  if (input_tokens === undefined && output_tokens === undefined) return null;
  const model = cleanText(r.model);
  return {
    id,
    ...(model !== undefined ? { model } : {}),
    ...(input_tokens !== undefined ? { input_tokens } : {}),
    ...(output_tokens !== undefined ? { output_tokens } : {}),
  };
}

/** Inserts a model call into a turn's trace, or updates an existing row with the same `id` in place (item 247c). */
export function upsertModelCall(calls: readonly ModelCall[] | undefined, call: ModelCall, limit = MAX_TURN_CALLS): ModelCall[] {
  const prev = calls ?? [];
  const at = prev.findIndex((c) => c.id === call.id);
  if (at >= 0) {
    const merged: ModelCall = {
      ...prev[at]!,
      ...call,
      ...(call.model === undefined && prev[at]!.model !== undefined ? { model: prev[at]!.model } : {}),
    };
    const next = prev.slice();
    next[at] = merged;
    return next;
  }
  if (prev.length >= limit) return prev.slice();
  return [...prev, call];
}
