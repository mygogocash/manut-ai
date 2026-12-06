import { DEFAULT_ROSTER, type Capability, type Roster } from "./roster";

/// What a person can say a member may do with one power: do it without asking, ask first, or never.
export type PowerAnswer = "allowed" | "ask" | "never";

/// The capabilities of one member, in the order the roster lists them; none for a member the roster does not have.
export function powersOf(member: string, roster: Roster = DEFAULT_ROSTER): readonly Capability[] {
  return roster.find((m) => m.id === member)?.capabilities ?? [];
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
