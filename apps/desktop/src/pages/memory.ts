// The memory half of Customize, kept apart from the page so it can be tested without one: which facts are the team's and
// which wait, how a fact's source is said, how the in-place questions of Correct and Forget move, and how a refusal reaches
// the owner. The design canvas's board is "Customize: memory and routines" (Brain.dc.html). What makes a fact wait and what
// Forget keeps are `@manut/shop-memory`'s rules, which the runtime applies (src/runtime/memory.ts); nothing here decides
// them, and nothing here can use a fact: the page only shows what the runtime says and asks it to act.
import { MAX_FACTS, MAX_TEXT, type NotUsedReason } from "@manut/shop-memory";
import { dayText } from "../app/time";
import { t, type Key } from "../i18n";
import { factTextRefusal, type MemoryFact, type MemoryNotUsed } from "../runtime/memory";
import { unavailable } from "./load";

// Where the day is said is the app's own time formatters (src/app/time.ts); the pages keep importing it from here.
export { dayText };

/** What the page shows, by what each fact waits for. Only `known` is used by the team.
 *  - `pairs`: two facts that disagree, shown together under "Which is right?" (item 237w), each pair once, in the order its
 *    first side was learned. A disputed fact whose other side is not in the list, or does not name it back, cannot be picked,
 *    so it goes to `check` instead.
 *  - `check`: facts whose source changed, with Still true and Correct; any state this app does not know is here too, so a fact
 *    is never shown as used on a guess.
 *  - `waiting`: what a customer said, with "It's true".
 *  - `overruled`: the side of a disagreement the owner did not pick, kept until they forget it.
 *  - `notUsed`: facts the team keeps and does not use for their words, whatever their state (item 378: a fact kept before item
 *    364 that looks like it holds a password or a PIN, a card number or a full ID number), each with the reason and Forget.
 *    One side of a disagreement stays beside its other side, which the owner can still pick, and says the reason there. */
export interface FactGroups {
  known: MemoryFact[];
  pairs: [MemoryFact, MemoryFact][];
  check: MemoryFact[];
  waiting: MemoryFact[];
  overruled: MemoryFact[];
  notUsed: MemoryFact[];
}

export function groupFacts(facts: readonly MemoryFact[]): FactGroups {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const groups: FactGroups = { known: [], pairs: [], check: [], waiting: [], overruled: [], notUsed: [] };
  const paired = new Set<string>();
  for (const f of facts) {
    if (f.status === "disputed") {
      if (paired.has(f.id)) continue;
      const other = f.disputes === null ? undefined : byId.get(f.disputes);
      if (other && other.id !== f.id && other.status === "disputed" && other.disputes === f.id) {
        groups.pairs.push([f, other]);
        paired.add(other.id);
      } else (f.notUsed !== null ? groups.notUsed : groups.check).push(f);
    } else if (f.notUsed !== null) groups.notUsed.push(f);
    else if (f.status === "confirmed") groups.known.push(f);
    else if (f.status === "waiting") groups.waiting.push(f);
    else if (f.status === "overruled") groups.overruled.push(f);
    else groups.check.push(f);
  }
  return groups;
}

/** A fact put in its place after it changed: where it stood, or last when the list did not have it. */
export function withFact(facts: readonly MemoryFact[], fact: MemoryFact): MemoryFact[] {
  return facts.some((f) => f.id === fact.id) ? facts.map((f) => (f.id === fact.id ? fact : f)) : [...facts, fact];
}

/** The list once a fact is forgotten. Nothing of the fact stays here: not its words, and not its id. */
export function withoutFact(facts: readonly MemoryFact[], id: string): MemoryFact[] {
  return facts.filter((f) => f.id !== id);
}


/** Where a fact came from, as the canvas's "Where it came from" says it. A fact the owner corrected says so instead: its
 *  words are the owner's now, and "From your price list" would say something false about them. A source this app does not
 *  know says nothing, never a guess. */
export function sourceLine(fact: Pick<MemoryFact, "source" | "correctedAt">, nowMs: number): string {
  if (fact.correctedAt !== null) return t("memory.src.corrected", { date: dayText(fact.correctedAt, nowMs) });
  const s = fact.source;
  switch (s.kind) {
    case "owner":
      return t("memory.src.owner");
    case "document":
      return t("memory.src.document", { name: s.name, date: dayText(s.date, nowMs) });
    case "edits":
      return t(s.count === 1 ? "memory.src.edit1" : "memory.src.edits", { n: s.count });
    case "orders":
      return t(s.days === 1 ? "memory.src.orders1" : "memory.src.orders", { n: s.days });
    case "connection":
      return t("memory.src.connection", { name: s.name, detail: s.detail });
    case "customer":
      return t("memory.src.customer");
    default:
      return "";
  }
}

