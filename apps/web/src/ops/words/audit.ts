import type { AuditActor, AuditEntry, AuditMissed, People } from "../../api";
import { formatBaht, formatStamp } from "../../format";
import { monthName } from "./helpers";
import { peopleWords } from "./people";

/// The Audit page: one shop's audit log (docs/pilot-api.md, "Audit log"), newest first. Each entry reads as one
/// sentence, who and then what, with its outcome as a tag; under it, when, and the ids it is about for looking the
/// records up. A code this console does not know yet is shown as it is, never dropped.
export const auditWords = {
  nav: "Audit",
  title: "Audit",
  intro:
    "Who did what for this workspace, and when, newest first. The log keeps who and what only: never a customer's words, a reply's text or a key.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading the audit log",
  empty: "Nothing recorded for this workspace yet.",
  noShops: "No workspaces yet.",
  older: "Show older entries",
  loadingOlder: "Loading older entries",
  listLabel: (shop: string) => `${shop}'s audit log`,
  unavailable: "The API could not read the audit log. Try again.",
  /// The API counts every entry it could not write, so a gap is never read as nothing having happened.
  missed: (missed: AuditMissed, now: number = Date.now()) =>
    `${missed.count} ${missed.count === 1 ? "entry" : "entries"} could not be written, so this log is not complete. The last was at ${formatStamp(missed.lastAt, now)} (${missed.lastAction}).`,
} as const;

/// Who the log's ids are, as far as the people list knows them: a helper's id, a removed helper's id and an invite's id, each
/// by the name the owner gave. The log never holds a name itself (docs/pilot-api.md, "Audit log"); the console reads them
/// from the people list when it shows an entry, so what a removed helper approved still says who they were.
export type AuditNames = Readonly<Record<string, string>>;

const NO_NAMES: AuditNames = {};

/// The name for an id, or nothing. Only a name the list holds for that very id counts, never one every object inherits.
function nameOf(names: AuditNames, id: string | undefined): string | undefined {
  return id !== undefined && Object.hasOwn(names, id) ? names[id] : undefined;
}

/// The names in a shop's people list, by id: its helpers, the helpers who were removed and its invites. An id the API
/// has no name for (it answers an empty one) is left out, so the log says the id rather than nothing.
export function auditNamesOf(people: People): AuditNames {
  return Object.fromEntries(
    [...people.invites, ...people.removed, ...people.helpers].filter((one) => one.name !== "").map((one) => [one.id, one.name]),
  );
}

/// What the API writes as the owner's id when the shop's own signed-in session acted (`OWNER_SESSION` in apps/api/src/people.ts),
/// and what a decision's record calls the owner's link. Any other id on an owner is the account linked as the owner's.
const OWN_SESSION_ID = "owner-session";
const OWNER_LINK_ID = "owner-link";

/// Who did it, the way an operator knows them: an operator by their Access email, a helper by the name the owner gave them
/// when the people list knows it, an outpost by its id. The owner is named three ways, because the owner can act three ways
/// (docs/several-shops.md): through a signed link, which has no id, and so is the owner's name alone; from the shop's own
/// session, which the log names `owner-session`; and from the app of the account linked as theirs, which the log names by the
/// link's id. The words say which, so the raw `owner-session` is never what an operator reads.
export function auditActorText(actor: AuditActor, ownerName: string, names: AuditNames = NO_NAMES): string {
  switch (actor.kind) {
    case "operator":
      return actor.email ?? "An operator (no Access identity)";
    case "owner":
      if (!actor.id || actor.id === OWNER_LINK_ID) return ownerName;
      if (actor.id === OWN_SESSION_ID) return `${ownerName} (the workspace's own session)`;
      return `${ownerName} (linked account ${actor.id})`;
    case "helper":
      return nameOf(names, actor.id) ?? `Helper ${actor.id}`;
    case "worker":
      return `Worker attempt ${actor.attemptId.slice(0, 8)}`;
    case "outpost":
      return `Outpost ${actor.id.slice(0, 8)}`;
    case "system":
      return "Manut AI";
    default:
      return "Someone";
  }
}

const amountOf = (entry: AuditEntry) => (entry.amountSatang === undefined ? "" : ` of ${formatBaht(entry.amountSatang)}`);

/// A page of the webhook walk's counts as words (item 109b): how many addresses it reached, and of their secrets how many
/// it sealed again and how many still need the previous key. Nothing when the entry has no counts.
function walkedWords(counts: AuditEntry["counts"]): string {
  if (!counts) return "";
  const n = (key: string) => counts[key] ?? 0;
  const addresses = n("addresses");
  return `: ${addresses} ${addresses === 1 ? "address" : "addresses"} reached, ${n("resealed")} sealed again, ` +
    `${n("remaining")} still on the previous key, ${n("unreadable")} no key opens`;
}

