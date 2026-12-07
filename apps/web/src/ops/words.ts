import type { ApprovalKind } from "@manut/approval-core";
import { formatMoney } from "@manut/format";
import { MAX_FACTS, MAX_TEXT } from "@manut/shop-memory";
import {
  ApiError,
  MAX_ROUTINES,
  MODEL_CAP_MAX_SATANG,
  ROUTINE_WORK,
  SIGN_IN_MEMBERS,
  type ApprovalState,
  type AuditActor,
  type AuditEntry,
  type AuditMissed,
  type DeletedShop,
  type DeletionRequest,
  type FactSource,
  type FeatureFlag,
  type GateLeftOut,
  type GateStatus,
  type HelperRemoval,
  type Identity,
  type ModelCap,
  type ModelCounts,
  type ModelCrossing,
  type ModelUsage,
  type OutpostRemoval,
  type OwnerCard,
  type People,
  type PilotGate,
  type Routine,
  type RoutineAction,
  type RoutineRun,
  type Shop,
  type Team,
  type WorkerDraft,
  type WorkerJobEnding,
} from "../api";
import { canRetryOwnerCard } from "../api/ownerLine";
import { dayOffset, formatBaht, formatClock, formatDate, formatStamp, formatWeekdayDate } from "../format";

/// The console's status words. Operators read them; the owner never does.
export function stateTag(state: ApprovalState, ownerName: string): { label: string; className: string } {
  switch (state) {
    case "proposed":
      return { label: `Waiting for ${ownerName}`, className: "tag warn" };
    case "approved":
      return { label: "Approved", className: "tag run" };
    case "dispatching":
      return { label: "Sending", className: "tag run" };
    case "confirmed":
      return { label: "Sent", className: "tag ok" };
    case "rejected":
      return { label: "Declined", className: "tag" };
    case "expired":
      return { label: "Expired", className: "tag" };
    case "failed":
      return { label: "Failed", className: "tag err" };
    case "unknown":
      return { label: "Not sure it was sent", className: "tag warn" };
  }
}

/// What the operator should do next, for the states that need anything.
export function stateAdvice(state: ApprovalState, ownerName: string): string | null {
  switch (state) {
    case "proposed":
      return `Send the approval link to ${ownerName} on LINE.`;
    case "failed":
      return "LINE did not take it, so nothing was sent. Propose it again for a new link.";
    case "unknown":
      return "Check the chat in LINE before sending anything again.";
    case "expired":
      return "Nobody answered in 24 hours. Propose it again if the customer still needs an answer.";
    default:
      return null;
  }
}

/// Whether the API refused the operator key or the Access sign-in: a 401, the admin gate's own 403 (`forbidden`), a 403 that is
/// not the API's JSON (Cloudflare Access answering before the Worker, read as `http_403`), or no key at all. Any other 403 is the
/// API refusing the request itself, a switch that is off (`feature_disabled`) or consent not given, which another key would not
/// change, so it is not offered as one (1 Dec 2026).
export function isAuthError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 401 || (error.status === 403 && (error.code === "forbidden" || error.code === "http_403")) ||
      error.code === "operator_key_missing")
  );
}

export function errorText(error: unknown): string {
  if (isAuthError(error)) {
    return "The API refused the operator key. Check the key, and that this browser is signed in to Cloudflare Access.";
  }
  if (error instanceof ApiError) {
    if (error.status === 0) return "Could not reach the API. Check the connection and try again.";
    if (error.code === "feature_disabled") {
      const row = switchesWords.rows.find((one) => one.flag === error.feature);
      return `${row ? row.name : "That"} is switched off on this API, so nothing was done. The Switches page turns it on, ` +
        "once the owner has said so.";
    }
    if (error.status === 404) return `Not found (${error.code}). It may have been removed.`;
    if (error.status === 400) return `The API did not accept this (${error.code}).`;
    return `The API answered with an error (${error.code}).`;
  }
  return "Something unexpected went wrong. Try again.";
}

/// The shop data tab: exporting or deleting everything stored for a shop, at the shop's request. The wording
/// follows the canvas's Settings and Privacy boards: say what goes, what is not touched, and that it can't
/// be undone. Sentences that hold a name are functions.
export const shopDataWords = {
  tab: "Workspace data",
  title: "Export or delete",
  when: "Only when the workspace asks",
  intro: (shop: string) =>
    `The export is one file with everything stored for ${shop}, except the LINE keys. Deleting asks for the workspace's name first.`,
  exportButton: "Export workspace data",
  exporting: "Exporting",
  exported: (file: string, owner: string) =>
    `Exported as ${file}. It holds customer messages, so give it only to ${owner}.`,
  deleteButton: "Delete this workspace",
  deleteTitle: (shop: string) => `Delete ${shop}?`,
  undone: "It can't be undone. If the workspace wants a copy, export it first.",
  confirmLabel: "Type the workspace's name to confirm:",
  confirmHelp: "It must match exactly, capitals and spaces included.",
  deleteForGood: "Delete for good",
  deleting: "Deleting",
  keep: "Keep the workspace",
  finish: "Finish deleting",
  runAgain: "Run it again",
  // A live shop's deletion waits for its owner's yes, given through a link the operator sends on LINE.
  askOwner: (owner: string) => `Ask ${owner} to confirm`,
  asking: "Asking",
  ownerStep: (shop: string, owner: string) =>
    `${shop} is live, so ${owner} confirms the deletion. You get a link to send ${owner} on LINE, and nothing is deleted until ${owner} says yes.`,
  linkTitle: (owner: string) => `Deletion link for ${owner}`,
  linkLabel: "Deletion link",
  waitingTag: (owner: string) => `Deletion waiting for ${owner}`,
  unfinishedTag: "Deletion not finished",
  /// The mark beside a shop's name in the side menu while its deletion has not finished. The menu is narrow, so it is
  /// one word; the shop's header says the rest.
  listTag: "Deleting",
} as const;

/// How to send the owner the deletion link, and until when it works.
export function deletionLinkHelp(owner: string, expiresAt: string, now: number = Date.now()): string {
  return `Send it to ${owner} on LINE. Nothing is deleted until ${owner} says yes. It works until ${formatStamp(expiresAt, now)}.`;
}

/// What became of a deletion put to the shop's owner, for every state but the waiting one, which shows its link,
/// and the deleted one, whose shop has left the list.
export function deletionRequestText(request: DeletionRequest, shop: Shop, now: number = Date.now()): string {
  const when = request.decidedAt && !Number.isNaN(Date.parse(request.decidedAt)) ? ` ${whenText(request.decidedAt, now)}` : "";
  switch (request.state) {
    case "declined":
      return `${shop.ownerName} chose to keep ${shop.name}'s data${when}. Nothing was deleted.`;
    case "expired":
      return `${shop.ownerName} did not answer within 24 hours, so nothing was deleted. Delete again for a new link.`;
    case "deleting":
      return `${shop.ownerName} said yes${when}, but deleting ${shop.name} did not finish. Part of its data is still stored. Run it again to finish the job.`;
    case "awaiting_owner":
      return `Waiting for ${shop.ownerName} to confirm deleting ${shop.name}.`;
    case "deleted":
      return `${shop.name} is deleted.`;
  }
}

/// What a deletion removes, naming only what the shop has: a shop with no LINE account has no connection to
/// lose, and an owner who never allowed sending has no permission to take back.
export function deleteWhatText(shop: Shop): string {
  const parts = ["customer messages", "replies", "recorded payments"];
  if (shop.lineConnectionId) parts.push("the LINE connection");
  if (shop.consent) parts.push(`${shop.ownerName}'s permission to send`);
  return `This removes everything stored for ${shop.name}: ${listOf(parts)}.`;
}

/// What stops working once the data is gone, and what a deletion never reaches.
export function deleteAfterText(shop: Shop): string {
  const links = `${shop.ownerName}'s approval links stop working`;
  return shop.lineConnectionId
    ? `${links}, and new messages to the workspace's LINE account stop arriving here. The chats in LINE itself are not touched.`
    : `${links}.`;
}

/// The API's own count of what it removed, leaving out what there was none of. Messages and payments have no
/// count in the answer, but a deletion that succeeded took them too. `result` is null when the shop was
/// already gone, which is how a retry learns that an earlier, unanswered attempt finished.
export function deletedText(name: string, result: DeletedShop | null, now: number = Date.now()): string {
  if (!result) return `${name} is already deleted. Nothing of it was left to delete.`;
  const parts: string[] = [];
  if (result.tasksWiped) parts.push(countOf(result.tasksWiped, "task with its replies", "tasks with their replies"));
  if (result.connectionsWiped) parts.push(countOf(result.connectionsWiped, "LINE connection", "LINE connections"));
  if (result.schedulesWiped) parts.push(countOf(result.schedulesWiped, "schedule", "schedules"));
  if (result.occurrencesWiped) parts.push(countOf(result.occurrencesWiped, "scheduled run", "scheduled runs"));
  if (result.sessionsWiped) parts.push(countOf(result.sessionsWiped, "sign-in session", "sign-in sessions"));
  parts.push("the workspace's messages and payments");
  const when = Number.isNaN(Date.parse(result.deletedAt)) ? "" : ` ${whenText(result.deletedAt, now)}`;
  // A shop's Google connection is ended at Google before the vault forgets it. When Google could not be reached the data is
  // gone all the same, and only the owner can end the access that is left.
  const google = result.googleNotRevoked
    ? " Google could not be reached, so Manut AI's access to the owner's Google account may still stand: ask the owner to remove it in their Google account's settings."
    : result.googleRevoked
      ? " Manut AI's access to the owner's Google account was ended at Google."
      : "";
  return `Deleted ${name}${when}. Removed ${listOf(parts)}.${google}`;
}

/// A deletion that stopped part way (`partial`, from the API's wipe_incomplete) or whose answer never
/// arrived. Either way the same request, sent again, finishes the job, so that is what the words offer. A
/// deletion the shop list reports as not finished comes with no answer of this console's (`error` null), so
/// there is nothing more to say about why.
export function unfinishedText(deletion: { name: string; partial: boolean; tries: number; error: unknown }): string {
  const { name, partial, tries, error } = deletion;
  if (partial) {
    const head =
      tries > 1 ? `Deleting ${name} still did not finish after ${tries} tries.` : `Deleting ${name} did not finish.`;
    const latest = error === null || isWipeIncomplete(error) ? "" : ` ${deleteAnswerText(error)}`;
    return `${head} Part of its data is deleted and the rest is still stored.${latest} Run it again to finish the job.`;
  }
  const head =
    tries > 1
      ? `After ${tries} tries, it is still not clear whether ${name} was deleted.`
      : `It is not clear whether ${name} was deleted.`;
  return `${head} ${deleteAnswerText(error)} Running it again is safe, and finishes the job if anything is left.`;
}

/// An answer that deleted nothing. A name mismatch can only mean the server's name differs from the one on
/// screen, because the button stays disabled until the typed name matches it.
export function deleteRefusalText(error: unknown): string {
  if (error instanceof ApiError && error.code === "name_mismatch") {
    return "Nothing was deleted. The name did not match the workspace's name exactly. Check the name and type it again.";
  }
  return `Nothing was deleted. ${deleteAnswerText(error)}`;
}

/// The console's usual words for an answer, with the one only a deletion gets: the API records every deletion
/// before it starts the wipe, and starts none it cannot record.
function deleteAnswerText(error: unknown): string {
  if (error instanceof ApiError && error.code === "audit_unavailable") {
    return "The API could not record the deletion, so it did not start. It is safe to try again.";
  }
  return errorText(error);
}

export function isWipeIncomplete(error: unknown): boolean {
  return error instanceof ApiError && error.code === "wipe_incomplete";
}

