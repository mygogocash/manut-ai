import type { ReportArea, ReportStuckAt, ReportType } from "@manut/report-rules";
import type { Fact as KeptFact } from "@manut/shop-memory";

/// The shapes in docs/pilot-api.md, word for word. Both sides build to that file, so a change here starts
/// there. Times are ISO 8601 strings in UTC; money is integer satang. A fact's times are the one exception: epoch
/// milliseconds, as `@manut/shop-memory` keeps them (see "Memory" there).

export type ApprovalState =
  | "proposed"
  | "approved"
  | "rejected"
  | "expired"
  | "dispatching"
  | "confirmed"
  | "failed"
  | "unknown"
  /// The request ended because the owner removed the team member who asked (item 373): nothing was sent.
  | "withdrawn";

export type ApprovalView = {
  shopName: string;
  memberName: string;
  memberRole: string;
  kind: "line.reply";
  customerName: string;
  customerMessage: string;
  replyText: string;
  state: ApprovalState;
  decidedAt?: string;
  /// The name the owner gave the helper who approved or declined this reply, when a helper did. Absent when the owner
  /// decided, wherever from: this is the owner's own page.
  decidedByHelper?: string;
  expiresAt: string;
  needsConsent: boolean;
};

/// Where the owner's confirmation of a shop's deletion stands. `deleting` means the owner said yes and the wipe has
/// not finished: it is running, or it stopped part way and the operator's same request finishes it.
export type DeletionState = "awaiting_owner" | "deleting" | "deleted" | "declined" | "expired";

/// What a deletion takes from a shop.
export type DeletionGoes = { messages: number; replies: number; payments: number; lineConnected: boolean };

/// A chat shared by link (gap-share-chat; docs/pilot-api.md, "Chat links"): the frozen copy `GET /v1/public/chats/{key}`
/// answers to anyone with the link. Times are milliseconds since the epoch. `cut` says the chat was longer than the copy,
/// which keeps its newest messages only. A message's `file` is a file's name, and only when the owner shared details.
export type SharedChatView = {
  title: string;
  createdAt: number;
  expiresAt: number;
  cut: boolean;
  messages: { from: "owner" | "buddy"; text: string; at: number; file?: string }[];
};

/// Who asked for a workspace deletion: the owner from Settings or account deletion, or the Manut AI team from the
/// console. Omitted when attribution is unknown (legacy superseded records or older API responses).
export type DeletionRequester = "owner" | "operator";

/// The link lifetime bucket in hours (1 hour for Settings mailed links, 24 hours for console or account-deletion
/// confirmations). Omitted when unknown.
export type DeletionLifetimeHours = 1 | 24;

/// The owner's deletion page. `goes` is counted afresh while the shop's data is there and, once it is gone, is what
/// the shop held when the request opened.
export type DeletionView = {
  shopName: string;
  goes: DeletionGoes;
  state: DeletionState;
  expiresAt: string;
  decidedAt?: string;
  requestedBy?: DeletionRequester;
  lifetimeHours?: DeletionLifetimeHours;
};

/// A shop's latest deletion request, as the shop list carries it. The link is re-minted on each read at the same
/// expiry.
export type DeletionRequest = {
  state: DeletionState;
  confirmUrl: string;
  expiresAt: string;
  decidedAt?: string;
};

/// A shop's deletion that started and has not finished: it is running, or it stopped part way. The same deletion
/// request finishes it, and the API keeps the shop on its list until it has. `shopRecord` is false once the deletion
/// has removed the shop's own record: the row then holds only its tenant and the name the deletion recorded, with no
/// owner name and no consent, and the shop can no longer be opened.
export type Deleting = { shopRecord: boolean };

export type Shop = {
  tenant: string;
  name: string;
  ownerName: string;
  lineConnectionId?: string;
  /// The shop template it was made from, when it was.
  template?: string;
  /// Its owner made it in the app, signed in, with no operator (docs/pilot-api.md, "Making a shop of your own").
  selfServe?: true;
  consent: boolean;
  deletion?: DeletionRequest;
  deleting?: Deleting;
  /// When the owner linked their LINE to Manut AI's account; absent while not linked. Who they are on LINE is
  /// never shown to operators.
  ownerLinkedAt?: string;
};

/// Where the owner's card about one reply stands on LINE (docs/pilot-api.md, "Owner messages on LINE"): being
/// pushed, taken by LINE, refused by LINE (nothing arrived), or not answered (it may have arrived).
export type OwnerCardState = "sending" | "sent" | "failed" | "unknown";

/// `reason` says why the latest push did not go through, as the API's code: `provider_429`, `provider_unreachable`,
/// `account_not_set` and so on. Every push for one reply carries the same retry key, so LINE shows the card once.
export type OwnerCard = {
  state: OwnerCardState;
  attempts: number;
  lastTriedAt: string;
  sentAt?: string;
  reason?: string;
};

/// Manut AI's own LINE Official Account, as operators see it: never its secrets.
export type OwnerLineAccount = {
  channelId: string;
  botUserId: string;
  /// The ID owners type to add the account as a friend, like "@manutai".
  basicId?: string;
  webhookUrl: string;
  connectedAt: string;
};

/// Whether owner messages on LINE are on (the `ownerLine` flag) and which account sends them.
export type OwnerLineStatus = { enabled: boolean; account: OwnerLineAccount | null };

export type NewOwnerLineAccount = {
  channelId: string;
  botUserId: string;
  channelSecret: string;
  channelAccessToken: string;
  basicId?: string;
};

/// A one-time code for a shop's owner: eight digits, answered once, working once for 30 minutes.
export type OwnerLinkCode = { code: string; expiresAt: string };

export type InboundMessage = {
  id: string;
  connectionId: string;
  lineUserId: string;
  displayName?: string;
  text: string;
  receivedAt: string;
  replyActionId?: string;
};

export type ReplyAction = {
  taskId: string;
  actionId: string;
  messageId: string;
  /// Omitted on the wire by `GET /v1/admin/pilot/actions` since item 332b; kept optional for practice fixtures.
  replyText?: string;
  state: ApprovalState;
  proposedAt: string;
  /// When the owner's approval link expires, sent directly by `GET /v1/admin/pilot/actions`.
  expiresAt?: string;
  decidedAt?: string;
  dispatchedAt?: string;
  /// Omitted on the wire by `GET /v1/admin/pilot/actions` since item 332b; kept optional for practice fixtures.
  approvalUrl?: string;
  /// The card about this reply sent to the owner on LINE, once one was tried.
  ownerCard?: OwnerCard;
};

export type Payment = {
  id: string;
  tenant: string;
  orderRef: string;
  amountSatang: number;
  promptPayId: string;
  slipNote?: string;
  confirmedAt: string;
};

/// The shop's own payment to Manut AI, recorded by an operator once the money is seen in Manut AI's bank account, or by
/// Stripe's webhook once Stripe confirms a payment link was paid (docs/pilot-api.md, "Stripe payment links"). `slipRef` is
/// the reference printed on the bank slip, or a Stripe payment's PaymentIntent id (`pi_…`); one slip is recorded once per
/// shop, whichever way it arrived. `source` and `checkoutId` are there only for a Stripe payment.
export type SubscriptionPayment = {
  id: string;
  tenant: string;
  amountSatang: number;
  slipRef: string;
  slipNote?: string;
  source?: "stripe";
  checkoutId?: string;
  confirmedAt: string;
};

export type NewSubscriptionPayment = {
  tenant: string;
  amountSatang: number;
  slipRef: string;
  slipNote?: string;
};

/// A Stripe payment link an operator made for a shop's subscription (`POST /v1/admin/pilot/subscription-checkouts`): Stripe's
/// own page, where the owner pays the gate's price by PromptPay or card, until `expiresAt`. Making one sends it to nobody.
export type CheckoutLink = {
  checkoutId: string;
  tenant: string;
  url: string;
  amountSatang: number;
  currency: string;
  createdAt: string;
  expiresAt: string;
};

/// "not_yet" before day 14, and on day 14 until a decision in its window arrives or the day ends.
export type ActiveOnDay14 = "yes" | "no" | "not_yet";

/// One shop in the Phase 1 gate (docs/pilot-api.md, "The pilot gate").
export type GateShop = {
  tenant: string;
  name: string;
  /// Null until the shop's LINE account is connected, which starts the trial.
  trialStartedAt: string | null;
  /// Today's day of the trial, counted on Bangkok's calendar from 1; null before it starts.
  day: number | null;
  /// Day 14 has passed. Only these shops are counted.
  trialEnded: boolean;
  paid: boolean;
  /// When the shop's subscription payments first reached the price.
  paidAt?: string;
  paidSatang: number;
  activeOnDay14: ActiveOnDay14;
  lastDecisionAt?: string;
  /// Its owner made it in the app, with no operator.
  selfServe?: true;
  /// Whether it is counted once its day 14 has passed: false for a shop its owner made that an operator has not added. An
  /// API from before shops could be made that way leaves it out, which reads as counted.
  inCohort?: boolean;
};

/// One of the gate's two shares: `percent` is rounded down, and null while no shop is counted. `met` compares the
/// exact counts with the line.
export type GateMeasure = { count: number; percent: number | null; thresholdPercent: number; met: boolean };

export type GateStatus = "not_enough_data" | "on_track" | "below_line";

