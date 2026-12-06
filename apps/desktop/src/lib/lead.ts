// Who is Manut, by id, and what a person reads where an id has to stand for a name. It is a module of its own, and not in ui/face.ts
// where it began, because the state layer (state/selectors.ts, state/store.ts) needs it too, and face.ts already imports the store.
import type { Bot } from "./protocol";

/** The id of the member who is Manut: the lead, whom every runtime lists by this id (runtime/http/view.ts `TEAM`). The id is an
 *  identifier on the wire and in storage, so it stays `buddy` until item 320b renames identifiers; a person never reads it (`shownId`,
 *  `memberName`). */
export const BUDDY = "buddy";

/** A member's id as the profile line shows it to a person. Manut's own is read as `manut`, the one name, while the id itself stays
 *  `buddy`; every other member's id is a word already, as `nam` and `kit` are. */
export function shownId(id: string): string {
  return id === BUDDY ? "manut" : id;
}

/** What a person reads in place of a member the team list does not hold (before it has loaded, or after the member was removed): the
 *  id stands in for the name, and Manut's id reads as the name, Manut, not as the identifier `buddy`. Every other id is a word already
 *  (`nam`, `kit`), so it stays as it is. */
export function unlistedName(id: string): string {
  return id === BUDDY ? "Manut" : id;
}

/** What a person reads for the member whose id is `id`: the team list's display name, and `unlistedName` where the list has none. */
export function memberName(bots: readonly Pick<Bot, "name" | "display_name">[], id: string): string {
  return bots.find((b) => b.name === id)?.display_name ?? unlistedName(id);
}