/// The Pilot gate view: the roadmap's Phase 1 gate, measured from the shops' own records (docs/pilot-api.md, "The
/// pilot gate"). Every number in a sentence comes from the API's answer, its rules and its lines, so the words can
/// never disagree with what was measured.
export const gateWords = {
  nav: "Pilot gate",
  title: "Pilot gate",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading the pilot gate",
  sideLabel: "Subscription payments",
  noShops: "No workspaces yet.",
  measured: (iso: string, now: number = Date.now()) => `Measured ${formatStamp(iso, now)}`,
  intro: (gate: PilotGate) => {
    const days = gate.rules.trialDays;
    return `Phase 1 passes when at least ${gate.cohort.paid.thresholdPercent}% of workspaces pay ${formatBaht(gate.rules.priceSatang)} after their ${days} free days, and at least ${gate.cohort.active.thresholdPercent}% are still active on day ${days}. A workspace is counted once its day ${days} has passed.`;
  },
  status: {
    not_enough_data: "Not enough data yet",
    on_track: "On track",
    below_line: "Below the line",
  } satisfies Record<GateStatus, string>,
  /// Why the status is what it is, naming the share that is under its line.
  statusText: (gate: PilotGate): string => {
    const { counted, paid, active, status } = gate.cohort;
    const day = gate.rules.trialDays;
    if (status === "not_enough_data") return `No workspace has reached the end of day ${day} yet, so nothing is counted.`;
    const shops = `counting ${counted} ${counted === 1 ? "workspace" : "workspaces"}`;
    if (status === "on_track") return `Both shares are at or above their lines, ${shops}.`;
    if (!paid.met && !active.met) {
      return `Paying workspaces are under ${paid.thresholdPercent}% and workspaces active on day ${day} under ${active.thresholdPercent}%, ${shops}.`;
    }
    if (!paid.met) return `Paying workspaces are under ${paid.thresholdPercent}%, ${shops}.`;
    return `Workspaces active on day ${day} are under ${active.thresholdPercent}%, ${shops}.`;
  },
  unavailable:
    "The API could not read every workspace's records, so it did not measure the gate rather than leave a workspace out. Try again.",

  // The two shares
  paidTitle: (priceSatang: number) => `Paid ${formatBaht(priceSatang)}`,
  paidHelp: (priceSatang: number) => `The workspace's payments to Manut AI add up to ${formatBaht(priceSatang)}.`,
  activeTitle: (day: number) => `Active on day ${day}`,
  activeHelp: (windowDays: number, day: number) =>
    `The owner decided a reply in the ${windowDays} days up to and including day ${day}.`,
  noShare: "No workspaces yet",
  shareOf: (count: number, counted: number) =>
    counted === 0 ? "No workspace has finished its free days." : `${count} of ${counted} ${counted === 1 ? "workspace" : "workspaces"}.`,
  meets: (linePercent: number) => `At or above ${linePercent}%`,
  under: (linePercent: number) => `Under ${linePercent}%`,

  // The cohort table
  shopsTitle: "Workspaces",
  shopsNote: (counted: number, total: number) => `${counted} of ${total} counted`,
  columns: {
    shop: "Workspace",
    started: "Trial started",
    today: "Today",
    paid: "Paid",
    active: (day: number) => `Active on day ${day}`,
    lastDecision: "Owner's last decision",
  },
  notStarted: "Not started",
  startsWhen: "Starts when LINE is connected",
  dayOf: (day: number, trialDays: number) => `Day ${day} of ${trialDays}`,
  dayAfter: (day: number) => `Day ${day}`,
  trialEnded: "Trial ended",
  paidTag: "Paid",
  partly: (paidSatang: number, priceSatang: number) => `${formatBaht(paidSatang)} of ${formatBaht(priceSatang)}`,
  notYet: "Not yet",
  active: { yes: "Yes", no: "No", not_yet: "Not yet" },
  noDecision: "None yet",
  /// A shop its owner made in the app: listed, and counted only once an operator adds it.
  selfServe: "Made by its owner",
  /// Counting it in is also what starts its team: until then it makes no model call and runs no routine (shop-waits.ts).
  leftOut: "Not counted: its owner made it in the app, and no operator has added it. Its team waits until one does",
  addedIn: "Counted: an operator added it",
  /// What adding it does, for the operator who has spoken with its owner as the pilot's owners were spoken with.
  countIt: "Count it",
  countItLabel: (shop: string) => `Count ${shop} in the pilot gate`,
  leaveItOut: "Leave it out",
  leaveItOutLabel: (shop: string) => `Leave ${shop} out of the pilot gate`,
  cohortFailed: (shop: string) => `${shop} could not be changed. Try again.`,

  // Shops left out of the count, each with why (the owner's rule of 1 Dec 2026: a shop leaves the count once its owner
  // says yes to deleting its data, before the deletion finishes, so a share that moved is never a mystery)
  leftOutTitle: "Left out of the count",
  leftOutNote: (count: number) => `${count} ${count === 1 ? "workspace" : "workspaces"}`,
  leftOutHint:
    "A workspace leaves the count once its owner says yes to deleting its data, even before the deletion finishes. The shares above do not include these workspaces.",
  /// Why a shop is not counted. A reason this console has no words for yet is shown as the API's code, never dropped.
  leftOutWhy: (shop: GateLeftOut) =>
    shop.reason === "deletion_confirmed"
      ? `Its owner said yes to deleting its data on ${formatDate(shop.confirmedAt)}.`
      : `Left out: ${shop.reason as string}.`,
  leftOutDeleted: (iso: string) => `Deleted ${formatDate(iso)}`,
  /// The words the shop's own header uses for a deletion that stopped part way.
  leftOutDeleting: "Deletion not finished",

  // Recording the shop's payment to Manut AI
  formTitle: "Record a subscription payment",
  formHint:
    "The workspace paying Manut AI, not a customer's order. Record it only after you see the money arrive in Manut AI's bank account. A slip photo alone is not proof.",
  shopLabel: "Workspace",
  amountLabel: "Amount in baht",
  slipLabel: "Slip reference",
  slipHelp: "The reference number printed on the bank slip. Each slip is recorded once.",
  noteLabel: "Note (optional)",
  submit: "Record payment",
  submitting: "Recording",
  badAmount: "Write the amount in baht, like 499 or 499.50.",
  noSlip: "Write the reference printed on the slip.",
  recorded: (amountSatang: number, shop: string, slipRef: string) =>
    `Recorded ${formatBaht(amountSatang)} from ${shop}, slip ${slipRef}.`,
  alreadyRecorded: (shop: string) => `This slip is already recorded for ${shop}. Nothing was recorded again.`,
  listTitle: (shop: string) => `${shop}'s payments to Manut AI`,
  newestFirst: "Newest first",
  listLoading: "Loading payments",
  listEmpty: "None recorded yet.",
  /// A payment Stripe confirmed is named by Stripe's payment id, which is its slip, so the operator never takes it for a
  /// bank slip.
  listItem: (amountSatang: number, slipRef: string, source?: "stripe") =>
    source === "stripe" ? `${formatBaht(amountSatang)} by Stripe, ${slipRef}` : `${formatBaht(amountSatang)}, slip ${slipRef}`,
  listWhen: (iso: string, now: number = Date.now()) => `Recorded ${formatStamp(iso, now)}.`,

  // A Stripe payment link for the shop's subscription (docs/pilot-api.md, "Stripe payment links"), shown only while the
  // stripePayments switch reads on. Making one sends nothing, and the words never suggest it reached anyone.
  linkTitle: "Payment link",
  linkHint: (shop: string, priceSatang: number) =>
    `A Stripe page where ${shop}'s owner pays ${formatBaht(priceSatang)} by PromptPay or card. Making it sends nothing to ` +
    "anyone: give the link to the owner yourself. The payment shows in the list below once Stripe confirms it.",
  linkButton: (shop: string) => `Make a payment link for ${shop}`,
  linkMaking: "Making the link",
  linkLabel: (shop: string) => `Payment link for ${shop}`,
  linkMade: (shop: string, expiresAt: string, now: number = Date.now()) =>
    `Made for ${shop}. It works until ${formatStamp(expiresAt, now)}. Nothing was sent to anyone.`,
  linkCopyWhat: (shop: string) => `the payment link for ${shop}`,
  linkNotConfigured: (setting: string | undefined) =>
    setting === "WEB_ORIGIN"
      ? "WEB_ORIGIN is not set on this API, so Stripe would have no page to send the owner back to. No link was made."
      : `Stripe's key is not set on this API (${setting ?? "STRIPE_SECRET_KEY"}), so no link was made. docs/turning-on.md says how to set it.`,
  linkKeyRejected: "Stripe refused this API's key, so no link was made. Check STRIPE_SECRET_KEY.",
  linkRefused: (code: string | undefined) =>
    `Stripe refused the request${code ? ` (${code})` : ""}, so no link was made.`,
  linkUnexpected: "Stripe answered with a page other than the one asked for, so it was not shown. Try again.",
  linkUnavailable: "Stripe could not be reached, so no link was made. Try again in a minute.",
  linkNotKept:
    "Stripe made the page, but the workspace's records could not keep it, so it was not shown and nobody can pay it. Try again.",
} as const;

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
  // Buddy's chat with the owner (docs/connected-chat.md). The log names the thread and the message by their ids only, never
  // a word of the chat.
  "chat.message_sent": () => "talked with Manut in a chat thread",
  "chat.thread_deleted": () => "deleted a chat thread with Manut",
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
  submit_refused: "The site refused what was submitted and kept the form.",
  not_run: "The outpost did not run the step, so nothing was submitted.",
  navigation_refused: "The page or one of its frames tried to go to a site the step may not use before anything was pressed, so the outpost stopped and nothing was submitted.",
  timed_out: "The step took too long.",
  browser_error: "The browser stopped part way.",
  // Why a browser write was not asked for, not queued or not handed out: the ask's own checks, the step's, and the begin gate's
  // (docs/pilot-api.md, "Submitting through a browser"). Words the Drafts page has for its own jobs (`not_my_job`,
  // `not_connected`) stay its own; these are for the audit log.
  not_my_job: "That job belongs to another member of the team.",
  not_connected: "The workspace had nothing connected for that job, or the sign-in was not in the vault.",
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
/// (`NOTHING_SUBMITTED` in apps/api/src/browser-writes.ts): after these codes the outpost had typed and sent nothing, so the
/// write failed; after any other it cannot be said that the site did not take it, so the write is not known. `submit_refused`,
/// `not_run` and `navigation_refused` are about writes already, and their general words say so. Since the outpost tells
/// the page's frames from the page, `origin_not_allowed` on a write means the page or a frame went elsewhere once it was
/// pressed (before it, the outpost says `navigation_refused`).
const WRITE_REPORT_REASONS: Readonly<Record<string, string>> = {
  page_unavailable: "The page did not load, so nothing was submitted.",
  selector_not_found: "A field or the form was not on the page, so nothing was submitted.",
  sign_in_refused: "The site refused the saved password, so nothing was submitted.",
  grant_refused: "There was no sign-in to type, so nothing was submitted.",
  origin_not_allowed: "The page or one of its frames went off the page's site. It is not known whether the site took the form.",
  timed_out: "The step took too long. It is not known whether the site took the form.",
  browser_error: "The browser stopped part way. It is not known whether the site took the form.",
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

/// What the API said to recording a subscription payment that recorded nothing.
export function subscriptionErrorText(error: unknown, shop: string): string {
  if (error instanceof ApiError && error.code === "slip_already_recorded") return gateWords.alreadyRecorded(shop);
  return errorText(error);
}

/// Why no payment link was made, from the API's answer: a setting missing, Stripe refusing the key or the request (with
/// Stripe's own code, never its message), Stripe not answering, or the shop's records not keeping the checkout. Each says
/// that no link was made, so the operator never wonders whether something went to the owner.
export function paymentLinkErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "not_configured":
        return gateWords.linkNotConfigured(error.setting);
      case "stripe_key_rejected":
        return gateWords.linkKeyRejected;
      case "stripe_refused":
        return gateWords.linkRefused(error.stripeCode);
      case "stripe_unexpected":
        return gateWords.linkUnexpected;
      case "stripe_unavailable":
        return gateWords.linkUnavailable;
      case "checkout_unavailable":
        return gateWords.linkNotKept;
    }
  }
  return errorText(error);
}

/// The Model spend page: one shop's model spend for one Bangkok month against its monthly cap (docs/model-gateway.md,
/// "Operator routes"). Money is whole satang, written with `formatMoney` and read with `parseMoney` from @manut/format and
/// never through a float. Spend is shown as the API rounds it, up, and what is left rounded down, so the page never shows
/// a shop more room than it has. Sentences that hold a figure or a name are functions.

const UNKNOWN_AMOUNT = "unknown";
const NO_IDENTITY = "an operator (no Access identity)";

/// An amount of satang as baht: ฿186, ฿113.41. A figure that is not a whole, non-negative number of satang, which the API
/// never sends, is shown as "unknown" rather than crashing the page or showing a wrong amount.
export function moneyText(satang: number): string {
  return Number.isSafeInteger(satang) && satang >= 0 ? formatMoney(satang) : UNKNOWN_AMOUNT;
}

export type SpendLevel = "empty" | "ok" | "half" | "cap";

/// Where a month stands against the cap. At the cap when nothing is left, however it came about: spend, calls in progress,
/// a cap lowered under the spend, or a zero cap. Over half when spend and holds together are more than half of it. Empty
/// when nothing was spent, held, called or refused; a failed call costs nothing but still means calls were made.
export function spendLevel(usage: ModelUsage): SpendLevel {
  if (usage.remainingSatang === 0) return "cap";
  const { ok, failed, unreadable, abandoned, refused } = usage.counts;
  if (usage.spentSatang === 0 && usage.heldSatang === 0 && ok + failed + unreadable + abandoned + refused === 0) {
    return "empty";
  }
  return (usage.spentSatang + usage.heldSatang) * 2 > usage.capSatang ? "half" : "ok";
}

/// Whole percent of the cap that spend and holds take, rounded down and never past 100. The remainder is taken first,
/// so the division is exact. A zero cap is all used.
export function percentUsed(usage: ModelUsage): number {
  if (usage.capSatang <= 0) return 100;
  const scaled = (usage.spentSatang + usage.heldSatang) * 100;
  const percent = (scaled - (scaled % usage.capSatang)) / usage.capSatang;
  return percent > 100 ? 100 : percent;
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
  "November", "December"] as const;

/// "2026-11" as "November 2026"; anything that is not a month is shown as it is.
export function monthName(month: string): string {
  const match = MONTH.exec(month);
  return match ? `${MONTH_NAMES[Number(match[2]) - 1]} ${match[1]}` : month;
}

/// The `count` months before `month`, newest first: 2026-02 gives 2026-01, 2025-12, 2025-11.
export function monthsBack(month: string, count: number): string[] {
  const match = MONTH.exec(month);
  if (!match) return [];
  const index = Number(match[1]) * 12 + Number(match[2]) - 1;
  return Array.from({ length: count }, (_, i) => {
    const earlier = index - (i + 1);
    return `${String(Math.floor(earlier / 12)).padStart(4, "0")}-${String((earlier % 12) + 1).padStart(2, "0")}`;
  });
}

/// How one call ended, as a tag. A code this console does not know yet is shown as it is, never dropped.
export function callOutcomeTag(outcome: string): { label: string; className: string } {
  switch (outcome) {
    case "ok":
      return { label: "Done", className: "tag ok" };
    case "failed":
      return { label: "Failed, not charged", className: "tag" };
    case "unreadable":
      return { label: "Worst case charged", className: "tag warn" };
    case "abandoned":
      return { label: "Never finished, worst case charged", className: "tag warn" };
    default:
      return { label: outcome, className: "tag" };
  }
}

/// What went wrong with one of the two model routes. `write` is setting or clearing a cap, where a 503 `meter_unavailable`
/// does not say whether the cap was written, so the words say so. Anything else is the console's usual words.
export function modelErrorText(error: unknown, action: "read" | "write"): string {
  if (error instanceof ApiError) {
    if (error.code === "not_configured") return modelSpendWords.notConfigured(error.setting);
    if (error.code === "meter_unavailable") {
      return action === "read" ? modelSpendWords.unavailable : modelSpendWords.capUnconfirmed;
    }
  }
  return errorText(error);
}

/// What went wrong with the list of shops near their caps: the API's own 503 `alerts_unavailable`, or the console's usual
/// words for anything else, a refused key included.
export function alertsErrorText(error: unknown): string {
  return error instanceof ApiError && error.code === "alerts_unavailable" ? modelSpendWords.alertsUnavailable
    : errorText(error);
}

