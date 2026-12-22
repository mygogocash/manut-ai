// What Settings › People asks of a runtime about the people around a shop (docs/people.md; the routes are docs/pilot-api.md,
// "The owner's own routes"): who can use Manut AI for it, an invite for a helper, cancelling one, removing a helper, and the
// cover while the owner is away. Like the memory, routine and Connections ops (memory.ts, routines.ts, connections.ts), the
// shapes live here, beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a runtime that does not answer one
// does not compile.
//
// The rules are the API's, in `@manut/people-rules` (an invite is for one LINE account or one email, works once and lasts 7
// days; cover is one current helper until a date; removal ends every session of theirs at once): a runtime applies them, and
// nothing here or on the page decides who may do what. Only the shop's owner reads or changes the list, and the shop is the
// session's: a runtime answers for the shop the switcher shows, and every change names the shop its list was read for, so a
// change never lands on another shop because the switcher moved meanwhile. Times are seconds since the epoch, as everywhere in
// the protocol.
//
// An invite is a link the owner sends themselves: the API never sends it (LINE and email sending are parked). The link is the
// one thing here that is a credential until it is used or ends, so it is held by the page's own state only, never by the store,
// the offline cache or a log.

/** The one account an invite is bound to: a LINE account id (compared exactly) or an email (compared without case). */
export type PersonIdentity = { kind: "line"; id: string } | { kind: "email"; address: string };

/** A helper of the shop. */
export interface ShopHelper {
  id: string;
  /** the name the owner gave them; "" when the API said none */
  name: string;
  identity: PersonIdentity;
  /** when they joined */
  joinedAt: number;
  /** how many devices have them signed in now */
  devices: number;
  /** when this helper was last active on any open device (seconds since epoch), or null when none (item 327b) */
  lastSeenAt?: number | null;
  /** the usual hours they wrote for themselves, words only; null when none (item 237k) */
  hours: UsualHours | null;
  /** whether the owner let them write their usual hours, which is off until the owner turns it on (item 237k) */
  mayHours: boolean;
  /** What the owner lets them see beyond the requests that wait (item 237i): each switch off until the owner turns it on. */
  sees: HelperSees;
}

/** A helper's usual hours, as times of day in the shop's own time ("18:00" to "22:00"). `to` before `from` runs past midnight.
 *  Words the People page shows, never read to route, wait or decide anything (item 237k). */
export interface UsualHours {
  from: string;
  to: string;
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Hours as the shop's record keeps them (`keptHours` in apps/api/src/people-store.ts): two different times of day and nothing
 *  else. Null for anything else. */
export function hoursOk(v: unknown): UsualHours | null {
  if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(v).length !== 2) return null;
  const { from, to } = v as Record<string, unknown>;
  return typeof from === "string" && typeof to === "string" && CLOCK.test(from) && CLOCK.test(to) && from !== to ? { from, to } : null;
}

/** The kind of device a helper session was opened on, as the API reads it from the request (`DEVICE_KINDS` in
 *  apps/api/src/people-store.ts). A label to recognise a device by; null for a session opened before the API kept it. */
export type HelperDeviceKind = "app" | "mac" | "windows" | "linux" | "iphone" | "ipad" | "android" | "other";

/** One device a helper is signed in on now, for the owner's Security page. Its id names the session and is no credential. */
export interface HelperDevice {
  id: string;
  kind: HelperDeviceKind | null;
  signedInAt: number;
  lastSeenAt: number;
}

/** The owner's Security page: the shop it was read for, and each helper with the devices they are signed in on, last seen first. */
export interface ShopSecurity {
  shop: string;
  helpers: { id: string; name: string; devices: HelperDevice[] }[];
}

/** What a helper reads of their own place at a shop they help at: their usual hours, whether the owner let them write them,
 *  and optionally what the owner lets them see when the API includes it. */
export interface HelperPlace {
  shop: string;
  hours: UsualHours | null;
  mayHours: boolean;
  sees?: HelperSees;
}