/// A shop the gate leaves out and names instead of counting, and why (docs/pilot-api.md, "The pilot gate"). The one reason
/// is that its owner said yes to deleting its data, which takes it out of the count from that yes.
export type GateLeftOut = {
  tenant: string;
  name: string;
  reason: "deletion_confirmed";
  /// When its owner said yes, which is when it left the count.
  confirmedAt: string;
  /// When its deletion finished; absent until the API's record of it says so.
  deletedAt?: string;
};

export type PilotGate = {
  asOf: string;
  rules: { trialDays: number; priceSatang: number; activeWindowDays: number };
  shops: GateShop[];
  /// Shops left out, oldest yes first. An API from before shops were left out this way sends none, which reads as none.
  leftOut?: GateLeftOut[];
  cohort: { counted: number; paid: GateMeasure; active: GateMeasure; status: GateStatus };
};

/// `template` is a shop template's id (`GET /v1/admin/templates`); left out, the shop starts with none.
export type NewShop = { name: string; ownerName: string; template?: string };
export type CreatedShop = { tenant: string; name: string; ownerName: string; template?: string };

/// A shop template a new shop can start from, in the API's own words (`@manut/shop-templates`): the members it turns
/// on, its routines (each made paused until the owner turns it on), and what Buddy asks the owner in the first week.
export type ShopTemplate = {
  id: string;
  name: string;
  /// One line saying which shops it fits.
  fits: string;
  team: string[];
  routines: { when: string; does: string; asksFirst: boolean }[];
  questions: string[];
};

/// One first-week question and its answer as the team now knows it: the owner's fact, whose words are null once the
/// owner had the team forget it. `notUsed` is there only when the team keeps that fact but does not use it, because its
/// words, kept before item 364, look like they hold a password or a PIN, a card number or a full ID number (item 378): the
/// kind, as on `Fact`, never the words.
export type ShopQuestion = {
  id: string;
  text: string;
  answer: { factId: string; text: string | null; answeredAt: string; notUsed?: string } | null;
};
export type ShopQuestions = { tenant: string; template: string | null; questions: ShopQuestion[] };
export type NewAnswer = { tenant: string; questionId: string; text: string };

export type NewLineConnection = {
  tenant: string;
  channelId: string;
  /// The bot's own user id. Left out, the API asks LINE for it with the token (`GET /v2/bot/info`), which is what the
  /// console does: LINE's Developers Console shows a channel's id, secret and token, but not this.
  botUserId?: string;
  channelSecret: string;
  channelAccessToken: string;
};
export type CreatedLineConnection = { connectionId: string; webhookUrl: string };

/// The operator's switches (`GET` and `PUT /v1/admin/flags`; docs/turning-on.md): each capability's kill switch as the API
/// reads it now, the operator's own record where there is one and else the environment's default. Every one is off until
/// someone turns it on, and turning one off stops that work at once, with no deploy.
export type FeatureFlags = {
  officeCloud: boolean;
  officeRoutines: boolean;
  officeExternalWrites: boolean;
  officeInbound: boolean;
  officeSharing: boolean;
  shopFeed: boolean;
  artifactLinks: boolean;
  skillLinks: boolean;
  /// Chat links (docs/pilot-api.md, "Chat links"): read-only copies of a chat shared as links for seven days.
  chatLinks: boolean;
  buddyChat: boolean;
  /// Owner messages on LINE (docs/pilot-api.md, "Owner messages on LINE"): Manut AI's cards and morning brief to linked owners.
  ownerLine: boolean;
  /// Stripe payment links for the shop's subscription (docs/pilot-api.md, "Stripe payment links"): the Pilot gate page's
  /// Payment link, and Stripe's confirmations recorded as payments. The slip form works either way.
  stripePayments: boolean;
  /// Problem reports to the Manut team (`POST /v1/reports`, item 402): off until turned on.
  reports: boolean;
};
export type FeatureFlag = keyof FeatureFlags;

/// Aggregate counts kept for anonymous problem reports (`GET /v1/admin/reports`), preserved after 90-day text deletion.
export type AdminReportCounts = {
  version: number;
  total: number;
  byType: Record<string, number>;
  byArea: Record<string, number>;
  byStuckAt: Record<string, number>;
  byDay: Record<string, number>;
};

/// One anonymous problem report row shown in the operator console (`GET /v1/admin/reports`). Holds no IP, workspace id,
/// or device id, and every text field is untrusted plain data.
export type AdminReportItem = {
  version: number;
  seq: number;
  id: string;
  receivedAt: string;
  receivedAtMs: number;
  type: ReportType;
  area: ReportArea;
  stuckAt: ReportStuckAt;
  errorCode: string | null;
  appVersion: string;
  model: string | null;
  expected: string;
  happened: string;
  workaround: string;
};

export type AdminReportsQuery = {
  before?: string;
  limit?: number;
};

export type AdminReportsPage = {
  version: number;
  items: AdminReportItem[];
  counts: AdminReportCounts;
  nextCursor: string | null;
};

export type NewReply = { tenant: string; messageId: string; text: string };
export type ProposedReply = { taskId: string; actionId: string; approvalUrl: string; expiresAt: string };

export type NewPayment = {
  tenant: string;
  orderRef: string;
  amountSatang: number;
  promptPayId: string;
  slipNote?: string;
};

/// Everything stored for one shop, as the backend's tenant export answers it. Only the fields every export
/// has are named; the rest is kept exactly as the backend sent it, so a saved export is complete.
export type ShopExport = { tenant: string; exportedAt: string } & Record<string, unknown>;

/// `confirmName` must be the shop's exact name: a deletion cannot be undone, so an id pasted for the wrong
/// shop must delete nothing.
export type ShopDeletion = { tenant: string; confirmName: string };

export type DeletedShop = {
  tasksWiped: number;
  connectionsWiped: number;
  schedulesWiped: number;
  occurrencesWiped: number;
  sessionsWiped: number;
  /// Only for a shop that had a Google connection: how many were ended at Google before the vault forgot their tokens, and how
  /// many could not be (Google did not answer), which the owner removes in their Google account's settings.
  googleRevoked?: number;
  googleNotRevoked?: number;
  deletedAt: string;
};

/// The answer to deleting a live shop (202): nothing is deleted yet, and `confirmUrl` is the link to send the owner.
/// Asking again while that confirmation waits answers the same link.
export type AwaitingOwner = { status: "awaiting_owner"; confirmUrl: string; expiresAt: string };

/// Who an audit entry says acted: an operator by their Cloudflare Access identity (null for a service token, and in
/// practice mode), the shop's owner (through a link, or with the id of their signed-in device), a helper, a worker by
/// its attempt, an outpost (a machine that runs the team's browser) by its id, or Manut AI's own system.
export type AuditActor =
  | { kind: "operator"; email: string | null }
  | { kind: "owner"; id?: string }
  | { kind: "helper"; id: string }
  | { kind: "worker"; attemptId: string }
  | { kind: "outpost"; id: string }
  | { kind: "system" };

/// One entry of a shop's audit log (docs/pilot-api.md, "Audit log"): who did what and when, metadata only. `action`
/// and `outcome` are the contract's codes; a code this console does not know yet is shown as it is rather than
/// dropped, so they are kept as strings.
export type AuditEntry = {
  id: string;
  at: string;
  actor: AuditActor;
  action: string;
  /// Only ids: `taskId`, `actionId`, `messageId`, `attemptId`, `requestId`, `paymentId`, `connectionId`,
  /// `previousConnectionId`, `confirmationId`, `factId`, `inviteId`, `helperId`, `signInId`, `outpostId`, `stepId`,
  /// `grantId`.
  subject: Record<string, string>;
  outcome: string;
  reason?: string;
  amountSatang?: number;
  /// What the action counted, by fixed names (the webhook walk's page: `addresses`, `resealed`, `current`, `unreadable`,
  /// `remaining`).
  counts?: Record<string, number>;
};

/// How many entries the log could not write for the shop, and the last one's time and action.
export type AuditMissed = { count: number; lastAt: string; lastAction: string };

/// One page of a shop's log, newest first. `next` is the cursor for the page before it, null on the oldest page.
export type AuditPage = { tenant: string; entries: AuditEntry[]; next: string | null; missed: AuditMissed | null };

/// Which page to read: the entries before the cursor `before` (an entry's id), at most `limit` of them (1 to 200; the
/// API reads 50 when the console does not say).
export type AuditQuery = { before?: string; limit?: number };

/// What Buddy's team knows about a shop (docs/pilot-api.md, "Memory"). The facts, where each came from and the owner's
/// say over them are `@manut/shop-memory`'s own shapes, so the console, the practice-mode fake and the API cannot
/// disagree about them. The API adds `notUsed` on the way out to a fact the team keeps but does not use for its words (item
/// 378: kept before memory refused words that look like a password or a PIN, a card number or a full ID number), naming the
/// reason; it is never stored. Any value there, a reason this console does not know included, means the fact is not used.
export type Fact = KeptFact & { notUsed?: string };
export type { FactSource } from "@manut/shop-memory";

/// Every fact the team holds for the shop, waiting ones included and oldest first, and how many texts it was told to
/// forget. The fingerprints of those are never sent.
export type Memory = { tenant: string; facts: Fact[]; forgottenCount: number };