export const modelSpendWords = {
  nav: "Model spend",
  title: "Model spend",
  intro:
    "What each workspace's AI team has spent on language models in a month, against the workspace's monthly cap. Every call is priced and held against the cap before it is made, and a call that would pass the cap is refused. Spend is shown rounded up and what is left rounded down, so a workspace never looks to have more room than it has.",
  shopLabel: "Workspace",
  monthLabel: "Month",
  thisMonth: "This month",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading model spend",
  noShops: "No workspaces yet.",
  /// The API names the setting it cannot read: a model setting it was given that is not a whole number, or one it needs.
  notConfigured: (setting?: string) =>
    `The model gateway is not set up: ${setting ? `the API setting ${setting}` : "one of the API's model settings"} is missing or cannot be read. Ask whoever deploys the API to fix it, then try again.`,
  unavailable: "The API could not read this workspace's model meter, so no spend is shown. Try again.",
  capUnconfirmed: "The API could not confirm the cap, so it may not have changed. Check the cap shown, then try again.",

  // Where the month stands
  level: {
    empty: { label: "No spend yet", className: "tag" },
    ok: { label: "Under half of the cap", className: "tag ok" },
    half: { label: "Over half of the cap", className: "tag warn" },
    cap: { label: "At the cap", className: "tag err" },
  } satisfies Record<SpendLevel, { label: string; className: string }>,
  usedText: (percent: number) => `${percent}% of the cap is used`,
  emptyText: (month: string, current: boolean) =>
    current ? "No model calls yet this month." : `No model calls in ${monthName(month)}.`,
  atCapText: (current: boolean, capSatang: number) =>
    capSatang === 0
      ? `The cap is ${moneyText(0)}, so every call is refused.`
      : current
        ? "New calls are refused until the cap is raised or the month turns."
        : "That month's spend and holds reached the cap.",
  /// The API keeps one cap per shop, not one per month, so an earlier month is read against the cap as it is now.
  pastNote:
    "The cap and what is left use the workspace's cap as it is now. The API does not keep what the cap was in an earlier month.",
  /// A threshold the month's charged spend reached, as the API noted it: when, against which cap, and the spend then.
  crossingText: (crossing: ModelCrossing, now: number = Date.now()) => {
    const cap = moneyText(crossing.capSatang);
    const reached = crossing.percent >= 100 ? `its ${cap} cap` : `${crossing.percent}% of its ${cap} cap`;
    return `Reached ${reached}${whenAfter(crossing.at, now)}, with ${moneyText(crossing.spentSatang)} spent.`;
  },

  // The shops near or at their caps this month, across all shops (`GET /v1/admin/model/alerts`)
  alertsTitle: "Near or at the cap this month",
  alertsHelp:
    "Every workspace whose model spend this month has reached 80% of its cap, or all of it. Only what was charged counts: a call in progress counts once it is.",
  alertsLoading: "Loading the workspaces near their caps",
  alertsEmpty: "No workspace's model spend has reached 80% of its cap this month.",
  alertsUnavailable: "The API could not read which workspaces are near their caps. Try again.",
  alertsTruncated: (shown: number) => `Showing the first ${countOf(shown, "workspace", "workspaces")}: the API lists no more at once.`,
  alertTag: (percent: number) =>
    percent >= 100 ? { label: "At the cap", className: "tag err" } : { label: "Near the cap", className: "tag warn" },
  showButton: "Show",
  showLabel: (shop: string) => `Show ${shop}'s model spend`,

  // The four figures
  spentLabel: "Spent",
  spentHelp: (tokens: { input: number; output: number }) =>
    `${tokens.input.toLocaleString("en-US")} tokens in, ${tokens.output.toLocaleString("en-US")} out.`,
  heldLabel: "Held for calls in progress",
  heldHelp: (count: number | null) =>
    count === null
      ? "Calls in progress, counted at their worst case."
      : count === 0
        ? "No calls in progress."
        : `${count} ${count === 1 ? "call" : "calls"} in progress, counted at ${count === 1 ? "its" : "their"} worst case.`,
  leftLabel: "Left",
  leftHelp: "The cap less what is spent and held.",
  capLabel: "Monthly cap",
  capSource: (usage: Pick<ModelUsage, "capSource" | "capOverride">, now: number = Date.now()) => {
    if (usage.capSource !== "override") return "The default. No operator has set one for this workspace.";
    const set = usage.capOverride;
    return set ? `Set by ${set.setBy ?? NO_IDENTITY}${whenAfter(set.setAt, now)}.` : "Set by an operator.";
  },

  // The calls
  callsText: (counts: ModelCounts) =>
    `${countOf(counts.ok + counts.failed + counts.unreadable + counts.abandoned, "call", "calls")} made, ${counts.refused.toLocaleString("en-US")} refused at the cap.`,
  /// What became of the calls that did not simply finish, naming what each one cost; empty when every call finished.
  outcomesText: (counts: ModelCounts) => {
    const parts: string[] = [];
    if (counts.failed) parts.push(`${counts.failed.toLocaleString("en-US")} failed (not charged)`);
    if (counts.unreadable) {
      parts.push(`${counts.unreadable.toLocaleString("en-US")} answered without a usable token count (charged at the worst case)`);
    }
    if (counts.abandoned) parts.push(`${counts.abandoned.toLocaleString("en-US")} never finished (charged at the worst case)`);
    return parts.length === 0 ? "" : `Of these, ${listOf(parts)}.`;
  },
  callsTitle: "Calls",
  callsLabel: (shop: string, month: string) => `${shop}'s model calls in ${monthName(month)}`,
  columns: { when: "When", model: "Model", tokens: "Tokens", cost: "Cost", outcome: "How it ended" },
  tokensText: (input: number, output: number) =>
    `${input.toLocaleString("en-US")} in, ${output.toLocaleString("en-US")} out`,
  /// The API lists a month's newest 200 records. Refused calls have no record, so only calls made count against the list.
  newestNote: (shown: number, counts: ModelCounts) => {
    const made = counts.ok + counts.failed + counts.unreadable + counts.abandoned;
    return shown < made ? `Showing the newest ${shown.toLocaleString("en-US")} of ${made.toLocaleString("en-US")} calls.` : null;
  },
  roundingNote:
    "Each cost is rounded up to a whole satang, so the rows can add up to a little more than the month's spend.",

  // Changing the cap
  formTitle: "Change the cap",
  capInputLabel: "New monthly cap in baht",
  capInputHelp: `Like 300 or 300.50, up to ${moneyText(MODEL_CAP_MAX_SATANG)}. A new cap applies from the next call; calls already in progress keep the budget they hold.`,
  setButton: "Set cap",
  setting: "Setting",
  clearButton: "Use the default cap",
  clearing: "Clearing",
  clearHelp: (hasOverride: boolean) =>
    hasOverride ? "Removes this workspace's own cap, so the default applies again." : "This workspace already uses the default cap.",
  badCap: "Write the cap in baht, like 300 or 300.50. It must be more than ฿0.",
  tooBigCap: `The cap can be at most ${moneyText(MODEL_CAP_MAX_SATANG)}.`,
  /// The cap as the API's answer says it now stands, so what the page confirms is what was written, not what was typed.
  capAnswer: (shop: string, answer: ModelCap, now: number = Date.now()) => {
    const cap = moneyText(answer.capSatang);
    if (answer.capSource !== "override") return `The cap for ${shop} is now ${cap}, the default. The override is cleared.`;
    const set = answer.capOverride;
    const by = set ? `, set by ${set.setBy ?? NO_IDENTITY}${whenAfter(set.setAt, now)}` : "";
    return `The cap for ${shop} is now ${cap}${by}. It applies from the next call; calls already in progress keep the budget they hold.`;
  },
} as const;

/// " at 10:00" or " on 23 November at 10:00", or nothing for a time that is not one.
function whenAfter(iso: string, now: number): string {
  return Number.isNaN(Date.parse(iso)) ? "" : ` ${whenText(iso, now)}`;
}

/// Owner messages on LINE (docs/pilot-api.md, "Owner messages on LINE"): whether a shop's owner is linked to Manut
/// AI's own LINE account, the code that links them, and each reply's card. Operators read these; owners never do.
export const ownerLineWords = {
  tab: "Owner on LINE",
  linkedTag: "Owner linked on LINE",
  notLinkedTag: "Owner not linked on LINE",
  title: (owner: string) => `${owner} on LINE`,
  what: (owner: string) =>
    `Once linked, ${owner} gets a card on LINE for each reply to approve, and a short summary at 08:00 each morning, from Manut AI's own LINE account.`,
  linked: (owner: string, at: string, now: number = Date.now()) => `${owner} linked on LINE ${whenText(at, now)}.`,
  notLinked: (owner: string) => `${owner} is not linked yet.`,
  loading: "Loading",
  tryAgain: "Try again",
  off: "Owner messages on LINE are turned off. Codes get no answer and nothing is sent until they are turned on.",
  noAccount:
    "Manut AI's LINE account is not set up yet, so codes get no answer. Set it with POST /v1/admin/pilot/owner-line/account.",
  getCode: "Get a link code",
  newCode: "Get a new link code",
  gettingCode: "Getting a code",
  codeTitle: (owner: string) => `Link code for ${owner}`,
  codeLabel: "Link code",
  codeWhat: "link code",
  /// How the owner uses the code, step by step, and until when it works.
  codeSteps: (owner: string, basicId: string | undefined, expiresAt: string, now: number = Date.now()) => [
    basicId
      ? `Ask ${owner} to add Manut AI (${basicId}) as a friend on LINE.`
      : `Ask ${owner} to add Manut AI's LINE account as a friend.`,
    `${owner} sends this code in that chat. Spaces do not matter.`,
    `It works once, until ${formatStamp(expiresAt, now)}. ${owner} gets an answer in the chat when it works. Refresh to see it here.`,
  ],
  unlink: "Unlink",
  unlinkTitle: (owner: string) => `Unlink ${owner}?`,
  unlinkText: (owner: string) =>
    `${owner} gets no more cards or morning summaries until linked again with a new code. Nothing else changes.`,
  unlinkConfirm: (owner: string) => `Unlink ${owner}`,
  unlinking: "Unlinking",
  keep: "Keep linked",
  retry: "Send the card again",
  retrying: "Sending",
  /// A reply waiting for a linked owner with no card for them: its first push never began, or the owner linked after it.
  noCard: (owner: string) => `No card was sent to ${owner} on LINE.`,
  send: "Send the card",
} as const;

/// Why a card did not go through, in words, from the API's reason code.
function cardReasonText(reason: string | undefined): string {
  if (reason === "account_not_set") return "Manut AI's LINE account is not set up";
  if (reason === "provider_unreachable" || /^provider_5\d\d$/.test(reason ?? "")) return "LINE did not answer";
  if (reason && /^provider_4\d\d$/.test(reason)) return `LINE refused it (${reason})`;
  return `it could not be prepared (${reason ?? "no reason given"})`;
}

/// Where a reply's card to its owner stands, for the reply's row.
export function cardText(card: OwnerCard, owner: string, now: number = Date.now()): string {
  switch (card.state) {
    case "sent":
      return `Card sent to ${owner} on LINE ${whenText(card.sentAt ?? card.lastTriedAt, now)}.`;
    case "sending":
      return `Sending the card to ${owner} on LINE.`;
    case "failed":
      return `The card to ${owner} did not go out: ${cardReasonText(card.reason)}.`;
    case "unknown":
      return `Not sure the card reached ${owner}: ${cardReasonText(card.reason)}. Sending it again is safe, since LINE never shows it twice.`;
  }
}

/// What the API said to a link code or an unlink that did nothing. A 403 here is the flag, not the operator key.
export function ownerLineErrorText(error: unknown): string {
  if (error instanceof ApiError && error.code === "feature_disabled") return ownerLineWords.off;
  if (error instanceof ApiError && error.code === "account_not_set") return ownerLineWords.noAccount;
  return errorText(error);
}

/// What the API said to sending a card again that sent nothing.
export function cardRetryErrorText(error: unknown, owner: string): string {
  if (error instanceof ApiError) {
    if (error.code === "reply_not_waiting") return `This reply no longer waits for ${owner}, so it needs no card.`;
    if (error.code === "owner_not_linked") return `${owner} is not linked on LINE, so there is nowhere to send it.`;
    if (error.code === "card_sending") return "The card is being sent right now. Refresh in a minute to see how it went.";
  }
  return ownerLineErrorText(error);
}

/// Whether the reply's row offers to send its card again (the API's rules, `apps/web/src/api/ownerLine.ts`).
export function canRetryCard(card: OwnerCard | undefined, replyState: ApprovalState, now: number = Date.now()): boolean {
  return canRetryOwnerCard(card, replyState, now);
}

/// "at 10:00" today, "on 23 November at 10:00" on any other day of the shop's calendar.
function whenText(iso: string, now: number): string {
  const clock = formatClock(iso);
  return dayOffset(iso, now) === 0 ? `at ${clock}` : `on ${formatDate(iso)} at ${clock}`;
}

function countOf(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/// "a, b and c", without the serial comma, as the canvas writes lists.
function listOf(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/// The console's new-shop form (NewShopForm.tsx): a shop's name, its owner's name, and the shop template it starts from.
/// A template's own words are the API's; these say what it sets up.
export const newShopWords = {
  button: "New workspace",
  title: "New workspace",
  nameLabel: "Workspace's name",
  ownerLabel: "Owner's name",
  templateLabel: "Start from a template",
  noTemplate: "No template",
  noTemplateHelp: "Every team member on, no routines and no first-week questions.",
  templatesUnavailable: "The API could not list the templates, so the workspace can only start without one. Try again later.",
  summaryLabel: (template: string) => `What ${template} sets up`,
  teamLine: (team: string[]) => `Turns on ${listOf(team.map(memberName))}. Manut is always on.`,
  routinesNote: "Each starts paused until the owner turns it on, so nothing runs by surprise. A run only ever drafts.",
  routineLine: (routine: { when: string; does: string; asksFirst: boolean }) =>
    `${routine.when}: ${routine.does}${routine.asksFirst ? ". Asks first." : ""}`,
  questionsLine: (count: number, owner: string) =>
    `${count} questions for Manut to ask ${owner || "the owner"} in the first week.`,
  create: "Create workspace",
  creating: "Creating",
  cancel: "Cancel",
  anotherKey: "Enter another key",
};

/// Why a shop was not made. Nothing is made when the API refuses.
export function newShopErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "unknown_template":
        return "The API does not know that template. Reload the page and choose again. No workspace was made.";
      case "invalid_request":
      case "invalid_body":
        return "Enter the workspace's name and its owner's name, each up to 200 characters. No workspace was made.";
      case "shop_unavailable":
        return "The API could not make the workspace. No workspace was made; try again.";
    }
  }
  return errorText(error);
}

