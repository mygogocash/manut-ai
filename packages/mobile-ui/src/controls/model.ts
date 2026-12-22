// What the live More and Settings controls decide, without the drawing (item 344a): Scheduled (the team's routines, with
// pause, resume, the night reply allowance and Remove), Customize (what Manut remembers, with the three-step Forget) and the
// read-only Budget. Each view draws only what its host's `ControlsApi` gives it, so a host with no cloud session (the phone
// today) draws none of it, and a helper, whose API refuses the owner's routes, is given none of them: a control the person may
// not use is left out, never greyed.
//
// Nothing here changes anything by itself. A view reads its own list when it opens (`list()`, a read), and calls every other method of
// the host only from a button the person pressed, and closing,
// swiping or leaving a view calls nothing, so a Forget that was opened and never decided simply runs out (ten minutes) in the
// API, as an ask does.

/** A host's answer: what it gave, or the API's own refusal code (`owner_only`, `not_found`, `already_known`, `fact_changed`, ...),
 *  which the view puts in words, or shows as a general "did not work" where it does not know the code. */
export type Done<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string };

/** One routine as Scheduled shows it. `night` is the owner's standing allowance, while it holds. */
export interface RoutineItem {
  readonly id: string;
  readonly name: string;
  /** The trigger in the API's words ("Every day at 08:00"). */
  readonly when: string;
  readonly paused: boolean;
  /** When it runs next, as the API says it (an ISO instant), or null while it is paused. */
  readonly next: string | null;
  /** The allowance's window, while the owner's night reply allowance holds on this routine; null when it does not. */
  readonly night: { readonly from: string; readonly to: string } | null;
  /** The routine's own night window where approval-core would let the owner turn the allowance on (a reply routine on a window that
   *  crosses midnight); null otherwise. Only then is the switch drawn, and the window is what the owner is shown before agreeing. A
   *  routine that is not allowable and has no allowance shows no switch. */
  readonly window: { readonly from: string; readonly to: string } | null;
}

export interface ScheduledApi {
  list(): Promise<Done<readonly RoutineItem[]>>;
  pause(id: string): Promise<Done<RoutineItem>>;
  resume(id: string): Promise<Done<RoutineItem>>;
  /** Turns the night reply allowance on, only for a routine whose `allowable` is true. The host sends `{ routineId, scope }` and the window the owner was shown (`from`, `to`). */
  allow(id: string): Promise<Done<RoutineItem>>;
  /** Takes the allowance back. */
  stop(id: string): Promise<Done<RoutineItem>>;
  /** Step 1 of Remove: opens the ask naming this routine and its exact name. Opening removes nothing. */
  openRemoval(routine: RoutineItem): Promise<Done<RoutineAsk>>;
  /** Step 2: the owner's answer to that ask. `true` only from the Remove button; Keep sends `false`. */
  decideRemoval(ask: RoutineAsk, approve: boolean): Promise<Done<null>>;
  /** Step 3: takes the routine away, with its runs, using the yes just settled. Called only after `decideRemoval(ask, true)` answered ok. */
  remove(id: string, ask: RoutineAsk): Promise<Done<string>>;
}

/** The ask a routine's removal opens: the API's own request, named by its id and the revision the person was shown. */
export interface RoutineAsk {
  readonly id: string;
  readonly revision: number;
}

/** The reasons the API names for keeping a fact it does not use (item 378, `NOT_USED_REASONS` in `@manut/shop-memory`, which this
 *  package does not depend on, so the web's tests check the two lists agree): words that look like they hold a password or a PIN,
 *  a card number or a full ID number, kept from before memory refused such words (item 364). */
export const FACT_NOT_USED_REASONS = ["looks_like_password", "looks_like_card_number", "looks_like_id_number"] as const;

/** Why Manut keeps a fact but does not use it, whatever its state: one of the API's reasons, or `other` for a reason this build
 *  does not know, which is still never shown as used. */
export type FactNotUsed = (typeof FACT_NOT_USED_REASONS)[number] | "other";

const NOT_USED: ReadonlySet<unknown> = new Set(FACT_NOT_USED_REASONS);

/** The API's `notUsed` on a fact, as Customize reads it: null when it names none, a reason this build knows as itself, and `other`
 *  for anything else it sends, so a fact the API holds back is never shown as used because this build cannot read why. */
export function notUsedOf(v: unknown): FactNotUsed | null {
  if (v === undefined || v === null) return null;
  return NOT_USED.has(v) ? (v as FactNotUsed) : "other";
}

