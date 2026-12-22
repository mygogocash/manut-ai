// What Buddy's team knows about one shop. Pure functions over a plain state object; storing it is not this
// package's job. No operation throws: a refusal is a result value.

import { privateKind, type PrivateKind } from "./private";

export type { PrivateKind } from "./private";

export const MAX_FACTS = 200;
export const MAX_TEXT = 280;

/** Where a fact came from, shown to the owner as "Where it came from". */
export type FactSource =
  | { kind: "owner" }
  | { kind: "document"; name: string; date: number }
  | { kind: "edits"; count: number }
  | { kind: "orders"; days: number }
  | { kind: "connection"; name: string; detail: string }
  | { kind: "customer"; chat: string };

/** Every state a fact can be in, a closed set (item 237w):
 *  - `confirmed`: the team uses it.
 *  - `waiting`: a customer said it, and it waits for the owner's "It's true".
 *  - `disputed`: it and the fact named by `disputes` disagree, and the owner has not said which is right.
 *  - `stale`: where it came from changed, and it waits for the owner's Still true or Correct.
 *  - `overruled`: the owner picked the other side of a disagreement. It stays until the owner forgets it, since Forget is
 *    a removal that goes through its own approval, and a pick is not one.
 *  Only `confirmed` is ever used, and not even a confirmed fact whose words look private (`notUsedReason`, item 378). A
 *  status read from storage or the wire that is not one of these is `stale` (`statusOf`): in doubt, never confirmed. */
export const FACT_STATUSES = ["confirmed", "waiting", "disputed", "stale", "overruled"] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export interface Fact {
  id: string;
  text: string;
  status: FactStatus;
  createdAt: number;
  updatedAt: number;
  correctedAt?: number;
  source: FactSource;
  /** The id of the fact this one disagrees with. Only a `disputed` fact has it, and its partner names it back. */
  disputes?: string;
}

export interface MemoryState {
  facts: Fact[];
  /** FNV-1a fingerprints of forgotten texts. The text itself is gone. */
  forgotten: string[];
  /** Counter for the next fact id, so ids are never reused after a Forget. */
  nextId: number;
}

/** Every reason a change is refused, a closed set, so a caller that passes refusals on can name them all.
 *  `looks_like_password`, `looks_like_card_number`, `looks_like_id_number`: the words look like they hold a password (a PIN
 *  and a one-time code included), a card number or a full ID number, which memory never keeps (item 364, src/private.ts).
 *  `wrong_state`: the fact is not in a state this change applies to (a pick of a fact that is not disputed, "It's true"
 *  on one side of a disagreement, a correction of one side instead of a pick). */
export const REFUSALS = [
  "invalid_text", "looks_like_password", "looks_like_card_number", "looks_like_id_number", "invalid_source", "already_known",
  "forgotten", "not_found", "full", "wrong_state",
] as const;
export type Refusal = (typeof REFUSALS)[number];

/** Why some words cannot be a fact's: not text, blank or too long, or holding something memory never keeps. */
export type TextRefusal = "invalid_text" | "looks_like_password" | "looks_like_card_number" | "looks_like_id_number";

/** What a kept fact's words look like they hold when the team does not use the fact for it (item 378): a password or a PIN, a
 *  card number or a full ID number. They are item 364's refusal codes, so a screen says each in the words it has for them. */
export const NOT_USED_REASONS = ["looks_like_password", "looks_like_card_number", "looks_like_id_number"] as const;
export type NotUsedReason = (typeof NOT_USED_REASONS)[number];

const PRIVATE_REFUSAL: Readonly<Record<PrivateKind, NotUsedReason>> = {
  password: "looks_like_password",
  card_number: "looks_like_card_number",
  id_number: "looks_like_id_number",
};

export type Result =
  | { ok: true; state: MemoryState; fact: Fact }
  | { ok: false; reason: Refusal; state: MemoryState };

/** A pick answers both sides: the one the owner said is right, now confirmed, and the other, now overruled. */
export type PickResult =
  | { ok: true; state: MemoryState; fact: Fact; overruled: Fact }
  | { ok: false; reason: Refusal; state: MemoryState };