/// A shop's first week (QuestionsTab.tsx): what Buddy asks its owner, and each answer as the team now knows it.
export const questionsWords = {
  tab: "First week",
  intro: (owner: string, template: string | null) =>
    `${template ? `Made from the ${template} template. ` : ""}Ask ${owner} these in the first week, so what the team knows comes from ${owner}. Write each answer as a sentence that stands on its own: it becomes a fact ${owner} said, on the Memory page, where it can be corrected or forgotten.`,
  listLabel: "First-week questions",
  none: "This workspace was not made from a template, so there are no first-week questions.",
  answered: "Answered",
  forgotten: (owner: string) => `Answered, then forgotten at ${owner}'s word. The team no longer knows it.`,
  answerLabel: (owner: string) => `${owner}'s answer`,
  answerHelp: (n: number) =>
    `${n.toLocaleString("en-US")} of ${MAX_TEXT} characters. The team uses it as soon as you save it.`,
  save: "Save answer",
  saving: "Saving",
  loading: "Loading the first-week questions",
  unavailable: "The API could not read this workspace's questions. Try again.",
  tryAgain: "Try again",
};

/// Why an answer was not kept. Nothing is kept when the API refuses.
export function questionErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "already_answered":
        return "Already answered. To change the answer, correct its fact on the Memory page.";
      case "already_known":
        return "The team already knows exactly this. Nothing new was saved.";
      case "invalid_text":
        return `Write 1 to ${MAX_TEXT} characters.`;
      case "full":
        return memoryWords.full;
      case "not_found":
        return "This question is no longer on the workspace. Refresh the page.";
      case "questions_unavailable":
        return "The API could not save the answer. Nothing was saved; try again.";
    }
  }
  return errorText(error);
}

/// A request's short name as a tag, by approval-core's kind. Typed to hold a name for every kind, so a kind added there
/// cannot be left without one.
const KIND_TAGS = {
  message: "Message",
  reply: "Reply",
  money: "Money",
  public_post: "Public post",
  payment_confirmation: "Payment confirmation",
  command: "Command",
} as const satisfies Record<ApprovalKind, string>;

/// The People page: who can use Manut AI for one shop, laid out from the design canvas's "Settings: people" and "States:
/// people and roles" boards, whose own words it keeps wherever the pilot can say them. The operator acts on the owner's word,
/// and since the owner's own routes (docs/several-shops.md, slice 4) the owner can change the list too, from the account linked
/// as theirs, so the words say which of the two can, name the owner, and say what a helper may and may not approve. What each
/// role may approve is read from approval-core's `mayDecide`, and only named here. Sentences that hold a name or a date are
/// functions.
export const peopleWords = {
  nav: "People",
  title: "People",
  /// Whether the owner can change the list themselves is whether an account is linked as theirs (`owner.account` of the people
  /// list): the API lets the linked account invite, cancel, remove and set cover as an operator does, and nothing else can.
  intro: (owner: string, linked: boolean) =>
    linked
      ? `Who can use Manut AI for this workspace. ${owner} can invite, cancel, remove and set cover from their own sign-in too, so a change may be theirs. Make a change here when ${owner} asks you to.`
      : `Who can use Manut AI for this workspace. ${owner} has no account linked yet, so only an operator can change this list. Make a change here when ${owner} asks you to.`,
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading people",
  noShops: "No workspaces yet.",
  unavailable: "The API could not read this workspace's people. Try again.",
  saveUnavailable: "The API could not read or save this workspace's people. Check the list, then try again.",
  /// The API names the setting an invite's link needs: where the web app lives, or the secret that signs the link.
  notConfigured: (setting?: string) =>
    `The API cannot make invite links: ${setting ? `its setting ${setting}` : "one of its link settings"} is missing or cannot be read. Ask whoever deploys the API to fix it, then try again.`,

  // Who can use Manut AI
  whoTitle: (shop: string) => `Who can use Manut AI for ${shop}`,
  listLabel: (shop: string) => `${shop}'s people`,
  count: (people: number, invited: number) =>
    `${people} ${people === 1 ? "person" : "people"}${invited > 0 ? `, ${invited} invited` : ""}`,
  ownerRole: "Owner",
  helperRole: "Helper",
  invitedTag: "Invited",
  expiredTag: "Expired",
  coveringTag: "Covering",
  ownerCan: "Approves everything: messages and replies, money and public posts.",
  helperCan: (owner: string) =>
    `Approves messages and replies to customers. Money and public posts stay with ${owner}.`,
  helperSince: (joinedAt: string) => `Helper since ${formatDate(joinedAt)}.`,
  devices: (n: number) =>
    n === 0 ? "Not signed in on any device." : `Signed in on ${n} ${n === 1 ? "device" : "devices"}.`,
  identityText: (identity: Identity) => (identity.kind === "email" ? identity.address : `LINE ID ${identity.id}`),
  noHelpers: (owner: string, shop: string) =>
    `No helpers yet. ${owner} is the only person who can use Manut AI for ${shop}. Invite a helper to let someone approve messages and replies.`,
  remove: "Remove",
  cancelInvite: "Cancel invite",
  copyLink: "Copy link",
  /// What a copy button says it copies, after "Copy link": a waiting invite's, or the one just made.
  copyInviteOf: (name: string) => `for ${name}'s invite`,
  copyNewInvite: "for the new invite",

  // The owner's account (docs/several-shops.md): linked by a one-use code the owner reads out from their app. The operator checks
  // the code came from the owner; the API only knows it names an account that was signed in a moment ago.
  ownerLinked: (linkedAt: string) => `Linked to the owner's account on ${formatDate(linkedAt)}`,
  ownerNotLinked: "Not linked to an account yet",
  linkTitle: "Link the owner's account",
  codeLabel: "Link code",
  codeHelp:
    "8 letters and numbers, as the owner's app shows them: like K7M4-X9RQ. Capitals or small letters, with or without the dash.",
  /// How an operator confirms a code is not settled by the owner yet (docs/decisions.md): until it is, the page says where a code
  /// may be taken from.
  codeTake: "Take the code only from the owner, on a call or in the workspace's own chat.",
  link: "Link",
  linking: "Linking",
  linked: (owner: string, shop: string) => `Linked. ${shop} now shows in ${owner}'s app.`,
  unlink: "Unlink",
  unlinkTitle: (owner: string) => `Unlink ${owner}'s account?`,
  unlinkEffect: (owner: string) => `${owner}'s app will be signed out of this workspace on every device.`,
  unlinkNote: (owner: string) => `${owner} can link the account again later with a new code.`,
  unlinkYes: (owner: string) => `Unlink ${owner}'s account`,
  unlinkNo: "Keep the link",
  unlinking: "Unlinking",
  /// What the API's own answer says it did: how many sessions of the account ended with the link.
  unlinked: (sessionsEnded: number) => `Unlinked. ${countOf(sessionsEnded, "session", "sessions")} ended.`,

  // Removing a helper asks once more, in the board's own words
  removeTitle: (name: string) => `Remove ${name}?`,
  removeEffect: (name: string, shop: string) =>
    `${name} can no longer sign in to ${shop}. Requests ${name} was looking at go back to you.`,
  removeKept: (name: string) => `What ${name} approved stays in the activity log, with ${name}'s name.`,
  removeYes: (name: string) => `Remove ${name}`,
  removeNo: (name: string) => `Keep ${name}`,
  removing: "Removing",
  /// What the API's own answer says it did: it signed them out everywhere, and it may also have cancelled their invites and
  /// ended their cover, which is said only when it happened.
  removed: (name: string, result: HelperRemoval) => {
    const parts = [`${name} was removed and signed out on every device.`];
    const invites = result.invitesRevoked.length;
    if (invites > 0) parts.push(`${invites} pending ${invites === 1 ? "invite" : "invites"} for them ${invites === 1 ? "was" : "were"} cancelled.`);
    if (result.coverEnded) parts.push("Their cover has ended.");
    return parts.join(" ");
  },
  removedNote: (names: string[]) =>
    `Removed helpers: ${listOf(names)}. What they approved stays in the activity log, with their names.`,

  // Inviting a helper: nothing is sent, so the operator gets a link to send
  formTitle: "Invite a helper",
  nameLabel: "Name",
  nameHelp: "1 to 80 characters. A helper's name shows in the activity log.",
  badName: "Write a name of 1 to 80 characters.",
  contactLabel: "LINE ID or email",
  identityHelp:
    "A LINE ID, or an email address. Manut AI does not send the invite: you get a link to send yourself. It works once, for 7 days.",
  signInNote:
    "Signing in with LINE is not built yet, so an invite to a LINE ID cannot be opened until it is. An email invite opens only for someone whose Apple ID uses that email.",
  inviteCan: (name: string, owner: string) =>
    `${name || "A helper"} can approve messages and replies to customers. Money and public posts stay with ${owner}.`,
  makeLink: "Make invite link",
  makingLink: "Making the link",
  cancel: "Cancel",
  inviteReady: (name: string) => `The invite for ${name} is ready.`,
  linkLabel: "Invite link",
  sendYourself: "Send this link yourself; Manut AI does not send it.",
  done: "Done",
  inviteMade: (createdAt: string, expiresAt: string) =>
    `Invite made ${formatDate(createdAt)} at ${formatClock(createdAt)}. It works once, until ${formatWeekdayDate(expiresAt)} at ${formatClock(expiresAt)}.`,
  inviteRanOut: (expiresAt: string) =>
    `This invite ran out on ${formatWeekdayDate(expiresAt)} at ${formatClock(expiresAt)}. Invite again for a new link.`,
  noLink:
    "The API could not make this invite's link just now. Cancel the invite and make a new one, or ask whoever deploys the API to check its link settings.",
  inviteCancelled: (name: string) => `The invite for ${name} was cancelled.`,

  // What each role may approve, read from approval-core's rule
  rolesTitle: "What each role can approve",
  rolesNote: (owner: string) =>
    `A request a helper cannot approve waits for ${owner}, and the helper can pass it on with a note.`,
  columns: { what: "What", owner: "Owner", helper: "Helper" },
  yes: "Yes",
  no: "No",
  noAsks: (owner: string) => `No, asks ${owner}`,
  kindRow: {
    message: "Messages to customers",
    reply: "Replies to customers",
    money: "Money: refunds, discounts and payments",
    public_post: "Public posts",
    payment_confirmation: "Confirming that a payment arrived",
    command: "Commands the team asks to run",
  } satisfies Record<ApprovalKind, string>,
  kindTag: KIND_TAGS,
  /// A request's short name as a tag, or the kind as the API wrote it when this console does not know it yet.
  kindOf: (kind: string) => (Object.hasOwn(KIND_TAGS, kind) ? KIND_TAGS[kind as ApprovalKind] : kind),

  // While the owner is away
  coverTitle: "While you are away",
  coverNote: (owner: string) => `Money and public posts still wait for ${owner}.`,
  coverInForce: (helper: string, until: string) =>
    `You are away until ${formatWeekdayDate(until)}. ${helper} is covering messages.`,
  coverOver: (helper: string, until: string) =>
    `The cover for ${helper} ended on ${formatWeekdayDate(until)}. Nobody is covering now.`,
  noCover: (owner: string) =>
    `Nobody is covering. Choose a helper and a day to let them approve messages while ${owner} is away.`,
  needHelper: (owner: string) =>
    `Invite a helper first: cover needs someone to approve messages while ${owner} is away.`,
  helperLabel: "Helper who covers",
  untilLabel: "Away until",
  untilHelp: "Cover lasts to the end of that day.",
  setCover: "Set cover",
  settingCover: "Setting cover",
  endCover: "End cover",
  endingCover: "Ending cover",
  coverSet: (helper: string, until: string) => `${helper} covers messages until ${formatWeekdayDate(until)}.`,
  coverEnded: "The cover has ended.",

  // The notes helpers passed on
  notesTitle: "Notes helpers passed on",
  notesNote: (owner: string) => `${owner} still decides`,
  notesLabel: (shop: string) => `Notes passed on to ${shop}'s owner`,
  notePassedBy: (name: string) => `Passed on by ${name}`,
  noteWhen: (at: string) => `${formatDate(at)} at ${formatClock(at)}`,
  noteRequest: (requestId: string) => `request ${requestId}`,
  /// A note is often about what a customer asked for, so the console does not hold its words (`withoutNoteWords`): who passed it on,
  /// when and for which kind of request is all it keeps.
  notesHidden: "The words of a note are not shown in this console.",
  noNotes: (owner: string) =>
    `No notes yet. When a helper cannot approve a request, they can pass it to ${owner} with a note, and it shows here.`,

  // Who changed the list: the shop's audit log, read for the changes to its people. The people list itself does not say who made
  // a change, and the log does, for the owner's changes as well as an operator's (docs/pilot-api.md, "Audit log").
  changesTitle: "Who changed this list",
  changesNote: "Newest first",
  changesLabel: (shop: string) => `Changes to ${shop}'s list of people`,
  changesLoading: "Loading who changed the list",
  changesNone: "No change to the list is recorded yet.",
  /// The page reads the newest entries only, so when it found no change and the log goes back further, it does not say there was none.
  changesNoneNewest: (entries: number) =>
    `No change to the list in the newest ${entries.toLocaleString("en-US")} audit entries. The Audit page has older ones.`,
  changesMore: (shown: number) => `Showing the newest ${shown}. The Audit page has the rest.`,
  changesUnavailable: "The API could not read the audit log, so who changed the list is not shown. Press Refresh to try again.",
  changedByOwner: (owner: string) => `By ${owner}`,
  changedByOperator: "By an operator",
} as const;