/** One thing Manut remembers. `source` is already in words (where it came from). */
export interface FactItem {
  readonly id: string;
  readonly text: string;
  readonly status: "confirmed" | "waiting";
  readonly source: string;
  readonly corrected: boolean;
  /** Why Manut keeps this fact but does not use it (item 378); null when nothing in its words holds it back. Such a fact is shown
   *  with the reason and only Forget, whatever its status. */
  readonly notUsed: FactNotUsed | null;
}

/** The ask a Forget opens: the API's own request, named by its id and the revision the person was shown. */
export interface ForgetAsk {
  readonly id: string;
  readonly revision: number;
}

export interface CustomizeApi {
  list(): Promise<Done<readonly FactItem[]>>;
  remember(text: string): Promise<Done<FactItem>>;
  confirm(id: string): Promise<Done<FactItem>>;
  correct(id: string, text: string): Promise<Done<FactItem>>;
  /** Step 1 of Forget: opens the ask naming this fact and its exact words. Opening never forgets anything. */
  openForget(fact: FactItem): Promise<Done<ForgetAsk>>;
  /** Step 2: the owner's answer to that ask. `true` only from the Forget button; Keep sends `false`. */
  decideForget(ask: ForgetAsk, approve: boolean): Promise<Done<null>>;
  /** Step 3: forgets the fact, with the yes that was just settled. Called only after `decideForget(ask, true)` answered ok. */
  forget(fact: FactItem, ask: ForgetAsk): Promise<Done<null>>;
}

/** What the live controls need from a host: each part is given only where it works and where the person may use it. */
export interface ControlsHost {
  readonly scheduled?: ScheduledApi;
  readonly customize?: CustomizeApi;
}

/** The facts as Customize lists them: what waits for the person's OK first, then the rest, then what Manut keeps but does not use
 *  (item 378), each group in the order read. */
export function orderedFacts(facts: readonly FactItem[]): FactItem[] {
  const used = facts.filter((f) => f.notUsed === null);
  return [...used.filter((f) => f.status === "waiting"), ...used.filter((f) => f.status === "confirmed"), ...facts.filter((f) => f.notUsed !== null)];
}

/** The most characters a fact takes (docs/pilot-api.md, "Memory": 1 to 280). */
export const FACT_LIMIT = 280;

/** Whether `text` is something the API would take as a fact, so the Save and Remember buttons are not offered for nothing. */
export function factTextOk(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= 1 && [...trimmed].length <= FACT_LIMIT;
}

// ---- Sites and Data controls (item 344b) ------------------------------------------------------------------------------

/** Who a saved sign-in may be used by: the members whose jobs run through a connection (`@manut/member-grants`' roster). */
export const SIGN_IN_MEMBERS = ["nam", "pim", "ton", "kit"] as const;

/** One saved sign-in as Sites lists it. There is no password here, ever: only that one is set, and when. */
export interface SignInItem {
  readonly id: string;
  readonly site: string;
  readonly origins: readonly string[];
  readonly username: string;
  readonly members: readonly string[];
  /** A member reported that the site refused the saved password; typing a new one mends it. */
  readonly broken: boolean;
  readonly passwordSetAt: string;
}

/** A sign-in to add, without its password: the password goes to `SitesApi.add` as its own argument, straight from its field. */
export interface NewSignIn {
  readonly site: string;
  readonly origins: readonly string[];
  readonly username: string;
  readonly members: readonly string[];
}

/** One machine that runs the team's browser. */
export interface OutpostItem {
  readonly id: string;
  readonly name: string;
  readonly kind: "this_mac" | "cloud";
  readonly online: boolean;
}

/** Whether Google Sheets is connected, as the API says it. */
export interface GoogleState {
  readonly connected: boolean;
  /** The API's own sentence when the connection broke ("... Connect Google again."), else null. */
  readonly broken: string | null;
  readonly sheet: { readonly title: string; readonly url: string | null } | null;
}

/** What asking Ton for a month's books came to: asked first (in Needs you), a draft, or why it did not run. */
export type BooksRun = { readonly outcome: "asked" } | { readonly outcome: "done"; readonly text: string } | { readonly outcome: "failed"; readonly reason: string };