/// What an action's words may name besides its entry: the owner, and the people the owner gave names.
type AuditContext = { ownerName: string; names: AuditNames };

/// What each action did, said after who did it.
const AUDIT_ACTIONS: Readonly<Record<string, (entry: AuditEntry, context: AuditContext) => string>> = {
  "shop.created": () => "created the workspace",
  // The owner renamed it from Settings (item 237u). The log keeps neither name.
  "shop.renamed": () => "renamed the workspace",
  "line.connected": (entry) =>
    entry.subject.previousConnectionId ? "connected a new LINE account in place of the old one" : "connected the workspace's LINE account",
  "reply.proposed": () => "proposed a reply",
  "payment.recorded": (entry) => `recorded an order payment${amountOf(entry)}`,
  "subscription_payment.recorded": (entry) => `recorded a subscription payment${amountOf(entry)}`,
  "model.cap_set": (entry) =>
    `set the monthly model cap${entry.amountSatang === undefined ? "" : ` to ${formatBaht(entry.amountSatang)}`}`,
  "model.cap_cleared": () => "cleared the model cap, so the default applies again",
  "deletion.requested": () => "asked to delete the workspace's data",
  "reply.decided": () => "decided a reply",
  "deletion.decided": () => "answered the request to delete the workspace's data",
  "consent.given": () => "allowed Manut AI to send for the workspace",
  "consent.withdrawn": () => "withdrew permission to send for the workspace",
  "dispatch.started": () => "started sending an approved action",
  "dispatch.settled": () => "finished sending an approved action",
  "attempt.started": () => "started a worker attempt",
  "attempt.ended": (entry) => (entry.actor.kind === "worker" ? "finished its attempt" : "ended a worker attempt"),
  // A browser write's ask names the sign-in it would use, which no other approval request does (docs/pilot-api.md, "Audit log").
  "approval.requested": (entry) =>
    entry.subject.signInId ? "asked for approval to submit a form on a site" : "asked for approval of an action",
  "approval.decided": () => "decided an approval request",
  "approval.superseded": () => "closed an approval request",
  "memory.remembered": () => "told the team something to remember",
  "memory.proposed": () => "added something the team learned",
  "memory.confirmed": () => "confirmed a fact as true",
  "memory.corrected": () => "corrected a fact",
  "memory.forgotten": () => "made the team forget a fact",
  "memory.picked": () => "picked which of two facts is right",
  "memory.doubted": () => "marked a fact to be checked, since where it came from changed",
  // The team's routines and setup (docs/pilot-api.md, "Routines" and "Shop templates"), by id only.
  "routine.created": () => "made a routine",
  "routine.paused": () => "paused a routine",
  "routine.resumed": () => "turned a routine back on",
  "routine.removed": () => "removed a routine",
  "routine.ran": (entry) =>
    entry.outcome === "skipped" ? "skipped a routine's run" : entry.outcome === "missed" ? "missed a routine's run"
      : "ran a routine",
  "team.paused": () => "paused everyone",
  "team.resumed": () => "resumed everyone",
  "team.renamed": () => "renamed a team member",
  "team.face_changed": () => "changed a team member's picture",
  "team.member_added": (entry) => `added ${entry.subject.memberId ?? "a member"} to the team`,
  "team.member_removed": (entry) => `removed ${entry.subject.memberId ?? "a member"} from the team`,
  "team.member_paused": (entry) => `paused ${entry.subject.memberId ?? "a member"}`,
  "team.member_resumed": (entry) => `resumed ${entry.subject.memberId ?? "a member"}`,
  "team.character_saved": (entry) => `saved character ${entry.subject.memberId ?? "a character"}`,
  "team.character_removed": (entry) => `removed character ${entry.subject.memberId ?? "a character"}`,
  "team.power_changed": (entry) => `changed a power for ${entry.subject.memberId ?? "a member"}`,
  "template.applied": () => "set the workspace up from a template",
  "question.answered": () => "recorded the owner's answer to a first-week question",
  // The owner's people (docs/people.md). The log holds ids only, so a name comes from the people list when it has one.
  "invite.created": (entry, { names }) => `invited ${nameOf(names, entry.subject.inviteId) ?? "a helper"}`,
  "invite.revoked": (entry, { names }) => {
    const name = nameOf(names, entry.subject.inviteId);
    return name ? `cancelled ${name}'s invite` : "cancelled an invite";
  },
  "helper.joined": () => "joined the workspace through an invite",
  "helper.session_opened": () => "signed in on another device",
  "helper.removed": (entry, { names }) => `removed ${nameOf(names, entry.subject.helperId) ?? "a helper"}`,
  // A helper who deleted their own account from the app (docs/pilot-api.md, "Deleting your own account"): the actor is the
  // helper, so the sentence names them first.
  "helper.left": () => "deleted their account and left the workspace",
  "away.set": (entry, { ownerName, names }) =>
    `set ${nameOf(names, entry.subject.helperId) ?? "a helper"} to cover messages while ${ownerName} is away`,
  "away.cleared": (entry, { names }) => {
    const name = nameOf(names, entry.subject.helperId);
    return name ? `ended ${name}'s cover` : "ended the cover";
  },
  "request.passed_on": (_entry, { ownerName }) => `passed a request on to ${ownerName}`,
  // The owner letting one helper see more than the requests, or taking it back (item 237i): one entry per switch.
  "helper.access_granted": (entry, { names }) =>
    `let ${nameOf(names, entry.subject.helperId) ?? "a helper"} see ${accessWords(entry.subject.access)}`,
  "helper.access_revoked": (entry, { names }) =>
    `stopped ${nameOf(names, entry.subject.helperId) ?? "a helper"} seeing ${accessWords(entry.subject.access)}`,
  // The owner's linked account and the shop sessions (docs/several-shops.md). The log holds the link's id only, never the
  // account itself, so the words say whose account by the shop's owner. A device signing in or out is the account's or the
  // helper's own doing, so it is said of them.
  // An operator links the owner's account on a code; an owner who made the shop themselves is linked as they make it.
  "owner.linked": (entry, { ownerName }) =>
    entry.actor.kind === "owner" ? "became the workspace's owner as they made it" : `linked ${ownerName}'s account to the workspace`,
  "owner.unlinked": (_entry, { ownerName }) => `unlinked ${ownerName}'s account from the workspace`,
  "owner.session_opened": () => "signed in to the workspace on a device",
  "owner.session_ended": () => "signed out of the workspace on a device",
  "helper.session_ended": () => "signed out on a device",
  // What the owner lets one helper do (item 237k): the usual-hours grant, the hours a helper writes under it (never in the
  // log, so the words do not say them), and the owner signing one of a helper's devices out from the Security page.
  "helper.hours_allowed": (entry, { names }) =>
    `let ${nameOf(names, entry.subject.helperId) ?? "a helper"} set their usual hours`,
  "helper.hours_disallowed": (entry, { names }) =>
    `stopped ${nameOf(names, entry.subject.helperId) ?? "a helper"} setting their usual hours`,
  "helper.hours_set": () => "set their usual hours",
  "helper.hours_cleared": () => "cleared their usual hours",
  "helper.device_signed_out": (entry, { names }) =>
    `signed ${nameOf(names, entry.subject.helperId) ?? "a helper"} out on one device`,
  // The owner's own devices on the Security page (item 237u).
  "owner.device_signed_out": () => "signed out of the workspace on one of their other devices",
  "owner.devices_signed_out": () => "signed out of the workspace on every other device",
  // Owner messages on LINE (docs/pilot-api.md, "Owner messages on LINE"): where Manut AI's cards and morning brief go. The log
  // never holds the code or who the owner is on LINE, so the words name only the shop's owner. The API writes the code and
  // the unlink as an operator's and the link as the owner's; the words read right for anyone.
  "owner_line.code_issued": (entry, { ownerName }) =>
    entry.actor.kind === "owner"
      ? "asked for a code to link their LINE to Manut AI's account"
      : `asked for a code to link ${ownerName}'s LINE to Manut AI's account`,
  "owner_line.linked": (entry, { ownerName }) =>
    entry.actor.kind === "owner"
      ? "linked their LINE to Manut AI's account, so cards and the morning brief go there"
      : `linked ${ownerName}'s LINE to Manut AI's account`,
  "owner_line.unlinked": (entry, { ownerName }) =>
    entry.actor.kind === "owner"
      ? "unlinked their LINE from Manut AI's account"
      : `unlinked ${ownerName}'s LINE from Manut AI's account, so no more cards or briefs go there`,
  // A shop its owner made in the app, signed in, with no operator (docs/several-shops.md, "A shop its owner makes"). The
  // log names the owner's account by its id, which the actor says.
  "shop.made_by_owner": () => "made the workspace themselves in the app, with no operator",
  // The pilot gate's cohort (docs/pilot-api.md, "The pilot gate"): a shop its owner made counts once an operator adds it.
  "cohort.added": () => "counted the workspace in the pilot gate's cohort",
  "cohort.removed": () => "left the workspace out of the pilot gate's cohort again",
  // Browser control (docs/browser-control.md): the vault's site sign-ins and the outposts that type them. The log holds
  // ids only, never a username or a password.
  "signin.created": () => "added a site sign-in to the vault",
  "signin.password_replaced": () => "replaced a site sign-in's password",
  "signin.removed": () => "removed a site sign-in from the vault",
  // The owner can register only the Mac their desktop app runs on (`POST /v1/outposts/register`); an operator registers any kind.
  "outpost.registered": (entry) =>
    entry.actor.kind === "owner" ? "registered their Mac as an outpost" : "registered an outpost",
  "signin.requested": () => "asked to sign in to a site",
  "signin.broken": () => "reported that a site refused a saved password",
  "signin.redeemed": () => "asked for a sign-in to type into a site",
  // The owner's own Connections, or an operator on the owner's word: the log keeps the sign-in's id, and who may use it is
  // on the sign-in's record.
  "signin.members_changed": () => "changed who may use a site sign-in",
  // The owner's own Connections: the log keeps the sign-in's id, never the account or an address. A change that could send
  // the password somewhere new needs it typed again, so the words say it was.
  // The owner's own Connections: the log keeps the sign-in's id, never the name typed.
  "signin.renamed": () => "renamed a site sign-in",
  "signin.changed": () => "changed a site sign-in's account or addresses, and typed its password again",
  "signin.narrowed": () => "took addresses away from a site sign-in, keeping its password",
  "outpost.removed": () => "removed an outpost",
  "outpost.credential_rotated": () => "gave an outpost a new credential",
  // The owner's own Connections: the log keeps the outpost's id, never the name the owner typed.
  "outpost.renamed": () => "renamed an outpost",
  // The whole vault sealed again under a new key after a rotation (no ids: the counts were in the operator's answer).
  "vault.resealed": () => "sealed the workspace's vault again under a new key",
  // One page of the walk over every webhook address after a rotation (item 109b), in the platform's own log: its counts
  // only, never an address, a Mac or a secret.
  "hooks.resealed": (entry) => `sealed webhook secrets again under a new key${walkedWords(entry.counts)}`,
  // The step channel: a worker's browser steps, by id only, never a page or what it read. A write's steps name the request they
  // carry and a sign-in's name the grant, so the ids say which kind of step it was. An outpost that was refused a step was not
  // handed it, and the words say so rather than that it picked it up.
  "browser_step.queued": (entry) => stepWords(entry, {
    write: "asked an outpost to submit the approved form",
    signIn: "asked an outpost to sign in to a site",
    other: "asked an outpost to run a browser step",
  }),
  "browser_step.fetched": (entry) => stepWords(entry, entry.outcome === "refused" ? {
    write: "was not handed the approved form to submit",
    signIn: "was not handed a sign-in step",
    other: "was not handed a browser step",
  } : {
    write: "picked up the approved form to submit",
    signIn: "picked up a sign-in step",
    other: "picked up a browser step",
  }),
  "browser_step.reported": (entry) => stepWords(entry, {
    write: "reported how submitting the form went",
    signIn: "reported how signing in went",
    other: "reported how a browser step went",
  }),
  // Google Sheets for Ton's books (docs/connectors.md, 4b). The log holds ids only, never a token, a sheet or a row.
  "google.connected": (entry) =>
    entry.outcome === "declined" ? "chose not to connect a Google account on Google's page"
      : entry.subject.previousConnectionId ? "connected a Google account in place of the old one"
        : "connected a Google account for the books sheet",
  "google.disconnected": () => "disconnected the workspace's Google account",
  "google.broken": () => "found that Google no longer accepts the workspace's Google connection",
  "google.sheet_created": (_entry, { ownerName }) => `made the books sheet in ${ownerName}'s Google Drive`,
  "google.appended": (entry, { ownerName }) =>
    entry.outcome === "failed" ? `could not append a month of the books to ${ownerName}'s Google Sheet`
      : entry.outcome === "unknown"
        ? `sent a month of the books to ${ownerName}'s Google Sheet without learning whether it landed`
        : `appended a month of the books to ${ownerName}'s Google Sheet`,
  // The system noting the month's charged model spend reaching 80% of the cap, then all of it (docs/model-gateway.md).
  "model.cap_near": (entry) => `noted that the workspace's model spend${monthOfEntry(entry)} reached 80% of its monthly cap${amountOf(entry)}`,
  "model.cap_reached": (entry) => `noted that the workspace's model spend${monthOfEntry(entry)} reached its monthly cap${amountOf(entry)}`,
  // Artifact links (docs/pilot-api.md, "Artifact links"): a page published as a link anyone with it can open, and one taken
  // down. The log names the link by its id only, never its title, its text or the link itself.
  "artifact.published": () => "published a page as a public link",
  "artifact.removed": () => "removed a public link",
  "made.kept": () => "kept a page or a sheet a member made",
  "made.renamed": () => "renamed something a member made",
  "made.removed": () => "deleted something a member made",
  // Buddy's chat with the owner (docs/connected-chat.md). The log names the thread and the message by their ids only, never
  // a word of the chat.
  "chat.message_sent": () => "talked with Manut in a chat thread",
  "chat.thread_deleted": () => "deleted a chat thread with Manut",
  "chat.thread_renamed": () => "renamed a chat thread with Manut",
  // Chat links (docs/pilot-api.md, "Chat links"): a read-only copy of a chat made as a link for seven days, and one stopped. The
  // log names the link and its chat by their ids only, never a word of the copy or the link itself.
  "chat.link_created": () => "shared a chat as a read-only link",
  "chat.link_stopped": () => "stopped sharing a chat link",
  "chat.thread_pinned": () => "pinned a chat with Manut",
  "chat.thread_unpinned": () => "unpinned a chat with Manut",
  "chat.model_changed": () => "chose the model Manut answers with",
  // Manut's daily summary switch (item 333c): which way it went, never the hour or the language.
  "summary.turned_on": () => "turned on Manut's daily summary",
  "summary.turned_off": () => "turned off Manut's daily summary",
  // Stripe payment links (docs/pilot-api.md, "Stripe payment links"): a link made, which sends nothing, and a payment Stripe
  // reported that could not count. A payment Stripe confirmed is `subscription_payment.recorded`, by Manut AI.
  "subscription_checkout.created": (entry) => `made a Stripe payment link for the subscription${amountOf(entry)}`,
  "subscription_payment.refused": (entry) => `refused a payment${amountOf(entry)} that Stripe reported`,
  // The owner's standing allowance for night order-status replies (item 237j): turned on and off by the owner, and each
  // reply it sent without asking. The reply's text is on its action, which the entry names, never in the log.
  "allowance.granted": () => "let a routine's night replies about order status go out without asking",
  "allowance.revoked": () => "turned off a routine's night replies without asking",
  "reply.allowed": () => "approved a night reply about an order's status under the owner's allowance",
  // The owner's Not now on a routine's offered allowance (item 237p): nothing was granted or turned off.
  "allowance.declined": () => "said not now to letting a routine's night replies go out without asking",
};

