// The groups of the Settings window's list (item 326): You, Shop and App, with the developer pages under "Under the hood" after
// them. This is the whole of "which pages does this person see": a plain function of who they are to the shop in view, so a test
// can read it without drawing a page, and the list and a link to a page agree on what is there.
//
// You are the person's own (their details, how the app looks, how it tells them things, their keys and their voice): every member of
// a shop has them, a helper too. Shop is the shop's own (its team, who can use Manut for it, what it lets Manut do): the owner's, so a
// helper at someone else's shop is not shown them, and nothing is left greyed in their place. App is this app on this computer
// (its updates, its phone, its machines). The hood is the developer pages (pages.ts), and a helper at someone else's shop does not
// get them either: they are this computer's own tools, which the person has when they view a shop of their own.
import type { Key } from "../../i18n";
import { APP_PAGES, HOOD_PAGES } from "../pages";

export type GroupId = "you" | "shop" | "app";

/** The groups in the order the list shows them, with the words of each one's heading. */
export const GROUPS: readonly { id: GroupId; label: Key }[] = [
  { id: "you", label: "set.groupYou" },
  { id: "shop", label: "set.shop" },
  { id: "app", label: "set.groupApp" },
];

/** What the person is to the shop the switcher shows, and what that shop's runtime has. */
export interface Viewer {
  /** the person only helps at this shop (docs/people.md): the shop's own pages are not theirs to see */
  helping: boolean;
  /** this runtime has the shop's people (pages/PeoplePane.tsx, `peopleOffered`) */
  people: boolean;
  /** Permission for cloud work is offered: the person owns this shop (pages/ConsentPane.tsx, `consentOffered`) */
  consent: boolean;
}

/** The Shop group's entries that are not App pages, in order: the team (its members follow it, drawn by the list), then the people
 *  and the permission. */
function shopEntries(who: Viewer): string[] {
  return ["bots", ...(who.people ? ["people"] : []), ...(who.consent ? ["consent"] : [])];
}

/** The page ids of `group`, in the order the list shows them, for this person. A team member's own page (`bot:<name>`) is drawn
 *  after "bots" by the list, which knows the members; it is not an id here. */
export function pagesOf(group: GroupId, who: Viewer): string[] {
  if (group === "shop" && who.helping) return [];
  const own = APP_PAGES.filter((p) => p.group === group).map((p) => p.id);
  return group === "shop" ? [...shopEntries(who), ...own] : own;
}

/** The developer pages the person is shown: none while they only help at a shop. */
export function hoodFor(who: Viewer): string[] {
  return who.helping ? [] : HOOD_PAGES.map((p) => p.id);
}

/** Whether page `id` is one this person is shown. General and the account's own pages always are; a link to one that is not theirs
 *  (a helper asked for People, say) falls back to General, as an id the list does not know always did. A team member's page
 *  (`bot:<name>`) is the shop's, so a helper is not shown it. */
export function mayOpen(id: string, who: Viewer): boolean {
  if (id === "general") return true;
  if (id.startsWith("bot:")) return !who.helping;
  return GROUPS.some((g) => pagesOf(g.id, who).includes(id)) || hoodFor(who).includes(id);
}