/// What the API said to a change of the people that changed nothing: its own refusals in the page's words, and the console's
/// usual words for the rest. Each refusal that says the list moved on is followed by the page reading the list again.
export function peopleErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "already_invited":
        return "That account already has an invite waiting. Send its link, or cancel it first.";
      case "already_helper":
        return "That person is already a helper.";
      case "helper_limit":
        return "A workspace can have up to 3 helpers, and invites that wait count too. Remove a helper or cancel an invite first.";
      case "bad_identity":
        return "Write a LINE ID, or an email address like name@example.com.";
      case "invalid_request":
        return "Write a name of 1 to 80 characters, and a LINE ID or an email address.";
      case "unknown_invite":
        return "That invite is already gone. The list was refreshed.";
      case "not_pending":
        return "That invite was already used or cancelled, so it cannot be cancelled. The list was refreshed.";
      case "not_a_helper":
        return "That person is no longer a helper. The list was refreshed.";
      case "bad_date":
        return "Choose a day that has not passed yet.";
      case "people_unavailable":
        return peopleWords.saveUnavailable;
      case "not_configured":
        return peopleWords.notConfigured(error.setting);
    }
  }
  return errorText(error);
}

/// What the API said to linking or unlinking the owner's account that did not do it, in the page's words, and the console's usual
/// words for the rest. The same code can mean another thing on the other route (`invalid_request` is a bad code only when linking),
/// so the route says which words apply. A refusal that means the list moved on is followed by the page reading the list again.
export function ownerAccountErrorText(error: unknown, action: "link" | "unlink"): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    if (action === "link") {
      switch (error.code) {
        case "unknown_code":
          return "That code is not known or has run out. Ask the owner for a new one.";
        case "code_expired":
          return "That code has run out. A code works for 15 minutes. Ask the owner for a new one.";
        case "already_linked":
          return "This workspace is already linked to an account. Unlink it first.";
        case "invalid_request":
          return "Write the code the owner's app shows: 8 letters and numbers, like K7M4-X9RQ.";
        // The link was made, but the account's list of shops could not be written, so the shop is not on the owner's list yet.
        case "index_unavailable":
          return "The account is linked, but the owner's app cannot list the workspace yet. Ask the owner for a new code and link again to put it there.";
        // The code was used up first, so it may or may not have linked: the operator reads the list to see.
        case "shops_unavailable":
          return "The API could not link the account just now. Press Refresh to see whether it did, then try again with a new code from the owner.";
      }
    } else {
      switch (error.code) {
        case "not_linked":
          return "This workspace has no linked account now. The list was refreshed.";
        case "shops_unavailable":
          return peopleWords.saveUnavailable;
      }
    }
  }
  return errorText(error);
}

/// The Memory page: what Buddy's team knows about one shop, laid out as the design canvas's "Customize: memory and
/// routines" board. The titles and labels are the board's own words. The operator acts for the owner, so the words that say
/// what an action does name the owner, and a fact is never shown again once it is forgotten.
export const memoryWords = {
  nav: "Memory",
  title: "Memory",
  intro: (owner: string) =>
    `What Manut's team knows about this workspace, and where each fact came from. Correct or forget a fact only when ${owner} asks you to. What a customer said is not used until ${owner} says it is true, and is not shown in this console.`,
  /// Stands where a fact is when a customer said it. The console does not hold the words or the chat (`withoutCustomerWords`), so the
  /// row says what it is and has no Correct, Forget or It's true: an operator cannot relay the owner's say over words they cannot read.
  customerFact: (confirmed: boolean, owner: string) =>
    confirmed
      ? `Something a customer said, which ${owner} said is true. Its words are not shown in this console.`
      : `Something a customer said, waiting for ${owner}. Its words are not shown in this console.`,
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading what the team knows",
  noShops: "No workspaces yet.",
  unavailable: "The API could not read what the team knows. Try again.",

  // The board's groups: each band has its title, and a note on what its rows are
  knownTitle: "What your team knows",
  sourceLabel: "Where it came from",
  knownEmpty: "Nothing yet. Tell Manut something to remember below.",
  waitingTitle: "Waiting for your OK",
  waitingNote: "Not used until you confirm",
  /// The group's one name for a list or a screen reader: the band's two parts as the plan writes them.
  waitingLabel: "Waiting for your OK: not used until you confirm",
  tellTitle: "Tell Manut something to remember",

  // One fact
  corrected: "Corrected",
  notConfirmed: "Not confirmed",
  confirm: "It's true",
  correct: "Correct",
  forget: "Forget",
  correctLabel: "Corrected words",
  saveCorrection: "Save correction",
  saving: "Saving",
  cancel: "Cancel",
  forgetAsk: (owner: string) =>
    `Forget this fact? The team stops using it and will not learn it again unless ${owner} says it again.`,
  forgetYes: "Yes, forget it",
  forgetNo: "Keep it",
  forgottenNote: (n: number) =>
    n === 1
      ? "1 text was forgotten. Only a fingerprint of it is kept, so the team does not learn it again."
      : `${n.toLocaleString("en-US")} texts were forgotten. Only a fingerprint of each is kept, so the team does not learn them again.`,

  // Telling the team something new
  tellHelp: (n: number) =>
    `${n.toLocaleString("en-US")} of ${MAX_TEXT} characters. The team uses it as soon as you save it.`,
  remember: "Remember",

  // What an action did, and why one did not
  remembered: "Remembered.",
  confirmed: "Confirmed.",
  correctedDone: "Corrected.",
  forgotten: "Forgotten.",
  alreadyKnown: "The team already knows this: a fact says the same.",
  full: `The team already holds ${MAX_FACTS} facts. Forget one to make room.`,
  invalidText: `Write between 1 and ${MAX_TEXT} characters.`,
  gone: "That fact is already gone. The list was refreshed.",
  saveUnavailable: "The API could not read or save what the team knows. Try again.",
} as const;

const UNKNOWN_SOURCE = "From somewhere this console does not know yet";

/// A fact's source as the board says it: "From your price list, 3 November", "Learned from 12 of your edits", "From the
/// last 90 days of orders", "From your cost sheet in Google Sheets". It never fails on what it cannot read: a date that is not one is left out, and a kind
/// this console does not know yet is shown as it is.
export function factSourceText(source: FactSource, ownerName: string): string {
  if (typeof source !== "object" || source === null) return UNKNOWN_SOURCE;
  switch (source.kind) {
    case "owner":
      return `Told to the team by ${ownerName}`;
    case "document": {
      const date = new Date(source.date);
      return Number.isNaN(date.getTime()) ? `From ${source.name}` : `From ${source.name}, ${formatDate(date.toISOString())}`;
    }
    case "edits":
      return `Learned from ${source.count} of your edits`;
    case "orders":
      return source.days === 1 ? "From the last day of orders" : `From the last ${source.days} days of orders`;
    case "connection": {
      const detail = source.detail.trim();
      return detail ? `From your ${detail} in ${source.name}` : `From ${source.name}`;
    }
    // The chat is never said: it identifies the customer, and the console does not hold it (`withoutCustomerWords`).
    case "customer":
      return "A customer said it";
    default: {
      const kind: unknown = (source as { kind?: unknown }).kind;
      return typeof kind === "string" && kind ? `From ${kind}` : UNKNOWN_SOURCE;
    }
  }
}

/// What the API said to a change in the team's memory that changed nothing: its own refusals in the board's words, and
/// the console's usual words for the rest.
export function memoryErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "already_known":
        return memoryWords.alreadyKnown;
      case "full":
        return memoryWords.full;
      case "invalid_text":
        return memoryWords.invalidText;
      case "not_found":
        return memoryWords.gone;
      case "memory_unavailable":
        return memoryWords.saveUnavailable;
    }
  }
  return errorText(error);
}

/// The Drafts page: what Nam, Pim and Ton did for one shop (docs/pilot-api.md, "Workers' drafts"), newest first. A draft is
/// only a draft: the page says so on every one, and nothing on it sends anything. A reply goes out only when its owner approves
/// it. The words of a draft are not shown: the console shows counts, states and times, never message text. A code or a member this
/// console does not know yet is shown as it is, never dropped. Sentences that hold a name or a figure are functions.
export const draftsWords = {
  nav: "Drafts",
  title: "Drafts",
  intro:
    "What Nam, Pim and Ton did for this workspace, newest first: who had each job, how it ended and what it cost. Every draft is only a draft: it has not been sent to anyone, and nothing on this page sends it. A reply goes out only when its owner approves it. The words of a draft are not shown in this console.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading drafts",
  empty: "Nobody on the team has worked for this workspace yet.",
  emptyHint: "A job starts with POST /v1/admin/workers/run.",
  noShops: "No workspaces yet.",
  older: "Show older jobs",
  loadingOlder: "Loading older jobs",
  listLabel: (shop: string) => `${shop}'s worker jobs`,
  unavailable: "The API could not read this workspace's jobs. Try again.",
  shopUnavailable: "The API could not read this workspace's record. Try again.",

  // One job
  notSent: "Not sent",
  notSentNote: "This is a draft. It has not been sent to anyone.",
  noDraft: "No draft was written.",
  notWritten: "No draft yet.",
  passed: (from: string, to: string) => `${memberName(from)} passed this job to ${memberName(to)}.`,
  /// The job's task id, for looking its records up, as the audit page names the ids an entry is about.
  task: (id: string) => `task ${id}`,
  cost: (satang: number) => `Model cost ${moneyText(satang)}`,
} as const;

const MEMBER_NAMES: Readonly<Record<string, string>> = { nam: "Nam", pim: "Pim", ton: "Ton" };
const MEMBER_ROLES: Readonly<Record<string, string>> = { nam: "customer messages", pim: "content", ton: "books" };

/// A member as people say them: "Nam". One this console does not know yet is shown as the API sent it.
export function memberName(member: string): string {
  return Object.hasOwn(MEMBER_NAMES, member) ? MEMBER_NAMES[member]! : member;
}

/// The part a member plays, or null for one this console does not know.
export function memberRole(member: string): string | null {
  return Object.hasOwn(MEMBER_ROLES, member) ? MEMBER_ROLES[member]! : null;
}

const JOB_KINDS: Readonly<Record<string, string>> = {
  reply: "Reply to a customer",
  post: "Post",
  daily_summary: "Sales summary",
  books_sheet: "Books to Google Sheets",
};

export function jobKindText(kind: string): string {
  return Object.hasOwn(JOB_KINDS, kind) ? JOB_KINDS[kind]! : kind;
}

/// How a job stands, as a tag. A state a newer API sends is shown as it is.
export function jobEndingTag(ending: WorkerJobEnding, ownerName: string): { label: string; className: string } {
  switch (ending.state) {
    case "running":
      return { label: "Running", className: "tag run" };
    case "done":
      return { label: "Done", className: "tag ok" };
    case "failed":
      return { label: "Failed", className: "tag err" };
    case "awaiting_owner":
      return { label: `Waiting for ${ownerName}`, className: "tag warn" };
    case "handed_over":
      return { label: `Passed to ${memberName(ending.to)}`, className: "tag" };
    case "cancelled":
      return { label: "Cancelled", className: "tag" };
    default:
      return { label: String((ending as { state?: unknown }).state ?? "Unknown"), className: "tag" };
  }
}

/// Why a job failed, in plain words. The job's own codes first; the attempt's (`budget`, `silent`, `deadline`) keep the
/// audit page's words, and any other code is shown as it is.
const JOB_REASONS: Readonly<Record<string, string>> = {
  not_connected: "The workspace's LINE connection to that customer is gone.",
  not_my_job: "It was not this member's job, and it could not be passed on.",
  empty_draft: "The model wrote nothing, so there is no draft.",
  not_configured: "No model is set up yet.",
  provider_error: "The model provider did not answer.",
  memory_unavailable: "What the team knows about the workspace could not be read.",
  payments_unavailable: "The workspace's recorded payments could not be read.",
  vault_unavailable: "The workspace's connections could not be read.",
  unknown: "It ended without saying why.",
};

export function jobReasonText(reason: string): string {
  return Object.hasOwn(JOB_REASONS, reason) ? JOB_REASONS[reason]! : auditReasonText(reason);
}

/// One line on how a job that did not simply finish stands, or null for one that did.
export function jobEndingNote(ending: WorkerJobEnding): string | null {
  switch (ending.state) {
    case "running":
      return "Still working on it.";
    case "failed":
      return jobReasonText(typeof ending.reason === "string" ? ending.reason : "unknown");
    case "awaiting_owner":
      return "Asked for an approval and stopped until it is answered.";
    case "handed_over":
      return `${memberName(ending.to)} has not taken it up yet.`;
    case "cancelled":
      return "It was stopped before it finished.";
    default:
      return null;
  }
}

/// What a draft is about: the message a reply answers and the day a summary covers, or null when it names neither.
export function jobAboutText(about: WorkerDraft["about"]): string | null {
  const parts: string[] = [];
  if (about?.messageId) parts.push(`Answers message ${about.messageId}`);
  if (about?.date) {
    parts.push(`Sales on ${Number.isNaN(Date.parse(about.date)) ? about.date : formatDate(new Date(about.date).toISOString())}`);
  }
  return parts.length === 0 ? null : parts.join(" · ");
}

/// What sending a reply would take. Never a way to send it from here: the owner approves a reply before anything is sent, and
/// the console has no button to propose or send one. Only a reply has such a note.
export function draftSendText(send: WorkerDraft["send"], ownerName: string): string | null {
  if (!send || send.kind !== "reply") return null;
  if (send.answer === "ask") {
    return `${ownerName} approves a reply before anything is sent.`;
  }
  if (send.answer === "draft_only") {
    return "The workspace's LINE connection is still in practice mode, so a reply can only be drafted for now.";
  }
  return null;
}

/// What the API said to reading a shop's jobs that read nothing: its own two 503s in words, and the console's usual
/// words for the rest.
export function draftsErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "drafts_unavailable") return draftsWords.unavailable;
    if (error.code === "shop_unavailable") return draftsWords.shopUnavailable;
  }
  return errorText(error);
}