/// The owner's own fact, confirmed at once. `text` is 1 to 280 characters.
type NewFact = { tenant: string; text: string };

/// A fact the owner has a say over: "It's true" or Forget.
type FactRef = { tenant: string; id: string };

/// The owner's correction: new words for a fact.
type FactCorrection = { tenant: string; id: string; text: string };

/// The one account an invite or a helper is bound to (docs/pilot-api.md, "Helpers"): a LINE account id, compared exactly,
/// or an email, compared without case.
export type Identity = { kind: "line"; id: string } | { kind: "email"; address: string };

/// `expired` is an invite never used in its 7 days. The API reads it from the clock, so a pending invite turns expired
/// by itself.
type InviteStatus = "pending" | "used" | "revoked" | "expired";

export type InviteView = {
  id: string;
  /// The name the owner gave, carried to the helper who joins through the invite.
  name: string;
  identity: Identity;
  status: InviteStatus;
  createdAt: string;
  /// 7 days after `createdAt`.
  expiresAt: string;
  /// The link to copy, for a pending invite only, and only when the API can make links. Nothing sends it.
  inviteUrl?: string;
};

export type PeopleHelper = {
  id: string;
  name: string;
  identity: Identity;
  joinedAt: string;
  /// Sessions open now, one for each device signed in.
  devices: number;
};

/// Cover while the owner is away: `helperId` covers messages until `until`. It is `inForce` until that time exactly; after
/// it the cover stays on record, no longer in force, until an operator clears it.
export type AwayView = { helperId: string; name: string; until: string; inForce: boolean };

/// A note a helper passed on to the owner with a request they may not decide. `kind` is the request's approval-core kind;
/// a kind this console does not know yet is shown as it is, so it is kept a string.
type PassedOnItem = { requestId: string; kind: string; by: string; name: string; note: string; at: string };

/// The account linked as a shop's owner (docs/several-shops.md), as the people list shows it: the link's id, which the audit
/// log and the owner's decisions name; when the operator linked it; and how many devices have it signed in, one owner session
/// for each. Never the account's own identity.
export type OwnerAccountView = { id: string; linkedAt: string; devices: number };

/// `GET /v1/admin/people`: the owner with the account linked as theirs (`null` until the operator links one), the helpers,
/// every invite, the cover, the notes helpers passed on, and the helpers who were removed, so what they did in the activity
/// log still has their name.
export type People = {
  tenant: string;
  owner: { name: string; account: OwnerAccountView | null };
  helpers: PeopleHelper[];
  invites: InviteView[];
  away: AwayView | null;
  passedOn: PassedOnItem[];
  removed: { id: string; name: string }[];
};

/// `name` is 1 to 80 characters once trimmed.
type NewInvite = { tenant: string; name: string; identity: Identity };
type InviteRef = { tenant: string; inviteId: string };
type HelperRef = { tenant: string; helperId: string };
/// `until` is any time the API can read, in the future.
type NewAway = { tenant: string; helperId: string; until: string };

/// The invite as it now stands, and the link for the operator to copy: the API never sends it.
export type CreatedInvite = { invite: InviteView; inviteUrl: string };

/// What a removal did: the helper's sessions it ended, their pending invites it revoked (by id), and whether they were the
/// one covering.
export type HelperRemoval = { removed: string; sessionsEnded: number; invitesRevoked: string[]; coverEnded: boolean };

/// The code the owner's app shows (`XXXX-XXXX`), as the operator typed it, and the shop it links the owner's account to. The
/// API reads any case, with or without the dash or spaces, and O, I and L as 0, 1 and 1.
type NewOwnerLink = { tenant: string; code: string };

/// What linking answered: the link, which the people list then shows. The account itself is never named.
export type LinkedOwner = { tenant: string; ownerAccount: { id: string; linkedAt: string } };

/// What unlinking did: the link that ended, and how many of the account's sessions ended with it.
export type UnlinkedOwner = { tenant: string; unlinked: string; sessionsEnded: number };

/// `POST /v1/auth/email/code` answered: a code of six digits went to the email service for the address. The answer is the
/// same for every address, so it never says whether anyone knows it. `expiresIn` is how many seconds the code works (600),
/// and `resendIn` how many seconds until the address may have another (60).
export type EmailCodeSent = { sent: true; expiresIn: number; resendIn: number };

/// `POST /v1/auth/exchange` with `provider: "email"`. `deviceId` is 1 to 128 characters; the code is six digits.
type EmailExchange = { email: string; code: string; deviceId: string };

/// A signed-in session of the lifted auth, the same as Sign in with Apple's: the access token is sent as
/// `Authorization: Bearer <accessToken>` and lasts `expiresIn` seconds (3600). `tenant` is the identity's own,
/// `email:` and the address's SHA-256.
export type EmailSignIn = { accessToken: string; refreshToken: string; csrf: string; expiresIn: number; tenant: string };

/// A helper session for one shop (docs/people.md, "The helper's session"): `mhs1.` and the shop, 30 days, no refresh.
type HelperSession = { accessToken: string; expiresAt: string };

/// What a signed-in accept of an invite may hear (docs/pilot-api.md, "A helper's own routes"). Only `joined` and
/// `wrong_account` name the shop, and `wrong_account` says only which kind of account the invite is for, never its value.
export type JoinAnswer =
  | {
    answer: "joined";
    shop: { id: string; name: string; ownerName: string };
    helper: { id: string; name: string };
    session: HelperSession;
  }
  | { answer: "wrong_account"; shop: { name: string; ownerName: string }; invitedOn: "line" | "email" }
  | { answer: "already_used" }
  // The shop already has its three helpers; the invite stays as it was (item 237i).
  | { answer: "helper_limit" }
  | { answer: "expired" }
  | { answer: "revoked" }
  | { answer: "unknown" };

/// The two credentials an accept needs: the person's signed-in session, and the invite token from the link. The token
/// travels only in the body, as `{ token }`, never in a URL.
type InviteAcceptance = { accessToken: string; inviteToken: string };

/// The owner's web app (docs/web-app.md; docs/pilot-api.md, "The web app's session"). Its session lives in cookies the
/// API sets and the page cannot read, so nothing here carries or answers a credential.

/// A sign-in with a code sent by email, exactly as `POST /v1/web/sign-in` takes it.
type WebSignIn = { email: string; code: string };

/// One shop the signed-in person is in, as `POST /v1/web/shops` names it: its owner, the person's role there, the id their
/// decisions there name (the linked account's or the helper's), and whether a session for it is ready.
export type WebShop = {
  id: string;
  name: string;
  ownerName: string;
  role: "owner" | "helper";
  you: string | null;
  ready: boolean;
};

/// Who the browser's session is, as `POST /v1/web/shops` answers: signed in, with their shops; or signed out, with whether
/// signing in by email is on at all, so the app can say on opening that it is not.
export type WebSession = { signedIn: true; shops: WebShop[] } | { signedIn: false; emailSignIn: boolean };

/// Which of a shop's approvals to read: the ones still waiting, or the newest of the others.
export type WebApprovalsState = "open" | "recent";

/// A decision on one of a shop's requests: the request, and the option and revision the person saw.
export type WebDecision = { shop: string; requestId: string; optionId: string; seenRevision: number };

/// A helper handing the owner a request they may not decide, with a note of 1 to 500 characters. It decides nothing.
export type WebPassOn = { shop: string; requestId: string; note: string };

/// A message to the shop's lifelong conversation with Manut (item 342): the owner's words alone.
/// A text file may go with it (item 343): exactly `{ name, text }`, which the API masks and limits (docs/pilot-api.md, "Chat").
type WebCompanionSend = { shop: string; text: string; file?: { name: string; text: string }; characterId?: string };

/// Scopes accepted by `POST /v1/web/search` (item 348a; docs/pilot-api.md, "Search").
export type WebSearchScope = "all" | "approvals" | "chat" | "routines" | "memory";

/// Body fields for `POST /v1/web/search`: the words always ride in the JSON body, never a URL query string.
export type WebSearchInput = { shop: string; q: string; scope?: WebSearchScope; limit?: number };

/// A shop route's answer as the web routes pass it on: its status and its JSON body, which the app reads field by field
/// (src/app/asks.ts), since every answer of the decision route's table is one to show.
export type WebAnswer = { status: number; body: unknown };