/** The question one row asks in place. Correct and Forget do nothing until the owner answers it; the page asks about one fact
 *  at a time. */
type MemoryAsk = { kind: "correct"; fact: string; draft: string } | { kind: "forget"; fact: string } | null;

/** What the page itself holds: the question that is open, what is typed in the Remember box, a request on its way and why the
 *  last one did not go. What the team knows is the runtime's to say, not the page's. */
export interface MemoryUi {
  ask: MemoryAsk;
  add: string;
  busy: boolean;
  error: string | null;
}

export const MEMORY_START: MemoryUi = { ask: null, add: "", busy: false, error: null };

export type MemoryAction =
  | { type: "correct"; fact: string; text: string }
  | { type: "forget"; fact: string }
  | { type: "draft"; text: string }
  | { type: "add"; text: string }
  | { type: "cancel" }
  | { type: "begin" }
  | { type: "done"; what: "remember" | "confirm" | "pick" | "correct" | "forget" }
  | { type: "failed"; message: string }
  /** the question's own request was refused, so nothing is left to answer: the question closes, and the words say why */
  | { type: "closed"; message: string }
  /** another shop is shown: nothing asked or typed about the last one stays */
  | { type: "reset" };

/** Moves the page between asking, waiting on the runtime and done. While a request is on its way nothing else can be asked or
 *  typed, so the owner cannot ask twice and what they typed is not lost when it ends. */
export function memoryReduce(s: MemoryUi, a: MemoryAction): MemoryUi {
  switch (a.type) {
    case "correct":
      return s.busy ? s : { ...s, ask: { kind: "correct", fact: a.fact, draft: a.text }, error: null };
    case "forget":
      return s.busy ? s : { ...s, ask: { kind: "forget", fact: a.fact }, error: null };
    case "draft":
      return !s.busy && s.ask?.kind === "correct" ? { ...s, ask: { ...s.ask, draft: a.text } } : s;
    case "add":
      return s.busy ? s : { ...s, add: a.text, error: null };
    case "cancel":
      return s.busy ? s : { ...s, ask: null, error: null };
    case "begin":
      return { ...s, busy: true, error: null };
    // A fact that was remembered empties the box; one that was corrected or forgotten ends its question. A refusal keeps
    // both, so the owner can read it and try again.
    case "done":
      return a.what === "remember"
        ? { ...s, add: "", busy: false, error: null }
        : a.what === "confirm" || a.what === "pick"
          ? { ...s, busy: false, error: null }
          : { ...s, ask: null, busy: false, error: null };
    case "failed":
      return { ...s, busy: false, error: a.message };
    // Unlike a refusal of the yes, nothing is left to try again (the fact is gone, or its words changed since the question
    // asked about them): the question closes, and its words stay to say why.
    case "closed":
      return { ...s, ask: null, busy: false, error: a.message };
    case "reset":
      return MEMORY_START;
  }
}

/** A correction is ready to save when it says something other than what the fact already says. Only its case or spacing
 *  counts as new, since the runtime lets the owner fix those. */
export const correctionReady = (draft: string, original: string): boolean => {
  const words = draft.trim();
  return words !== "" && words !== original;
};

export const rememberReady = (text: string): boolean => text.trim() !== "";

/** What the runtime's own refusals say to the owner, by the package's reason. Any other refusal (the connected runtime's
 *  "Not yet", a request that failed) is shown in the runtime's own words. */
const REFUSALS = new Map<string, Key>([
  ["already_known", "memory.refuse.already_known"],
  ["invalid_text", "memory.refuse.invalid_text"],
  ["looks_like_password", "memory.refuse.looks_like_password"],
  ["looks_like_card_number", "memory.refuse.looks_like_card_number"],
  ["looks_like_id_number", "memory.refuse.looks_like_id_number"],
  ["full", "memory.refuse.full"],
  ["not_found", "memory.refuse.not_found"],
  ["wrong_state", "memory.refuse.wrong_state"],
]);

/** What a refusal of words already kept says: "It's true", Still true and a pick settle a kept fact, and one kept before memory
 *  refused private words (item 364) may hold some. It is still kept, so these never say it is not, and they say how to remove
 *  it. */