/// The Connections page: one shop's site sign-ins and its outposts, as the vault lists them to an operator (`GET
/// /v1/admin/vault/sign-ins`, `GET /v1/admin/outposts`). The words follow what the owner reads in the desktop app's Customize ›
/// Connections where they say the same thing ("The site refused the saved password"), and say what an operator needs beyond it: who
/// reported a sign-in broken and when, and whether an outpost is online and when it last beat. No password is ever shown, because the
/// API never answers one. An action that changes something asks first, in the row, and the question names exactly what will happen.
/// Sentences that hold a name or a time are functions.
export const connectionsWords = {
  nav: "Connections",
  title: "Connections",
  intro:
    "Which sites this workspace's team can sign in to, and which machines run its browser. No password is ever shown here: the API never answers one. An outpost's credential is shown once, when you give it a new one.",
  /// The one line that says what this page cannot do, and who can.
  passwordNote:
    "To add a sign-in or give one a new password, the owner types it in their own app, under Customize › Connections. This console never takes a password.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading connections",
  noShops: "No workspaces yet.",
  /// The API could not reach the shop's vault: nothing is read, or a change may or may not have been made.
  saveUnavailable: "The API could not reach this workspace's vault, so nothing may have changed. Press Refresh to check, then try again.",

  // The shop's site sign-ins
  signInsTitle: (shop: string) => `Site sign-ins for ${shop}`,
  signInsLabel: (shop: string) => `${shop}'s site sign-ins`,
  signInsCount: (total: number, broken: number) =>
    `${countOf(total, "sign-in", "sign-ins")}${broken > 0 ? `, ${broken} broken` : ""}`,
  signInsLoading: "Loading the workspace's sign-ins",
  signInsEmpty: "No site sign-ins yet. The owner adds one in their own app, under Customize › Connections.",
  signInsUnavailable: "The API could not read this workspace's vault, so its sign-ins are not shown. Try again.",
  account: (username: string) => `Account ${username}`,
  addresses: (origins: string[]) => `Signs in only at ${listOf(origins)}.`,
  members: (members: string[]) => `May be used by ${listOf(members.map(connectionMemberName))}.`,
  /// A sign-in that is broken says so by whom and when, and what mends it. Only the owner can give the new password.
  brokenText: (by: string | null, at: string | null, now: number = Date.now()) =>
    `The site refused the saved password${at ? whenAfter(at, now) : ""}${by ? `, as ${connectionMemberName(by)} reported` : ""}. It works again once the owner gives a new password in their own app.`,
  lastUsed: (at: string | null, by: string | null, now: number = Date.now()) =>
    at === null ? "Never used." : `Last used${by ? ` by ${connectionMemberName(by)}` : ""}${whenAfter(at, now)}.`,
  /// The only thing the API says about a password: that one is set, and when.
  passwordSet: (at: string, now: number = Date.now()) => `Password set${whenAfter(at, now)}.`,
  whoButton: "Who may use it",
  whoLabel: (site: string) => `Change who may use ${site}`,
  removeButton: "Remove",
  removeSignInLabel: (site: string) => `Remove the sign-in to ${site}`,

  // Who may use a sign-in
  whoTitle: (site: string) => `Who may use ${site}?`,
  whoLegend: "Members who may use it",
  /// What saving would do, from who may use it now and who is ticked: said before anything is sent.
  whoEffect: (site: string, before: readonly string[], after: readonly string[]) => {
    if (after.length === 0) return "Choose at least one member. To stop everyone using it, remove the sign-in.";
    const added = after.filter((member) => !before.includes(member)).map(connectionMemberName);
    const removed = before.filter((member) => !after.includes(member)).map(connectionMemberName);
    if (added.length === 0 && removed.length === 0) return "That is who may use it now.";
    const parts: string[] = [];
    if (added.length > 0) parts.push(`${listOf(added)} may use ${site} from now on.`);
    if (removed.length > 0) {
      parts.push(`${listOf(removed)} can no longer use it, and anything they asked for and have not used yet is refused.`);
    }
    return parts.join(" ");
  },
  whoSave: "Save who may use it",
  whoYes: (members: readonly string[]) => `Let ${listOf(members.map(connectionMemberName))} use it`,
  whoNo: "Keep it as it is",
  whoSaving: "Saving",
  whoSaved: (site: string, members: readonly string[]) =>
    `Saved. ${listOf(members.map(connectionMemberName))} may use ${site} from now on.`,

  // Removing a sign-in
  removeSignInTitle: (site: string, username: string) => `Remove the sign-in to ${site} as ${username}?`,
  removeSignInEffect: (site: string) =>
    `The team can no longer sign in to ${site}. Its saved password is deleted from the vault, and a sign-in already asked for and not yet used is refused.`,
  removeSignInNote: "This cannot be undone. To use it again, the owner adds it again with its password, in their own app.",
  removeSignInYes: (site: string) => `Remove ${site}`,
  removeSignInNo: "Keep it",
  removing: "Removing",
  signInRemoved: (site: string) => `Removed the sign-in to ${site}. The team can no longer sign in there.`,

  // The shop's outposts
  outpostsTitle: (shop: string) => `Outposts for ${shop}`,
  outpostsLabel: (shop: string) => `${shop}'s outposts`,
  outpostsCount: (total: number, online: number) =>
    `${countOf(total, "outpost", "outposts")}${total > 0 ? `, ${online} online` : ""}`,
  outpostsLoading: "Loading the workspace's outposts",
  outpostsEmpty:
    "No outposts yet. The owner's desktop app registers their Mac as one. A cloud outpost is registered by an operator with POST /v1/admin/outposts.",
  outpostsUnavailable: "The API could not read this workspace's vault, so its outposts are not shown. Try again.",
  /// What an outpost is, as the owner's app says it. A kind this console does not know yet is shown as it is.
  kindOf: (kind: string) => (kind === "this_mac" ? "A Mac with the app" : kind === "cloud" ? "A cloud outpost" : kind),
  registered: (at: string, now: number = Date.now()) => `Registered${whenAfter(at, now)}.`,
  heartbeat: (at: string | null, now: number = Date.now()) =>
    at === null ? "It has not sent a heartbeat yet." : `Last heartbeat${whenAfter(at, now)}.`,
  asleepNote: "Work for it waits until it wakes.",
  credentialButton: "New credential",
  credentialLabel: (name: string) => `New credential for ${name}`,
  removeOutpostLabel: (name: string) => `Remove the outpost ${name}`,

  // Giving an outpost a new credential
  credentialTitle: (name: string) => `Give ${name} a new credential?`,
  credentialEffect: (name: string) =>
    `The old credential stops working at once, and ${name} is asleep until whoever runs it starts it with the new one.`,
  credentialNote: "The new credential is shown once. Nothing keeps it, so copy it before you leave this page.",
  credentialYes: (name: string) => `Give ${name} a new credential`,
  credentialNo: "Keep the old one",
  credentialMaking: "Making it",
  /// The box that shows it, once.
  credentialReady: (name: string) => `The new credential for ${name}`,
  credentialField: "Credential",
  credentialCopy: "Copy",
  credentialCopyWhat: "the new credential",
  credentialOnce:
    "Shown once. Copy it now and give it to whoever runs this outpost: nothing here keeps it, and it cannot be shown again. It is forgotten when you press Done or leave this page.",
  credentialDone: "Done",
  /// Said in the list, where a credential is never written: that one was made, not what it is.
  credentialMade: (name: string) => `A new credential was made for ${name}. The old one no longer works.`,

  // Removing an outpost
  removeOutpostTitle: (name: string) => `Remove ${name}?`,
  removeOutpostEffect: (name: string) =>
    `${name} stops working for this workspace at once: its credential no longer works, and any step waiting for it is refused.`,
  removeOutpostNote: "It must be registered again to work.",
  removeOutpostYes: (name: string) => `Remove ${name}`,
  removeOutpostNo: "Keep it",
  /// What the API's own answer says it did: the steps it refused and the permissions to sign in that it used up, said only when
  /// there were any.
  outpostRemoved: (name: string, shop: string, answer: Pick<OutpostRemoval, "stepsRefused" | "grantsRefused">) => {
    const parts = [`Removed. ${name} no longer works for ${shop}.`];
    const { stepsRefused: steps, grantsRefused: grants } = answer;
    if (steps > 0) parts.push(`${countOf(steps, "step", "steps")} waiting for it ${steps === 1 ? "was" : "were"} refused.`);
    if (grants > 0) {
      parts.push(`${countOf(grants, "sign-in permission", "sign-in permissions")} it held, not yet used, ${grants === 1 ? "was" : "were"} cancelled.`);
    }
    return parts.join(" ");
  },
} as const;

const CONNECTION_MEMBER_NAMES: Readonly<Record<string, string>> = { nam: "Nam", pim: "Pim", ton: "Ton", kit: "Kit" };

/// A member who may use a sign-in, as people say them: "Nam". One this console does not know yet is shown as the API sent it.
/// (`memberName` knows only the three who run as workers; a sign-in may also name Kit, who runs commands.)
export function connectionMemberName(member: string): string {
  return Object.hasOwn(CONNECTION_MEMBER_NAMES, member) ? CONNECTION_MEMBER_NAMES[member]! : member;
}

/// How a sign-in stands, as a tag. A state a newer API sends is shown as it is.
export function signInTag(state: string): { label: string; className: string } {
  switch (state) {
    case "working":
      return { label: "Working", className: "tag ok" };
    case "broken":
      return { label: "Broken", className: "tag err" };
    default:
      return { label: state, className: "tag" };
  }
}

/// Whether an outpost is online, as a tag. It is online while its last heartbeat is under 90 seconds old, which the API decides.
export function outpostTag(status: string): { label: string; className: string } {
  switch (status) {
    case "online":
      return { label: "Online", className: "tag ok" };
    case "asleep":
      return { label: "Asleep", className: "tag warn" };
    default:
      return { label: status, className: "tag" };
  }
}

/// The two vault refusals that mean the list this page shows is out of date: the sign-in or the outpost is already gone.
export const CONNECTIONS_MOVED_ON: ReadonlySet<string> = new Set(["sign_in_not_found", "outpost_not_found"]);

/// What went wrong with reading or changing a shop's vault, in the page's words, and the console's usual words for the rest. A 503
/// `vault_unavailable` on a change does not say whether it was made, so the words say so. A refusal that says the list moved on is
/// followed by the page reading the list again.
export function connectionsErrorText(error: unknown, what: "sign-ins" | "outposts" | "change"): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "vault_unavailable":
        return what === "sign-ins" ? connectionsWords.signInsUnavailable
          : what === "outposts" ? connectionsWords.outpostsUnavailable
            : connectionsWords.saveUnavailable;
      case "sign_in_not_found":
        return "That sign-in is already gone. The list was refreshed.";
      case "outpost_not_found":
        return "That outpost is already gone. The list was refreshed.";
      case "invalid_members":
        return `Choose who may use it: one or more of ${listOf(SIGN_IN_MEMBERS.map(connectionMemberName))}.`;
    }
  }
  return errorText(error);
}