/// " in November 2026" for an entry about a month of the model meter, or nothing for one that names none.
function monthOfEntry(entry: AuditEntry): string {
  return entry.subject.month ? ` in ${monthName(entry.subject.month)}` : "";
}

/// What one of a helper's two switches lets them see, as the People board says it (`HELPER_ACCESS` in @manut/people-rules).
function accessWords(access: string | undefined): string {
  return access === "sales" ? "sales and the AI budget" : access === "chats" ? "customer chats and orders" : "more of the workspace";
}

/// The words for the kind of step an entry is about, read off the ids it names: a write's carry the request, a sign-in's the
/// grant, and a step the vault did not find (a report for an unknown step) names the outpost alone, so it is said in general.
function stepWords(entry: AuditEntry, words: { write: string; signIn: string; other: string }): string {
  return entry.subject.requestId ? words.write : entry.subject.grantId ? words.signIn : words.other;
}

/// The audit actions that change who can use Manut AI for a shop, whoever makes them: an operator in the console, or the owner
/// from their own session (docs/pilot-api.md, "Helpers" and "The owner's own routes"). A helper joining is the helper's own
/// doing, and a helper's sign-in is no change to the list, so neither is one.
const PEOPLE_CHANGE_ACTIONS: ReadonlySet<string> = new Set([
  "invite.created",
  "invite.revoked",
  "helper.removed",
  "helper.left",
  "away.set",
  "away.cleared",
  "helper.access_granted",
  "helper.access_revoked",
  "owner.linked",
  "owner.unlinked",
  // What the owner lets a helper do, and a device of theirs the owner signed out (item 237k).
  "helper.hours_allowed",
  "helper.hours_disallowed",
  "helper.device_signed_out",
]);