/// A browser's push subscription as the workspace's notifications take it (item 349): its address on a push service and
/// the two keys a push is sealed with, as `PushSubscription.toJSON()` gives them.
export type WebPushSubscription = { endpoint: string; p256dh: string; auth: string };
/// The shop routes `webShop` may call (items 344a and 344b): the ones the Scheduled, Customize, Budget, Sites and Data controls
/// use, each exactly as docs/pilot-api.md's `/v1/web/*` table has it. A path outside this list cannot be written, so a control
/// cannot reach a route it was not built for (the team's, the chat's messages, consent).
export type WebShopRoute =
  | "GET /v1/web/routines"
  | "POST /v1/web/routines/pause"
  | "POST /v1/web/routines/resume"
  // A routine's removal is three steps, as a fact's is: the exact ask, the owner's one press, then the removal that consumes it.
  | "POST /v1/web/routines/removal"
  | "POST /v1/web/routines/removal/decision"
  | "POST /v1/web/routines/remove"
  | "POST /v1/web/routines/allowance"
  | "POST /v1/web/routines/allowance/revoke"
  | "GET /v1/web/memory"
  | "POST /v1/web/memory/remember"
  | "POST /v1/web/memory/confirm"
  | "POST /v1/web/memory/correct"
  | "POST /v1/web/memory/removal"
  | "POST /v1/web/memory/removal/decision"
  | "POST /v1/web/memory/forget"
  | "GET /v1/web/budget"
  // Sites and Data controls (item 344b): the owner's vault, Google, the workspace's export and a chat's three-step removal. The
  // account's deletion is not a workspace's route and has its own method (`webAccountDeletion`).
  | "GET /v1/web/vault/sign-ins"
  | "POST /v1/web/vault/sign-ins"
  | "POST /v1/web/vault/sign-ins/password"
  | "POST /v1/web/vault/sign-ins/members"
  | "POST /v1/web/vault/sign-ins/rename"
  | "POST /v1/web/vault/sign-ins/change"
  | "POST /v1/web/vault/sign-ins/remove"
  | "GET /v1/web/vault/outposts"
  | "POST /v1/web/vault/outposts/rename"
  | "POST /v1/web/vault/outposts/remove"
  | "GET /v1/web/google"
  | "POST /v1/web/google/connect"
  | "POST /v1/web/google/disconnect"
  | "POST /v1/web/google/books"
  | "GET /v1/web/tenant/export"
  | "GET /v1/web/chat/threads"
  | "POST /v1/web/chat/threads/removal"
  | "POST /v1/web/chat/threads/removal/decision"
  | "POST /v1/web/chat/threads/remove"
  | "GET /v1/web/team/characters"
  | "POST /v1/web/team/characters"
  | "POST /v1/web/team/characters/delete";

/// One call to a shop's route, as the person's session for that shop makes it. `fields` are the inner route's own fields, with
/// no `shop` (the client adds it, as the API strips it).
export type WebShopCall = { shop: string; route: WebShopRoute; fields?: Record<string, unknown> };

/// Who set a shop's monthly model cap, and when. `setBy` is the operator's Cloudflare Access email, and null for a
/// service token (and in practice mode, whose key has no identity).
export type ModelCapOverride = { capSatang: number; setAt: string; setBy: string | null };

/// Where a shop's cap comes from: an operator's override for that shop, or the default every shop without one gets.
type ModelCapSource = "override" | "default";

/// One model call as the meter records it (docs/model-gateway.md, "The metering record"). `at` is when its budget was
/// reserved. `millisatang` is the exact cost in thousandths of a satang, and `satang` is that rounded up, for reading.
/// Token counts are zero for a call that failed, could not be read or was abandoned. `outcome` is `ok`, `failed`,
/// `unreadable` or `abandoned`; a code this console does not know yet is shown as it is, so it is kept a string.
export type ModelCall = {
  id: string;
  at: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  millisatang: number;
  satang: number;
  outcome: string;
};

/// A reservation still open: a call in progress, counted against the cap at its worst case until it settles.
export type ModelHold = { callId: string; model: string; worstMillisatang: number; at: string; expiresAt: string };

/// Calls by how they ended, and `refused`: calls stopped at the cap, which never reached a provider.
export type ModelCounts = { ok: number; failed: number; unreadable: number; abandoned: number; refused: number };

/// A threshold a month's charged spend reached, as the API noted it (docs/model-gateway.md, "Alerts near the cap"):
/// `percent` is 80 (near the cap) or 100 (at it), `at` when it was noted, `capSatang` the cap it was measured against, and
/// the spend that reached it, rounded up and exact. Held reservations do not count. A raised cap takes off a threshold the
/// spend is back under, and the API notes it again when the spend reaches the new cap's.
export type ModelCrossing = { percent: number; at: string; capSatang: number; spentSatang: number; spentMillisatang: number };

/// One shop on the list of shops near or at their caps: the highest threshold its month has reached, and each crossing.
type ModelAlertShop = { tenant: string; percent: number; crossings: ModelCrossing[] };

/// `GET /v1/admin/model/alerts`: this Bangkok month's shops at their caps, then those near them, the latest to cross first
/// within each, across all shops, read from one record. `truncated` is true when the month had more than one read lists.
export type ModelAlerts = { month: string; shops: ModelAlertShop[]; truncated: boolean };

/// `GET /v1/admin/model/usage`: a shop's spend, cap and calls for one Bangkok month. Spend and holds are rounded up and
/// `remainingSatang` down, so the page never shows a shop more room than it has. `calls` lists the month's newest 200
/// records, newest first. The contract always sends `calls` and `holds`; they are optional here so a page never breaks
/// on an answer that leaves one out.
export type ModelUsage = {
  tenant: string;
  /// `YYYY-MM`, in Bangkok.
  month: string;
  capSatang: number;
  capSource: ModelCapSource;
  capOverride: ModelCapOverride | null;
  spentSatang: number;
  spentMillisatang: number;
  heldSatang: number;
  heldMillisatang: number;
  remainingSatang: number;
  counts: ModelCounts;
  tokens: { input: number; output: number };
  /// The thresholds the month's charged spend has reached, lowest first. Optional, as `calls` is, for an older answer.
  crossings?: ModelCrossing[];
  calls?: ModelCall[];
  holds?: ModelHold[];
};

/// `PUT /v1/admin/model/cap`: the cap as it now stands, which is what the page confirms.
export type ModelCap = { tenant: string; capSatang: number; capSource: ModelCapSource; capOverride: ModelCapOverride | null };

/// `capSatang` is whole satang from 0 to `MODEL_CAP_MAX_SATANG`, or null to clear the override so the default applies
/// again. It must be present: a request that forgot it never clears a cap by accident.
export type NewModelCap = { tenant: string; capSatang: number | null };

/// The largest cap the API takes: ฿10 million, far above any shop's month.
export const MODEL_CAP_MAX_SATANG = 1_000_000_000;

/// A shop's vault as the operator reads it (docs/pilot-api.md, "Vault sign-ins and outposts"): its site sign-ins and its
/// outposts. No answer holds a password. A sign-in says only that its password is set, and when; an outpost's credential is in
/// the one answer that gives a new one, this once, and in no other.

/// The members a sign-in may name, in the order the API lists them: those of `@manut/member-grants`' roster whose jobs run
/// through a connection. Buddy routes work and never signs in to a site. This app does not depend on that package, so a test
/// holds this list to the roster.
export const SIGN_IN_MEMBERS: readonly string[] = ["nam", "pim", "ton", "kit"];

/// One account on one site, kept in the shop's vault with the members who may use it. `state` is `broken` once a member
/// reported that the site refused the saved password, and a new password, which only the owner gives, mends it. A member is
/// an id such as `nam`; one this console does not know yet is shown as it is.
export type SignIn = {
  id: string;
  /// The name people use: "Project board".
  site: string;
  /// 1 to 5 https origins: the only places the vault types this sign-in's password.
  origins: string[];
  /// The account on the site.
  username: string;
  members: string[];
  state: "working" | "broken";
  /// The only thing any answer says about the password.
  passwordSet: true;
  passwordSetAt: string;
  /// When it broke (the first report) and the member who reported it.
  brokenAt: string | null;
  brokenBy: string | null;
  /// When an outpost last redeemed a grant for it, and the member whose step that was.
  lastUsedAt: string | null;
  lastUsedBy: string | null;
  createdAt: string;
};

/// A machine that runs the team's browser: a Mac with the desktop app, or a cloud outpost. It is `online` while its last
/// heartbeat is under 90 seconds old, and `asleep` otherwise, before its first beat included.
export type Outpost = {
  id: string;
  name: string;
  kind: "this_mac" | "cloud";
  status: "online" | "asleep";
  lastHeartbeatAt: string | null;
  createdAt: string;
};

/// Who may use a sign-in from now on: one or more of `SIGN_IN_MEMBERS`, no repeat, in the order they are sent.
export type NewSignInMembers = { tenant: string; signInId: string; members: string[] };
type SignInRef = { tenant: string; signInId: string };
type OutpostRef = { tenant: string; outpostId: string };

/// What removing a sign-in answers. The password is deleted with it, and a grant issued for it is refused at its redeem.
export type SignInRemoval = { removed: true; signInId: string };

/// What removing an outpost answers: its credential stops working at once, and how many of its waiting steps were refused and
/// how many of its grants not yet redeemed were used up in the same step.
export type OutpostRemoval = { removed: true; outpostId: string; stepsRefused: number; grantsRefused: number };

/// An outpost and its new credential (`mo1_` and 43 base64url characters), in this answer and nowhere else: the vault keeps
/// only its SHA-256, so a credential that is lost is given again.
export type OutpostCredential = { outpost: Outpost; credential: string };

/// A shop's routines as the operator reads and changes them (docs/pilot-api.md, "Routines"): what Buddy's team does on its own
/// schedule. A run only ever makes a draft for the owner to read, and a routine that would reply, send, pay or delete asks the
/// owner first. The operator makes one with `POST /v1/admin/routines` (the console's Make a routine form).
///
/// When a routine starts: a time of day, some weekdays, a day of the month, a window of the day, or an event. `at`, `from` and
/// `to` are "HH:MM" in the routine's own time zone, and weekdays count Sunday as 0.
export type RoutineTrigger =
  | { kind: "daily"; at: string }
  | { kind: "weekly"; weekdays: number[]; at: string }
  | { kind: "monthly"; day: number | "last"; at: string }
  | { kind: "window"; from: string; to: string }
  | { kind: "stockBelow"; threshold: number };