/// The Routines page: what Buddy's team does for one shop on its own schedule (docs/pilot-api.md, "Routines"), as the operator's routes
/// list it: the team's state, and each routine with whose job it is, when it runs, its next run in Bangkok time or why there is none,
/// whether it asks the owner first, the template it came from and how its last run ended. A routine only ever makes a draft for the
/// owner to read, so nothing on the page sends anything. An action that changes something asks first, in its row, and the question
/// names exactly what will happen; making a routine has a form of its own (`makeRoutineWords`). Sentences that hold a name or a time
/// are functions.
export const routinesWords = {
  nav: "Routines",
  title: "Routines",
  intro:
    "What Manut's team does for this workspace on its own schedule, with each routine's next run in Bangkok time. A routine only makes a draft for the owner to read: nothing it does is sent, posted or paid without the owner's yes.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading routines",
  noShops: "No workspaces yet.",
  /// The routes' own refusals, and the page's reading of them. The shop is not one of the pilot's: nothing is read or changed for it.
  notAShop: "This is not one of the pilot's workspaces, so it has no routines. It may have been deleted.",
  shopUnavailable: "The API could not read this workspace's record, so it cannot say whether it is a pilot workspace. Nothing was changed. Try again.",
  readUnavailable: "The API could not read this workspace's routines, so they are not shown. Try again.",
  changeUnavailable: "The API could not reach this workspace's routines, so nothing may have changed. Press Refresh to check, then try again.",
  routineGone: "That routine is already gone. The list was refreshed.",
  removing: "Removing",

  // The shop's team
  teamTitle: (shop: string) => `Team for ${shop}`,
  teamLoading: "Loading the workspace's team",
  teamOn: "Everyone is on.",
  /// Since when everyone has been paused, and what that stops. A time that is not one is left out.
  teamPaused: (since: string | null, now: number = Date.now()) => `Everyone is paused${since ? sinceText(since, now) : ""}.`,
  teamPausedEffect:
    "Nothing new starts for this workspace: no routine runs, and a job an operator starts, or the owner's ask for a month of the books, is refused.",
  /// Which members are on. A shop made from a template may have fewer than all three, and a routine that is one member's job does not
  /// run while that member is off.
  membersOn: (members: readonly string[]) => {
    const off = (["nam", "pim", "ton"] as const).filter((member) => !members.includes(member));
    const names = (list: readonly string[]) => listOf(list.map(memberName));
    const on = members.length === 0 ? "Nobody is on." : `${names(members)} ${members.length === 1 ? "is" : "are"} on.`;
    if (off.length === 0) return on;
    return `${on} ${names(off)} ${off.length === 1 ? "is" : "are"} off, because the workspace's template turned on fewer members, so a routine that is their job does not run.`;
  },
  pauseTeamButton: "Pause everyone",
  pauseTeamLabel: (shop: string) => `Pause everyone for ${shop}`,
  resumeTeamButton: "Resume",
  resumeTeamLabel: (shop: string) => `Resume the team for ${shop}`,

  // Pausing and resuming the team
  pauseTeamTitle: (shop: string) => `Pause everyone for ${shop}?`,
  pauseTeamEffect:
    "Nothing new starts for this workspace while everyone is paused: no routine runs, and a job an operator starts, or the owner's ask for a month of the books, is refused. A job already started is not stopped.",
  pauseTeamNote: "Each routine keeps its own setting, so Resume puts everything back as it was. A run that would have started is written down as skipped.",
  pauseTeamYes: "Pause everyone",
  pauseTeamNo: "Keep everyone on",
  pausing: "Pausing",
  teamPausedDone: (shop: string) => `Paused everyone for ${shop}. Nothing new starts until the team is resumed.`,
  resumeTeamTitle: (shop: string) => `Resume the team for ${shop}?`,
  resumeTeamEffect:
    "Routines that are on run again from their next time, and a job can be started again. A run that was skipped while everyone was paused is not made up.",
  resumeTeamNote: "A routine that is paused itself stays paused.",
  resumeTeamYes: "Resume everyone",
  resumeTeamNo: "Keep everyone paused",
  resuming: "Resuming",
  teamResumedDone: (shop: string) => `Resumed the team for ${shop}. Routines that are on run again from their next time.`,

  // The shop's routines
  routinesTitle: (shop: string) => `Routines for ${shop}`,
  routinesLabel: (shop: string) => `${shop}'s routines`,
  routinesCount: (total: number, paused: number) => `${countOf(total, "routine", "routines")}${paused > 0 ? `, ${paused} paused` : ""}`,
  routinesLoading: "Loading the workspace's routines",
  routinesEmpty:
    "No routines yet. A workspace made from a template starts with the template's routines, each paused. Make one with the form below.",
  /// Whose job each run is. Not "done by", which beside a Failed tag reads as if the job had been done.
  jobOf: (member: string) => `${memberName(member)}'s job.`,
  /// The trigger in the API's own words. A routine that runs in another zone than the shop's says which, since its times are that zone's.
  when: (routine: Pick<Routine, "when" | "timeZone">) => {
    const words = routine.when || "Its timing could not be read.";
    return routine.timeZone === "Asia/Bangkok" ? words : `${words} (${routine.timeZone})`;
  },
  /// Whether it asks the owner first, which the API forces for a reply, a send, a payment and a deletion.
  asksFirst: (asks: boolean) => (asks ? "Asks the owner first." : "Does not ask first: it only makes a draft for the owner to read."),
  /// The template it came from, by name when the console knows it, and as the API sent it when not.
  fromTemplate: (name: string) => `Made from the ${name} template.`,
  neverRan: "Has not run yet.",
  /// When the run was meant for, which is never when its alarm came.
  lastRun: (instant: string, now: number = Date.now()) =>
    Number.isNaN(Date.parse(instant)) ? "Last run." : `Last run was meant for ${meantFor(instant, now)}.`,
  pauseButton: "Pause",
  resumeButton: "Resume",
  removeButton: "Remove",
  pauseLabel: (name: string) => `Pause the routine ${name}`,
  resumeLabel: (name: string) => `Resume the routine ${name}`,
  removeLabel: (name: string) => `Remove the routine ${name}`,

  // Pausing a routine
  pauseTitle: (name: string) => `Pause ${name}?`,
  pauseEffect: (routine: Pick<Routine, "name" | "waitsFor">) =>
    `${routine.name} stops running at once, and nothing else about it changes.${routine.waitsFor ? "" : " Each time it would have run, a skipped run is written down, saying the routine was paused."}`,
  pauseYes: (name: string) => `Pause ${name}`,
  pauseNo: "Keep it on",
  paused: (name: string) => `Paused ${name}. It will not run until it is resumed.`,

  // Resuming a routine
  resumeTitle: (name: string) => `Turn ${name} back on?`,
  /// What resuming does, and what will still keep it from running, said before anything is sent.
  resumeEffect: (routine: Pick<Routine, "name" | "member" | "waitsFor">, team: Team) => {
    const still = noNextReasons({ paused: false, member: routine.member, ...(routine.waitsFor ? { waitsFor: routine.waitsFor } : {}) }, team);
    return `${routine.name} runs again from its next time, which is worked out from now. A run it skipped while it was paused is not made up.${still.length > 0 ? ` It will still not run: ${listOf(still)}.` : ""}`;
  },
  resumeNote: "Each run still reads the switches and the owner's consent first.",
  resumeYes: (name: string) => `Resume ${name}`,
  resumeNo: "Keep it paused",
  /// What the API answered: the routine's next run, worked out from now, or why it has none.
  resumed: (routine: Routine, team: Team, now: number = Date.now()) =>
    `Resumed ${routine.name}. ${nextRunText(routine, team, now)}`,

  // Removing a routine
  removeTitle: (name: string) => `Remove ${name}?`,
  removeEffect: (name: string) => `${name}, its runs and its clock go at once, and it will not run again. The audit log keeps how each of its runs ended.`,
  removeNote: "This cannot be undone. To have it again, make it again with the form below.",
  removeYes: (name: string) => `Remove ${name}`,
  removeNo: "Keep it",
  removed: (name: string) => `Removed ${name}. Its runs and its clock are gone.`,
} as const;

/// "since 10:00 today" or "since 22 November at 10:00": since when the team has been paused.
function sinceText(iso: string, now: number): string {
  if (Number.isNaN(Date.parse(iso))) return "";
  return dayOffset(iso, now) === 0 ? ` since ${formatClock(iso)} today` : ` since ${formatDate(iso)} at ${formatClock(iso)}`;
}

/// "10:00 today" or "23 November at 10:00": the instant a run was meant for.
function meantFor(iso: string, now: number): string {
  return dayOffset(iso, now) === 0 ? `${formatClock(iso)} today` : `${formatDate(iso)} at ${formatClock(iso)}`;
}

/// Why a routine has no next run, in the order the API decides it (`routineView` in apps/api/src/routine-setup.ts): it is paused,
/// everyone is paused, its member is not on the team, or it waits on a stock feed, which Manut AI does not have yet. All that apply
/// are said, since mending one leaves the others.
export function noNextReasons(routine: Pick<Routine, "paused" | "member" | "waitsFor">, team: Team): string[] {
  const reasons: string[] = [];
  if (routine.paused) reasons.push("this routine is paused");
  if (team.paused) reasons.push("everyone is paused");
  if (!team.members.includes(routine.member)) reasons.push(`${memberName(routine.member)} is not on this workspace's team`);
  if (routine.waitsFor === "stock_feed") reasons.push("it waits for a stock feed, which Manut AI does not have yet");
  return reasons;
}

/// When a routine runs next, in Bangkok time, or why it does not: "Next run at 08:00." "No next run: this routine is paused." A
/// routine with no next run and no reason the API gives is said so, never left blank.
export function nextRunText(routine: Pick<Routine, "next" | "paused" | "member" | "waitsFor">, team: Team, now: number = Date.now()): string {
  if (routine.next !== null && !Number.isNaN(Date.parse(routine.next))) return `Next run ${whenText(routine.next, now)}.`;
  const reasons = noNextReasons(routine, team);
  return reasons.length > 0 ? `No next run: ${listOf(reasons)}.` : "No next run is set.";
}

/// Whether a routine is on, as a tag.
export function routineTag(paused: boolean): { label: string; className: string } {
  return paused ? { label: "Paused", className: "tag warn" } : { label: "On", className: "tag ok" };
}

/// Whether the team is on, as a tag.
export function teamTag(paused: boolean): { label: string; className: string } {
  return paused ? { label: "Paused", className: "tag warn" } : { label: "On", className: "tag ok" };
}

/// How a run ended, as a tag. A status a newer API sends is shown as it is.
export function runTag(status: string): { label: string; className: string } {
  switch (status) {
    case "done":
      return { label: "Done", className: "tag ok" };
    case "failed":
      return { label: "Failed", className: "tag err" };
    case "skipped":
      return { label: "Skipped", className: "tag" };
    case "missed":
      return { label: "Missed", className: "tag warn" };
    case "running":
      return { label: "Running", className: "tag run" };
    default:
      return { label: status, className: "tag" };
  }
}

/// The words for the codes only a routine's run says: what the runner could not read, and the job's refusals. Every other code is the
/// audit log's or the Drafts page's, which say why a run was held (`routine_paused`, `team_paused`, `member_off`, `not_counted_in`),
/// refused by a switch or by consent (`routines_off`, `cloud_off`, `consent_required`), had nothing to do (`nothing_to_answer`) or
/// failed. A code none of them knows is shown as it is.
const RUN_REASONS: Readonly<Record<string, string>> = {
  messages_unavailable: "The workspace's customer messages could not be read.",
  message_unavailable: "The customer message could not be read.",
  message_not_found: "The customer message was not found.",
  shop_unavailable: "The workspace's record could not be read.",
  shop_not_found: "The workspace was not found.",
  failed: "The job failed without a reason it could name.",
};

/// Why a run ended as it did, in plain words.
export function routineReasonText(reason: string): string {
  return Object.hasOwn(RUN_REASONS, reason) ? RUN_REASONS[reason]! : jobReasonText(reason);
}

/// What happened to a routine's latest run, said after its tag. A run says how it ended and, when it carries one, why: a skipped run is
/// never left without its reason, and a missed one, which never has one, says what makes a run missed.
export function runText(run: Pick<RoutineRun, "status" | "reason">): string {
  if (typeof run.reason === "string" && run.reason !== "") return routineReasonText(run.reason);
  switch (run.status) {
    case "done":
      return "It made a draft for the owner to read, on the Drafts page.";
    case "missed":
      return "Its alarm came more than 15 minutes late, so it was not run.";
    case "running":
      return "It started and has not said how it ended.";
    case "failed":
      return routineReasonText("unknown");
    case "skipped":
      return "It was not run.";
    default:
      return "";
  }
}

/// The routine that was changed was removed by someone else: the list this page shows is out of date, and is read again.
export const ROUTINES_MOVED_ON: ReadonlySet<string> = new Set(["not_found"]);

/// What went wrong with reading or changing a shop's routines, in the page's words, and the console's usual words for the rest. A 503
/// `routines_unavailable` on a change does not say whether it was made, so the words say so; `shop_unavailable` is raised before
/// anything is written, so they say nothing was changed. A refusal that says the list moved on is followed by the page reading it again.
export function routinesErrorText(error: unknown, what: "read" | "change"): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "routines_unavailable":
        return what === "read" ? routinesWords.readUnavailable : routinesWords.changeUnavailable;
      case "shop_unavailable":
        return routinesWords.shopUnavailable;
      case "shop_not_found":
        return routinesWords.notAShop;
      case "not_found":
        return routinesWords.routineGone;
    }
  }
  return errorText(error);
}

/// What each kind of routine is, in the words the form offers it in, and one line under it that says what it is for and whether it always
/// asks the owner first (`mustAskFirst` in `@manut/routine-rules`: a reply, a send, a payment and a deletion do, and a brief and a draft,
/// which only the owner sees, may be made to ask).
const ROUTINE_ACTIONS: Readonly<Record<RoutineAction, { label: string; help: string }>> = {
  brief: { label: "Brief the owner", help: "A summary for the owner to read. It only reaches the owner, so asking first is your choice." },
  draft: { label: "Draft something", help: "Something written for the owner to read. It only reaches the owner, so asking first is your choice." },
  reply: { label: "Reply to a customer", help: "An answer to a customer's message. It always asks the owner first." },
  send: { label: "Send something out", help: "A post or a message that goes out. It always asks the owner first." },
  pay: { label: "Pay something", help: "A payment. It always asks the owner first." },
  delete: { label: "Delete something", help: "A deletion. It always asks the owner first." },
};

/// What a kind of routine is called in the form, or the code as it is for one this console does not know.
export function routineActionText(action: string): string {
  return Object.hasOwn(ROUTINE_ACTIONS, action) ? ROUTINE_ACTIONS[action as RoutineAction].label : action;
}

/// The Make a routine form on the Routines page (MakeRoutineForm.tsx; docs/pilot-api.md, "Routines"): the routine's name, whose job it
/// is, what it does, when it runs, in which zone, and whether it asks the owner first. Before anything is sent the form says the routine
/// back in the API's own words (`describeTrigger`, and its next run from `nextRun`) in a question, as the page's other changes do. A
/// refusal is said beside the field it is about; the codes with no field of their own are said above the form. Sentences that hold a
/// name, a shop or a time are functions.
export const makeRoutineWords = {
  title: (shop: string) => `Make a routine for ${shop}`,
  intro:
    "A routine does its work on its own schedule. Each run only makes a draft for the owner to read: nothing it does is sent, posted or paid without the owner's yes. A new routine starts switched on.",

  nameLabel: "Name",
  nameHelp: "What the owner sees it called, from 1 to 80 characters.",

  memberLegend: "Whose job is it?",
  memberHelp:
    "Each member does only some kinds of work: Nam replies to customers, Pim drafts and sends posts, and Ton briefs the owner, drafts, sends, pays and deletes.",
  /// A member as the form offers them: their name and their part.
  member: (member: string) => {
    const role = memberRole(member);
    return role ? `${memberName(member)}, ${role}` : memberName(member);
  },

  actionLabel: "What it does",
  /// The line under the chosen kind of work.
  actionHelp: (action: string) => (Object.hasOwn(ROUTINE_ACTIONS, action) ? ROUTINE_ACTIONS[action as RoutineAction].help : ""),
  action: routineActionText,

  kindLabel: "When it runs",
  kinds: {
    daily: "Every day at a time",
    weekly: "On chosen weekdays at a time",
    monthly: "On a day of the month at a time",
    window: "In a window of the day",
    stockBelow: "When stock drops under a number",
  },
  atLabel: "Time of day",
  timeHelp: "On a 24-hour clock, like 08:00 or 21:30, in the time zone below.",
  weekdaysLegend: "On these days",
  weekdaysHelp: "Choose at least one.",
  /// Indexed by routine-rules' own number for the day, which counts Sunday as 0.
  weekdayNames: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  dayLabel: "Day of the month",
  dayNone: "Choose a day",
  dayLast: "The last day of the month",
  dayHelp: "Days after the 28th are left out because not every month has them: choose the last day for those.",
  fromLabel: "From",
  toLabel: "To",
  windowHelp: "A window runs once a day, at its start. It may cross midnight, like 21:00 to 08:00. Times are on a 24-hour clock, in the time zone below.",
  thresholdLabel: "Stock drops under",
  thresholdHelp: "A whole number from 1 up. Stock levels are not connected yet, so this routine waits until they are.",

  zoneLabel: "Time zone",
  zoneHelp: "Every time above is in this zone. Asia/Bangkok, unless the workspace runs on another.",

  asksLabel: "Ask the owner first",
  /// Under the box, for work the owner may or may not want to be asked about, and for work that is always asked about.
  asksOptional: "A brief or a draft only reaches the owner, so asking first is your choice.",
  asksLocked: "Always on for a reply, a send, a payment and a deletion, so it cannot be turned off.",

  submit: "Make routine",

  // The question, before anything is sent: the routine in the API's own words.
  questionTitle: (name: string, shop: string) => `Make ${name} for ${shop}?`,
  does: (action: string) => `What it does: ${routineActionText(action)}.`,
  startsOn:
    "It starts switched on. Each run still reads the switches and the owner's consent first, and only makes a draft for the owner to read.",
  /// A stock routine has no clock: it waits for stock levels, which Manut AI cannot read yet (the API's `waitsFor: "stock_feed"`).
  stockWaits: "It waits until stock levels are connected: Manut AI has no stock feed yet, so it does not run before then.",
  yes: (name: string) => `Make ${name}`,
  no: "Keep editing",
  making: "Making",
  /// What the API answered, in the list's own words: when it runs and its next run, or why it has none.
  made: (routine: Routine, team: Team, now: number = Date.now()) =>
    `Made ${routine.name}. ${routinesWords.when(routine)}. ${nextRunText(routine, team, now)}`,

  // What was refused, in words
  /// A refusal of the shop's own limit has no field.
  full: (shop: string) => `${shop} already has ${MAX_ROUTINES} routines, which is the most a workspace may have. Remove one, then make this one. What you typed is kept.`,
  /// The API could not say whether the routine was written, so making it again could make it twice.
  unsure: "The API could not reach this workspace's routines, so this routine may or may not have been made. Press Refresh and look at the list before making it again.",
  noAnswer: "Could not reach the API. This routine may or may not have been made: press Refresh and look at the list before making it again.",
  clockUnavailable: "The API could not set this routine's clock, so nothing was made. What you typed is kept. Try again.",
} as const;