/// The changes to a shop's people in a page of its audit log, in the page's order (newest first), at most `limit` of them, and
/// whether there were more than that.
export function peopleChangesOf(entries: readonly AuditEntry[], limit: number): { shown: AuditEntry[]; more: boolean } {
  const changes = entries.filter((entry) => PEOPLE_CHANGE_ACTIONS.has(entry.action));
  return { shown: changes.slice(0, limit), more: changes.length > limit };
}

/// Who made a change to the list, as a tag: the owner (however they acted: their linked account, the shop's own session or a
/// link) or an operator. Anyone else is named by the sentence alone, so there is no tag.
export function peopleChangedBy(actor: AuditActor, ownerName: string): { label: string; className: string } | null {
  switch (actor.kind) {
    case "owner":
      return { label: peopleWords.changedByOwner(ownerName), className: "tag" };
    case "operator":
      return { label: peopleWords.changedByOperator, className: "tag" };
    default:
      return null;
  }
}

/// The actions the Audit page has words for. A test holds this list against the API's own (`AUDIT_ACTIONS` in
/// apps/api/src/audit-log.ts), so an action the API gains cannot reach the page as "did something.new".
export function auditActionsWithWords(): string[] {
  return Object.keys(AUDIT_ACTIONS);
}

/// The entry as one sentence: "ops@manut.test recorded an order payment of ฿1,290." Given the people list's names, a helper
/// is named as the owner named them.
export function auditSentence(entry: AuditEntry, ownerName: string, names: AuditNames = NO_NAMES): string {
  const said = Object.hasOwn(AUDIT_ACTIONS, entry.action)
    ? AUDIT_ACTIONS[entry.action]!(entry, { ownerName, names })
    : `did ${entry.action}`;
  return `${auditActorText(entry.actor, ownerName, names)} ${said}.`;
}