export type ForgetResult =
  | { ok: true; state: MemoryState }
  | { ok: false; reason: "not_found"; state: MemoryState };

export function emptyState(): MemoryState {
  return { facts: [], forgotten: [], nextId: 1 };
}

const KNOWN_STATUSES: ReadonlySet<unknown> = new Set(FACT_STATUSES);

/** A status as read from storage or the wire: one of the closed set, or `stale` for anything else, so a state this build
 *  does not know is held back and shown to be checked, never used. */
export function statusOf(value: unknown): FactStatus {
  return KNOWN_STATUSES.has(value) ? (value as FactStatus) : "stale";
}

/** Whether the team holds a fact back until the owner settles it: one side of a disagreement, or one whose source changed.
 *  A waiting fact is held back too, but it waits for a different answer ("It's true"). */
export function inDoubt(fact: Pick<Fact, "status">): boolean {
  return fact.status === "disputed" || fact.status === "stale";
}

/** A state read from storage made whole by the rules: an unknown status is `stale`, and a disputed fact whose partner is
 *  missing, not disputed, or does not name it back is `stale` too, since a disagreement with one side cannot be picked.
 *  Records written before item 237w hold only `confirmed` and `waiting`, and keep them: this is their migration. The state
 *  comes back as the same object when nothing needed changing. */
export function normalise(state: MemoryState): MemoryState {
  const byId = new Map(state.facts.map((f) => [f.id, f]));
  let changed = false;
  const facts = state.facts.map((f) => {
    let status = statusOf(f.status);
    if (status === "disputed") {
      const other = f.disputes === undefined ? undefined : byId.get(f.disputes);
      if (!other || other.id === f.id || other.status !== "disputed" || other.disputes !== f.id) status = "stale";
    }
    if (status === f.status && (status === "disputed" || f.disputes === undefined)) return f;
    changed = true;
    return status === "disputed" ? { ...f, status } : withStatus(f, status);
  });
  return changed ? { ...state, facts } : state;
}

/** The fact in `status`, with no partner unless it stays disputed. */
function withStatus(fact: Fact, status: FactStatus, now?: number): Fact {
  const next: Fact = { ...fact, status, ...(now === undefined ? {} : { updatedAt: now }) };
  if (status !== "disputed") delete next.disputes;
  return next;
}

/** The form texts are compared in: NFC, trimmed, spaces collapsed, lower case. Thai has no case, so it only
 *  gets the first three steps. */
export function compareForm(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** FNV-1a 64-bit over the UTF-8 bytes of the compared form, as 16 hex digits. */
export function fingerprint(text: string): string {
  const MASK = 0xffffffffffffffffn;
  const PRIME = 0x100000001b3n;
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(compareForm(text))) {
    h ^= BigInt(byte);
    h = (h * PRIME) & MASK;
  }
  return h.toString(16).padStart(16, "0");
}

const OWNER: FactSource = { kind: "owner" };

/** A fact's words as they are kept (trimmed), or why they cannot be. The length is checked first, so the scan for
 *  something private reads at most `MAX_TEXT` characters; words too long are refused for their length, and scanned once
 *  they are short enough to keep. */
function cleanText(text: unknown): { text: string } | { reason: TextRefusal } {
  if (typeof text !== "string") return { reason: "invalid_text" };
  const t = text.trim();
  const n = [...t].length;
  if (n < 1 || n > MAX_TEXT) return { reason: "invalid_text" };
  const kind = privateKind(t);
  return kind ? { reason: PRIVATE_REFUSAL[kind] } : { text: t };
}

/** Why `text` cannot be a fact's words, or null when it can: `invalid_text` for what is not text, is blank or is over
 *  `MAX_TEXT` characters, and a `looks_like_*` refusal for words that look like they hold a password, a card number or a
 *  full ID number. `remember`, `propose` and `correct` apply it. The desktop's runtime and Practice ask it before sending
 *  or keeping anything, so there refused words never leave the device; the phone and the operator's console send them,
 *  and the API refuses them by this same rule, keeping and logging none of them. The answer names only the kind of thing,
 *  never the words. */
