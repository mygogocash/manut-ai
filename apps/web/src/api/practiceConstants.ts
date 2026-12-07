/// The practice world's fixed words: the codes, tokens and demo links that the practice home page and the sign-in steps
/// show. They live apart from `fake.ts` so those pages can name them without pulling the whole in-memory API (62 KiB raw)
/// into the start path: `fake.ts` is loaded only when practice mode starts (`createPracticeApi` in `index.ts`), and
/// re-exports these, so what imports them from there still works.

/// The code every practice sign-in by email takes. Practice sends no email, so the join page says it aloud. It is the code
/// the desktop's Practice sign-in says (apps/desktop/src/settings/emailFlow.ts), so both apps' practice reads the same.
export const PRACTICE_SIGN_IN_CODE = "123456";

/// The join page's demo links (`/join/{token}`). Each is about Noi Photography, a shop that is not on the console's list,
/// and answers as its name says whoever signs in, so practising one changes nothing anywhere. `signInOff` stands for an
/// environment where signing in by email is off, which every real one is today. Two stand for an accept that gets no
/// answer, so the page's checking card and its no-connection card can be seen and measured, which a real, quick answer
/// would never leave on screen: `checking` never answers (the card stays as it is until the page is closed) and `offline`
/// cannot reach the API. Any other token is an unknown invite, but a practice invite's own link from a People page
/// (`practice-<invite id>`), which that shop's people answer.
export const DEMO_JOIN_TOKENS = {
  joined: "demo-join",
  wrongEmail: "demo-join-wrong",
  wrongLine: "demo-join-line",
  expired: "demo-join-expired",
  used: "demo-join-used",
  revoked: "demo-join-revoked",
  signInOff: "demo-join-off",
  checking: "demo-join-checking",
  offline: "demo-join-offline",
} as const;


/// The owner's app opened with this query stands for an environment where signing in by email is off, as every real one
/// is today: `/app/?demo=sign-in-off`.
export const APP_SIGN_IN_OFF = "demo=sign-in-off";

/// The link codes the practice world holds, as an owner's app shows them (`XXXX-XXXX`). Each works once, and a code goes the first
/// time it is tried, whatever the answer. The sample world's accounts are Fon's, whom Northlight Studio already has, Dao's and a guest's.
export const PRACTICE_OWNER_CODES = {
  /// Dao's account: it links Willow Tutoring, or any shop that has no account linked.
  dao: "7K0M-4X1R",
  /// Fon's account, the one Northlight Studio already has: the link it has, and nothing written.
  fon: "2WNZ-5H8T",
  /// An account that is neither: it links a shop that has none, and is refused with 409 on one that has.
  guest: "5CPV-8EJ3",
  /// A code past its 15 minutes: 410.
  ranOut: "9BDF-3G6S",
} as const;

export const DEMO_TOKENS = {
  waiting: "demo",
  failed: "demo-failed",
  unknown: "demo-unknown",
  sent: "demo-sent",
  declined: "demo-declined",
  expiredRequest: "demo-old",
  expiredLink: "demo-expired",
  /// A long Thai message and a long Thai reply, in a shop with a long Thai name.
  longThai: "demo-long-thai",
  /// A long order id and link that have nowhere to break, in a message, a reply and a customer's name.
  longLink: "demo-long-link",
  /// A link that cannot be read, as on a phone with no connection.
  offline: "demo-offline",
} as const;

export const DEMO_DELETION_TOKENS = {
  waiting: "demo-delete",
  deleting: "demo-delete-deleting",
  deleted: "demo-delete-done",
  kept: "demo-delete-kept",
  unanswered: "demo-delete-old",
  expiredLink: "demo-delete-expired",
  /// A shop with a long Thai name, and counts in the millions.
  longName: "demo-delete-long",
  /// A link that cannot be read, as on a phone with no connection.
  offline: "demo-delete-offline",
} as const;

/// The practice's chat links (gap-share-chat): one that opens, one stopped, one past its seven days and one that cannot be
/// read on a dead connection. Any other key is the one 404 every unknown link gets.
export const DEMO_SHARED_TOKENS = {
  live: "demo-shared",
  stopped: "demo-shared-stopped",
  expired: "demo-shared-expired",
  offline: "demo-shared-offline",
} as const;