/// The outcome as a tag, or nothing for an action simply done as asked.
export function auditOutcomeTag(outcome: string, ownerName: string): { label: string; className: string } | null {
  switch (outcome) {
    case "ok":
      return null;
    case "approved":
      return { label: "Approved", className: "tag ok" };
    case "declined":
      return { label: "Declined", className: "tag" };
    case "refused":
      return { label: "Refused", className: "tag warn" };
    case "awaiting_owner":
      return { label: `Waiting for ${ownerName}`, className: "tag warn" };
    case "confirmed":
      return { label: "Sent", className: "tag ok" };
    case "failed":
      return { label: "Failed", className: "tag err" };
    case "unknown":
      return { label: "Not sure it was sent", className: "tag warn" };
    case "done":
      return { label: "Done", className: "tag ok" };
    case "cancelled":
      return { label: "Cancelled", className: "tag" };
    case "superseded":
      return { label: "No longer open", className: "tag" };
    case "skipped":
      return { label: "Skipped", className: "tag" };
    case "missed":
      return { label: "Missed", className: "tag warn" };
    default:
      return { label: outcome, className: "tag" };
  }
}

/// Why, for an attempt that ended or a decision that was refused.
const AUDIT_REASONS: Readonly<Record<string, string>> = {
  // Google Sheets for Ton's books (docs/connectors.md, 4b): why the owner's Google connection, an ask or an append went
  // as it did.
  access_denied: "The owner said no on Google's page.",
  not_revoked: "Google could not be reached to end the access; the owner can remove it in their Google account.",
  invalid_grant: "Google no longer accepts the access the owner gave.",
  google_broken: "Google no longer accepts the workspace's Google connection.",
  google_unavailable: "Google did not answer.",
  google_not_configured: "Google is not set up for Manut AI yet.",
  no_answer: "Google's answer was lost, so nobody can say whether the rows landed.",
  google_400: "Google refused the request, so nothing was written.",
  google_401: "Google refused the access token, so nothing was written.",
  google_403: "Google refused access to the sheet, so nothing was written.",
  google_404: "Google could not find the sheet, so nothing was written.",
  google_429: "Google asked for fewer requests, so nothing was written.",
  google_500: "Google failed while answering, so nobody can say whether the rows landed.",
  google_502: "Google failed while answering, so nobody can say whether the rows landed.",
  google_503: "Google was not available, so nobody can say whether the rows landed.",
  google_504: "Google took too long to answer, so nobody can say whether the rows landed.",
  month_not_over: "That month has not ended yet.",
  month_incomplete: "The payments Ton can read do not reach back to the start of that month.",
  nothing_to_append: "No payments were recorded that month.",
  sheet_in_progress: "The books sheet was still being made.",
  sheet_not_made: "Google did not make the books sheet.",
  sheet_tab_missing: "The books sheet no longer has its Books tab.",
  month_already_sent: "That month was sent to the sheet after this request was made, so nothing was written. Asked again, it says so first.",
  sheet_changed: "The books sheet changed after this request was made, so nothing was written.",
  // Why a payment Stripe reported was not counted (stripe-payments.ts): nothing was recorded for any of them.
  unknown_checkout: "It was for a payment link this workspace never made.",
  wrong_currency: "It was not in baht.",
  wrong_amount: "It was not the amount the payment link asked for.",
  budget: "The workspace's model budget ran out.",
  silent: "The worker stopped reporting.",
  deadline: "The attempt ran out of time.",
  attempt_ended: "Its attempt had already ended.",
  turn_ended: "Its turn had already ended.",
  withdrawn: "It had been taken back.",
  already_decided: "It was already decided.",
  not_permitted: "That role may not decide it.",
  expired: "It had expired.",
  changed: "It had changed since it was shown.",
  not_offered: "That choice was not offered.",
  not_found: "There was no such request.",
  // Why a routine's run did not start, or had nothing to do. `consent_required` is below, with the job flow's switches.
  routine_paused: "The routine was paused.",
  team_paused: "Everyone was paused.",
  member_off: "Its team member was not on.",
  member_paused: "Its team member was paused.",
  // A request that ended, or a routine turned off, because the owner removed its team member (items 365 and 373).
  member_removed: "Its team member was removed.",
  // A shop its owner made does no work, and spends nothing on the model, until an operator counts it in (Count it).
  not_counted_in: "The workspace's owner made it, and it is not counted in yet.",
  routines_off: "Routines were switched off.",
  cloud_off: "Cloud work was switched off.",
  nothing_to_answer: "No customer message was waiting.",
  job_error: "The job stopped part way.",
  // Why a sign-in step was refused: the vault's own answers, and the switches the job flow reads first.
  sign_in_not_found: "That sign-in was not found, or it had been removed.",
  member_not_allowed: "That member is not named on the sign-in.",
  sign_in_broken: "The site had refused the saved password, so a new one was needed.",
  outpost_not_found: "There was no such outpost.",
  outpost_asleep: "The outpost was asleep.",
  grant_not_found: "The workspace had no such grant.",
  wrong_outpost: "It was for another outpost.",
  grant_used: "The grant had already been used.",
  grant_expired: "The grant had run out of its 60 seconds.",
  feature_disabled: "That kind of work was switched off.",
  consent_required: "The owner had not allowed it, or had withdrawn permission.",
  vault_unavailable: "The vault did not answer.",
  vault_not_configured: "The vault has no key set.",
  unseal_failed: "The vault could not open the saved password.",
  task_unavailable: "The task could not be read.",
  // Why a browser step was refused, and how an outpost may say one failed (docs/browser-control.md, the step channel).
  step_kind_not_allowed: "That kind of step cannot be asked for this way. A form is submitted only as an approved write.",
  invalid_url: "The page's address was not a plain https address.",
  origin_not_allowed: "The page was not on a site that member may use.",
  invalid_selector: "The part of the page to read was not written as one.",
  too_many_steps: "The outpost already had 20 steps waiting.",
  grant_queued: "The grant was already in another step.",
  step_not_found: "There was no such step.",
  step_not_fetched: "The outpost had not been handed that step.",
  step_reported: "The step had already been reported.",
  step_expired: "The step had run out of its two minutes.",
  invalid_report: "The report did not fit the step.",
  outpost_removed: "The outpost had been removed.",
  text_withheld: "What it read held a saved password, so it was kept nowhere.",
  page_unavailable: "The page did not load.",
  selector_not_found: "Nothing on the page matched what it was to read.",
  sign_in_refused: "The site refused the saved password.",
  sign_in_interrupted: "The site asked for more than the saved sign-in, such as a check that you are a person or a code, so the outpost stopped there.",
  grant_refused: "There was no sign-in to type.",
  submit_refused: "The site would not take the form as it was typed.",
  submit_refused_after_press: "The site kept the form with an error after it was pressed.",
  not_run: "The outpost did not run the step, so nothing was submitted.",
  navigation_refused: "The page or one of its frames tried to go to a site the step may not use before anything was pressed, so the outpost stopped and nothing was submitted.",
  timed_out: "The step took too long.",
  browser_error: "The browser stopped part way.",
  // Why a browser write was not asked for, not queued or not handed out: the ask's own checks, the step's, and the begin gate's
  // (docs/pilot-api.md, "Submitting through a browser"). Words the Drafts page has for its own jobs (`not_my_job`,
  // `not_connected`) stay its own; these are for the audit log.
  not_my_job: "That job belongs to another member of the team.",
  not_connected: "The workspace had nothing connected for that job, or the sign-in was not in the vault.",
  never: "The owner set that power to Never for this team member.",
  powers_unavailable: "The team member's powers could not be read safely, so nothing ran.",
  connector_not_allowed: "That channel or connection is outside what this team member may use.",
  job_not_allowed: "That team member is not set up to run that kind of job.",
  member_cannot_work: "That team member can talk in chat and does not run jobs yet.",
  kind_mismatch: "The write and the member's rules disagreed about what kind of approval it needs, so nobody was asked.",
  unknown_member: "The team member is not one the rules know.",
  unknown_capability: "The job is not one the rules know.",
  unknown_kind: "The kind of approval is not one the rules know.",
  unknown_action: "The kind of write is not one the API allows.",
  invalid_write: "The write was not written so that an outpost could run it exactly and its owner could read it word for word.",
  draft_only: "The job is in practice mode, so the form was kept as a draft and nobody was asked to approve it.",
  invalid_request: "The request was not written the way the API reads it.",
  request_not_found: "There was no such approved write.",
  not_approved: "The write had not been approved.",
  request_changed: "The request had changed since it was approved.",
  already_begun: "The write had already been started.",
  action_expired: "The approved write had run out of time.",
  request_queued: "Another step already carried that write.",
  already_settled: "The write had already been settled.",
  dispatch_in_flight: "The write was already on its way.",
  action_unknown: "The write had been on its way for over five minutes, so whether it went through is not known.",
  payload_changed: "What was approved no longer matched what would be submitted, so nothing was submitted.",
  grant_changed: "The member's grant had changed since the write was approved.",
  task_settled: "The task had already finished.",
};

