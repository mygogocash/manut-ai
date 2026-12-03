// What Settings › Shop › Permission asks of a runtime about the shop's consent to cloud work (item 232; the routes are
// docs/pilot-api.md, "What an owner session reaches": `GET` and `PUT /v1/consent/cloud`). Like the People and Google ops
// (people.ts, google.ts) the shapes live here, beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a runtime
// that does not answer one does not compile.
//
// The rules are the API's (apps/api/src/shops.ts, `shopDataRoute`): only the shop's owner reads or changes the consent, and a
// helper's session is refused `owner_only` for both, so a helper is shown nothing of it. A runtime answers for the shop the
// switcher shows, and a change names the shop its consent was read for, so a change never lands on another shop because the
// switcher moved meanwhile. Times are seconds since the epoch, as everywhere in the protocol.
//
// Giving the consent is a choice the owner makes here, and needs no approval card: it sends, posts, pays and deletes nothing,
// and every reply it lets the team send still asks the owner first. The API writes who gave or withdrew it, and when, to the
// shop's log in the same write as the consent (apps/api/src/tenant-object.ts).

/** A shop's consent to cloud work, as the API keeps it. */
export interface CloudConsent {
  /** the shop it is of, as the switcher names it */
  shop: string;
  /** whether the team may work for the shop in the cloud */
  cloudWork: boolean;
  /** when it last changed, in seconds; null when the owner has never answered, which is no consent */
  at: number | null;
}

export interface ConsentOps {
  /** The consent of the shop the switcher shows. Refused `owner_only` at a shop the person helps at and `no_shop` while they are in
   *  none, each with nothing sent. */
  "consent.read": { params: Record<string, never>; result: CloudConsent };
  /** Gives (`cloudWork: true`) or withdraws (`false`) the consent of `shop`, the shop it was read for, and answers it as the API
   *  then keeps it. Refused `owner_only`, with nothing sent, at a shop the person helps at. */
  "consent.set": { params: { shop: string; cloudWork: boolean }; result: CloudConsent };
}
