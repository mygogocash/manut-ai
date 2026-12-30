/// Who on the AI team made a model call (item 412; docs/model-gateway.md, "Spend by member"): either a member on the
/// roster, a workspace character's id (`ch-...`), or `no_member` for a utility call no team member made (such as
/// generating a chat's title or reading a routine's words). Routes determine the member in server code (in chat, from
/// the per-message `body.characterId` validated fail-closed against `/routines/team/characters`, or `manut`; in jobs,
/// from the server-side task's `executorId`), never from a client-supplied `member` field, so a caller cannot shift
/// a call's cost arbitrarily.
///
/// The meter refuses a reservation whose member is not known (including `before_members` and any character id not on
/// the workspace's team) before anything is held.

import { isCharacterId } from "@manut/character-agents";
import { TEAM_ROSTER } from "./team-roster";

/// Built-in roster ids in display order: Manut (the lead), the shop workers (`TEAM_ROSTER`: Nam, Pim, Ton), and Kit.
export const MODEL_ROSTER_MEMBERS = ["manut", ...TEAM_ROSTER, "kit"] as const;
export type ModelRosterMember = (typeof MODEL_ROSTER_MEMBERS)[number];

/// A custom workspace character's id (`ch-<slug>-<hex>`, `@manut/character-agents`).
export type CharacterMemberId = `ch-${string}`;

/// Explicit bucket for a call that no team member made (a chat's title, reading routine words). Named deliberately in
/// code so it is never confused with forgetting a member or with spend written before per-member metering.
export const NO_MEMBER = "no_member";

/// A member value a caller of the gateway may name: a roster id, a character id, or `no_member`.
export type ModelMember = ModelRosterMember | CharacterMemberId | typeof NO_MEMBER;

/// Reading-only bucket for a record, hold or month's spend written before item 412 counted spend by member.
/// No caller can name it, and the meter refuses a reservation that does.
export const BEFORE_MEMBERS = "before_members";

/// A member as a month or a record reads: a caller-nameable member or `before_members`.
export type MeterMember = ModelMember | typeof BEFORE_MEMBERS;

/// Whether `value` is a built-in roster id.
export function isModelRosterMember(value: unknown): value is ModelRosterMember {
  return typeof value === "string" && (MODEL_ROSTER_MEMBERS as readonly string[]).includes(value);
}

/// Whether `value` has the exact shape of a custom workspace character id (`@manut/character-agents`).
export function isCharacterMemberId(value: unknown): value is CharacterMemberId {
  return isCharacterId(value);
}

/// Whether `value` is a member a caller may name. Anything else, `before_members` included, is refused.
/// A character id must also exist on the workspace's team when reserving (checked in `model-meter.ts`).
export function isModelMember(value: unknown): value is ModelMember {
  return isModelRosterMember(value) || isCharacterMemberId(value) || value === NO_MEMBER;
}

/// Whether `value` is a member key a stored month or record may read as.
export function isMeterMember(value: unknown): value is MeterMember {
  return isModelMember(value) || value === BEFORE_MEMBERS;
}

/// Sorts meter members in display order: built-in roster order first (`manut`, `nam`, `pim`, `ton`, `kit`),
/// then custom character ids lexicographically, then `no_member`, with `before_members` last.
export function orderMeterMembers(members: readonly MeterMember[]): MeterMember[] {
  const rank = (member: MeterMember): number => {
    const rosterIndex = (MODEL_ROSTER_MEMBERS as readonly string[]).indexOf(member);
    if (rosterIndex >= 0) return rosterIndex;
    if (member === NO_MEMBER) return MODEL_ROSTER_MEMBERS.length + 1;
    if (member === BEFORE_MEMBERS) return MODEL_ROSTER_MEMBERS.length + 2;
    return MODEL_ROSTER_MEMBERS.length;
  };
  return [...members].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}