/// Why a field was refused, in words, beside that field. Every code the API says of one field is here (`RoutineRefusal` in
/// `@manut/routine-rules` and `BuildRefusal` in apps/api/src/routine-setup.ts; a test reads both); `invalid_id` is the one it cannot say,
/// since the API gives a routine its own id. `wrong_member` names who it is about, and what that member does.
export const MAKE_REFUSALS: Readonly<Record<string, (about: { member: string; action: string }) => string>> = {
  invalid_name: () => "A name takes 1 to 80 characters, not counting spaces at either end.",
  invalid_action: () => "Choose what it does from the list.",
  invalid_time_zone: () => "That is not a time zone the API knows. Write one like Asia/Bangkok or Asia/Tokyo.",
  invalid_trigger: () => "Choose when it runs.",
  invalid_time: () => "Write the time as two digits, a colon and two digits on a 24-hour clock, like 08:00 or 21:30.",
  invalid_weekdays: () => "Choose at least one day of the week.",
  invalid_day: () => "Choose a day from the 1st to the 28th, or the last day of the month.",
  invalid_window: () => "A window must start and end at different times. It may cross midnight, like 21:00 to 08:00.",
  invalid_threshold: () => "Write a whole number from 1 up, like 5.",
  must_ask_first: () => "A reply, a send, a payment and a deletion always ask the owner first, so this cannot be turned off.",
  unknown_member: () => "Choose Nam, Pim or Ton.",
  wrong_member: ({ member }) => {
    const work = Object.hasOwn(ROUTINE_WORK, member) ? ROUTINE_WORK[member as keyof typeof ROUTINE_WORK].map((action) => routineActionText(action)) : [];
    return `${memberName(member)} does not do that kind of work.${work.length > 0 ? ` ${memberName(member)} can: ${listOf(work.map((label) => label.toLowerCase()))}.` : ""}`;
  },
};

/// When a new routine next runs, said before it is made, as the list will say it. A stock routine says it waits until stock levels are
/// connected, and still says what else would keep it from running; any other is the page's own words for a next run, which is worked
/// out from the team as the API works it (`routineView` in apps/api/src/routine-setup.ts): none while everyone is paused or its member is
/// not on the team.
export function makeNextText(routine: Pick<Routine, "next" | "member" | "waitsFor">, team: Team, now: number = Date.now()): string {
  if (routine.waitsFor !== "stock_feed") return nextRunText({ next: routine.next, paused: false, member: routine.member }, team, now);
  const others = noNextReasons({ paused: false, member: routine.member }, team);
  return `${makeRoutineWords.stockWaits}${others.length > 0 ? ` It will also not run: ${listOf(others)}.` : ""}`;
}

/// What went wrong with making a routine that no field is to blame for, in words: the shop's limit, an answer the API did not give (so
/// the routine may or may not exist), a clock it could not set (so it does not), and the page's usual words for the rest. A refusal of
/// one field is said beside it (`MAKE_REFUSALS`), and never here.
export function makeErrorText(error: unknown, shop: string): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    if (error.status === 0) return makeRoutineWords.noAnswer;
    switch (error.code) {
      case "full":
        return makeRoutineWords.full(shop);
      case "routines_unavailable":
        return makeRoutineWords.unsure;
      case "clock_unavailable":
        return makeRoutineWords.clockUnavailable;
    }
  }
  return routinesErrorText(error, "change");
}

/// The Shops overview: every pilot shop on one page, from the routes the console already reads (the shop list, the pilot
/// gate, each shop's model spend and its audit log), with a link to each of the shop's other pages. A part that could not
/// be read is said so, with the shop it belongs to, and is never left out in silence.
export const shopsWords = {
  nav: "Workspaces",
  title: "Workspaces",
  intro:
    "Every pilot workspace at a glance: where its free trial stands, whether it has paid and is active, what its AI team has spent this month against the workspace's cap, and when its audit log last changed. Each row opens that workspace's other pages.",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading the workspaces overview",
  noShops: "No workspaces yet.",
  noShopsHint: "Add a workspace with POST /v1/admin/pilot/shops, then connect its LINE account.",
  tableLabel: "Every workspace",
  /// A shop its owner made in the app, with no operator (docs/pilot-api.md, "Making a shop of your own").
  selfServe: "Made by its owner",
  selfServeHelp: "Its owner made it in the app, signed in, with no operator. The pilot gate leaves it out unless an operator adds it.",
  unreadable: "Could not be read",
  nothingRecorded: "Nothing recorded",
  gateFailed: "The pilot gate could not be read, so trials, payments and activity are not shown. Try again.",
  parts: { usage: "model spend", audit: "audit log" },
  shopsFailed: (failures: { name: string; parts: string[] }[]) =>
    `Some workspaces could not be read in full: ${listOf(failures.map((failure) => `${failure.name} (${listOf(failure.parts)})`))}. Try again.`,
  columns: {
    shop: "Workspace",
    trial: "Trial",
    paid: "Paid",
    active: (day: number) => `Active on day ${day}`,
    activeUnknown: "Active",
    spend: "Model spend this month",
    audit: "Audit log last changed",
    open: "Open",
  },
  spendOf: (spentSatang: number, capSatang: number) => `${moneyText(spentSatang)} of ${moneyText(capSatang)}`,
  /// The pages a shop's row opens, in the order its links are laid out.
  open: {
    shop: "Workspace page", drafts: "Drafts", audit: "Audit", memory: "Memory", people: "People", model: "Model spend",
    connections: "Connections", routines: "Routines",
  },
  openLabel: (page: string, shop: string) => `${page} for ${shop}`,
} as const;

/// The Switches page (SwitchesView.tsx): every capability's kill switch, in the order the pilot turns them on
/// (docs/turning-on.md, "Turning on for Cohort A"). Each row says in one line what turning it on lets happen, and shows the
/// API's own name for it, which the docs use.
export const switchesWords = {
  nav: "Switches",
  title: "Switches",
  intro:
    "Every capability is off until it is turned on here. A switch acts at once, for every workspace on this API, with no deploy. " +
    "Each workspace's owner still has their own say: their consent, and their approval of every send. Turning a switch off " +
    "stops that work at once, which is how to halt it in a hurry.",
  rows: [
    { flag: "buddyChat", name: "Manut's chat",
      does: "Owners write to Manut from the app. Each message is one model call billed to the workspace's monthly cap, and " +
        "Manut answers only once the model key is set." },
    { flag: "officeCloud", name: "Cloud work",
      does: "The team works for workspaces in the cloud: Nam, Pim and Ton's drafts, routines' runs, and every decision an owner " +
        "makes on a reply link. Each workspace's consent to cloud work still applies." },
    { flag: "officeExternalWrites", name: "Writes that leave the app",
      does: "A reply sent on LINE, a form submitted, a sheet appended: each only after its owner approves it, and only once." },
    { flag: "officeInbound", name: "Messages in",
      does: "Customers' LINE messages reach each workspace's team. While it is off, LINE's deliveries are refused, and " +
        "so is the Verify button in LINE's console." },
    { flag: "ownerLine", name: "Owner messages on LINE",
      does: "Manut AI's own LINE account sends each linked owner a card for every reply waiting for them, and a morning " +
        "brief. While it is off, nothing is sent and link codes get no answer. Set Manut AI's LINE account first." },
    { flag: "officeRoutines", name: "Routines",
      does: "Routines run on their schedules. While it is off, each run is noted as skipped." },
    { flag: "stripePayments", name: "Stripe payment links",
      does: "The Pilot gate page makes a Stripe page for a workspace's subscription, paid by PromptPay or card, and Stripe's " +
        "confirmations are recorded as payments. Set Stripe's two keys first. The slip form works either way." },
    { flag: "shopFeed", name: "Live feed",
      does: "A connected desktop sees a change at a workspace within seconds, instead of at its next read a minute later." },
    { flag: "artifactLinks", name: "Artifact links",
      does: "Pages published as links that anyone with the link can open. Needs ARTIFACT_ORIGIN set as well." },
    { flag: "skillLinks", name: "Skill links",
      does: "Bundles of coding agent skills published as links. Needs Artifact links on too." },
    { flag: "chatLinks", name: "Chat links",
      does: "Read-only copies of a chat, shared as links that anyone with the link can open for seven days." },
    { flag: "officeSharing", name: "Sharing",
      does: "Release 4's sharing (OFC-21): people scoped, invited or shown shared work. Off until the owner opens Release 4." },
  ] as const satisfies readonly { flag: FeatureFlag; name: string; does: string }[],
  on: "On",
  off: "Off",
  turnOn: "Turn on",
  turnOff: "Turn off",
  turnOnLabel: (name: string) => `Turn on ${name}`,
  turnOffLabel: (name: string) => `Turn off ${name}`,
  askOn: (name: string) => `Turn on ${name}?`,
  askOff: (name: string) => `Turn off ${name}?`,
  onNote: "It takes effect at once, for every workspace on this API.",
  offNote: "What it allows stops at once. Nothing already done is undone.",
  keep: "Keep it as it is",
  turning: "Turning",
  changed: (name: string, on: boolean) => `${name} is ${on ? "on" : "off"} now.`,
  loading: "Reading the switches",
  /// A row's state while the switches are being read again, and once a read has failed: never the last read's on or off.
  reading: "Reading",
  notRead: "Not read",
  unread: (why: string) =>
    `The switches could not be read again, so none is shown as on or off until they are. ${why}`,
  readAgain: "Read again",
  anotherKey: "Enter another key",
  tryAgain: "Try again",
  refresh: "Refresh",
} as const;

/// Why the switches could not be read, or one could not be turned. A change that failed may have landed or not, so it says
/// that, and says nothing of where the switch stands: the rows show that only from a read that worked.
export function switchesErrorText(error: unknown, action: "read" | "write"): string {
  if (action === "write" && !isAuthError(error)) return `${errorText(error)} The switch may or may not have changed.`;
  return errorText(error);
}

/// Connecting a shop's LINE account (LineConnect.tsx; `POST /v1/admin/pilot/line-connections`). The owner hands over three
/// things from LINE Developers Console, and the API asks LINE for the rest with the token.
export const lineConnectWords = {
  /// The workspace page's first tab, where the connection is made. Customers' messages are not shown in the console, so this is all
  /// that is left of what the Messages tab was for.
  tab: "LINE account",
  title: "Connect the workspace's LINE account",
  again: "Connect again",
  againNote: "Connecting again replaces this connection: its webhook URL stops receiving, and its secrets are wiped.",
  help:
    "From LINE Developers Console, in the workspace's Messaging API channel: the Channel ID and the Channel secret on Basic " +
    "settings, and a long-lived channel access token issued on Messaging API. They go straight into the workspace's vault and " +
    "are never shown again.",
  channelId: "Channel ID",
  channelSecret: "Channel secret",
  token: "Channel access token (long-lived)",
  connect: "Connect",
  connecting: "Connecting",
  cancel: "Cancel",
  connected: "LINE is connected.",
  webhookLabel: "Webhook URL",
  webhookHelp:
    "Paste it into LINE Developers Console, Messaging API, Webhook URL, press Verify, and turn on Use webhook. Verify is " +
    "answered only while Messages in is on (Switches).",
  copyWhat: "the webhook URL",
  anotherKey: "Enter another key",
} as const;

/// Why a LINE account was not connected. In every case nothing was stored: the API asks LINE before it keeps anything, and
/// undoes a connection it could not finish.
export function lineConnectErrorText(error: unknown): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "line_token_rejected":
        return "LINE did not accept that channel access token. Check it, or issue a new long-lived one, and try again. " +
          "Nothing was saved.";
      case "line_unavailable":
        return "LINE could not be asked which account the token is for. Nothing was saved; try again in a minute.";
      case "invalid_request":
        return "Enter the Channel ID, the Channel secret and the channel access token as LINE shows them. Nothing was saved.";
      case "not_configured":
        return "This API has no public address set (PUBLIC_API_ORIGIN), so it cannot give LINE a webhook URL. Nothing was saved.";
      case "vault_unavailable":
      case "inbound_route_unavailable":
      case "shop_unavailable":
        return "The API could not keep the connection. Nothing was saved; try again.";
    }
  }
  return errorText(error);
}
