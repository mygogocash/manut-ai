// Settings › People for the shop's owner, kept apart from the page so it can be tested without one: how the owner, a helper, an
// invite and the cover are said, how the in-place forms and questions move (Invite a helper, Remove, Set cover), and how a change
// reaches the runtime. The design canvas's boards are "Settings: people" (People.dc.html) and "States: people and roles"
// (StatesPeople.dc.html). The rules are the API's: the runtime applies them (src/runtime/people.ts, and `@manut/people-rules`
// behind it), and nothing here decides who may see or change what. The roles table is the one place the page states a rule, and
// it reads that from approval-core's `mayDecide` rather than say it again.
//
// Where this page differs from the canvas, because the canvas would say something untrue of the app as built (docs/decisions.md
// has each call): the invite is not sent, so the owner is given a link to send; "Undo" after a removal is gone, since removing a
// helper ends every session of theirs and nothing brings it back; the roles table has only rows that hold; and the canvas's
// "Everyone signs in with their own LINE or email" says what is true, which is Apple.
//
// An invite's link is held by the page's own state only while the page is open. It is never put in the store or written down.
import { mayDecide, type ApprovalKind } from "@manut/approval-core";
import { sameIdentity } from "@manut/people-rules";
import { hhmm, sameDay } from "../app/time";
import { lang, locale, t, type Key } from "../i18n";
import { isBridgeError, type ShopRow } from "../lib/protocol";
import { MAX_HELPER_NAME, MAX_HELPERS, helperNameOf, hoursOk, identityOk, type HelperAccess, type HelperDevice, type HelperDeviceKind, type HelperSees, type InviteApproval, type PersonIdentity, type ShopAway, type ShopHelper, type ShopInvite, type ShopPeople, type ShopRemoval, type UsualHours } from "../runtime/people";
import { dayText } from "./memory";

// ---- what the page says -----------------------------------------------------------------------------------------------------

/** Sentences joined as the language writes them: Japanese and Chinese run on after their own full stop. */
const sentences = (parts: string[]): string => parts.join(lang() === "ja" || lang() === "zh" ? "" : " ");

/** "Friday 27 November", with the year when it is not this year: a day with its weekday, as the canvas writes "until Sunday 29
 *  November". English writes the day first, as everywhere in the app (memory.ts `dayText`). */
export function weekdayDay(sec: number, nowMs: number): string {
  const at = new Date(sec * 1000);
  const thisYear = at.getFullYear() === new Date(nowMs).getFullYear();
  const format = new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : locale(), { weekday: "long", day: "numeric", month: "long", ...(thisYear ? {} : { year: "numeric" }) });
  if (lang() !== "en") return format.format(at);
  // Built from the parts, so it never depends on where a locale puts its commas.
  const parts = format.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return [part("weekday"), part("day"), part("month"), part("year")].filter(Boolean).join(" ");
}

/** "today at 14:20", or "22 November at 14:20" on another day: a time from yesterday is never taken for one from this morning. */
export function whenText(sec: number, nowMs: number): string {
  const time = hhmm(new Date(sec * 1000));
  return sameDay(sec, nowMs / 1000) ? t("people.inv.today", { time }) : t("people.inv.on", { day: dayText(sec, nowMs), time });
}

/** The person as the owner knows them: the name they gave, or what the invite or helper is, when they gave none. */
export const nameOrHelper = (name: string): string => name.trim() || t("shops.helper");

/** "1 person", "2 people", and "2 people, 1 invited" while an invite waits. The owner counts, helpers count, and an invite that
 *  waits is invited, not yet a person; one that ran out is neither. */
export function countLine(people: Pick<ShopPeople, "helpers" | "invites">): string {
  const n = people.helpers.length + 1;
  const invited = people.invites.filter((i) => i.state === "pending").length;
  const who = n === 1 ? t("people.count1") : t("people.count", { n });
  return invited > 0 ? t("people.countInvited", { people: who, n: invited }) : who;
}