/// What a routine does. A reply, a send, a payment and a deletion always ask the owner first.
export type RoutineAction = "brief" | "draft" | "reply" | "send" | "pay" | "delete";

/// How one run of a routine stands. `running` is a run that started and whose end was not written down. `reason` is a code
/// (`routine_paused`, `team_paused`, `member_off`, `member_paused`, `not_counted_in`, `routines_off`, `cloud_off`, `consent_required`,
/// `nothing_to_answer`, or the job's own reason for failing), which this console puts in words and shows as it is when it does
/// not know the code yet, so it is kept a string.
export type RoutineRun = {
  routineId: string;
  /// The instant the run was meant for, never when its alarm came.
  instant: string;
  status: "running" | "done" | "failed" | "skipped" | "missed";
  reason?: string;
  member: WorkerMember;
  /// The job's task, for a run that started one.
  taskId?: string;
  /// When the run was last written.
  at: string;
};

/// One routine as the list shows it. `when` is the trigger in the API's words ("Every day at 08:00"). `next` is null while the
/// routine or the whole team is paused, its member is off the team, or it waits on a stock feed (`waitsFor`), which Manut AI
/// does not have yet. `lastRun` is the newest run kept, or null when none has been made.
export type Routine = {
  id: string;
  name: string;
  action: RoutineAction;
  trigger: RoutineTrigger;
  /// An IANA zone, "Asia/Bangkok" unless the routine was made with another.
  timeZone: string;
  asksFirst: boolean;
  /// Whose job each run starts.
  member: WorkerMember;
  when: string;
  paused: boolean;
  pausedReason?: "member_removed" | "draft";
  createId?: string;
  next: string | null;
  waitsFor?: "stock_feed";
  /// The shop template it came from.
  template?: string;
  createdAt: string;
  lastRun: RoutineRun | null;
};

/// The shop's team as the routines see it. `paused` is Pause everyone, since `since`; while it is on, nothing new starts, from a
/// routine, an operator's job or the owner's ask for the books. `members` are the members on: all three, unless a shop template
/// turned on fewer.
export type Team = { paused: boolean; since: string | null; members: WorkerMember[] };

/// `GET /v1/admin/routines`: the team and every routine of the shop, in the order they were made.
export type RoutinesView = { tenant: string; team: Team; routines: Routine[] };

/// One routine of one shop, for pausing, resuming or removing it.
export type RoutineRef = { tenant: string; routineId: string };

/// What `POST /v1/admin/routines` takes to make a routine (docs/pilot-api.md, "Routines"). `timeZone`, `asksFirst` and `member` are
/// the route's optional fields, and a field left out is decided by the API (Asia/Bangkok; true for a reply, a send, a payment and a
/// deletion, false for a brief and a draft; Nam for a reply and Ton for the rest). The console's form gives all of them, so what the
/// operator read before saying yes is exactly what is sent and never what a default would have decided.
export type NewRoutine = {
  tenant: string;
  name: string;
  action: RoutineAction;
  trigger: RoutineTrigger;
  timeZone?: string;
  asksFirst?: boolean;
  member?: WorkerMember;
};

/// What removing a routine answers: the routine, its runs and its clock are gone.
export type RoutineRemoval = { removed: string };

/// Buddy's team members who run as workers, as the API names them (docs/pilot-api.md, "Workers' drafts").
export type WorkerMember = "nam" | "pim" | "ton";

/// The kinds of routine each member's job can carry out, in the order the console offers them: "Who runs it" in docs/pilot-api.md, and
/// `WORK` in apps/api/src/routine-setup.ts, which refuses any other pair as `wrong_member`. Nam drafts replies to customers; Pim drafts
/// posts, and a post that sending will ask for; Ton drafts the owner's briefs and the books, which is also where paying and deleting
/// are asked from. A test reads the API's own table and holds this one to it.
export const ROUTINE_WORK: Readonly<Record<WorkerMember, readonly RoutineAction[]>> = {
  nam: ["reply"],
  pim: ["draft", "send"],
  ton: ["brief", "draft", "send", "pay", "delete"],
};

/// Whose job a routine is when the request says nobody's: Nam for a reply and Ton for everything else (`defaultMember` in
/// apps/api/src/routine-setup.ts).
export function defaultRoutineMember(action: RoutineAction): WorkerMember {
  return action === "reply" ? "nam" : "ton";
}

/// The most routines one shop may have (`MAX_ROUTINES` in apps/api/src/routine-store.ts): making the 51st is refused as 409 `full`. A
/// test reads the API's own number and holds this one to it.
export const MAX_ROUTINES = 50;

/// What a job is: a reply to a customer's message, a post about a topic, yesterday's sales summary, or a month of the books
/// appended to the owner's Google Sheet once the owner approves its rows; or a page or a price list kept in the Library (item 237q3).
type WorkerJobKind = "reply" | "post" | "daily_summary" | "books_sheet" | "page" | "price_sheet";

/// How a worker's job stands. `failed` carries the code the job ended with, which this console puts in words and shows as it
/// is when it does not know the code yet. `handed_over` is a job passed on to a member who has not taken it up; a job passed
/// on and taken up shows the member who took it up, and its ending is theirs.
export type WorkerJobEnding =
  | { state: "running" }
  | { state: "done" }
  | { state: "failed"; reason: string }
  | { state: "awaiting_owner" }
  | { state: "handed_over"; to: WorkerMember }
  | { state: "cancelled" };

/// What a member wrote for the owner to read. It is a draft: it has not been sent to anyone. `text` is omitted on the
/// wire by `GET /v1/admin/workers/drafts` since item 332b and kept optional for practice fixtures. `about` names the
/// message a reply answers or the day a summary covers. `send` says what sending a reply would take: `draft_only` while
/// the shop's LINE connection is in practice mode, `ask` once it is over, when the owner's approval is needed.
export type WorkerDraft = {
  text?: string;
  at: string;
  about?: { messageId?: string; date?: string };
  send?: { answer: "draft_only" | "ask"; kind: string };
};

/// One job of a shop's team (docs/pilot-api.md, "Workers' drafts"). `member` is who has the job now, and `passedFrom` who
/// passed it to them. `draft` is the newest the job wrote, or null. `costSatang` is what the job's model calls cost, in
/// whole satang, and is absent for a job that called none.
export type WorkerJobEntry = {
  taskId: string;
  member: WorkerMember;
  passedFrom?: WorkerMember;
  job: WorkerJobKind;
  /// When the job started.
  at: string;
  ending: WorkerJobEnding;
  draft: WorkerDraft | null;
  costSatang?: number;
};

/// One page of a shop's jobs, newest first. `next` is the cursor for the page after it, null when nothing is older. A page
/// can hold fewer than asked, or none, while `next` says there is more.
export type WorkerJobsPage = { tenant: string; jobs: WorkerJobEntry[]; next: string | null };

/// Which page to read: the jobs before the cursor `before` (a job's task id), at most `limit` of them (1 to 25; the API
/// reads 10 when the console does not say).
export type WorkerJobsQuery = { before?: string; limit?: number };

/// The reply text the broker accepts: 1 to 5,000 characters.
export const REPLY_MAX_LENGTH = 5000;

/// How long a reply's approval link works: 24 hours from when the reply was proposed, as the API's `APPROVAL_LINK_TTL_MS`
/// (`apps/api/src/approval-link.ts`, and docs/pilot-api.md, "Security rules"). The list of a shop's replies does not answer when
/// each link runs out, so the console works it out from this. The two apps share no code, so a change there is made here too.
export const APPROVAL_LINK_TTL_MS = 24 * 60 * 60 * 1000;

/// States in which the send has begun but not settled. The owner's page polls while a view is in one.
export function isSending(state: ApprovalState): boolean {
  return state === "approved" || state === "dispatching";
}

/// Whether a shop is live: its owner has allowed sending or its LINE account is connected. Deleting a live shop
/// needs the owner's confirmation; a shop that never went live is deleted by the operator alone.
export function isLiveShop(shop: Pick<Shop, "consent" | "lineConnectionId">): boolean {
  return shop.consent || Boolean(shop.lineConnectionId);
}

export function isAwaitingOwner(answer: DeletedShop | AwaitingOwner): answer is AwaitingOwner {
  return "status" in answer && answer.status === "awaiting_owner";
}

/// Every route in the contract. The real client and the in-memory fake both implement it, so every screen
/// runs, and is tested, the same way against either.
/// What a page may add to a read besides what it asks for. `signal` takes the request back: a page that gives up on a read (a deadline
/// passed, a newer read begun, the page left) aborts it, so the browser does not keep a connection for an answer nobody will use. The
/// read then rejects as any request that got no answer does (`ApiError` 0 `network`). It is for the reads that say so below, and for the
/// one send that does (`retryOwnerCard`, which the console gives up on when the API goes quiet, and then does not know whether it landed).
export type ReadOptions = { signal?: AbortSignal };

export interface PilotApi {
  /// `POST /v1/inbound/line/{connectionId}`. Called by LINE, not by these pages; here so local tools and
  /// tests can deliver a signed webhook. Resolves on 200, rejects with 401 or 404.
  deliverLineWebhook(connectionId: string, rawBody: string, signature: string): Promise<void>;

