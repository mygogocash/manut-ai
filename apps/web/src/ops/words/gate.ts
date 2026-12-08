import { ApiError, type GateLeftOut, type GateStatus, type PilotGate } from "../../api";
import { formatBaht, formatDate, formatStamp } from "../../format";
import { errorText } from "./errors";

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
