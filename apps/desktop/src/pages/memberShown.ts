// Which member's own page My team has open (item 381a). The page is a view inside My team and not a route, and it was My team's alone to
// know until the side menu listed the team: the row of the member whose page is open is the one that is lit, and pressing My team's heading
// there goes back to the team. So it is kept here, where both read it and both may change it. My team clears it as it goes away.
//
// It is kept with the workspace it was opened in, since members of two workspaces share their ids. One is kept: a window draws one My team.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

let open: { shop: string | null; member: string } | null = null;
const moved = changes();

/** The member whose page is open in `shop`, or null while My team shows the team or is not on show. */
export const shownMember = (shop: string | null): string | null => (open !== null && open.shop === shop ? open.member : null);

/** Opens `member`'s page in `shop`'s My team, or closes the one open there (null). Closing in one workspace leaves another's as it is. */
export function showMember(shop: string | null, member: string | null): void {
  if (shownMember(shop) === member) return;
  open = member === null ? null : { shop, member };
  moved.emitSnapshot();
}

const subscribe = (fn: () => void) => moved.subscribe(fn);

export function useMemberShown(shop: string | null): string | null {
  return useSyncExternalStore(
    subscribe,
    () => shownMember(shop),
    () => shownMember(shop),
  );
}