const KEPT_REFUSALS = new Map<string, Key>([
  ["looks_like_password", "memory.refuse.kept_looks_like_password"],
  ["looks_like_card_number", "memory.refuse.kept_looks_like_card_number"],
  ["looks_like_id_number", "memory.refuse.kept_looks_like_id_number"],
]);

/** What a kept fact's words look like they hold, by this build's reading: a password or a PIN, a card number or a full ID number,
 *  which memory refuses since item 364, or null when they hold none of these (words over 280 characters are not read). Such a
 *  fact, kept before then, is never picked or confirmed. The doubt card reads a side by it when the API says nothing of the
 *  side (`notUsed` null, as an API from before item 378 answers), so the side is drawn as one the API names: with the reason,
 *  Forget in place of Keep this one, and Forget's question for a fact the team does not use. */
export function keptPrivateReason(text: string): NotUsedReason | null {
  const refused = factTextRefusal(text);
  return refused === null || refused === "invalid_text" ? null : refused;
}

/** Whether a kept fact's words look like they hold a password, a card number or a full ID number (`keptPrivateReason`). */
export function keptLooksPrivate(text: string): boolean {
  return keptPrivateReason(text) !== null;
}

/** Why the team does not use a fact it keeps (item 378), as the page says it beside the fact: what its words look like they hold,
 *  that the team keeps it but cannot use it, and that Forget is the way to remove it. These are the words a refused "It's true"
 *  says of the same fact, since they say the same. A reason this build does not know says only that the fact is kept and not
 *  used, never that it is used. */
export function notUsedText(reason: MemoryNotUsed): string {
  const key = reason === "other" ? undefined : KEPT_REFUSALS.get(reason);
  return t(key ?? "memory.notUsed.other");
}

export function refusalText(code: string, message: string, aboutFact = true): string {
  // `not_found` says a fact is gone only of a fact. Of a new one it is the shop that is not there, in the runtime's own words.
  const key = code === "not_found" && !aboutFact ? undefined : REFUSALS.get(code);
  return key ? t(key, { max: code === "full" ? MAX_FACTS : MAX_TEXT }) : message;
}

export type MemoryResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

/** Asks the runtime to act and says how the page moves on: what it answered, or the words to show when it would not, with
 *  the runtime's code so a caller can tell a fact that is gone from one that was refused. `aboutFact` is false for a new fact,
 *  which has none to be gone. */
export async function memoryStep<T>(call: () => Promise<T>, aboutFact = true): Promise<MemoryResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (e) {
    const why = unavailable(e);
    return why.kind === "unavailable" ? { ok: false, code: why.code, message: refusalText(why.code, why.message, aboutFact) } : { ok: false, code: "internal", message: "" };
  }
}

/** The store's own actions that reach the runtime, which is all the page's steps need of it. */
export interface MemoryCalls {
  memoryRemember(text: string): Promise<{ fact: MemoryFact }>;
  memoryConfirm(fact: string): Promise<{ fact: MemoryFact }>;
  memoryPick(fact: string): Promise<{ fact: MemoryFact; overruled: MemoryFact }>;
  memoryCorrect(fact: string, text: string): Promise<{ fact: MemoryFact }>;
  memoryForget(fact: string, approval?: string): Promise<{ fact: string }>;
}

/** The store's actions as the page calls them: each change names the shop (`memory.*` in src/runtime/memory.ts). */
export interface MemoryActions {
  memoryRemember(shop: string | null, text: string): Promise<{ fact: MemoryFact }>;
  memoryConfirm(shop: string | null, fact: string): Promise<{ fact: MemoryFact }>;
  memoryPick(shop: string | null, fact: string): Promise<{ fact: MemoryFact; overruled: MemoryFact }>;
  memoryCorrect(shop: string | null, fact: string, text: string): Promise<{ fact: MemoryFact }>;
  memoryForget(shop: string | null, fact: string, approval?: string): Promise<{ fact: string }>;
}

/** The actions for `shop`, the one the list on the page was read for. A change never goes to the shop the switcher shows by the
 *  time it is sent: the runtime acts on the shop it is told, which is the list's. */
export function memoryCallsFor(actions: MemoryActions, shop: string | null): MemoryCalls {
  return {
    memoryRemember: (text) => actions.memoryRemember(shop, text),
    memoryConfirm: (fact) => actions.memoryConfirm(shop, fact),
    memoryPick: (fact) => actions.memoryPick(shop, fact),
    memoryCorrect: (fact, text) => actions.memoryCorrect(shop, fact, text),
    memoryForget: (fact, approval) => actions.memoryForget(shop, fact, approval),
  };
}

