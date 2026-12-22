// What the Customize page asks of a runtime about what the team knows: the facts, where each one came from, and the owner's
// say over them. These are the ops behind the page's memory half (src/pages/CustomizePage.tsx, memory.ts). As with Mission
// Control's (mission.ts), the shapes live here, beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a
// runtime that does not answer one does not compile (both hosts type their handler tables against every op).
//
// The rules are `@manut/shop-memory`'s: what makes a fact wait, what Forget keeps, how two texts compare. A runtime applies
// them by calling that package, never with a copy of its own, and a refusal rejects with the package's reason as its code
// (`already_known`, `full`, ...) so a screen can say it in its own words. Times are seconds since the epoch, as everywhere in
// the protocol, although the package counts milliseconds: each runtime converts at its own edge.
//
// Forget requires its exact settled removal approval and is the one op whose answer holds none of the fact: it says only which fact is gone. The runtime keeps nothing but a
// fingerprint of the words, so that the team does not learn them again, and no op can ask for them back.
//
// What the team knows is a shop's, and only its owner sees or changes it. `memory.list` says which shop it read (`shop`, null for
// the person's own sign-in while they are in no shop), and every change names the shop its list was read for, as the
// Connections and People ops do, so a change never lands on another shop because the switcher moved meanwhile. A runtime refuses
// a shop the person only helps at (`owner_only`) with nothing sent, and a shop that is not theirs (`not_found`).
import type { RemovalApproval } from "./removalIntent";
import { textRefusal, type FactStatus, type NotUsedReason, type TextRefusal } from "@manut/shop-memory";

/** The longest fact id the API takes (`MAX_ID` in apps/api/src/memory-store.ts). The ids it makes ("f1", "f2", ...) are far
 *  shorter; the limit only keeps a body the API would refuse from being sent. */
export const MAX_FACT_ID = 64;

/** Whether `v` can name a fact: text of 1 to 64 characters, counted as the API counts them (`id.length`). */
export const factIdOk = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_FACT_ID;

/** Why these words cannot be a fact, or null: `invalid_text` when they are not text, blank, or over 280 characters (Thai counted
 *  like English), and `looks_like_password`, `looks_like_card_number` or `looks_like_id_number` when they look like they hold one,
 *  which memory never keeps (item 364). The package says what a fact's words may be, so it is asked rather than copied. A runtime
 *  refuses with it before sending, so refused words never leave the Mac, and Practice before it keeps anything. */
export function factTextRefusal(text: unknown): TextRefusal | null {
  return textRefusal(text);
}

/** Why these words cannot name a kept fact in a removal, or null: only what is not text, is blank or is over 280 characters
 *  (`invalid_text`). They are the fact's words as kept, and one kept before memory refused private words (item 364) may hold
 *  some: Forget is how those go, so a removal is never refused for what its words look like. */
export function removalTextRefusal(text: unknown): "invalid_text" | null {
  return factTextRefusal(text) === "invalid_text" ? "invalid_text" : null;
}

/** Where a fact came from, which the page says as "From your price list, 3 November". It is the package's `FactSource` with
 *  one change: a document's `date` is in seconds, like every other time here. */
export type MemorySource =
  | { kind: "owner" }
  | { kind: "document"; name: string; date: number }
  | { kind: "edits"; count: number }
  | { kind: "orders"; days: number }
  | { kind: "connection"; name: string; detail: string }
  | { kind: "customer"; chat: string };

/** The package's closed set of states (`FactStatus` in `@manut/shop-memory`, item 237w). Only `confirmed` is used. `waiting` is
 *  something a customer said, until the owner says it is true; `disputed` is one side of two facts that disagree, until the owner
 *  picks; `stale` is a fact whose source changed, until Still true or Correct; `overruled` is the side the owner did not pick.
 *  A runtime reads a state it does not know as `stale`: in doubt, never used. */
type MemoryStatus = FactStatus;

/** Why the team does not use a fact it keeps, whatever its state (item 378): its words look like they hold a password or a PIN,
 *  a card number or a full ID number (the package's `NotUsedReason`), or, as `other`, a reason this build does not know, which
 *  is still never shown as used. The connected runtime reads it from the API's `notUsed`, and Practice asks the package. */
export type MemoryNotUsed = NotUsedReason | "other";

export interface MemoryFact {
  id: string;
  text: string;
  status: MemoryStatus;
  /** The fact this one disagrees with, for a `disputed` fact; null otherwise. */
  disputes: string | null;
  /** Why the team does not use this fact although it keeps it (item 378); null when nothing in its words holds it back. Its state
   *  can hold it back as well: only a confirmed fact with none is used. */
  notUsed: MemoryNotUsed | null;
  source: MemorySource;
  /** when it was last changed */
  at: number;
  /** when the owner corrected its words; null while they are as first learned */
  correctedAt: number | null;
}

export interface MemoryOps {
  /** Every fact the owner can see, the waiting ones included, oldest first, and the shop they were read for (null while the
   *  person is in no shop). The words of a forgotten fact are never in it, and a fact the team does not use for its words (item
   *  378) is in it, as kept, with `notUsed`. Refused `owner_only` for a shop the person only helps at. */
  "memory.list": { params: Record<string, never>; result: { shop: string | null; facts: MemoryFact[] } };
  /** The owner's own fact, confirmed at once, in `shop` (as `memory.list` named it). Words the team already holds are refused
   *  (`already_known`), except a waiting fact, which this confirms instead of adding it twice. */
  "memory.remember": { params: { shop: string | null; text: string }; result: { fact: MemoryFact } };
  /** "It's true" on a waiting fact, and Still true on one whose source changed: it becomes one the team may use. Confirming a
   *  confirmed fact changes nothing; one side of a disagreement is refused (`wrong_state`), since only a pick settles it. */
  "memory.confirm": { params: { shop: string | null; fact: string }; result: { fact: MemoryFact } };
  /** "Which is right?": the owner says `fact`, one side of a disagreement, is. It becomes confirmed and the other side
   *  overruled, and the answer holds both. Only the owner settles one; anything else is refused with nothing changed. */
  "memory.pick": { params: { shop: string | null; fact: string }; result: { fact: MemoryFact; overruled: MemoryFact } };
  /** The owner's new words for a fact: confirmed, and marked as corrected. The fact keeps its source. */
  "memory.correct": { params: { shop: string | null; fact: string; text: string }; result: { fact: MemoryFact } };
  "memory.removal": { params: { shop: string | null; fact: string; text: string }; result: RemovalApproval };
  "memory.removalDecision": { params: { shop: string | null; approval: RemovalApproval; approve: boolean }; result: Record<string, never> };
  /** Removes the fact and its words. The answer names the fact and holds none of it. */
  "memory.forget": { params: { shop: string | null; fact: string; approval?: string }; result: { fact: string } };
}
