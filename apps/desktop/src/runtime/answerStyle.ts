// What Settings › How Manut answers asks of a runtime (item 237x; docs/design/redesign/flows/account.md:160):
// the workspace's tone, answer length and bounded style instructions, kept per workspace and forwarded into
// `@manut/agent-prompts` without ever weakening approvals or what asks first.
//
// `OpMap` in `src/lib/protocol.ts` extends `AnswerStyleOps` so every runtime adapter must implement both ops:
// - `answers.read`: returns the viewed workspace's choices and whether the signed-in person owns the workspace
//   (`editable`: true for owner, false for helper read-only view).
// - `answers.set`: updates the given fields of `shop` (the workspace the settings were read for, so a switcher move never lands on another
//   workspace), owner-only, strictly validating tone, length, character cap and approval-override rules.
export {
  ANSWER_LENGTHS,
  ANSWER_TONES,
  DEFAULT_ANSWER_STYLE,
  MAX_ANSWER_INSTRUCTIONS_CHARS,
  checkAnswerInstructions,
  instructionCharCount,
  isAnswerLength,
  isAnswerTone,
  normalizeAnswerInstructions,
  validateAnswerStyle,
  validateAnswerStylePatch,
  weakensApprovals,
  type AnswerLength,
  type AnswerStyle,
  type AnswerTone,
} from "@manut/agent-prompts";
import {
  isAnswerLength,
  isAnswerTone,
  validateAnswerStyle,
  type AnswerLength,
  type AnswerStyle,
  type AnswerTone,
} from "@manut/agent-prompts";
import { MADE_SHOP } from "./setting";

export const ANSWER_STYLE_STORAGE_PREFIX = "manut.answers.v1:";

type StoredAnswerStyleEntry = AnswerStyle & { at: number | null };
export type AnswerStyleStorageLike = Pick<Storage, "getItem" | "setItem">;

function browserAnswerStyleStorage(): AnswerStyleStorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function parseStoredAnswerStyle(raw: string | null): StoredAnswerStyleEntry | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (!isAnswerTone(parsed.tone) || !isAnswerLength(parsed.length) || typeof parsed.instructions !== "string") return null;
    const checked = validateAnswerStyle(parsed);
    if (!checked.ok) return null;
    const at = parsed.at === null || (typeof parsed.at === "number" && Number.isFinite(parsed.at)) ? parsed.at : null;
    return { ...checked.style, at };
  } catch {
    return null;
  }
}

/** Synchronously reads a durable Practice workspace's persisted answer style without pulling `runtime/mock/*` into the bundle. */
export function readStoredPracticeAnswerStyle(
  shop: string,
  storage: AnswerStyleStorageLike | null = browserAnswerStyleStorage(),
): StoredAnswerStyleEntry | null {
  if (!storage || shop.startsWith(MADE_SHOP)) return null;
  try {
    return parseStoredAnswerStyle(storage.getItem(`${ANSWER_STYLE_STORAGE_PREFIX}${shop}`));
  } catch {
    return null;
  }
}

/** A workspace's saved answer style as returned by `answers.read` and `answers.set`. */
export interface WorkspaceAnswerStyle extends AnswerStyle {
  /** The workspace id these settings belong to, as the switcher names it. */
  shop: string;
  /** True when the viewer owns this workspace and may save changes; false for helpers viewing read-only. */
  editable: boolean;
  /** When the owner last saved these settings, in epoch seconds; null when still at defaults. */
  at: number | null;
}

export interface AnswerStyleOps {
  /** Reads the viewed workspace's answer style. Both owner and helper may read; refused `no_shop` when viewing none. */
  "answers.read": { params: Record<string, never>; result: WorkspaceAnswerStyle };
  /** Saves the given ones of tone, length and bounded style instructions for `shop` (at least one; the rest stay as the
   *  runtime holds them, so a change to one field never rewrites another from an older copy). Owner-only (`owner_only` for helpers); refuses
   *  instructions exceeding `MAX_ANSWER_INSTRUCTIONS_CHARS` (`too_long`) or attempting to weaken approvals (`weakens_approvals`). */
  "answers.set": {
    params: { shop: string; tone?: AnswerTone; length?: AnswerLength; instructions?: string };
    result: WorkspaceAnswerStyle;
  };
}
