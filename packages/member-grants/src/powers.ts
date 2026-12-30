import { DEFAULT_ROSTER, type Capability, type Roster } from "./roster";

/// What a person can say a member may do with one power: do it without asking, ask first, or never.
export type PowerAnswer = "allowed" | "ask" | "never";

/// The two answers a person may choose for a write power (sending, posting, paying, deleting or running a command):
/// ask first or never. Allowed is never an option for a write.
export type WriteChoice = "ask" | "never";

/// The exact choices offered for any write power, in display order: Asks first and Never, never Allowed.
export const WRITE_CHOICES: readonly WriteChoice[] = Object.freeze(["ask", "never"]);

/// Parses a write power choice strictly as `"ask"` or `"never"`. Anything else — including `"allowed"` or `"auto"` —
/// returns `null` so callers fail closed before mutating state.
export function parseWriteChoice(raw: unknown): WriteChoice | null {
  return raw === "ask" || raw === "never" ? raw : null;
}

/// The capabilities of one member, in the order the roster lists them; none for a member the roster does not have.
export function powersOf(member: string, roster: Roster = DEFAULT_ROSTER): readonly Capability[] {
  return roster.find((m) => m.id === member)?.capabilities ?? [];
}

/// The choices a screen may offer as a control for `c` today (item 386a):
/// - A write power (sending, posting, paying, deleting, commands) offers ONLY `Asks first` and `Never`.
/// - A read power offers no control (`[]`), because nothing in the app runs a read by its power yet.
export function offeredChoices(c: Capability): readonly WriteChoice[] {
  return c.access === "write" ? WRITE_CHOICES : [];
}

/// One power of a member with its effective answer and the exact controls a screen may show for it.
export interface MemberPowerState {
  readonly capability: Capability;
  readonly answer: PowerAnswer;
  readonly choices: readonly WriteChoice[];
  readonly hasControl: boolean;
}

/// Each power of `member` in roster order with its effective answer and offered controls (`offeredChoices`).
/// Writes offer only `["ask", "never"]` (`hasControl: true`) and never answer `"allowed"`; reads always stay
/// `"allowed"` with `[]` (`hasControl: false`), because nothing runs a read by its power yet.
export function memberPowerStates(
  member: string,
  choices?: unknown,
  roster: Roster = DEFAULT_ROSTER,
): readonly MemberPowerState[] {
  return powersOf(member, roster).map((capability) => {
    const offered = offeredChoices(capability);
    const answer: PowerAnswer = capability.access === "read" ? "allowed" : chosenAnswer(capability, choices);
    return {
      capability,
      answer,
      choices: offered,
      hasControl: offered.length > 0,
    };
  });
}

/// What a member does with a power today, when everything it needs is connected: a read is allowed, a write asks first. It is
/// what `decide` answers (a write never answers `allowed`), so a screen that tells a person what a member may do says what the
/// member really does, not a setting kept somewhere else.
export function standingAnswer(c: Capability): Exclude<PowerAnswer, "never"> {
  return c.access === "read" ? "allowed" : "ask";
}

/// Whether a person could set a power to `answer`. A write can never be allowed: it reaches a customer, the public, money or a
/// machine, so it always asks (this is the rule `decide` enforces, and it is why money and public posts can never be set to
/// Allowed). Asking first and never are open to every power, since both only hold a member back.
export function mayChoose(c: Capability, answer: PowerAnswer): boolean {
  return answer !== "allowed" || c.access === "read";
}

/// The most powers one member's record may name as Never. The roster gives no member more than a handful, so a record that names
/// more is not one this code wrote, and it is read as unreadable (item 237m).
export const MAX_NEVER_POWERS = 32;

/// What the runtime keeps for one member of one workspace (item 237m): the powers the owner set to Never. A power it does not name
/// stands as `standingAnswer` says. Nothing else is kept, so no record can make a member do more than the roster lets it: there is
/// no Allowed to store, and Asks first is what a power is when the record does not name it.
export interface MemberChoices {
  readonly never: readonly string[];
}

/// The powers a kept record sets to Never, read as `decide` reads it. A record that is missing, malformed, or longer than
/// `MAX_NEVER_POWERS` names none, so every power stands as it would with no record: a write asks first, never Allowed.
export function neverOf(raw: unknown): ReadonlySet<string> {
  if (!raw || typeof raw !== "object") return new Set();
  const list = (raw as { never?: unknown }).never;
  if (!Array.isArray(list) || list.length > MAX_NEVER_POWERS || !list.every((p) => typeof p === "string")) return new Set();
  return new Set(list);
}