/** The two switches the owner sets per helper (`HELPER_ACCESS` in @manut/people-rules): `sales` is "See sales, the AI budget and
 *  the plan", which the API opens as the shop's AI spend and budget; `chats` is "See customer chats and orders", which it opens as
 *  the shop's tasks and attention items. Each opens reads only, and neither changes what a helper may approve. */
export interface HelperSees {
  sales: boolean;
  chats: boolean;
}

/** One of the two switches: the owner sets one at a time, so the other keeps what the API holds, not what a window read. */
export type HelperAccess = keyof HelperSees;

/** The most helpers a shop has at once, invites that wait included (`MAX_HELPERS` in @manut/people-rules). */
export { MAX_HELPERS } from "@manut/people-rules";

/** `expired`: never used in its 7 days. An invite that was used is a helper now, and one that was cancelled is gone, so the
 *  runtime lists only these two. */
type InviteState = "pending" | "expired";

/** An invite that waits, or that ran out. */
export interface ShopInvite {
  id: string;
  /** the name the owner gave them */
  name: string;
  identity: PersonIdentity;
  state: InviteState;
  createdAt: number;
  /** 7 days after it was made */
  expiresAt: number;
  /** The link the owner sends the helper, while the invite waits; null when it ran out, or when the runtime could not read
   *  the link it was given (the invite is there all the same, and can be cancelled). */
  link: string | null;
}

/** One current helper covers messages until a date. Cover adds no power: money and public posts still wait for the owner. */
export interface ShopAway {
  helperId: string;
  /** the covering helper's name; "" when the API said none */
  name: string;
  until: number;
  /** false once `until` has passed, or the helper is gone: the cover is over but not cleared */
  inForce: boolean;
}

/** What the page reads: the shop it was read for, the owner, the helpers in the order they joined, the invites that wait or
 *  ran out, newest first, and the cover. */
export interface ShopPeople {
  shop: string;
  owner: {
    name: string;
    /** how many devices have the owner's account signed in to this shop; null when no account is linked to it */
    devices: number | null;
    /** The owner's own account, a LINE ID or an email, so the invite form can say "You can't invite yourself" before anything is
     *  sent (item 359). Absent or null when the runtime does not know it, and then nothing is refused on this ground: the
     *  connected API keeps the owner's account only as an opaque subject and answers no address (`GET /v1/people`), so this
     *  is set by Practice alone today. */
    identity?: PersonIdentity | null;
  };
  helpers: ShopHelper[];
  invites: ShopInvite[];
  away: ShopAway | null;
}

/** What removing a helper did, as the API counts it: it signs them out of every device in the same write that removes them,
 *  and may also have cancelled their invites and ended their cover. */
export interface ShopRemoval {
  helper: string;
  sessionsEnded: number;
  invitesRevoked: number;
  coverEnded: boolean;
}

/** The longest name the shop's record keeps for a helper, in characters (`MAX_NAME` in apps/api/src/people-store.ts). */
export const MAX_HELPER_NAME = 80;

/** A name as the shop's record keeps it: outer spaces off, 1 to 80 characters, no control characters, so a name can never break
 *  a line in the log. Null for anything else (`keptName` in apps/api/src/people-store.ts). */
export function helperNameOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC").trim();
  return name.length > 0 && [...name].length <= MAX_HELPER_NAME && !/\p{Cc}/u.test(name) ? name : null;
}

/** The longest value an identity keeps (`MAX_FIELD` in apps/api/src/people-store.ts). */
const MAX_IDENTITY = 256;

/** An identity as it is sent, if the rules accept it (`validIdentity` in @manut/people-rules): exactly a LINE ID that is something
 *  once its outer spaces are off, or an email address with one `@` and no space in it. Anything else, an extra field included,
 *  is null. */