  getApproval(token: string): Promise<ApprovalView>;
  giveConsent(token: string): Promise<ApprovalView>;
  decide(token: string, approve: boolean): Promise<ApprovalView>;

  /// Rejects with 400 `unknown_template`, making no shop, for a template that is not one of the API's.
  createShop(input: NewShop): Promise<CreatedShop>;
  listShops(): Promise<Shop[]>;
  /// `GET /v1/admin/templates`: the shop templates a new shop can start from.
  listTemplates(): Promise<ShopTemplate[]>;
  /// `GET /v1/admin/questions`: what Buddy asks a shop's owner in the first week, from its template, with each answer.
  getQuestions(tenant: string): Promise<ShopQuestions>;
  /// `POST /v1/admin/questions/answer`: the owner's answer, relayed by the operator, becomes the owner's own fact. Rejects
  /// with 409 `already_answered`, 404 `not_found`, 400 `invalid_text`, memory's 400 `looks_like_password`,
  /// `looks_like_card_number` or `looks_like_id_number` (words memory makes no new fact of since item 364; a fact kept
  /// before then with such words stays, and is used if it was confirmed, until the owner corrects or forgets it), or its
  /// 409 `already_known` or `full`.
  answerQuestion(input: NewAnswer): Promise<ShopQuestion>;
  /// `POST /v1/admin/pilot/line-connections`: the shop's LINE channel, its secret and token sealed in the shop's vault and
  /// never answered back. Rejects with 400 `line_token_rejected` when LINE refuses the token, 503 `line_unavailable` when
  /// LINE cannot be asked which bot it is, and 400 `invalid_request`; in each case nothing is stored.
  createLineConnection(input: NewLineConnection): Promise<CreatedLineConnection>;
  /// `GET /v1/admin/flags`: every switch as it stands now.
  getFlags(): Promise<FeatureFlags>;
  /// `PUT /v1/admin/flags` naming one switch: turns it on or off at once, for every shop on this API, then reads the switches
  /// again, since the write answers only the operator's own record and not what each switch now reads.
  setFlag(flag: FeatureFlag, on: boolean): Promise<FeatureFlags>;
  listMessages(tenant: string): Promise<InboundMessage[]>;
  proposeReply(input: NewReply): Promise<ProposedReply>;
  listActions(tenant: string): Promise<ReplyAction[]>;
  recordPayment(input: NewPayment): Promise<Payment>;
  listPayments(tenant: string): Promise<Payment[]>;
  exportShop(tenant: string): Promise<ShopExport>;
  /// Rejects with 409 `name_mismatch`, deleting nothing, unless `confirmName` is the shop's exact name. A live shop
  /// is not deleted yet: the answer is `AwaitingOwner`, with the link to send its owner. Once the owner has said yes,
  /// the same request finishes a deletion that stopped part way.
  deleteShop(input: ShopDeletion): Promise<DeletedShop | AwaitingOwner>;

  /// The owner's deletion link: `GET /v1/pilot/deletions/{token}` and its decision.
  getDeletion(token: string): Promise<DeletionView>;

  /// A chat shared by link: its read-only copy. Rejects with 410 `switched_off` or `expired` for a link that ended, and one
  /// 404 for every other key, so a key is never confirmed.
  getSharedChat(key: string): Promise<SharedChatView>;
  decideDeletion(token: string, approve: boolean): Promise<DeletionView>;

  /// The shop's own payments to Manut AI. Rejects with 409 `slip_already_recorded`, recording nothing, for a slip
  /// already recorded for the shop.
  recordSubscriptionPayment(input: NewSubscriptionPayment): Promise<SubscriptionPayment>;
  listSubscriptionPayments(tenant: string): Promise<SubscriptionPayment[]>;
  /// `POST /v1/admin/pilot/subscription-checkouts`: a Stripe payment link for the shop's subscription, at the gate's price.
  /// Sends nothing to anyone. Rejects with 403 `feature_disabled` while `stripePayments` is off, 503 `not_configured` naming
  /// the missing setting, and `stripe_*` when Stripe refused or could not be reached (a refusal's `stripeCode` says why).
  createSubscriptionCheckout(tenant: string): Promise<CheckoutLink>;
  /// The Phase 1 gate: every shop's trial, payment and activity, and the cohort against the gate's two lines.
  getGate(): Promise<PilotGate>;
  /// `POST /v1/admin/pilot/gate/cohort`: counts a shop its owner made in the gate's cohort, or leaves it out again. Rejects
  /// with 409 `not_self_serve` for a shop an operator made, which is always counted.
  setGateCohort(tenant: string, counted: boolean): Promise<{ tenant: string; counted: boolean }>;

  /// `GET /v1/admin/audit`: one page of a shop's audit log, newest first. Rejects with 400 `invalid_request` for a
  /// cursor that is not an entry's id or a size out of range.
  listAudit(tenant: string, query?: AuditQuery): Promise<AuditPage>;

  /// `GET /v1/admin/memory`: everything the team holds for the shop, waiting facts included.
  getMemory(tenant: string): Promise<Memory>;
  /// The owner's say over what the team knows, relayed by the operator (docs/pilot-api.md, "Memory"). Each rejects with
  /// the API's refusal, changing nothing: 400 `invalid_text`, 400 `looks_like_password`, `looks_like_card_number` or
  /// `looks_like_id_number` (words memory makes no new fact of since item 364; a fact kept before then with such words is
  /// not newly confirmed, and stays, used if it was confirmed, until the owner corrects or forgets it), 404 `not_found`, 409
  /// `already_known` or `full`.
  /// The owner's own fact, confirmed at once; the same words as a waiting fact confirm that fact instead.
  rememberFact(input: NewFact): Promise<Fact>;
  /// "It's true": a waiting fact becomes one the team uses. Confirming a confirmed fact changes nothing.
  confirmFact(input: FactRef): Promise<Fact>;
  /// New words for a fact, confirmed, marked as corrected.
  correctFact(input: FactCorrection): Promise<Fact>;
  /// Forget: the fact and its words are gone, and only a fingerprint is kept so the team does not learn them again.
  forgetFact(input: FactRef): Promise<{ id: string }>;

  /// `GET /v1/admin/people`: who can use Manut AI for the shop, with each pending invite's link. Rejects with 400
  /// `tenant_required`, 404 `shop_not_found` and 503 `people_unavailable`.
  getPeople(tenant: string): Promise<People>;
  /// The owner's say over who helps, relayed by the operator (docs/pilot-api.md, "Helpers"). Each rejects with the API's
  /// refusal, changing nothing: 400 `invalid_request`, `bad_identity` or `bad_date`, 404 `shop_not_found`,
  /// `unknown_invite` or `not_a_helper`, 409 `already_invited`, `already_helper` or `not_pending`, 503 `not_configured`
  /// (naming the setting a link needs) or `people_unavailable`.
  /// An invite for one LINE account or email, for 7 days, once. The API sends nothing: the link is for the operator to send.
  createInvite(input: NewInvite): Promise<CreatedInvite>;
  /// An invite that was not used yet stops working.
  revokeInvite(input: InviteRef): Promise<{ invite: InviteView }>;
  /// The helper is signed out on every device in the same step; their pending invites and any cover of theirs end.
  removeHelper(input: HelperRef): Promise<HelperRemoval>;
  /// One helper covers messages until `until`. Money and public posts still wait for the owner.
  setAway(input: NewAway): Promise<{ away: AwayView }>;
  /// The owner is back. Clearing when nobody covers changes nothing.
  clearAway(input: { tenant: string }): Promise<{ away: null }>;
  /// `POST /v1/admin/shops/owner`: links the account a code names as the shop's owner, after the operator has checked that
  /// the code came from the owner (docs/several-shops.md). A code is used up the first time it is tried, whatever the
  /// answer. Rejects with 400 `tenant_required` or `invalid_request`, 404 `shop_not_found` or `unknown_code`, 409
  /// `already_linked` (unlink the first account), 410 `code_expired`, and 503 `shops_unavailable`, or `index_unavailable`:
  /// the link was made but the owner's list could not be written, and linking the same account again with a new code puts
  /// the shop there.
  linkOwner(input: NewOwnerLink): Promise<LinkedOwner>;
  /// `POST /v1/admin/shops/owner/unlink`: the account is signed out of the shop on every device in the same step. Rejects
  /// with 400 `tenant_required` or `invalid_request`, 404 `shop_not_found` or `not_linked`, 409 `shop_deleting` (the owner
  /// said yes to deleting the shop themselves, and that deletion is under way), and 503 `shops_unavailable`.
  unlinkOwner(input: { tenant: string }): Promise<UnlinkedOwner>;