/** How many devices have someone signed in, as a sentence. */
export function devicesLine(n: number): string {
  return n === 0 ? t("people.devices0") : n === 1 ? t("people.devices1") : t("people.devices", { n });
}

/** The account an invite or a helper is bound to, as the owner typed it: an email as it is, a LINE ID named as one. */
const identityText = (id: PersonIdentity): string => (id.kind === "email" ? id.address : t("people.identity.line", { id: id.id }));

/** What the owner's row says beneath "Fon (you)": on how many devices they are signed in, when the API says. */
export const ownerLine = (people: Pick<ShopPeople, "owner">): string => (people.owner.devices === null ? "" : devicesLine(people.owner.devices));

/** The lines under a helper's name: since when, and the account they signed in with and where. */
export function helperLines(h: ShopHelper, nowMs: number): [string, string] {
  return [t("people.helperSince", { day: dayText(h.joinedAt, nowMs) }), t("people.helperLine", { who: identityText(h.identity), devices: devicesLine(h.devices) })];
}

/** "Usually online 18:00 to 22:00", the hours a helper wrote for themselves, or null when they wrote none. Words only: nothing on
 *  the page or in the app reads them to decide anything (item 237k). */
export const hoursLine = (hours: UsualHours | null): string | null => (hours ? t("people.hours.line", { from: hours.from, to: hours.to }) : null);

/** Whether the helper's two time fields can be saved: two different times of day, as the shop's record keeps them. */
export const hoursReady = (from: string, to: string): boolean => hoursOk({ from, to }) !== null;

const DEVICE_WORDS: Record<HelperDeviceKind, Key> = {
  app: "people.dev.app",
  mac: "people.dev.mac",
  windows: "people.dev.windows",
  linux: "people.dev.linux",
  iphone: "people.dev.iphone",
  ipad: "people.dev.ipad",
  android: "people.dev.android",
  other: "people.dev.other",
};

/** A device as the owner recognises it: "iPhone", "Manut AI app". One the API kept no kind for is "Another device". */
export const deviceName = (kind: HelperDeviceKind | null): string => t(DEVICE_WORDS[kind ?? "other"]);

/** The two lines under a device on the Security page: when it signed in, and when it was last seen. */
export function deviceLines(d: HelperDevice, nowMs: number): [string, string] {
  return [t("people.sec.signedIn", { day: dayText(d.signedInAt, nowMs) }), t("people.sec.lastSeen", { when: whenText(d.lastSeenAt, nowMs) })];
}

/** The lines under an invite's name. One that waits says when it was made and until when it works; for a LINE ID it says too that
 *  nobody can open it yet. One that ran out says when. */
export function inviteLines(i: ShopInvite, nowMs: number): string[] {
  if (i.state === "expired") return [t("people.inv.expired", { day: weekdayDay(i.expiresAt, nowMs) })];
  const made = t("people.inv.line", { when: whenText(i.createdAt, nowMs), day: weekdayDay(i.expiresAt, nowMs) });
  return i.identity.kind === "line" ? [made, t("people.inv.noLine")] : [made];
}

/** What the cover says: who covers and until when while it is in force, or that it is over. Null when nobody was ever set. */
export function coverLine(away: ShopAway | null, nowMs: number): string | null {
  if (!away) return null;
  const name = nameOrHelper(away.name);
  const day = weekdayDay(away.until, nowMs);
  return away.inForce ? t("people.away.inForce", { name, day }) : t("people.away.over", { name, day });
}

/** What removing `name` did, in the owner's words: signed out on every device, and what else the API says it did. A way back is
 *  not offered, because there is none: they are invited again. */
