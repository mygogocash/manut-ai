/// The team's roster: every member a shop's team can have, in the roster's order. It is here, in a module that imports
/// nothing, so the routine store (routine-store.ts), the workers (workers.ts), the shop's approval lookup
/// (approval-index.ts) and the task object read one list without importing one another. The lookup's removal outbox
/// holds at most one removal per member of it (item 373), so its bound grows with the roster and never drops a removal.
export const TEAM_ROSTER = ["nam", "pim", "ton"] as const;
export type RosterMember = (typeof TEAM_ROSTER)[number];

/// Whether `value` is a member of the roster.
export function isRosterMember(value: unknown): value is RosterMember {
  return typeof value === "string" && (TEAM_ROSTER as readonly string[]).includes(value);
}