/// What a failed write step's report means for the form, in place of the general words. The API settles a write from the code
/// (`NOTHING_SUBMITTED` in apps/api/src/browser-writes.ts). Older outposts could report `submit_refused` after pressing,
/// so a write's entry treats it as unknown; its general words stay unchanged for other contexts. `not_run` and `navigation_refused` also keep their general words.
/// Since the outpost tells the page's frames from the page, `origin_not_allowed` on a write means the page or a frame went elsewhere once it was
/// pressed (before it, the outpost says `navigation_refused`).
const WRITE_REPORT_REASONS: Readonly<Record<string, string>> = {
  page_unavailable: "The page did not load, so nothing was submitted.",
  selector_not_found: "A field or the form was not on the page, so nothing was submitted.",
  sign_in_refused: "The site refused the saved password, so nothing was submitted.",
  grant_refused: "There was no sign-in to type, so nothing was submitted.",
  origin_not_allowed: "The page or one of its frames went off the page's site. It is not known whether the site took the form.",
  timed_out: "The step took too long. It is not known whether the site took the form.",
  browser_error: "The browser stopped part way. It is not known whether the site took the form.",
  submit_refused: "The site refused the form, or an older outpost reported it after pressing. It is not known whether the site took the form.",
  submit_refused_after_press: "The site kept the form with an error after it was pressed. It is not known whether the site took the form.",
};