/** What the owner did: said something to remember, said "It's true", corrected a fact's words, or forgot a fact. */
export type MemoryDo =
  | { what: "remember"; text: string }
  | { what: "confirm"; fact: string }
  | { what: "pick"; fact: string }
  | { what: "correct"; fact: string; text: string }
  | { what: "forget"; fact: string; approval?: string };

/** The refusals that mean the list the owner is looking at may be out of date: the page reads it again, so what they see is how
 *  things stand. A change whose outcome the page cannot tell (the API did not answer, or answered in a way this build cannot
 *  read) is never said to be done either way: the list is read again to see. */
const MOVED_ON = new Set(["unavailable", "not_found", "already_known"]);

export interface MemoryStep {
  facts: MemoryFact[];
  action: MemoryAction;
  /** the list the owner sees may be out of date: read it again */
  reread: boolean;
}

/** Asks the runtime to do it, and says what the list is now and how the page moves on. The list is the runtime's answer put
 *  in its place, never a guess: a fact that was forgotten is gone from it, words and id, and one the runtime refused leaves
 *  the list as it was. A fact the runtime says is gone is dropped too, since the owner is looking at a list that went out of
 *  date. */
export async function memoryDo(calls: MemoryCalls, facts: readonly MemoryFact[], todo: MemoryDo): Promise<MemoryStep> {
  const done = await memoryStep(async () => {
    switch (todo.what) {
      case "remember":
        return withFact(facts, (await calls.memoryRemember(todo.text)).fact);
      case "confirm":
        return withFact(facts, (await calls.memoryConfirm(todo.fact)).fact);
      case "pick": {
        const { fact, overruled } = await calls.memoryPick(todo.fact);
        return withFact(withFact(facts, fact), overruled);
      }
      case "correct":
        return withFact(facts, (await calls.memoryCorrect(todo.fact, todo.text)).fact);
      case "forget":
        return withoutFact(facts, (await calls.memoryForget(todo.fact, todo.approval)).fact);
    }
  }, todo.what !== "remember");
  if (done.ok) return { facts: done.value, action: { type: "done", what: todo.what }, reread: false };
  // Words kept before item 364 that look private: refused, nothing changed, and trying again would be refused again, so the
  // line says why and how to remove the fact rather than to try again.
  const kept = todo.what === "confirm" || todo.what === "pick" ? KEPT_REFUSALS.get(done.code) : undefined;
  if (kept) return { facts: [...facts], action: { type: "failed", message: t(kept) }, reread: false };
  if (todo.what === "pick") return pickFailed(facts, done.code);
  const gone = done.code === "not_found" && todo.what !== "remember";
  // A Forget that finds its fact gone has nothing left to ask about: its row goes, and its question closes with the words that
  // say so, rather than stay open on a fact the list no longer has. Any other refusal keeps the question open, to try again.
  const action: MemoryAction = gone && todo.what === "forget" ? { type: "closed", message: done.message } : { type: "failed", message: done.message };
  return { facts: gone ? withoutFact(facts, todo.fact) : [...facts], action, reread: MOVED_ON.has(done.code) };
}

/** The codes that leave it unknown whether a change was made: the request may have reached the API and its answer was lost, or
 *  the answer could not be read. */
const OUTCOME_UNKNOWN = new Set(["unavailable", "offline", "internal"]);

/** Whether a Forget question whose own request failed with `code` stays open on a new request, so that the next press asks
 *  again (item 364b): only when that request got no answer the page could read (`OUTCOME_UNKNOWN`), which another try may
 *  get. A refusal (the fact's words changed since they were shown, the shop is no longer the owner's, words of a shape the
 *  API takes no request for) would be refused again for the same words, so that question closes instead. */
export const asksAgain = (code: string | undefined): boolean => code !== undefined && OUTCOME_UNKNOWN.has(code);

/** A pick that did not go (item 237w). Refused, nothing changed: both sides stay in doubt, exactly as they were, with a line
 *  saying so and the two choices still there to try again. Its answer lost: it is not said to be done or undone, the line says
 *  the choice could not be confirmed, and the list is read again to see. A fact that is gone, or a list that moved on, is read
 *  again too. */
function pickFailed(facts: readonly MemoryFact[], code: string): MemoryStep {
  const unknown = OUTCOME_UNKNOWN.has(code);
  const message = t(unknown ? "memory.doubt.lost" : "memory.doubt.refused");
  return { facts: [...facts], action: { type: "failed", message }, reread: unknown || MOVED_ON.has(code) || code === "wrong_state" };
}