export interface SitesApi {
  signIns(): Promise<Done<readonly SignInItem[]>>;
  /** `password` is read from its field at the press, sent once and kept nowhere. */
  add(signIn: NewSignIn, password: string): Promise<Done<SignInItem>>;
  setPassword(id: string, password: string): Promise<Done<SignInItem>>;
  setMembers(id: string, members: readonly string[]): Promise<Done<SignInItem>>;
  rename(id: string, site: string): Promise<Done<SignInItem>>;
  /** A new account or addresses. `password` is null only when addresses are only taken away (the API says `password_required` else). */
  change(id: string, origins: readonly string[], username: string, password: string | null): Promise<Done<SignInItem>>;
  /** The desktop's removal (`/vault/sign-ins/remove`), asked once in the view first. */
  remove(id: string): Promise<Done<string>>;
  outposts(): Promise<Done<readonly OutpostItem[]>>;
  renameOutpost(id: string, name: string): Promise<Done<OutpostItem>>;
  removeOutpost(id: string): Promise<Done<string>>;
  google(): Promise<Done<GoogleState>>;
  /** Google's consent page for this browser, to open in the browser's own window. */
  connect(): Promise<Done<string>>;
  disconnect(): Promise<Done<null>>;
  /** Asks Ton to send a month (`YYYY-MM`) of the books; the append itself asks the owner first, in Needs you. */
  books(month: string): Promise<Done<BooksRun>>;
  /** Optional external browser seam for opening verified Google OAuth URLs outside the WebView (item 344d). */
  openExternal?: (url: string) => void;
}

/** One chat as Data controls lists it for deleting. */
export interface ChatItem {
  readonly id: string;
  readonly title: string;
  readonly messageCount: number;
}

/** The ask a chat's removal opens: the API's own request, by its id and the revision the person was shown. */
export interface RemovalAsk {
  readonly id: string;
  readonly revision: number;
}

/** The workspaces an account deletion names, each by its exact name: `{ owned: [{ shop, name }] }`. */
export type OwnedConfirmation = readonly { readonly shop: string; readonly name: string }[];

export interface DataApi {
  /** Saves everything kept for the workspace as a file the person keeps; answers the file's name. */
  exportData(): Promise<Done<string>>;
  /** Delivers an export that `exportData` prepared but could not hand over because the system wanted a fresh tap (iOS
   *  Web Share needs the page's user activation, and a slow export outlives it). Call it straight from a tap handler,
   *  with nothing awaited first. Answers `save_failed` when nothing is prepared. */
  finishExport?(): Promise<Done<string>>;
  chats(): Promise<Done<readonly ChatItem[]>>;
  /** Step 1: opens the ask naming this chat and its exact title. Opening deletes nothing. */
  openChatRemoval(chat: ChatItem): Promise<Done<RemovalAsk>>;
  /** Step 2: the owner's answer. `true` only from the Delete button; Keep sends `false`. */
  decideChatRemoval(ask: RemovalAsk, approve: boolean): Promise<Done<null>>;
  /** Step 3: deletes the chat with the yes just settled. */
  removeChat(chat: ChatItem, ask: RemovalAsk): Promise<Done<null>>;
  /** Every workspace the person owns, whose exact names the account deletion asks to be typed. */
  readonly owned: OwnedConfirmation;
  /** True when the page has no workspace to work on (a stopped deletion left the person owning none): only the account section is drawn. */
  readonly accountOnly?: boolean;
  /** The confirmation a deletion that stopped part way was sent with, to be sent again unchanged; null when none is held. */
  pending(): OwnedConfirmation | null;
  /** Deletes the account. ok: done, and the host signs the app out. `deletion_incomplete`: the host holds what was sent as `pending`. */
  deleteAccount(owned: OwnedConfirmation): Promise<Done<null>>;
}

/** Whether every owned workspace's typed name is its exact name (outer spaces aside), so Delete may be pressed. */
export function namesMatch(owned: OwnedConfirmation, typed: Readonly<Record<string, string>>): boolean {
  return owned.every((one) => (typed[one.shop] ?? "").trim().normalize("NFC") === one.name.trim().normalize("NFC"));
}

/** Origins as typed, one per line or comma: each kept as written, trimmed, blanks dropped. The API checks them. */
export function originsOf(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((one) => one.trim())
    .filter((one) => one.length > 0);
}

/** The month before `now` in Bangkok, `YYYY-MM`: the newest month Ton can send, since a month must have ended. */
export function lastMonth(now: number): string {
  const bangkok = new Date(now + 7 * 3_600_000);
  const year = bangkok.getUTCFullYear();
  const month = bangkok.getUTCMonth();
  return month === 0 ? `${year - 1}-12` : `${year}-${String(month).padStart(2, "0")}`;
}