  /// `GET /v1/admin/model/usage`: a shop's model spend, cap and calls for one Bangkok month (`YYYY-MM`), the current
  /// one when none is given. Rejects with 400 `tenant_required`, 400 `invalid_request` for a month that is not one, 503
  /// `not_configured` naming the setting it could not read (`ApiError.setting`), and 503 `meter_unavailable`.
  getModelUsage(tenant: string, month?: string, options?: ReadOptions): Promise<ModelUsage>;
  /// `PUT /v1/admin/model/cap`: sets a shop's monthly cap, or clears its override with `capSatang: null`. A new cap
  /// applies from the next call; calls already holding budget keep it. Rejects with 400 `tenant_required`, 400
  /// `invalid_request` for a cap that is missing, not whole or out of range, 503 `not_configured` naming the setting,
  /// and 503 `meter_unavailable`, which does not say whether the cap was written.
  setModelCap(input: NewModelCap): Promise<ModelCap>;
  /// `GET /v1/admin/model/alerts`: the shops whose model spend has reached 80% or 100% of their cap this Bangkok month,
  /// across all shops, from one read that asks no shop's own meter. Rejects with 503 `alerts_unavailable`.
  getModelAlerts(): Promise<ModelAlerts>;

  /// The shop's vault (docs/pilot-api.md, "Vault sign-ins and outposts"). The operator reads it and may do four things to it:
  /// remove a sign-in, change who may use one, remove an outpost and give an outpost a new credential. There is no route here to
  /// type a site's password: adding a sign-in and giving it a new password are the owner's, from their own app. Each
  /// rejects with 400 `tenant_required` and 503 `vault_unavailable`, which does not say whether a change was made.
  /// `GET /v1/admin/vault/sign-ins?tenant=`: the shop's sign-ins, oldest first, those removed left out.
  listSignIns(tenant: string): Promise<SignIn[]>;
  /// `POST /v1/admin/vault/sign-ins/members`: who may use the sign-in from now on, and nothing else about it changes. A member
  /// taken off loses it at once. Answers the sign-in as it now stands. Rejects with 400 `invalid_members` (none, a repeat, or one
  /// that is not Nam, Pim, Ton or Kit) and 404 `sign_in_not_found`, also for one already removed.
  setSignInMembers(input: NewSignInMembers): Promise<SignIn>;
  /// `POST /v1/admin/vault/sign-ins/remove`: the sign-in and its password are gone, and a grant issued for it is refused at its
  /// redeem. Rejects with 404 `sign_in_not_found`, also when it was already removed.
  removeSignIn(input: SignInRef): Promise<SignInRemoval>;
  /// `GET /v1/admin/outposts?tenant=`: the shop's outposts, oldest first, each `online` or `asleep` as of now.
  listOutposts(tenant: string): Promise<Outpost[]>;
  /// `POST /v1/admin/outposts/remove`: the outpost's credential stops working at once, and its waiting steps and grants are
  /// refused in the same step. Rejects with 404 `outpost_not_found`, also when it was already removed.
  removeOutpost(input: OutpostRef): Promise<OutpostRemoval>;
  /// `POST /v1/admin/outposts/credential`: a new credential, in this answer and nowhere else (the answer is `no-store`, and the
  /// request asks the browser to keep nothing). The old one stops working at once, and the outpost is `asleep` until the holder
  /// of the new one beats. Rejects with 404 `outpost_not_found`.
  replaceOutpostCredential(input: OutpostRef): Promise<OutpostCredential>;

  /// The shop's routines (docs/pilot-api.md, "Routines"). The operator reads them, makes one, and may pause, resume or remove a
  /// routine, and pause or resume the whole team. Each rejects with 400 `tenant_required` and 503 `routines_unavailable`, and each
  /// change with 404 `shop_not_found` for a tenant that is no pilot shop and 503 `shop_unavailable`. A routine change also rejects
  /// with 400 `invalid_request` for an id that is not a routine's.
  /// `GET /v1/admin/routines?tenant=`: the team and every routine, each with its next run and its latest run.
  getRoutines(tenant: string, options?: ReadOptions): Promise<RoutinesView>;
  /// `POST /v1/admin/routines`: the routine as the API made it, switched on, with its own id, its words (`when`) and its next run.
  /// Rejects with 400 for what is wrong with a field (`invalid_name`, `invalid_action`, `invalid_time_zone`, `invalid_trigger`,
  /// `invalid_time`, `invalid_weekdays`, `invalid_day`, `invalid_window`, `invalid_threshold`, `must_ask_first`, `unknown_member`,
  /// `wrong_member`) or `invalid_request` for any other, with 409 `full` once the shop has 50 routines, and with 503
  /// `clock_unavailable` (nothing was made) or `routines_unavailable` (it may or may not have been). Nothing is kept for a refusal.
  createRoutine(input: NewRoutine): Promise<Routine>;
  /// `POST /v1/admin/routines/pause`: the routine as it now stands, with no next run. Pausing a paused routine changes nothing and
  /// logs nothing. Rejects with 404 `not_found` when the shop has no routine with that id.
  pauseRoutine(input: RoutineRef): Promise<Routine>;
  /// `POST /v1/admin/routines/resume`: the routine as it now stands, its next run worked out from now. A run it skipped while
  /// paused is not made up. Rejects with 404 `not_found`.
  resumeRoutine(input: RoutineRef): Promise<Routine>;
  /// `POST /v1/admin/routines/remove`: the routine, its runs and its clock are gone. Rejects with 404 `not_found`.
  removeRoutine(input: RoutineRef): Promise<RoutineRemoval>;
  /// `POST /v1/admin/team/pause`: Pause everyone. Pausing a paused team changes nothing and keeps when it began.
  pauseTeam(input: { tenant: string }): Promise<Team>;
  /// `POST /v1/admin/team/resume`: the team starts work again. Resuming a team that is not paused changes nothing.
  resumeTeam(input: { tenant: string }): Promise<Team>;

  /// `GET /v1/admin/workers/drafts`: one page of what Nam, Pim and Ton did for a shop, newest first, drafts and handovers
  /// included. It only reads: a draft in it has not been sent. Rejects with 400 `tenant_required`, 400 `invalid_request` for a
  /// cursor that is not one of the shop's jobs or a size out of range, 404 `shop_not_found`, and 503 `shop_unavailable` or
  /// `drafts_unavailable`.
  listWorkerJobs(tenant: string, query?: WorkerJobsQuery): Promise<WorkerJobsPage>;

  /// The join page's routes (docs/pilot-api.md, "Signing in by email" and "A helper's own routes"). None carries the
  /// operator key or a cookie: the credentials are the ones passed in, held by the page in memory only.
  /// `POST /v1/auth/email/code` with exactly `{ email }`. Rejects with 429 `too_many_codes` (`ApiError.retryAfter`, whole
  /// seconds), 429 `rate_limited` (too many asks from one network; its wait is the `retry-after` header's), 400
  /// `invalid_request`, 400 `email_not_configured` while signing in by email is off, and 503 `rate_limit_unavailable`.
  requestEmailCode(email: string): Promise<EmailCodeSent>;
  /// `POST /v1/auth/exchange` with exactly `{ provider: "email", email, code, deviceId }`. Rejects with 401 `wrong_code`
  /// (`ApiError.triesLeft`; at 0 the code has ended), 401 `code_ended`, 400 `invalid_request`, 400 `email_not_configured`,
  /// and 429 `rate_limited`.
  exchangeEmailCode(input: EmailExchange): Promise<EmailSignIn>;
  /// `POST /v1/people/accept` with exactly `{ token }` and the signed-in session. Every answer of the route's table resolves,
  /// whatever its status (200, 403, 404, 409 or 410); it rejects only with what is not an answer: 401 `unauthorized` (no
  /// session, or one that ended), 400 `invalid_request`, and 503 `people_unavailable`.
  acceptInvite(input: InviteAcceptance): Promise<JoinAnswer>;
  /// `POST /v1/shops/session/end` with exactly `{}` and the shop session itself: ends that one session.
  endShopSession(accessToken: string): Promise<void>;
  /// `DELETE /v1/auth/session` with the signed-in session: ends it, and its refresh with it.
  signOut(accessToken: string): Promise<void>;