export function removedNotice(name: string, did: ShopRemoval): string {
  const parts = [t("people.removed", { name })];
  if (did.invitesRevoked === 1) parts.push(t("people.removedInvites1"));
  else if (did.invitesRevoked > 1) parts.push(t("people.removedInvites", { n: did.invitesRevoked }));
  if (did.coverEnded) parts.push(t("people.removedCover"));
  parts.push(t("people.removedAgain", { name }));
  return sentences(parts);
}

// ---- what each role can do ----------------------------------------------------------------------------------------------------

/** `allow`: a helper may, once the owner turns it on for them in their row (item 237i); off until then. */
export type Can = "yes" | "no" | "asks" | "allow";

export interface RoleRow {
  id: string;
  label: Key;
  owner: Can;
  helper: Can;
}

/** What a role may decide of these kinds of request, read from approval-core's own rule: "yes" for all of them, "asks" for a role
 *  that must ask the owner (a helper's refusal is a decision about money or the shop's public face too), "no" for the owner when
 *  it could not, which approval-core never says. */
function decides(role: "owner" | "helper", kinds: readonly ApprovalKind[]): Can {
  return kinds.every((k) => mayDecide(role, k)) ? "yes" : role === "helper" ? "asks" : "no";
}

/** The table "What each role can do": the canvas's rows that are true of the app as built. The first four are approval-core's
 *  `mayDecide`, so they cannot drift from the rule. The rest are what the API gives each role (docs/people.md): a helper's
 *  session reads the requests that wait; it reads the shop's AI spend and budget (`sales`) and its tasks and attention items
 *  (`chats`) only once the owner turns that on for them (item 237i, the owner's answer of 4 Dec 2026); and every other route the
 *  owner reaches (what the team knows, the team, its routines, the connections, the consent, the export and the people) answers
 *  it 403 `owner_only`. The canvas's "Use Code" is left out: Code is on the person's own computer whatever their role. */
export function roleRows(): RoleRow[] {
  const approve = (id: string, label: Key, kinds: readonly ApprovalKind[]): RoleRow => ({ id, label, owner: decides("owner", kinds), helper: decides("helper", kinds) });
  return [
    approve("messages", "people.role.messages", ["message", "reply"]),
    approve("money", "people.role.money", ["money"]),
    approve("posts", "people.role.posts", ["public_post"]),
    approve("payments", "people.role.payments", ["payment_confirmation"]),
    { id: "see", label: "people.role.see", owner: "yes", helper: "yes" },
    { id: "sales", label: "people.role.sales", owner: "yes", helper: "allow" },
    { id: "chats", label: "people.role.chats", owner: "yes", helper: "allow" },
    { id: "knows", label: "people.role.knows", owner: "yes", helper: "no" },
    { id: "change", label: "people.role.change", owner: "yes", helper: "no" },
  ];
}

/** The words in a cell of the table. */
export const canText = (can: Can): string =>
  can === "yes" ? t("people.yes") : can === "asks" ? t("people.asks") : can === "allow" ? t("people.ifAllowed") : t("people.no");

// ---- the limit, and what one helper may see -------------------------------------------------------------------------------------

/** Whether an invite still waits: the API says so and its time has not passed. The page is not told when one ends, so an invite it has
 *  stored as pending whose time has passed is the expired one it has become, and is drawn so until the list is read again. */
export const invitePending = (i: ShopInvite, nowMs: number): boolean => i.state === "pending" && i.expiresAt * 1000 > nowMs;

/** Whether every place is taken: the shop's helpers and the invites that wait reach `MAX_HELPERS` (the owner, 4 Dec 2026). The API
 *  says it again by its own clock and record; this only lets the page say so before the owner fills in a form. An invite whose
 *  time has passed holds no place even while the page still has it stored as pending, because the page is not told when one ends. */
export const placesFull = (people: Pick<ShopPeople, "helpers" | "invites">, nowMs: number = Date.now()): boolean =>
  people.helpers.length + people.invites.filter((i) => invitePending(i, nowMs)).length >= MAX_HELPERS;

