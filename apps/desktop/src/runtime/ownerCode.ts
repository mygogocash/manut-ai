// What asking for the owner's link code needs of a runtime (docs/several-shops.md, "What links an owner's account to a pilot
// shop"; the route is docs/pilot-api.md, `POST /v1/shops/owner-code`): a signed-in person asks for a one-use code, sends it to
// their operator through the channel they already use for the shop, and the operator links the person's account to the shop as
// its owner. Like the people and make-shop ops (people.ts, makeShop.ts), the shape lives here, beside the runtime, and `OpMap` in
// lib/protocol.ts extends it, so a runtime that does not answer the op does not compile.
//
// The code is a credential until it ends: whoever holds it can ask the operator to link a shop to the account that made it. So
// it is returned to the page that asked and kept nowhere else: not in the store (which is partly saved for a restart), not in the
// offline read of the shop, not in a log, not in an address and not in the words of an error.

/** How long the API keeps a code: 15 minutes (`OWNER_CODE_TTL_MS` in apps/api/src/shops-store.ts). The page never shows a code
 *  for longer than this, whatever this computer's clock makes of the end time the API sent. */
export const OWNER_CODE_LIFE_MS = 15 * 60 * 1000;

/** A code as the API makes it: eight letters of Crockford's base 32 (no I, L, O or U, so nobody reading one aloud or typing it
 *  mistakes one for another), as `XXXX-XXXX`. A runtime hands on nothing else, so a page never draws an answer it cannot trust. */
export const OWNER_CODE_SHAPE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

/** Why a runtime did not give a code, as the op's refusal code:
 *  - `signed_out`: nobody is signed in, or the sign-in ended;
 *  - `offline`: the API could not be reached;
 *  - `unavailable`: the API did not make a code, or its answer was not one. Nothing is lost by asking again: a new code
 *    replaces the last. */
export type OwnerCodeRefusal = "signed_out" | "offline" | "unavailable";

export interface OwnerCodeOps {
  /** Asks for a link code for the signed-in person's own account (never a shop's: the code names the account). `code` is
   *  `XXXX-XXXX` (`OWNER_CODE_SHAPE`); `expiresAt` is when the API says it ends, in seconds since the epoch, as everywhere in the
   *  protocol. The code works once, and asking again replaces it. Refused with an `OwnerCodeRefusal`. */
  "shops.ownerCode": {
    params: Record<string, never>;
    result: { code: string; expiresAt: number };
  };
}