export function textRefusal(text: unknown): TextRefusal | null {
  const clean = cleanText(text);
  return "reason" in clean ? clean.reason : null;
}

/** The refusal for a kept fact's words that look private, or null. Words kept before memory refused them (item 364) stay
 *  as they are, since removing what was kept is the owner's call (the owner, 15 Dec 2026: nothing is deleted by itself), but
 *  the team uses none of them (`usable`, item 378) and none is newly made one it would use: "It's true", Still true, a pick,
 *  and the same words said again in `remember` or seen again in `propose` refuse it, and Correct or Forget is the way on. A
 *  kept text over the length limit is not scanned (`textRefusal` refuses it for its length first), as it never was: every
 *  write has refused such words for their length since this package began. */
function keptPrivate(text: unknown): NotUsedReason | null {
  const refusal = textRefusal(text);
  return refusal === "invalid_text" ? null : refusal;
}

/** Why the team does not use a fact it keeps, or null when nothing in its words holds it back (item 378, the owner on 15 Dec
 *  2026): the words look like they hold a password or a PIN, a card number or a full ID number. Every write has refused such
 *  words since item 364 (`textRefusal`), so a fact that holds them was kept before then, or before the words were read as
 *  private; it is never deleted by itself, and stays for the owner to read and forget, shown as not used with this reason.
 *  `usable` leaves it out of what the team answers from, whatever its state. The answer names the kind only, never the words.
 *  A fact's state holds it back on its own besides (`usable`): this says only what its words do. */
export function notUsedReason(fact: Pick<Fact, "text">): NotUsedReason | null {
  return keptPrivate(fact.text);
}

function isCount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1;
}