/** How long until the next invite that waits runs out, or null when none will. The page sets one timer for it and, when it fires,
 *  asks again, so every later expiry gets its own timer (CodeRabbit, 4 Dec 2026). Held under the largest delay a timer takes: past
 *  it the timer would fire at once, so the page wakes early, finds the expiry still ahead and sets the next timer. */
export const nextExpiryDelay = (invites: ShopInvite[], nowMs: number): number | null => {
  const ends = invites.filter((i) => invitePending(i, nowMs)).map((i) => i.expiresAt * 1000);
  return ends.length === 0 ? null : Math.min(Math.min(...ends) - nowMs + 50, 2 ** 31 - 1);
};

/** What the page says after the owner set one helper's switches: one sentence for each that changed, or that nothing did. */
export function accessNotice(name: string, before: HelperSees, after: HelperSees): string {
  const parts: string[] = [];
  if (before.sales !== after.sales) parts.push(t(after.sales ? "people.sees.salesOn" : "people.sees.salesOff", { name }));
  if (before.chats !== after.chats) parts.push(t(after.chats ? "people.sees.chatsOn" : "people.sees.chatsOff", { name }));
  return parts.length > 0 ? sentences(parts) : t("people.sees.same", { name });
}

// ---- what is typed ---------------------------------------------------------------------------------------------------------------

/** What the owner typed as the account to invite. A LINE ID never holds an `@` and an email always does, so one box serves both,
 *  as the canvas has it. Outer spaces are never part of either. */
export function identityOf(typed: string): PersonIdentity {
  const text = typed.trim();
  return text.includes("@") ? { kind: "email", address: text } : { kind: "line", id: text };
}

/** Which kind of account the box holds so far, to say what that kind needs. Null while nothing is typed. */
export function contactKind(typed: string): "line" | "email" | null {
  const text = typed.trim();
  return text === "" ? null : text.includes("@") ? "email" : "line";
}

/** Whether what was typed is the owner's own account, as the runtime knows it (`owner`, from `ShopPeople.owner.identity`): the
 *  comparison the rules make (`invite` in @manut/people-rules), a LINE ID exactly and an email without case, so the field says "You
 *  can't invite yourself" before anything is sent (item 359). False when the runtime does not know the owner's account, which is
 *  never a guess that it differs: the runtime's own refusal (`is_owner`) is what then stands. */
export function isSelfInvite(typed: string, owner: PersonIdentity | null | undefined): boolean {
  const who = identityOk(identityOf(typed));
  const mine = identityOk(owner);
  return who !== null && mine !== null && sameIdentity(who, mine);
}

/** Whether the form can be sent: a name the shop's record keeps and an account the rules accept that is not the owner's own. */
export const inviteReady = (name: string, contact: string, owner?: PersonIdentity | null): boolean =>
  helperNameOf(name) !== null && identityOk(identityOf(contact)) !== null && !isSelfInvite(contact, owner);

/** Whether the name is too long to keep, for the line that says so. An empty name just waits. */
export const nameTooLong = (name: string): boolean => [...name.normalize("NFC").trim()].length > MAX_HELPER_NAME;

const DAY_FIELD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The last second of a day on this computer's calendar ("2026-11-27", as a date field writes it), in seconds: the moment an owner
 *  who says "until Friday" is still away at. Null for anything that is not a day that exists. */
export function endOfDay(day: string): number | null {
  const m = DAY_FIELD.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(y, mo - 1, d, 23, 59, 59);
  // A day that does not exist ("2026-02-30") rolls into the next month: only a time that reads back as the same day is that day.
  return at.getFullYear() === y && at.getMonth() === mo - 1 && at.getDate() === d ? Math.floor(at.getTime() / 1000) : null;
}

