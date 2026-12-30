// The groups of the Settings window's list (item 326): You, Shop and App, with the developer pages under "Under the hood" after
// them. This is the whole of "which pages does this person see": a plain function of what the shop in view offers them, so a test
// can read it without drawing a page, and the list and a link to a page agree on what is there.
//
// You are the person's own (their details, how the app looks, how it tells them things, their keys and their voice). Shop is the
// shop's (its team, who can use Manut for it, what it lets Manut do). App is this app on this computer (its updates, its phone, its
// machines). The hood is the developer pages (pages.ts), this computer's own tools.
//
// A helper at someone else's shop: the design drawing shows them You and App only. The app has always shown them more, and the
// brief for this item says the code wins where the two disagree on what a person can do, so they keep the team, People (the page
// that says whose the shop is and who to ask, docs/people.md "Only the owner"), App and the hood. Permission is the owner's, as it
// was, and it is left out of a helper's list, never drawn greyed in its place. To follow the drawing instead, give `Viewer` a
// `helping` flag again and empty the Shop group and the hood for it (the first version of this file, e5302cba, did).
import type { Key } from "../../i18n";
import { APP_PAGES, HOOD_PAGES } from "../pages";

export type GroupId = "you" | "shop" | "app";

/** The groups in the order the list shows them, with the words of each one's heading. */
export const GROUPS: readonly { id: GroupId; label: Key }[] = [
  { id: "you", label: "set.groupYou" },
  { id: "shop", label: "set.shop" },
  { id: "app", label: "set.groupApp" },
];

/** What the shop the switcher shows offers the person: what its runtime has, and whether they own it. */
export interface Viewer {
  /** this runtime has the shop's people (pages/PeoplePane.tsx, `peopleOffered`); for a shop the person only helps at the page says
   *  whose it is and nothing else */
  people: boolean;
  /** Permission for cloud work is offered: the person owns this shop (pages/ConsentPane.tsx, `consentOffered`) */
  consent: boolean;
  /** Security, each helper's devices, is offered: the person owns this shop and the runtime has its people (pages/SecurityPane.tsx,
   *  `securityOffered`, item 237k) */
  security: boolean;
}

/** The developer pages, in the order the hood lists them. */
export const HOOD_IDS: readonly string[] = HOOD_PAGES.map((p) => p.id);

/** The Workspace group's entries that are not App pages, in order: the team (its members follow it, drawn by the list),
 *  then the people, the permission, the security, plan and usage, and your data. */
function shopEntries(who: Viewer): string[] {
  return [
    "bots",
    ...(who.people ? ["people"] : []),
    ...(who.consent ? ["consent"] : []),
    ...(who.security ? ["security"] : []),
    "plan",
    "data",
  ];
}

/** The page ids of `group`, in the order the list shows them, for this person. A team member's own page (`bot:<name>`) is drawn
 *  after "bots" by the list, which knows the members; it is not an id here. */
export function pagesOf(group: GroupId, who: Viewer): string[] {
  const own = APP_PAGES.filter((p) => p.group === group).map((p) => p.id);
  return group === "shop" ? [...shopEntries(who), ...own] : own;
}

/** Whether page `id` is one this person is shown. General and the account's own pages always are; a link to one that is not theirs
 *  (Permission at a shop they only help at, People where the runtime has none) falls back to General, as an id the list does not
 *  know always did. A team member's page (`bot:<name>`) opens when the member is there (the list checks that). */
export function mayOpen(id: string, who: Viewer): boolean {
  if (id === "general" || id.startsWith("bot:")) return true;
  return GROUPS.some((g) => pagesOf(g.id, who).includes(id)) || HOOD_IDS.includes(id);
}