function isName(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

function validSource(s: unknown): s is FactSource {
  if (typeof s !== "object" || s === null) return false;
  const v = s as Record<string, unknown>;
  switch (v.kind) {
    case "owner":
      return true;
    case "document":
      return isName(v.name) && typeof v.date === "number" && Number.isFinite(v.date);
    case "edits":
      return isCount(v.count);
    case "orders":
      return isCount(v.days);
    case "connection":
      return isName(v.name) && typeof v.detail === "string";
    case "customer":
      return isName(v.chat);
    default:
      return false;
  }
}

function refuse(state: MemoryState, reason: Refusal): Result {
  return { ok: false, reason, state };
}

function replace(state: MemoryState, fact: Fact, forgotten = state.forgotten): Result {
  const facts = state.facts.map((f) => (f.id === fact.id ? fact : f));
  return { ok: true, state: { ...state, facts, forgotten }, fact };
}

function add(state: MemoryState, text: string, status: FactStatus, source: FactSource, now: number, forgotten: string[]): Result {
  if (state.facts.length >= MAX_FACTS) return refuse(state, "full");
  const fact: Fact = { id: `f${state.nextId}`, text, status, createdAt: now, updatedAt: now, source };
  return { ok: true, state: { facts: [...state.facts, fact], forgotten, nextId: state.nextId + 1 }, fact };
}

function findByText(state: MemoryState, form: string): Fact | undefined {
  return state.facts.find((f) => compareForm(f.text) === form);
}

function confirmFact(state: MemoryState, fact: Fact, now: number, forgotten = state.forgotten): Result {
  return replace(state, withStatus(fact, "confirmed", now), forgotten);
}

/** The owner's own fact, confirmed at once. It also lifts an earlier Forget of the same text. Saying in their own words a
 *  fact that waits or whose source changed settles it, as "It's true" or Still true would; the words of one side of a
 *  disagreement, or of the side the owner overruled, are refused (`wrong_state`), since only a pick settles which is right. */
export function remember(given: MemoryState, text: string, now: number): Result {
  const state = normalise(given);
  const clean = cleanText(text);
  if ("reason" in clean) return refuse(given, clean.reason);
  const t = clean.text;
  const fp = fingerprint(t);
  const forgotten = state.forgotten.filter((x) => x !== fp);
  const existing = findByText(state, compareForm(t));
  if (existing) {
    if (existing.status === "waiting" || existing.status === "stale") {
      // What this confirms is the kept fact's words, not the ones given, and the two compare equal across case and runs of
      // spaces, which can part a card number's groups too far to be read as one: so the kept words are checked, as
      // `confirm` checks them.
      const kept = keptPrivate(existing.text);
      return kept ? refuse(given, kept) : confirmFact(state, existing, now, forgotten);
    }
    return refuse(given, existing.status === "confirmed" ? "already_known" : "wrong_state");
  }
  return add(state, t, "confirmed", OWNER, now, forgotten);
}

/** The team learned something. Only a customer's words wait for the owner: the rest come from the owner's data.
 *
 *  `against` names a fact the new one disagrees with. Learned from the owner's own data, the two become a disagreement:
 *  both are `disputed`, each naming the other, and neither is used until the owner picks. A customer's words never put a
 *  fact in doubt, or anyone writing to the business could pull a fact out of every reply: they wait as any customer's words
 *  do, and the fact they disagree with stays as it was. The fact named must be there and not already in a disagreement
 *  or overruled (`not_found`, `wrong_state`). */
export function propose(given: MemoryState, text: string, source: FactSource, now: number, against?: string): Result {
  const state = normalise(given);
  const clean = cleanText(text);
  if ("reason" in clean) return refuse(given, clean.reason);
  const t = clean.text;
  if (!validSource(source)) return refuse(given, "invalid_source");
  if (state.forgotten.includes(fingerprint(t))) return refuse(given, "forgotten");
  const fromCustomer = source.kind === "customer";
  const existing = findByText(state, compareForm(t));
  if (existing) {
    // A waiting fact seen again in the owner's own data is as good as confirmed; a customer repeating it is not. The kept
    // words are what is confirmed, so they are checked, as in `remember`.
    if (existing.status === "waiting" && !fromCustomer && against === undefined) {
      const kept = keptPrivate(existing.text);
      return kept ? refuse(given, kept) : confirmFact(state, existing, now);
    }
    return refuse(given, "already_known");
  }
  if (against === undefined || fromCustomer) return add(state, t, fromCustomer ? "waiting" : "confirmed", source, now, state.forgotten);
  const other = state.facts.find((f) => f.id === against);
  if (!other) return refuse(given, "not_found");
  if (other.status === "disputed" || other.status === "overruled") return refuse(given, "wrong_state");
  const added = add(state, t, "disputed", source, now, state.forgotten);
  if (!added.ok) return refuse(given, added.reason);
  const fact: Fact = { ...added.fact, disputes: other.id };
  const facts = added.state.facts.map((f) =>
    f.id === fact.id ? fact : f.id === other.id ? { ...withStatus(other, "disputed", now), disputes: fact.id } : f);
  return { ok: true, state: { ...added.state, facts }, fact };
}

/** Where a fact came from changed (a document edited, a connection's sheet rewritten): a confirmed fact is held back as
 *  `stale` until the owner says Still true or corrects it. A fact already held back for another reason keeps that reason,
 *  and is answered as it is with the state unchanged. */
export function sourceChanged(given: MemoryState, id: string, now: number): Result {
  const state = normalise(given);
  const fact = state.facts.find((f) => f.id === id);
  if (!fact) return refuse(given, "not_found");
  return fact.status === "confirmed" ? replace(state, withStatus(fact, "stale", now)) : { ok: true, state, fact };
}

/** "It's true" on a waiting fact, and Still true on a stale one. Confirming a confirmed fact changes nothing. One side of a
 *  disagreement is settled only by `pick`, and an overruled fact only by Correct or Forget (`wrong_state`). Words kept
 *  before memory refused private ones are not confirmed when they look private (`keptPrivate`). */
export function confirm(given: MemoryState, id: string, now: number): Result {
  const state = normalise(given);
  const fact = state.facts.find((f) => f.id === id);
  if (!fact) return refuse(given, "not_found");
  if (fact.status === "confirmed") return { ok: true, state, fact };
  if (fact.status !== "waiting" && fact.status !== "stale") return refuse(given, "wrong_state");
  const kept = keptPrivate(fact.text);
  return kept ? refuse(given, kept) : confirmFact(state, fact, now);
}

/** "Which is right?": the owner says `id` is. It becomes confirmed, and the fact it disagreed with becomes `overruled`,
 *  kept but never used. Only a disputed fact can be picked (`wrong_state`), and not one whose words look private
 *  (`keptPrivate`). */
export function pick(given: MemoryState, id: string, now: number): PickResult {
  const state = normalise(given);
  const fact = state.facts.find((f) => f.id === id);
  if (!fact) return { ok: false, reason: "not_found", state: given };
  const other = fact.status === "disputed" ? state.facts.find((f) => f.id === fact.disputes) : undefined;
  // normalise() leaves a disputed fact only with a partner that names it back.
  if (!other) return { ok: false, reason: "wrong_state", state: given };
  const kept = keptPrivate(fact.text);
  if (kept) return { ok: false, reason: kept, state: given };
  const right = withStatus(fact, "confirmed", now);
  const wrong = withStatus(other, "overruled", now);
  const facts = state.facts.map((f) => (f.id === right.id ? right : f.id === wrong.id ? wrong : f));
  return { ok: true, state: { ...state, facts }, fact: right, overruled: wrong };
}

/** The owner's correction: new text, confirmed, marked as corrected. The fact keeps its source. A stale or overruled fact
 *  can be corrected; one side of a disagreement cannot, since that would settle it without saying what became of the other
 *  (`wrong_state`: pick one instead). */
export function correct(given: MemoryState, id: string, text: string, now: number): Result {
  const state = normalise(given);
  const fact = state.facts.find((f) => f.id === id);
  if (!fact) return refuse(given, "not_found");
  if (fact.status === "disputed") return refuse(given, "wrong_state");
  const clean = cleanText(text);
  if ("reason" in clean) return refuse(given, clean.reason);
  const t = clean.text;
  const form = compareForm(t);
  const other = findByText(state, form);
  if (other && other.id !== id) return refuse(given, "already_known");
  const fp = fingerprint(t);
  return replace(
    state,
    { ...withStatus(fact, "confirmed", now), text: t, correctedAt: now },
    state.forgotten.filter((x) => x !== fp),
  );
}

/** Removes the text and keeps only its fingerprint, so `propose` of the same text answers `forgotten`. Forgetting one side
 *  of a disagreement does not make the other right: it becomes `stale`, for the owner to check. */
export function forget(given: MemoryState, id: string): ForgetResult {
  const state = normalise(given);
  const fact = state.facts.find((f) => f.id === id);
  if (!fact) return { ok: false, reason: "not_found", state: given };
  const fp = fingerprint(fact.text);
  const forgotten = state.forgotten.includes(fp) ? state.forgotten : [...state.forgotten, fp];
  const facts = state.facts
    .filter((f) => f.id !== id)
    .map((f) => (fact.status === "disputed" && f.id === fact.disputes ? withStatus(f, "stale") : f));
  return { ok: true, state: { ...state, facts, forgotten } };
}

/** What the team may use: confirmed facts only, and of those none whose words look like they hold a password or a PIN, a card
 *  number or a full ID number (`notUsedReason`, item 378), which only a fact kept before item 364 can hold. A waiting fact,
 *  either side of a disagreement, a fact whose source changed, an overruled fact and a status this build does not know are
 *  never used. Every reply's facts come through here (`@manut/agent-prompts`, and the API's `usableFacts`), so this is where a
 *  fact in doubt, or one that looks private, is held back. Nothing is removed: the state is read, never changed. */
export function usable(state: MemoryState): Fact[] {
  return state.facts.filter((f) => f.status === "confirmed" && keptPrivate(f.text) === null);
}

/** Everything the owner can take away, waiting and doubted facts included, and facts the team does not use for their words
 *  (item 378), as they are kept: the export says nothing of their use. Fingerprints are only counted. */
export function exportFacts(state: MemoryState): { facts: Fact[]; forgottenCount: number } {
  return { facts: normalise(state).facts.map((f) => ({ ...f })), forgottenCount: state.forgotten.length };
}