  /// The owner's web app's routes (docs/pilot-api.md, "The web app's session"): the only ones that send the browser's
  /// cookies, each with the app's header. None carries or answers a token.
  /// `POST /v1/web/sign-in` with exactly `{ email, code }`. Rejects as the exchange does: 401 `wrong_code`
  /// (`ApiError.triesLeft`), 401 `code_ended`, 400 `invalid_request`, 400 `email_not_configured`, 429 `rate_limited`.
  webSignIn(input: WebSignIn): Promise<void>;
  /// `POST /v1/web/shops` with `{}`: the person's shops, each with a session ready where one could be opened, or that
  /// nobody is signed in (401 `signed_out`), which is a state and not a failure. Rejects with 503 `shops_unavailable`.
  webShops(): Promise<WebSession>;
  /// `GET /v1/web/approvals?shop=&state=`: every answer with a JSON body resolves, as it is; only no answer, or one that is
  /// not JSON, rejects.
  webApprovals(shop: string, state: WebApprovalsState): Promise<WebAnswer>;
  /// `POST /v1/web/approvals/{requestId}/decision` with exactly `{ shop, optionId, seenRevision }`: resolves as
  /// `webApprovals` does, since a refusal (already decided, expired, not permitted) is an answer to show.
  webDecide(input: WebDecision): Promise<WebAnswer>;
  /// `POST /v1/web/approvals/{requestId}/pass-on` with exactly `{ shop, note }`: resolves as `webApprovals` does, since a
  /// refusal (`decide_yourself`, `not_a_helper`, `bad_note`) is an answer to show.
  webPassOn(input: WebPassOn): Promise<WebAnswer>;
  /// `GET /v1/web/chat/companion?shop=`: the shop's lifelong conversation with Manut, `{ current, earlier }` (item 342a).
  /// Resolves as `webApprovals` does.
  webCompanion(shop: string): Promise<WebAnswer>;
  /// `GET /v1/web/chat/threads/{id}?shop=[&before=][&limit=]`: a page of one thread (a companion segment here), oldest first,
  /// with `next` for the page before. Resolves as `webApprovals` does.
  webChatThread(shop: string, id: string, page?: { before?: string; limit?: number }): Promise<WebAnswer>;
  /// `POST /v1/web/chat/messages` with exactly `{ shop, text, thread: "companion" }`, and `file` when one is attached (item 343).
  /// Resolves as `webApprovals` does,
  /// since every refusal of the chat's table is an answer to show.
  webCompanionSend(input: WebCompanionSend): Promise<WebAnswer>;
  /// `GET /v1/web/feed?shop=`: Manut's updates for the shop, newest first (item 333a), a helper's as the owner's switches
  /// allow; the daily summary (item 333b) is the owner's alone. Resolves as `webApprovals` does. Read for the morning brief
  /// (item 350a). `page.before` is the `next` cursor of the page before, as the route allows.
  webFeed(shop: string, page?: { before?: string }): Promise<WebAnswer>;
  /// `POST /v1/web/search` with JSON body `{ shop, q, scope?, limit? }` and no URL query string (items 348a and 348c).
  /// Resolves with status and body as `webApprovals` does so 401/403/429 refusals are shown honestly.
  webSearch(input: WebSearchInput, options?: ReadOptions): Promise<WebAnswer>;
  /// `POST /v1/web/chat/threads/pin` with exactly `{ shop, id, pinned }` (item 343): the owner pins a task thread, or unpins
  /// it, on the server, so the pin follows them. Resolves as `webApprovals` does.
  webChatPin(input: { shop: string; id: string; pinned: boolean }): Promise<WebAnswer>;
  /// `POST /v1/web/sign-out` with `{}`: ends every session the browser holds and clears its cookies.
  webSignOut(): Promise<void>;
  /// `GET /v1/web/chat/link?shop=&thread=` (item 331b): one chat a link names, read as the chat read is. Resolves as
  /// `webApprovals` does: 200 `{ thread, messages, next }`, 401 `signed_out`, and one 404 `chat_not_found` for a chat that
  /// is not there and one the person may not see alike.
  webChatByLink(shop: string, thread: string, before?: string): Promise<WebAnswer>;
  /// `GET /v1/web/receipt?token=` (item 331j): one payment's receipt, for the owner of the workspace it belongs to. Resolves as
  /// `webApprovals` does: 200 `{ receipt }`, and one 404 `receipt_not_found` for a signed-out visitor, a helper, another
  /// workspace's payment, an unknown or unconfirmed one and a malformed token alike.
  webReceipt(token: string): Promise<WebAnswer>;
  /// Workspace notifications (item 349; docs/pilot-api.md, "Workspace notifications"), each resolving as `webApprovals`
  /// does: `GET /v1/web/notify?shop=`, the person's settings and this browser's registration; `PUT /v1/web/notify/prefs`
  /// with exactly `{ shop, on }`; and `POST /v1/web/notify/device` with exactly `{ shop, web }`, this browser's
  /// subscription (its address and keys) or null to remove it.
  webNotify(shop: string): Promise<WebAnswer>;
  webNotifyPrefs(shop: string, on: boolean): Promise<WebAnswer>;
  webNotifyDevice(shop: string, web: WebPushSubscription | null): Promise<WebAnswer>;
  /// One of `WebShopRoute` for one shop (item 344a): a read as `GET ...?shop=`, a change as a `POST` of `{ shop, ...fields }`. As
  /// `webApprovals`, every answer with a JSON body resolves as it is, since a refusal (`owner_only`, `session_ended`, an approval
  /// refused) is an answer to show; only no answer, or one with no JSON, rejects.
  webShop(call: WebShopCall): Promise<WebAnswer>;
  /// `POST /v1/web/account/deletion` with exactly `{ owned }` (item 344b): deletes the signed-in account. As `webShop`, every answer
  /// with a JSON body resolves as it is (`name_mismatch`, `owned_changed`, `deletion_incomplete` are answers to show).
  webAccountDeletion(owned: readonly { shop: string; name: string }[]): Promise<WebAnswer>;

  /// Owner messages on LINE (docs/pilot-api.md): whether they are on, and Manut AI's own account.
  getOwnerLine(): Promise<OwnerLineStatus>;
  /// Sets Manut AI's account; the secrets go into the vault and never come back.
  setOwnerLineAccount(input: NewOwnerLineAccount): Promise<OwnerLineAccount>;
  /// A new code for the shop's owner to send to Manut AI's account, retiring the shop's previous one. Rejects with
  /// 403 `feature_disabled` while owner messages are off and 409 `account_not_set` before the account exists.
  createOwnerLinkCode(tenant: string): Promise<OwnerLinkCode>;
  /// `POST /v1/admin/pilot/owner-line/unlink`: stops cards and briefs to the shop's owner on LINE until linked again;
  /// `unlinked` is false when nobody was linked. Not `unlinkOwner`, which unlinks the owner's signed-in account.
  unlinkOwnerLine(tenant: string): Promise<{ unlinked: boolean }>;
  /// Pushes the owner's card for a reply that still waits again, under the same retry key. Rejects with 409
  /// `reply_not_waiting`, `owner_not_linked` or `card_sending`, and 404 `reply_not_found`. A call that is taken back through
  /// `options.signal` rejects as a request that got no answer (`ApiError` 0 `network`), and the card may have been pushed all the same:
  /// the API is not told to stop, so the caller says it is not sure, never that nothing was sent.
  retryOwnerCard(tenant: string, actionId: string, options?: ReadOptions): Promise<OwnerCard>;
  /// `GET /v1/admin/reports`: newest-first page of anonymous problem reports plus aggregate counts. Texts expire after 90 days.
  listReports(query?: AdminReportsQuery): Promise<AdminReportsPage>;

  /// `POST /v1/inbound/owner-line`. Called by LINE, not by these pages; here so local tools and tests can deliver a
  /// signed webhook to Manut AI's account. Resolves on 200, rejects with 401 or 404.
  deliverOwnerLineWebhook(rawBody: string, signature: string): Promise<void>;
}

/// What an error answer carried besides its code, kept so the screens can say exactly what happened.
export type ApiErrorDetails = {
  /// The settled deletion page, on a 409 `already_decided` from a deletion link.
  deletionView?: DeletionView;
  /// Who requested the deletion link, on a 410 `link_expired` from a deletion link.
  deletionRequestedBy?: DeletionRequester;
  /// The deletion link's real lifetime bucket in hours, on a 410 `link_expired` from a deletion link.
  deletionLifetimeHours?: DeletionLifetimeHours;
  /// What a deletion could not wipe, on a 500 `wipe_incomplete`.
  failed?: string[];
  /// When and by whom a shop was deleted, on a 404 `tenant_deleted`. `deletedBy` is null for a service token.
  deletedAt?: string;
  deletedBy?: string | null;
  /// The API setting that is missing or cannot be read, on a 503 `not_configured` from the model routes.
  setting?: string;
  /// Whole seconds to wait before asking again: a 429 `too_many_codes` says it in its body, and a 429 `rate_limited` in
  /// its `retry-after` header.
  retryAfter?: number;
  /// How many more tries a sign-in code takes, on a 401 `wrong_code`. At 0 the code has ended.
  triesLeft?: number;
  /// The switch that is off, on a 403 `feature_disabled` (the API's own name for it, such as `officeCloud`).
  feature?: string;
  /// Stripe's own error code, on a 502 `stripe_refused` from a payment link (such as `amount_too_small`).
  stripeCode?: string;
};

/// An answer other than success. `status` is 0 when the request never got an answer. `code` is the
/// contract's `error` string (`link_invalid`, `already_decided`, ...) or `http_<status>` when the body had
/// none. `view` is set on a 409 `already_decided` from an approval link, and the details on the answers they name.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly view: ApprovalView | undefined;
  readonly deletionView: DeletionView | undefined;
  readonly deletionRequestedBy: DeletionRequester | undefined;
  readonly deletionLifetimeHours: DeletionLifetimeHours | undefined;
  readonly failed: string[] | undefined;
  readonly deletedAt: string | undefined;
  readonly deletedBy: string | null | undefined;
  readonly setting: string | undefined;
  readonly retryAfter: number | undefined;
  readonly triesLeft: number | undefined;
  readonly feature: string | undefined;
  readonly stripeCode: string | undefined;

  constructor(status: number, code: string, view?: ApprovalView, details: ApiErrorDetails = {}) {
    super(`${status} ${code}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.view = view;
    this.deletionView = details.deletionView;
    this.deletionRequestedBy = details.deletionRequestedBy;
    this.deletionLifetimeHours = details.deletionLifetimeHours;
    this.failed = details.failed;
    this.deletedAt = details.deletedAt;
    this.deletedBy = details.deletedBy;
    this.setting = details.setting;
    this.retryAfter = details.retryAfter;
    this.triesLeft = details.triesLeft;
    this.feature = details.feature;
    this.stripeCode = details.stripeCode;
  }
}