/// The answer a power has for this member now: Never where the record says so, and otherwise what the rules give it.
export function chosenAnswer(c: Capability, raw: unknown): PowerAnswer {
  return neverOf(raw).has(c.id) ? "never" : standingAnswer(c);
}

/// Whether a person can choose `answer` for a power today (item 237m). A write is Asks first or Never: Never holds the member back
/// before any ask is made, and Asks first is the way back. A read stays Allowed: nothing in the app runs a read by its power yet, so
/// a Never on a read would be a promise the team does not keep. Always inside `mayChoose`, so a write is never Allowed.
export function offeredNow(c: Capability, answer: PowerAnswer): boolean {
  if (!mayChoose(c, answer)) return false;
  return c.access === "write" ? answer === "ask" || answer === "never" : answer === "allowed";
}

export type ChoiceRefusal = "unknown_member" | "unknown_capability" | "not_offered";

/// The record after the owner chose `answer` for one power of `member`, or why it cannot be chosen. The prior record is read as
/// `neverOf` reads it, so an unreadable one starts again from nothing set to Never. The same choice made twice gives the same record.
export function withChoice(
  raw: unknown,
  member: string,
  capability: string,
  answer: PowerAnswer,
  roster: Roster = DEFAULT_ROSTER,
): { ok: true; choices: MemberChoices } | { ok: false; reason: ChoiceRefusal } {
  const who = roster.find((m) => m.id === member);
  if (!who) return { ok: false, reason: "unknown_member" };
  const c = who.capabilities.find((x) => x.id === capability);
  if (!c) return { ok: false, reason: "unknown_capability" };
  if (!offeredNow(c, answer)) return { ok: false, reason: "not_offered" };
  // Only this member's own powers are kept, in the roster's order, so a record never grows past the roster.
  const never = new Set([...neverOf(raw)].filter((id) => who.capabilities.some((x) => x.id === id)));
  if (answer === "never") never.add(capability);
  else never.delete(capability);
  return { ok: true, choices: { never: who.capabilities.filter((x) => never.has(x.id)).map((x) => x.id) } };
}

/// Fail-closed reader for a member's stored `MemberChoices` record on the server (item 386b).
/// - `undefined` means the owner has never stored overrides for this member yet (`{ never: [] }`, writes still ask).
/// - Any malformed object, extra key (such as an injected `allowed` field), non-string entry, or list longer than
///   `MAX_NEVER_POWERS` returns `{ ok: false }` so callers refuse execution rather than silently dropping `"never"` grants.
export function parseStoredMemberChoices(
  raw: unknown,
): { readonly ok: true; readonly choices: MemberChoices } | { readonly ok: false } {
  if (raw === undefined) return { ok: true, choices: { never: [] } };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { ok: false };
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== "never") return { ok: false };
  const list = record.never;
  if (!Array.isArray(list) || list.length > MAX_NEVER_POWERS) return { ok: false };
  const seen = new Set<string>();
  const never: string[] = [];
  for (const item of list) {
    if (typeof item !== "string" || item.length === 0 || item.length > 64) return { ok: false };
    if (!seen.has(item)) {
      seen.add(item);
      never.push(item);
    }
  }
  return { ok: true, choices: { never } };
}

/// Structured safety posture stored on a custom member profile: strictly `"ask"` or `"never"`, never `"allowed"`.
export interface CustomMemberPowerFlags {
  readonly externalWrites: WriteChoice;
  readonly shellCommands: WriteChoice;
  readonly spendMoney: WriteChoice;
}

/// Computes the fail-closed `never` capability set for a custom member from its declared capabilities, structured safety
/// posture, and optional per-capability `never` overrides. Any unexpected/non-`"ask"` posture flag is treated as `"never"`.
export function mergeCharacterPowersToNever(
  capabilities: readonly Capability[],
  powers: CustomMemberPowerFlags,
  extraNever: readonly string[] = [],
): readonly string[] {
  const blocked = new Set<string>();
  for (const id of extraNever) {
    if (capabilities.some((c) => c.id === id && c.access === "write")) blocked.add(id);
  }
  for (const cap of capabilities) {
    if (cap.access !== "write") continue;
    if (
      (cap.kind === "reply" ||
        cap.kind === "public_post" ||
        cap.kind === "message" ||
        cap.kind === "payment_confirmation") &&
      powers.externalWrites !== "ask"
    ) {
      blocked.add(cap.id);
    } else if (cap.kind === "command" && powers.shellCommands !== "ask") {
      blocked.add(cap.id);
    } else if (cap.kind === "money" && powers.spendMoney !== "ask") {
      blocked.add(cap.id);
    }
  }
  return capabilities.filter((c) => c.access === "write" && blocked.has(c.id)).map((c) => c.id);
}