/// The refusals of a write step's report that come after the write was settled from it: the switches, the owner's consent, and
/// the attempt and task the outcome must land in. What was done on the site stands, whatever could not be recorded in the attempt.
/// A report the vault refused (an expired or repeated one) settled nothing, so it has no such note.
const WRITE_STANDS: ReadonlySet<string> = new Set(["feature_disabled", "consent_required", "attempt_ended", "task_unavailable"]);

/// Why, in words. Given the entry, a write step's report says what its reason means for the form; every other entry, and the
/// Drafts page, read the reason alone.
export function auditReasonText(reason: string, entry?: AuditEntry): string {
  const general = Object.hasOwn(AUDIT_REASONS, reason) ? AUDIT_REASONS[reason]! : `Reason: ${reason}.`;
  if (entry?.action !== "browser_step.reported" || !entry.subject.requestId) return general;
  if (entry.outcome === "failed" && Object.hasOwn(WRITE_REPORT_REASONS, reason)) return WRITE_REPORT_REASONS[reason]!;
  if (entry.outcome === "refused" && WRITE_STANDS.has(reason)) return `${general} The form itself stands as the outpost reported it.`;
  return general;
}

/// The ids an entry is about, in one order whatever order they came in. A worker's request shares its action's id,
/// so the id is listed once, as the action.
const SUBJECT_LABELS: readonly (readonly [string, string])[] = [
  ["taskId", "task"],
  ["attemptId", "attempt"],
  ["requestId", "request"],
  ["actionId", "action"],
  ["messageId", "message"],
  ["paymentId", "payment"],
  // A LINE account or the owner's Google account: the action says which.
  ["connectionId", "connection"],
  ["previousConnectionId", "replacing"],
  ["confirmationId", "confirmation"],
  ["factId", "fact"],
  ["routineId", "routine"],
  ["templateId", "template"],
  ["questionId", "question"],
  ["inviteId", "invite"],
  ["helperId", "helper"],
  ["ownerAccountId", "owner account"],
  ["signInId", "sign-in"],
  ["outpostId", "outpost"],
  ["stepId", "browser step"],
  ["grantId", "grant"],
  // A Bangkok month of the model meter, `YYYY-MM`, as a crossing of the cap names it.
  ["month", "model month"],
  // An artifact link, by its id (`art-…`), which is not the link itself.
  ["artifactId", "artifact"],
  // Something a member made and the app keeps, by its id (`made-…`).
  ["madeId", "made item"],
  // A chat thread with Buddy, by its id (`cht-…`).
  ["threadId", "chat thread"],
  // A chat link, by its id (`chl-…`), which is not the link itself.
  ["chatLinkId", "chat link"],
  // A Stripe payment link, by Stripe's id for it (`cs_…`), which is not the link itself.
  ["checkoutId", "Stripe checkout"],
  // A member of the AI team, by its roster id (`nam`, `pim`, `ton`).
  ["memberId", "team member"],
  // Which of a helper's two switches the owner turned on or off (`sales`, `chats`).
  ["access", "helper may see"],
  // The owner's standing allowance for night order-status replies, by its id (`alw-…`).
  ["allowanceId", "allowance"],
  // The model the owner chose for Manut's chat, by its name in the price table.
  ["model", "chat model"],
];

export function auditSubjectText(subject: Record<string, string>): string {
  const known = new Set(SUBJECT_LABELS.map(([key]) => key));
  const parts = SUBJECT_LABELS.flatMap(([key, label]) => {
    const id = subject[key];
    if (!id || (key === "requestId" && subject.actionId === id)) return [];
    return [`${label} ${id}`];
  });
  for (const [key, id] of Object.entries(subject)) if (!known.has(key) && id) parts.push(`${key} ${id}`);
  return parts.join(" · ");
}
