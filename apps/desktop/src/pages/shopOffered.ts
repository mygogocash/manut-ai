// Availability predicates for workspace owner settings panes (People, Permission, Security). Kept out of the pane
// components so callers like the command palette can check visibility without pulling PeoplePane or ConsentPane into
// the initial desktop bundle (Perf Plan #9).
import type { ShopRow } from "../lib/protocol";
import { runtimeKind } from "../runtime";

/** Whether this runtime has the people of a shop: Practice and Connected, not the loopback bridge of the Playwright
 *  suite, which logs what it is sent and has none. Settings lists People only where it is. */
export const peopleOffered = (): boolean => runtimeKind() !== "websocket";

/** Whether Settings lists Permission for the shop the switcher shows: one the person owns, on a runtime that has a
 *  shop's consent (Practice or Connected, not the Playwright loopback bridge). */
export const consentOffered = (row: Pick<ShopRow, "role"> | null): boolean => runtimeKind() !== "websocket" && row?.role === "owner";

/** Whether Settings lists Security (each helper's devices): on a runtime that has people, for a shop the person owns. */
export const securityOffered = (row: Pick<ShopRow, "role"> | null): boolean => peopleOffered() && row?.role === "owner";