/** Today on this computer's calendar, as a date field writes it: the earliest day the cover may end. */
export function todayField(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Whether cover can be set: a helper, and a day that exists and has not passed. The API says it again by its own clock. */
export const coverReady = (helper: string, day: string, nowMs: number): boolean => {
  const until = endOfDay(day);
  return helper !== "" && until !== null && until * 1000 > nowMs;
};

// ---- what is open on the page ---------------------------------------------------------------------------------------------------

/** The one form or question open in the list: the Invite a helper form (and its live owner approval card once reviewed), or the
 *  question about removing a helper. Nothing is changed until the owner answers it. */
type PeopleAsk =
  | { kind: "invite"; name: string; contact: string; approval?: InviteApproval | null }
  | { kind: "remove"; helper: string }
  | null;

export interface PeopleUi {
  ask: PeopleAsk;
  /** the cover's two fields, which stay as typed until it is set */
  cover: { helper: string; day: string };
  /** a change is on its way: nothing else can be asked or typed */
  busy: boolean;
  /** which part of the page the last change's words show in */
  at: "who" | "cover" | null;
  /** why the last change did not happen, in the page's words; never a word of what was typed */
  error: string | null;
  /** what the last change did */
  notice: string | null;
  /** the invite just made, whose link is open to copy and send until the owner is done with it */
  made: string | null;
  /** the invite whose link was just copied, for the moment its button says so */
  copied: string | null;
}

export const PEOPLE_START: PeopleUi = { ask: null, cover: { helper: "", day: "" }, busy: false, at: null, error: null, notice: null, made: null, copied: null };

export type PeopleAction =
  | { type: "openInvite" }
  | { type: "name"; text: string }
  | { type: "contact"; text: string }
  | { type: "inviteApproval"; approval: InviteApproval }
  | { type: "backInvite" }
  | { type: "askRemove"; helper: string }
  | { type: "cancel" }
  | { type: "coverHelper"; helper: string }
  | { type: "coverDay"; day: string }
  | { type: "begin"; at: "who" | "cover" }
  | { type: "done"; notice: string; made?: string | null; resetCover?: boolean }
  | { type: "failed"; message: string; close: boolean; clearApproval?: boolean }
  | { type: "dismiss" }
  | { type: "copied"; invite: string }
  | { type: "uncopy" }
  | { type: "reset" };

/** Moves the page between asking, waiting on the runtime and done. One question at a time, and none while a change is on its way,
 *  so the owner cannot ask twice. A change's words show where it was asked: the list or the cover. */
export function peopleReduce(s: PeopleUi, a: PeopleAction): PeopleUi {
  switch (a.type) {
    case "openInvite":
      return s.busy ? s : { ...s, ask: { kind: "invite", name: "", contact: "" }, at: "who", error: null, notice: null };
    case "name":
      return !s.busy && s.ask?.kind === "invite" && !s.ask.approval ? { ...s, ask: { ...s.ask, name: a.text } } : s;
    case "contact":
      return !s.busy && s.ask?.kind === "invite" && !s.ask.approval ? { ...s, ask: { ...s.ask, contact: a.text } } : s;
    case "inviteApproval":
      return s.ask?.kind === "invite" ? { ...s, busy: false, error: null, notice: null, ask: { ...s.ask, approval: a.approval } } : s;
    case "backInvite":
      return !s.busy && s.ask?.kind === "invite" ? { ...s, error: null, ask: { ...s.ask, approval: null } } : s;
    case "askRemove":
      return s.busy ? s : { ...s, ask: { kind: "remove", helper: a.helper }, at: "who", error: null, notice: null };
    case "cancel":
      return s.busy ? s : { ...s, ask: null, error: null };
    case "coverHelper":
      return s.busy ? s : { ...s, cover: { ...s.cover, helper: a.helper } };
    case "coverDay":
      return s.busy ? s : { ...s, cover: { ...s.cover, day: a.day } };
    case "begin":
      return { ...s, busy: true, at: a.at, error: null, notice: null };
    case "done":
      return { ...s, ask: null, busy: false, error: null, notice: a.notice, made: a.made === undefined ? s.made : a.made, cover: a.resetCover ? { helper: "", day: "" } : s.cover };
    // A refusal keeps the form or question open, so the owner can read why and try again (a name fixed), unless what it was about
    // is gone. A stale or declined invite approval clears its card so the owner returns to the form and can ask again.
    case "failed":
      return {
        ...s,
        busy: false,
        error: a.message,
        notice: null,
        ask: a.close ? null : a.clearApproval && s.ask?.kind === "invite" ? { ...s.ask, approval: null } : s.ask,
      };
    case "dismiss":
      return { ...s, made: null };
    case "copied":
      return { ...s, copied: a.invite };
    case "uncopy":
      return { ...s, copied: null };
    case "reset":
      return PEOPLE_START;
  }
}

// ---- what a refusal says ----------------------------------------------------------------------------------------------------------

/** What the page says to the runtime's refusals, by code, in the owner's language. Any other refusal is said in the runtime's own
 *  words. */
const REFUSALS = new Map<string, () => string>([
  ["owner_only", () => t("people.err.ownerOnly")],
  ["no_shop", () => t("people.err.noShop")],
  ["not_found", () => t("people.err.notFound")],
  ["invalid_name", () => t("people.err.name", { max: MAX_HELPER_NAME })],
  ["bad_identity", () => t("people.err.identity")],
  ["is_owner", () => t("people.err.self")],
  ["invalid_request", () => t("people.err.invite")],
  ["already_invited", () => t("people.err.alreadyInvited")],
  ["already_helper", () => t("people.err.alreadyHelper")],
  ["helper_limit", () => t("people.err.limit", { max: MAX_HELPERS })],
  ["unknown_invite", () => t("people.err.inviteGone")],
  ["not_pending", () => t("people.err.notPending")],
  ["not_a_helper", () => t("people.err.notHelper")],
  ["bad_date", () => t("people.err.date")],
  ["helper_only", () => t("people.err.helperOnly")],
  ["bad_hours", () => t("people.err.hours")],
  ["unknown_device", () => t("people.err.deviceGone")],
  ["approval_required", () => t("people.err.approvalRequired")],
  ["approval_mismatch", () => t("people.err.approvalRequired")],
  ["approval_consumed", () => t("people.err.approvalRequired")],
  ["approval_pending", () => t("people.err.approvalRequired")],
  ["approval_declined", () => t("people.err.approvalDeclined")],
  ["approval_expired", () => t("people.err.approvalExpired")],
  ["approval_not_found", () => t("people.err.approvalExpired")],
  ["approval_owner_mismatch", () => t("people.err.ownerOnly")],
  ["already_decided", () => t("people.err.approvalExpired")],
]);

export function refusalText(code: string, message: string): string {
  return REFUSALS.get(code)?.() ?? message;
}

/** The refusals that mean the list the owner is looking at is out of date: the page reads it again, so what they see is how things
 *  stand. A change whose outcome is unknown (the API did not answer, or answered in a way this build cannot read) is one too. */
export const MOVED_ON = new Set(["unknown_invite", "not_pending", "not_a_helper", "already_invited", "already_helper", "helper_limit", "unknown_device", "unavailable"]);

/** What a shop the person helps at says in place of the list: only its owner sees and changes it. */
export const helperShopWords = (shop: Pick<ShopRow, "name" | "owner">): string =>
  t("people.err.helperShop", { owner: shop.owner || t("shops.helper"), shop: shop.name || t("people.thisShop") });

// ---- changes ------------------------------------------------------------------------------------------------------------------------

/** The changes, which the page sends through its own client of the runtime. */
export interface PeopleCalls {
  inviteApproval?: (shop: string, name: string, identity: PersonIdentity) => Promise<{ approval: InviteApproval }>;
  inviteApprovalDecision?: (shop: string, approval: InviteApproval, approve: boolean) => Promise<Record<string, never>>;
  invite(shop: string, name: string, identity: PersonIdentity, approval?: string): Promise<{ invite: ShopInvite }>;
  cancelInvite(shop: string, invite: string): Promise<{ invite: string }>;
  remove(shop: string, helper: string): Promise<ShopRemoval>;
  setAway(shop: string, helper: string, until: number): Promise<{ away: ShopAway }>;
  clearAway(shop: string): Promise<{ away: null }>;
  allowHours(shop: string, helper: string, allowed: boolean): Promise<{ helper: string; mayHours: boolean }>;
  setAccess(shop: string, helper: string, access: HelperAccess, on: boolean): Promise<{ helper: string; sees: HelperSees }>;
}

export type PeopleDo =
  | { what: "openInviteApproval"; name: string; contact: string }
  | { what: "approveInvite"; name: string; contact: string; approval: InviteApproval }
  | { what: "invite"; name: string; contact: string; approval?: string }
  | { what: "cancel"; invite: string }
  | { what: "remove"; helper: string }
  | { what: "away"; helper: string; until: number }
  | { what: "back" }
  | { what: "allowHours"; helper: string; allowed: boolean }
  | { what: "access"; helper: string; access: HelperAccess; on: boolean };

export interface PeopleStep {
  data: ShopPeople;
  action: PeopleAction;
  /** the list the owner sees is out of date: read it again */
  reread: boolean;
}

/** Asks the runtime to make the change, on the shop the list was read for, and says what the list is now and how the page moves on.
 *  A row the runtime says is gone is dropped, since the owner is looking at a list that went out of date. */
export async function peopleDo(calls: PeopleCalls, data: ShopPeople, todo: PeopleDo, nowMs: number = Date.now()): Promise<PeopleStep> {
  // Tracks whether `approveInvite` already settled step 2 (`inviteApprovalDecision`) before step 3 (`invite`) threw, so the UI
  // always clears the settled approval card instead of getting stuck retrying a decision that would fail with `already_decided`.
  let approvalSettled = false;
  try {
    switch (todo.what) {
      case "openInviteApproval": {
        if (!calls.inviteApproval) {
          const { invite } = await calls.invite(data.shop, todo.name, identityOf(todo.contact));
          return { data: { ...data, invites: [invite, ...data.invites.filter((i) => i.id !== invite.id)] }, action: { type: "done", notice: t("people.inv.made", { name: nameOrHelper(invite.name) }), made: invite.id }, reread: false };
        }
        const { approval } = await calls.inviteApproval(data.shop, todo.name, identityOf(todo.contact));
        return { data, action: { type: "inviteApproval", approval }, reread: false };
      }
      case "approveInvite": {
        if (calls.inviteApprovalDecision) {
          await calls.inviteApprovalDecision(data.shop, todo.approval, true);
          approvalSettled = true;
        }
        const { invite } = await calls.invite(data.shop, todo.name, identityOf(todo.contact), todo.approval.id);
        return { data: { ...data, invites: [invite, ...data.invites.filter((i) => i.id !== invite.id)] }, action: { type: "done", notice: t("people.inv.made", { name: nameOrHelper(invite.name) }), made: invite.id }, reread: false };
      }
      case "invite": {
        const { invite } = await (todo.approval !== undefined
          ? calls.invite(data.shop, todo.name, identityOf(todo.contact), todo.approval)
          : calls.invite(data.shop, todo.name, identityOf(todo.contact)));
        return { data: { ...data, invites: [invite, ...data.invites.filter((i) => i.id !== invite.id)] }, action: { type: "done", notice: t("people.inv.made", { name: nameOrHelper(invite.name) }), made: invite.id }, reread: false };
      }
      case "cancel": {
        const name = nameOrHelper(data.invites.find((i) => i.id === todo.invite)?.name ?? "");
        const { invite } = await calls.cancelInvite(data.shop, todo.invite);
        return { data: { ...data, invites: data.invites.filter((i) => i.id !== invite) }, action: { type: "done", notice: t("people.inv.cancelled", { name }), made: null }, reread: false };
      }
      case "remove": {
        const helper = data.helpers.find((h) => h.id === todo.helper);
        const name = nameOrHelper(helper?.name ?? "");
        const did = await calls.remove(data.shop, todo.helper);
        // What the API says it did, applied to the list: their invites that waited go (as many as it counted), and so does their cover.
        const next: ShopPeople = {
          ...data,
          helpers: data.helpers.filter((h) => h.id !== todo.helper),
          invites: did.invitesRevoked > 0 && helper ? data.invites.filter((i) => !(i.state === "pending" && sameIdentity(i.identity, helper.identity))) : data.invites,
          away: did.coverEnded ? null : data.away,
        };
        return { data: next, action: { type: "done", notice: removedNotice(name, did) }, reread: false };
      }
      case "away": {
        const { away } = await calls.setAway(data.shop, todo.helper, todo.until);
        return { data: { ...data, away }, action: { type: "done", notice: t("people.away.setDone", { name: nameOrHelper(away.name), day: weekdayDay(away.until, nowMs) }), resetCover: true }, reread: false };
      }
      case "back": {
        await calls.clearAway(data.shop);
        return { data: { ...data, away: null }, action: { type: "done", notice: t("people.away.endDone") }, reread: false };
      }
      case "allowHours": {
        const name = nameOrHelper(data.helpers.find((h) => h.id === todo.helper)?.name ?? "");
        const { mayHours } = await calls.allowHours(data.shop, todo.helper, todo.allowed);
        // Turning it off takes away the hours the helper wrote under it, as the shop's record does.
        const helpers = data.helpers.map((h) => (h.id === todo.helper ? { ...h, mayHours, hours: mayHours ? h.hours : null } : h));
        return { data: { ...data, helpers }, action: { type: "done", notice: t(mayHours ? "people.hours.allowed" : "people.hours.disallowed", { name }) }, reread: false };
      }
      case "access": {
        const helper = data.helpers.find((h) => h.id === todo.helper);
        const before = helper?.sees ?? { sales: false, chats: false };
        // What the API answers it now holds is what the row shows, never what was asked for.
        const { sees } = await calls.setAccess(data.shop, todo.helper, todo.access, todo.on);
        const next: ShopPeople = { ...data, helpers: data.helpers.map((h) => (h.id === todo.helper ? { ...h, sees } : h)) };
        return { data: next, action: { type: "done", notice: accessNotice(nameOrHelper(helper?.name ?? ""), before, sees) }, reread: false };
      }
    }
  } catch (e) {
    // The runtime's refusals are said in plain words by code (or in its own words for a code this page does not know); anything
    // else that went wrong is the page's own "That did not work", never an internal message.
    const code = isBridgeError(e) ? e.code : "internal";
    const message = isBridgeError(e) ? refusalText(code, e.message) : t("people.err.failed");
    // What the question was about is gone: close it, so the owner is looking at the list as it now is. A change whose outcome the
    // page cannot tell is never said to be done: the list is read again to see (`MOVED_ON`).
    const gone = code === "not_a_helper" || code === "unknown_invite" || code === "not_pending";
    const clearApproval =
      approvalSettled ||
      code === "approval_required" ||
      code === "approval_mismatch" ||
      code === "approval_consumed" ||
      code === "approval_pending" ||
      code === "approval_declined" ||
      code === "approval_expired" ||
      code === "approval_not_found" ||
      code === "approval_owner_mismatch" ||
      code === "already_decided";
    return { data, action: { type: "failed", message, close: gone, ...(clearApproval ? { clearApproval: true } : {}) }, reread: MOVED_ON.has(code) };
  }
}