export function identityOk(v: unknown): PersonIdentity | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (o.kind === "line" && keys.length === 2 && typeof o.id === "string") {
    const id = o.id.trim();
    return id.length > 0 && id.length <= MAX_IDENTITY ? { kind: "line", id } : null;
  }
  if (o.kind === "email" && keys.length === 2 && typeof o.address === "string") {
    const address = o.address.trim();
    return address.length <= MAX_IDENTITY && /^[^\s@]+@[^\s@]+$/.test(address) ? { kind: "email", address } : null;
  }
  return null;
}

/** Live server approval handle for creating a helper invite (item 327b), held in memory only and never cached offline. */
export type InviteApproval = { id: string; revision: number };

export interface PeopleOps {
  /** The people of the shop the switcher shows. Refused `owner_only` for a helper there, and `no_shop` for a person in none. */
  "people.list": { params: Record<string, never>; result: ShopPeople };
  /** Opens a live approval-core ask for inviting `name` (`identity`) to `shop` (item 327b). Nothing is invited yet. */
  "people.inviteApproval": { params: { shop: string; name: string; identity: PersonIdentity }; result: { approval: InviteApproval } };
  /** Settles the open invite approval once by the owner (`approve: true` or `false`). */
  "people.inviteApprovalDecision": { params: { shop: string; approval: InviteApproval; approve: boolean }; result: Record<string, never> };
  /** An invite for `identity` to `shop` (as `people.list` named it), named `name`. When `approval` is given, the settled
   *  invite approval for that exact name and identity is consumed atomically. The answer holds the link to send. Refused
   *  `invalid_name`, `bad_identity`, `is_owner` (the owner's own account, when the runtime knows it: `owner.identity`),
   *  `already_invited` (an invite for that account waits), `already_helper`, `helper_limit` (the shop has its three helpers,
   *  invites that wait included). */
  "people.invite": { params: { shop: string; name: string; identity: PersonIdentity; approval?: string }; result: { invite: ShopInvite } };
  /** Cancels one invite of `shop` that waits. Refused `unknown_invite`, `not_pending`. */
  "people.cancelInvite": { params: { shop: string; invite: string }; result: { invite: string } };
  /** Removes one helper of `shop`, and signs them out on every device. Refused `not_a_helper`. */
  "people.remove": { params: { shop: string; helper: string }; result: ShopRemoval };
  /** Sets the cover: `helper` covers messages until `until` (seconds), which must be in the future. Refused `bad_date`,
   *  `not_a_helper`. */
  "people.setAway": { params: { shop: string; helper: string; until: number }; result: { away: ShopAway } };
  /** Ends the cover, whoever it was for. */
  "people.clearAway": { params: { shop: string }; result: { away: null } };
  /** Turns on or off whether `helper` may write their own usual hours. The owner's alone. Refused `not_a_helper`. */
  "people.allowHours": { params: { shop: string; helper: string; allowed: boolean }; result: { helper: string; mayHours: boolean } };
  /** Each helper's devices, for the owner's Security page, of the shop the switcher shows. Refused `owner_only` for a helper. */
  "people.security": { params: Record<string, never>; result: ShopSecurity };
  /** Signs one of `helper`'s devices out, as that device's own sign-out would. Refused `unknown_device`. */
  "people.signOutDevice": { params: { shop: string; helper: string; device: string }; result: { helper: string; device: string } };
  /** The person's own usual hours at the shop the switcher shows, which they help at. Refused `helper_only` at a shop they own. */
  "people.mine": { params: Record<string, never>; result: HelperPlace };
  /** Writes (or, with null, clears) the person's own usual hours at `shop`, which they help at. Refused `owner_only` when its owner
   *  has not let them, and `bad_hours`. */
  "people.setHours": { params: { shop: string; hours: UsualHours | null }; result: { hours: UsualHours | null } };
  /** Sets what one helper of `shop` may see: both switches every time. Answers what the API now holds. Refused `not_a_helper`. */
  "people.setAccess": { params: { shop: string; helper: string; access: HelperAccess; on: boolean }; result: { helper: string; sees: HelperSees } };
}
