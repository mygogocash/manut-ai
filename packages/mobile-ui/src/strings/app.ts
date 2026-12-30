/// Every word of the owner's web app (`/app/`), in one table, as the other pages keep theirs (approve/strings.ts,
/// join/strings.ts). English for now; a Thai table is a second object of the same type, written by the owner's writer.
/// Sentences that hold a name, a number or a time are functions, because Thai puts them in a different place. Copy rules
/// from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The phone board ("Manut AI
/// on the phone") gives the greeting, "{n} need you", Buddy's morning brief and the tabs; a request's card says what it
/// does and shows its exact words, as the approval page does. Signing in uses the join page's words (join/strings.ts).

import type { AttachWords } from "../chat/Attach";
import type { CompanionRefusal } from "../cloud/companion";
import type { ControlsWords } from "../controls/words";
import type { DataWords, SitesWords } from "../controls/dataWords";
import type { SettingsWords } from "../settings/words";
import { attachEn, macEn, type MacStrings } from "./mac";
import { th } from "./app.th";

export type MobileLang = "en" | "th";
export const MOBILE_LANGS: readonly MobileLang[] = ["en", "th"];
export const MOBILE_LANG_NAMES: Record<MobileLang, string> = { en: "English", th: "ไทย" };

/** First preferred language that mobile-ui speaks (`th` or `th-*` -> `th`), else English. */
export function detectMobileLang(prefs?: readonly string[]): MobileLang {
  const list = prefs ?? (typeof navigator === "undefined" ? undefined : navigator.languages?.length ? navigator.languages : [navigator.language]);
  for (const raw of list ?? []) {
    const base = raw.toLowerCase().split(/[-_]/)[0];
    if (base === "th") return "th";
    if (base === "en") return "en";
  }
  return "en";
}

export type AppStrings = {
  locale: string;
  brand: string;
  documentTitle: string;
  practiceMode: string;
  practiceReload: string;
  opening: string;

  signInTitle: string;
  signInBody: string;
  offTitle: string;
  offBody: string;
  signedOutTitle: string;
  signedOutBody: string;
  startFailedTitle: string;
  startFailedBody: string;
  tryAgain: string;

  needYou: (n: number) => string;
  tabs: { today: string; needs: string; chat: string; shops: string; mac: string };
  sections: string;
  /// The mobile shell's words (item 336), shown only with its switch on (src/app/shellSwitch.ts). They name a workspace,
  /// never a shop: the audience is anyone who works with AI (the owner, 4 Dec 2026).
  shell: {
    home: string;
    manut: string;
    more: string;
    back: string;
    menu: string;
    closeMenu: string;
    tabs: string;
    practice: string;
    exitPractice: string;
    workspaces: string;
    workspacesTitle: string;
    youOwnWorkspace: string;
    workspaceNotReady: string;
    /// More's grid and its pins (item 339).
    moreHint: string;
    pin: string;
    unpin: string;
    options: string;
    replaceTitle: string;
    replaceWith: string;
    cancel: string;
    pinned: string;
    unpinned: string;
    pinsFull: string;
    search: string;
    settings: string;
    /// Home (item 337), under the keys the phone's dictionaries use (`phone.greetNamed` and the rest).
    greetNamed: string;
    homeAsk: string;
    askAnything: string;
    cannotStart: string;
    deck: string;
    allClear: string;
    needsYouCount: string;
    /// The morning brief (item 350a): Home's first card, its dismiss button, and its mark in the Manut thread.
    brief: string;
    briefDismiss: string;
    briefMark: string;
  };
  /// The words of Settings and Search in the mobile shell (item 340), under the same keys the phone's dictionaries use
  /// (apps/desktop/src/i18n/<lang>/phone.ts), so the one screen is drawn with either. Workspace, never shop.
  settings: SettingsWords;
  /// The words of Scheduled and Customize (item 344a). English, as the app's other words are until its Thai table (item 334).
  controls: ControlsWords;
  /// The words of Sites and Data controls (item 344b), English as `controls` are.
  sites: SitesWords;
  data: DataWords;
  greeting:(part: "morning" | "afternoon" | "evening", name: string | null) => string;

  briefTitle: string;
  briefWaits: string;
  waitingCount: (n: number) => string;
  openNeeds: string;

  chatTitle: string;
  chatBody: string;
  /// The Manut tab's lifelong conversation (item 342), in the mobile shell.
  companion: {
    messageLabel: string;
    send: string;
    you: string;
    sending: string;
    notSent: string;
    /// The receipt of a send whose answer never came (the connection failed): it may have gone, so it is not "Didn't send".
    notConfirmed: string;
    tryAgain: string;
    earlier: string;
    loading: string;
    empty: string;
    /// The person owns no workspace that is open now: the conversation is an owner's.
    noOwned: string;
    /// Why it could not be read, or a message not sent.
    why: Record<CompanionRefusal, string>;
    /// Rate-limit copy when the server reports when the next send is allowed.
    rateLimitedAt?: (when: string) => string;
    /// Plain-language note shown after reload or session expiry when an attached file was not kept.
    reattachNote?: string;
    /// Label for dismissing the reattach note.
    dismissNote?: string;
    /// Reading earlier messages failed because the connection did: nothing was being sent, so it says only that.
    olderOffline: string;
    /// A helper handing the owner a request they may not decide.
    passOnNote: (owner: string) => string;
    passOn: (owner: string) => string;
    passingOn: string;
    passedOn: (owner: string) => string;
    passOnBadNote: string;
    passOnFailed: string;
    /// Under the person's message the server let through to the model (item 343): never on a timer, never assumed.
    seen: string;
    /// A line where Manut handed a request to a team member (item 383c5).
    gaveTo: (who: string) => string;
    /// The composer's + and its sheet (item 343).
    attach: AttachWords;
  };

  shopsTitle: string;
  youOwn: string;
  youHelp: (owner: string) => string;
  helperRule: (owner: string) => string;
  shopNotReady: string;
  signOut: string;
  signingOut: string;
  signOutOffline: string;
  signOutFailed: string;
  /// Workspace notifications (item 349): the row on each workspace, and the words a workspace push shows (swPush.ts).
  notify: {
    title: string;
    body: string;
    quiet: (start: string, end: string) => string;
    loading: string;
    unsupported: string;
    unavailable: string;
    denied: string;
    failed: string;
    retry: string;
    on: string;
    off: string;
    pushTitle: string;
    pushOne: string;
    pushMany: (n: number) => string;
  };

  needsTitle: string;
  loadingNeeds: string;
  nothingWaitsTitle: string;
  nothingWaitsBody: string;
  shopUnreadable: (shop: string) => string;
  shopLeft: (shop: string, why: "removed" | "unlinked", date: string | null) => string;
  unreadable: (n: number) => string;

  /// What kind of thing a request is, on its tag.
  kindTag: (kind: string, operation: string | undefined) => string;
  /// What approving it does, in one sentence.
  consequence: (kind: string, operation: string | undefined) => string;
  replyLabel: string;
  sentenceLabel: string;
  /// Who a request's own words go to, shown beside them so two identical replies to different people never look alike.
  recipientLine: (recipient: string) => string;
  otherAction: (operation: string, target: string) => string;
  askedIn: (shop: string, when: string) => string;
  expiresHint: (when: string) => string;
  whenToday: (clock: string) => string;
  whenTomorrow: (clock: string) => string;
  whenOn: (clock: string, date: string) => string;
  passedOn: (name: string, note: string) => string;
  approve: string;
  approving: string;
  decline: string;
  declining: string;
  /// Accessible confirmation and recipient check labels (item #1152, UX B01).
  confirm: {
    checkRecipient: string;
    twoStepConfirm: string;
    holdToConfirm: string;
    holdingLabel: string;
    releaseLabel: string;
    confirmSend: string;
    cancelConfirm: string;
    confirmCancelled: string;
    confirmDisarmed: string;
    armedAnnouncement: string;
    checkStatus: string;
    checkingStatus: string;
    stageAccepted: string;
    stageDelivered: string;
  };
  /// Who may decide what, as approval-core's `mayDecide` says: a helper sees why a request waits for the owner.
  ownerOnly: (kind: string) => string;
  waitsFor: (owner: string) => string;
  outdated: string;

  sent: string;
  /** The same answer in Practice, which sends nothing: it must not say a send happened. */
  practiceSent: string;
  sending: string;
  sendFailed: (line: boolean) => string;
  sendUnknown: string;
  declined: string;
  already: (who: Who, approved: boolean, when: string | null) => string;
  nothingSentTwice: string;
  changed: string;
  superseded: (reason: string) => string;
  expired: (when: string | null) => string;
  notOffered: string;
  consentRequired: (shop: string) => string;
  switchedOff: string;
  gone: string;
  unclear: string;

  recentTitle: string;
  recentNone: string;
  answeredBy: (who: Who, approved: boolean, when: string | null) => string;
  ranOut: (when: string | null) => string;
  noLongerAsked: string;

  offlineTitle: string;
  offlineBody: string;
  offlineHeld: (when: string) => string;
  backOnline: string;

  /// The Your Mac tab (src/app/mac/, docs/remote-access.md).
  mac: MacStrings;

  /// The page for one chat a link opens (item 331b, src/app/OneChat.tsx). A chat that is not there and one the person may
  /// not see share `refusedBody`, so nothing leaks.
  oneChat: {
    back: string;
    loading: string;
    copyLink: string;
    copied: string;
    copyFailed: string;
    refusedTitle: string;
    refusedBody: string;
    goToChats: string;
    failedTitle: string;
    failedBody: string;
    offlineBody: string;
    you: string;
    manut: string;
    messages: string;
    cut: string;
    earlier: string;
    gaveTo: (who: string) => string;
  };
};

// The Your Mac tab's words and their type live in ./mac (item 335b), which the iPhone app's frame reads too.
// They keep their names here for what imports them from this file.
export { editorWords, fileWords, machineManagementWords, macEn, previewWords, simWords, type MacStrings } from "./mac";

/// Who decided, as the app can tell: the person, the shop's owner (from the LINE link or another way), a helper whose
/// name the app is not told, or someone in a role this build does not know.
export type Who =
  | { kind: "you"; link: boolean }
  | { kind: "owner"; name: string; link: boolean }
  | { kind: "helper" }
  | { kind: "someone" };

/// " from the LINE link" when the owner's link decided it.
const fromLink = (who: Who) => ((who.kind === "you" || who.kind === "owner") && who.link ? " from the LINE link" : "");

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function whoName(who: Who, start: boolean): string {
  switch (who.kind) {
    case "you":
      return start ? "You" : "you";
    case "owner":
      return who.name;
    case "helper":
      return start ? "A helper" : "a helper";
    case "someone":
      return start ? "Someone" : "someone";
  }
}

const KIND_TAGS: Readonly<Record<string, string>> = {
  message: "Message",
  reply: "Reply",
  money: "Money",
  public_post: "Public post",
  payment_confirmation: "Payment",
  command: "Workspace records",
};

const OPERATION_TAGS: Readonly<Record<string, string>> = {
  "line.message.push": "LINE reply",
  "google.sheets.append": "Books",
  "browser.submit": "Website form",
};

const CONSEQUENCES: Readonly<Record<string, string>> = {
  "line.message.push": "Sends a reply to a customer on LINE. It can't be unsent.",
  "google.sheets.append": "Adds a month of the workspace's books to the owner's Google Sheet.",
  "browser.submit": "Fills in a form on a website and sends it for the workspace.",
  message: "Sends a message. It can't be unsent.",
  reply: "Sends a reply. It can't be unsent.",
  money: "Moves the workspace's money.",
  public_post: "Posts where anyone can see it.",
  payment_confirmation: "Tells a customer their payment arrived, which releases the goods.",
  command: "Changes the workspace's own records.",
};

const OWNER_ONLY: Readonly<Record<string, string>> = {
  money: "Only the owner can approve money.",
  public_post: "Only the owner can approve public posts.",
  payment_confirmation: "Only the owner can confirm that a payment arrived.",
  command: "Only the owner can approve changes to the workspace's own records.",
};

export const en: AppStrings = {
  locale: "en-GB",
  brand: "Manut AI",
  documentTitle: "Manut AI",
  practiceMode: "Practice mode. This app uses sample data and sends nothing.",
  practiceReload: "Practice keeps you signed in until the page reloads. The real app stays signed in.",
  opening: "Opening Manut AI",

  signInTitle: "Sign in to Manut AI",
  signInBody: "Sign in with your email address to see what waits for you in your workspaces.",
  offTitle: "Signing in isn't on yet",
  offBody:
    "Manut AI can't sign you in with an email code yet, so this app can't open your workspaces today. The approval links Manut AI sends you on LINE still work.",
  signedOutTitle: "You're signed out",
  signedOutBody: "Your sign-in on this phone ended. Sign in again to see what waits for you.",
  startFailedTitle: "Manut AI did not answer",
  startFailedBody: "Check your connection and try again in a moment.",
  tryAgain: "Try again",

  needYou: (n) => `${n} need you`,
  tabs: { today: "Today", needs: "Needs you", chat: "Chat", shops: "Workspaces", mac: "Your machines" },
  sections: "Sections",
  shell: {
    home: "Home",
    manut: "Manut",
    more: "More",
    back: "Back",
    menu: "Menu",
    closeMenu: "Close the menu",
    tabs: "Sections",
    practice: "Practice",
    exitPractice: "Exit",
    workspaces: "Workspaces",
    workspacesTitle: "Your workspaces",
    youOwnWorkspace: "You own this workspace",
    workspaceNotReady: "Manut AI could not open this workspace just now. Its requests show once it can.",
    moreHint: "Tap and hold an item to pin it to the tab bar",
    pin: "Pin to tab bar",
    unpin: "Unpin from tab bar",
    options: "Options for {name}",
    replaceTitle: "The tab bar holds two pinned items. Replace which one?",
    replaceWith: "Replace {name}",
    cancel: "Cancel",
    pinned: "{name} is pinned to the tab bar.",
    unpinned: "{name} is no longer pinned.",
    pinsFull: "The tab bar's two spots hold pins that are hidden in this workspace. Unpin one in the workspace where it shows, then pin this.",
    search: "Search",
    settings: "Settings",
    greetNamed: "{greeting}, {name}",
    homeAsk: "What would you like to work on?",
    askAnything: "Ask anything",
    cannotStart: "Chatting with Manut is not available yet. It comes once the team's AI model is switched on.",
    deck: "Right now",
    allClear: "Nothing needs you",
    needsYouCount: "Needs you, {count} waiting",
    brief: "Morning brief",
    briefDismiss: "Dismiss the morning brief",
    briefMark: "Daily summary",
  },
  controls: {
    scheduled: "Scheduled",
    scheduledHint: "What your team does on its own, and when. Pause one any time.",
    scheduledEmpty: "Nothing is scheduled yet.",
    customize: "Customize",
    customizeHint: "What Manut remembers about your business. You can read, correct and remove all of it.",
    customizeEmpty: "Nothing remembered yet.",
    loading: "Loading…",
    loadFailed: "This did not load. Try again.",
    retry: "Try again",
    changeFailed: "That did not work. Check the list to see where things stand now.",
    paused: "Paused",
    nextRun: "Next: {when}",
    pause: "Pause",
    resume: "Resume",
    pauseNamed: "Pause {name}",
    resumeNamed: "Resume {name}",
    nightLabel: "Night replies without asking",
    nightSays:
      "From {from} to {to}, replies that only say where a customer's order is go out without asking you. Anything about money, refunds, or an order that cannot be found still asks first.",
    nightTurnOn: "Turn on",
    nightCancel: "Cancel",
    nightIsOn: "Order-status replies go out on their own from {from} to {to}. Anything else still asks first.",
    nightNotReply: "Night replies are only for a routine that replies to customers.",
    nightNotNight: "Night replies are only for a routine that runs in a window crossing midnight, such as 21:00 to 08:00.",
    remove: "Remove",
    removeNamed: "Remove {name}",
    removeAsk: "Remove “{name}”? It stops running and its past runs are deleted. This cannot be undone.",
    removeYes: "Remove it",
    keepRoutine: "Keep it",
    notFound: "That is gone already.",
    ownerOnly: "Only the owner can do this.",
    waiting: "Waiting for your OK",
    waitingNote: "A fact waiting for your OK is not used until you confirm it.",
    itsTrue: "It's true",
    correct: "Correct",
    forget: "Forget",
    itsTrueNamed: "It's true: {text}",
    correctNamed: "Correct: {text}",
    forgetNamed: "Forget: {text}",
    remember: "Remember",
    rememberLabel: "Tell Manut something to remember",
    correctLabel: "New words for this fact",
    save: "Save",
    cancel: "Cancel",
    forgetAsk: "Forget “{text}”? Manut stops using it and does not learn it again unless you say it yourself.",
    forgetYes: "Forget it",
    keep: "Keep it",
    sourceOwner: "You told Manut",
    sourceLearned: "Learned by Manut",
    corrected: "Corrected by you",
    alreadyKnown: "Manut already knows this.",
    invalidText: "Say it in 1 to 280 characters.",
    looksLikePassword: "That looks like it holds a password or a PIN, so Manut won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the password or PIN out.",
    looksLikeCardNumber: "That looks like it holds a card number, so Manut won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the card number out.",
    looksLikeIdNumber: "That looks like it holds a full ID number, so Manut won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the ID number out.",
    looksLikePasswordKept: "That fact looks like it holds a password or a PIN. Manut still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell Manut again without the password or PIN if you need to.",
    looksLikeCardNumberKept: "That fact looks like it holds a card number. Manut still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell Manut again without the card number if you need to.",
    looksLikeIdNumberKept: "That fact looks like it holds a full ID number. Manut still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell Manut again without the ID number if you need to.",
    notUsed: "Not used",
    notUsedOther: "Manut still keeps this fact but doesn't use it, for a reason this version of the app can't show. Forget it if you don't need it.",
    forgetAskNotUsed: "Forget “{text}”? Manut already doesn't use it, and forgetting removes it for good. If Manut still needs the rest, tell it again without the password or number.",
    forgetAskNotUsedOther: "Forget “{text}”? Manut already doesn't use it, and forgetting removes it for good.",
    full: "Manut already holds {max} facts. Forget one first.",
    factGone: "That fact is gone already.",
    factChanged: "That fact changed while you were looking. Look again.",
    askEnded: "That question ran out, so nothing was forgotten. Press Forget to ask again.",
    forgotten: "Forgotten.",
  },
  sites: {
    sites: "Sites",
    sitesHint: "The sites your team signs in to for you, the machines that run its browser, and Google Sheets.",
    loading: "Loading…",
    loadFailed: "This did not load. Try again.",
    retry: "Try again",
    changeFailed: "That did not work. Nothing was changed.",
    cancel: "Cancel",
    save: "Save",
    signIns: "Saved sign-ins",
    signInsEmpty: "No saved sign-ins yet.",
    memberNames: { nam: "Nam", pim: "Pim", ton: "Ton", kit: "Kit" },
    usedBy: "Used by {names}",
    passwordSet: "Password set {when}",
    broken: "The site refused the password",
    addSignIn: "Add a sign-in",
    siteLabel: "Site name",
    originsLabel: "Site addresses",
    originsHelp: "One per line, as the browser shows it, such as https://sellercenter.lazada.co.th",
    usernameLabel: "Account",
    passwordLabel: "Password",
    passwordChangeHelp: "Type it again when you change the account or add an address. Leave it empty when you only take an address away.",
    membersLabel: "Who may use it",
    add: "Add",
    newPassword: "New password",
    whoMayUse: "Who may use it",
    rename: "Rename",
    changeAccount: "Change account",
    remove: "Remove",
    newPasswordNamed: "New password for {site}",
    whoMayUseNamed: "Who may use {site}",
    renameNamed: "Rename {site}",
    changeAccountNamed: "Change the account for {site}",
    removeNamed: "Remove {site}",
    removeSignInAsk: "Remove the sign-in for {site} ({username})? Your team can no longer sign in there, and its password is deleted. This cannot be undone.",
    removeYes: "Remove it",
    keep: "Keep it",
    saved: "Saved.",
    outposts: "Machines",
    outpostsHint: "The machines that run your team's browser.",
    outpostsEmpty: "No machines yet.",
    thisMac: "This Mac",
    cloud: "Cloud",
    online: "Online",
    asleep: "Asleep",
    outpostNameLabel: "Name",
    renameOutpostNamed: "Rename {name}",
    removeOutpostNamed: "Remove {name}",
    removeOutpostAsk: "Remove {name}? It stops working at once, and what it was about to do is stopped. This cannot be undone.",
    google: "Google Sheets",
    googleHint: "Ton writes your monthly books to a sheet in your own Google Drive, and asks you before each month goes.",
    googleConnected: "Connected",
    googleNotConnected: "Not connected",
    googleSheet: "Sheet: {title}",
    openSheet: "Open the sheet",
    connect: "Connect Google",
    connectOpen: "Google's page is ready. Open it, say yes there, then come back and check again.",
    connectLink: "Open Google's page",
    disconnect: "Disconnect",
    disconnectAsk: "Disconnect Google? Ton stops writing your books to the sheet. The sheet stays in your Drive.",
    disconnectYes: "Disconnect",
    disconnected: "Google is disconnected.",
    monthLabel: "Month to send",
    sendBooks: "Send the books",
    booksAsked: "Ton asked you first. The month is waiting in Needs you.",
    booksDraft: "Ton kept a draft.",
    refusal: {
      invalid_site: "Give the site a name of 1 to 80 characters.",
      invalid_origins: "Give 1 to 5 addresses, each starting with https:// and nothing after the site, such as https://sellercenter.lazada.co.th",
      invalid_username: "Type the account, up to 256 characters.",
      invalid_password: "Type the password, up to 1,024 characters.",
      invalid_members: "Choose at least one member.",
      invalid_name: "Give it a name of 1 to 80 characters.",
      password_required: "Type the password again to change the account or add an address.",
      no_change: "That is the same account and addresses. Nothing was changed.",
      too_many_sign_ins: "You already have 50 saved sign-ins. Remove one first.",
      sign_in_not_found: "That sign-in is gone already.",
      outpost_not_found: "That machine is gone already.",
      vault_not_configured: "Saved sign-ins are not set up yet. Nothing was saved.",
      vault_unavailable: "Saved sign-ins could not be reached. Try again.",
      google_not_configured: "Google Sheets is not set up yet.",
      not_connected: "Google is not connected.",
      google_broken: "Google stopped working. Connect Google again.",
      month_not_over: "That month is not over yet.",
      month_incomplete: "That month is too far back to send whole.",
      team_paused: "Your team is paused. Resume it first.",
      member_off: "Ton is turned off. Turn Ton on first.",
      owner_only: "Only the owner can do this.",
      network: "No answer came. Check the connection and try again.",
    },
  },
  data: {
    data: "Data controls",
    dataHint: "Save a copy of everything kept for this workspace, delete a chat, or delete your account.",
    loading: "Loading…",
    loadFailed: "This did not load. Try again.",
    retry: "Try again",
    changeFailed: "That did not work. Check the list to see where things stand now.",
    keep: "Keep it",
    exportTitle: "Export",
    exportHint: "A file with everything kept for this workspace, for you to keep. It holds your customers' words, so keep it safe.",
    exportButton: "Save a copy",
    shareExportButton: "Share the file",
    exported: "Saved as {name}.",
    chatsTitle: "Delete a chat",
    chatsHint: "A deleted chat and its messages are gone for good.",
    chatsEmpty: "No chats yet.",
    messages: "{count} messages",
    deleteChat: "Delete",
    deleteChatNamed: "Delete the chat {title}",
    deleteChatAsk: "Delete the chat “{title}” and all its messages? This cannot be undone.",
    deleteChatYes: "Delete it",
    chatDeleted: "The chat is deleted.",
    accountTitle: "Delete your account",
    accountHint: "This deletes your account and every workspace you own, with everything kept for them. Type each workspace's name to confirm.",
    typeName: "Type {name}",
    deleteAccount: "Delete my account",
    deletionIncomplete: "It stopped part way. Press Finish deleting to send the same confirmation again.",
    finishDeleting: "Finish deleting",
    deletionSignIn: "You were signed out part way. Sign in again, open Data controls and press Finish deleting.",
    refusal: {
      name_mismatch: "A name does not match. Type each name exactly as shown.",
      owned_changed: "Your workspaces changed. Close this and look again.",
      not_owner_now: "You no longer own one of these workspaces. Close this and look again.",
      deletion_running: "A deletion is already running. Wait a moment, then press again.",
      export_incomplete: "Part of the export could not be read. Nothing was saved. Try again.",
      too_large: "This export is too large for the phone app. Open Manut AI in a browser (/app/) to save a copy.",
      save_failed: "The file could not be saved. Try again.",
      export_ready: "The file is ready. Press Share the file to save it.",
      thread_changed: "That chat changed while you were looking. Look again.",
      thread_not_found: "That chat is gone already.",
      approval_expired: "That question ran out, so nothing was deleted. Press Delete to ask again.",
      approval_required: "That question ran out, so nothing was deleted. Press Delete to ask again.",
      approval_consumed: "That question ran out, so nothing was deleted. Press Delete to ask again.",
      approval_not_found: "That question ran out, so nothing was deleted. Press Delete to ask again.",
      already_decided: "That question ran out, so nothing was deleted. Press Delete to ask again.",
      changed: "That question ran out, so nothing was deleted. Press Delete to ask again.",
      owner_only: "Only the owner can do this.",
      rate_limited: "Too many tries. Wait a minute, then press again.",
      network: "No answer came. Check the connection and try again.",
    },
  },
  settings: {
    "phone.set.title": "Settings",
    "phone.set.close": "Close settings",
    "phone.set.about": "About this app",
    "phone.set.version": "Version {version}",
    "phone.set.you": "You",
    "phone.set.workspace": "Workspace",
    "phone.set.switchWorkspace": "Switch workspace",
    "phone.set.general": "General",
    "phone.set.theme": "Theme",
    "phone.set.themeLight": "Light",
    "phone.set.themeDark": "Dark",
    "phone.set.themeSystem": "System",
    "phone.set.oled": "Pure black in dark",
    "phone.set.textSize": "Text size",
    "phone.set.textSmall": "Small",
    "phone.set.textNormal": "Medium",
    "phone.set.textLarge": "Large",
    "phone.set.textLargest": "Largest",
    "phone.set.language": "Language",
    "phone.set.budget": "Budget",
    "phone.set.budgetUsed": "Used this month",
    "phone.set.budgetLimit": "Monthly limit",
    "phone.set.budgetFreeLimit": "Free allowance this month",
    "phone.set.notifications": "Notifications",
    "phone.set.on": "On",
    "phone.set.off": "Off",
    "phone.set.security": "Security and login",
    "phone.set.pairedMacs": "Paired Macs",
    "phone.set.noMacs": "No Mac is paired",
    "phone.set.faceId": "Face ID",
    "phone.set.faceIdBody": "Face ID guards the keys this phone holds for your paired Macs.",
    "phone.set.code": "Code and machines",
    "phone.set.codeLive": "Connected",
    "phone.set.codeAway": "Away",
    "phone.set.storage": "Storage",
    "phone.set.storageBody": "Chats are kept in memory only. They go when you close this page.",
    "phone.set.signOut": "Sign out",
    "phone.set.signingOut": "Signing out",
    "phone.set.exitPractice": "Exit Practice",
    "phone.find.search": "Search",
    "phone.find.close": "Close search",
    "phone.find.empty": "Search what waits for you, your chats and your projects",
    "phone.find.none": "Nothing found for \u201c{query}\u201d",
    "phone.find.waiting": "Waiting for you",
    "phone.find.chats": "Chats",
    "phone.find.projects": "Projects",
    "phone.find.results": "{count} results",
    "phone.find.scope": "Filter results",
    "phone.find.scopeAll": "All",
    "phone.find.scopeWaiting": "Waiting",
    "phone.find.routines": "Routines",
    "phone.find.memory": "Memory",
    "phone.find.searching": "Searching\u2026",
    "phone.find.partial": "Showing recent results. Older messages weren't all searched.",
    "phone.find.offline": "Offline. Showing only what is already loaded.",
    "phone.find.failed": "Search didn't finish. Check your connection and try again.",
    "phone.find.rateLimited": "Too many searches right now. Wait a moment and try again.",
    "phone.find.ownerOnly": "Only the workspace owner can search this.",
    "phone.find.signedOut": "You're signed out. Sign in again to search your workspace.",
    "phone.find.tooLong": "Keep your search to {max} characters or fewer.",
    "phone.find.retry": "Try again",
    "phone.find.inCloud": "Cloud",
  },
  greeting:(part, name) => `Good ${part}${name ? `, ${name}` : ""}`,

  briefTitle: "Manut's morning brief",
  briefWaits: "Manut writes a brief each morning once the team's AI model is switched on. It isn't on yet.",
  waitingCount: (n) => (n === 0 ? "Nothing waits for you right now." : `${plural(n, "request waits", "requests wait")} for you.`),
  openNeeds: "Open Needs you",

  chatTitle: "Chat with Manut",
  chatBody:
    "Chatting with Manut comes once the team's AI model is switched on. Until then, the team asks before anything public, costly or final, and you answer in Needs you.",
  companion: {
    messageLabel: "Message Manut",
    send: "Send",
    you: "You",
    sending: "Sending",
    notSent: "Didn't send",
    notConfirmed: "Not confirmed",
    tryAgain: "Try again",
    earlier: "Show earlier messages",
    loading: "Opening your chat with Manut",
    empty: "Say hello to Manut. Anything public, costly or final still asks you first, here in this chat.",
    noOwned: "Chatting with Manut belongs to a workspace's owner. What waits for you is here.",
    olderOffline: "Manut AI could not load earlier messages, as the connection failed. Try again in a moment.",
    why: {
      offline: "Manut AI could not confirm this was sent, as the connection failed. Check your chat before you try again.",
      signed_out: "You're signed out. Sign in again to chat with Manut.",
      session_ended: "Manut AI could not open this workspace just now. Try again in a moment.",
      owner_only: "Only the workspace's owner chats with Manut.",
      switched_off: "Chatting with Manut isn't switched on for this workspace yet.",
      consent_required: "Manut needs your consent to work in the cloud before it can answer.",
      rate_limited: "That's a lot of messages this hour. Try again in a few minutes.",
      budget_exceeded: "This month's AI budget is used up, so Manut can't answer until it's raised.",
      companion_full: "Your chat with Manut is full. Remove an old part of it to go on.",
      not_configured: "Manut can't answer yet: the AI model isn't set up for this workspace.",
      too_long: "That message is too long. Send it in parts.",
      bad_file: "That file can't be sent. Attach a text file of up to 20,000 characters.",
      unavailable: "Manut couldn't answer just now. Try again in a moment.",
    },
    rateLimitedAt: (when) => `That's a lot of messages this hour. Try again at ${when}.`,
    reattachNote: "Your attached file wasn't kept. Add it again before sending.",
    dismissNote: "Dismiss",
    passOnNote: (owner) => `A note for ${owner}`,
    passOn: (owner) => `Pass on to ${owner}`,
    passingOn: "Passing on",
    passedOn: (owner) => `Passed on to ${owner}. It waits for them.`,
    passOnBadNote: "Write a note of up to 500 characters.",
    passOnFailed: "It could not be passed on just now. Try again in a moment.",
    seen: "Seen",
    gaveTo: (who) => `Manut gave this to ${who}`,
    attach: attachEn,
  },

  shopsTitle: "Your workspaces",
  youOwn: "You own this workspace",
  youHelp: (owner) => `You help ${owner}`,
  helperRule: (owner) => `You can approve messages and replies. Money, public posts and everything else wait for ${owner}.`,
  shopNotReady: "Manut AI could not open this workspace just now. Its requests show once it can.",
  signOut: "Sign out",
  signingOut: "Signing out",
  signOutOffline: "You're offline. Sign out when you're back online, so this phone keeps nothing.",
  signOutFailed: "Manut AI did not answer, so you're still signed in. Try again.",
  notify: {
    title: "Workspace notifications",
    body: "Tells this phone when something waits for you. It never shows what it is, and nothing is approved from it.",
    quiet: (start, end) => `Quiet from ${start} to ${end}, Bangkok time. Nothing comes then.`,
    loading: "Checking notifications",
    unsupported: "This browser cannot show notifications. On an iPhone, open Manut AI from your Home Screen.",
    unavailable: "Notifications are not switched on for Manut AI yet.",
    denied: "Notifications are blocked for Manut AI in this browser's settings.",
    failed: "That did not work. Try again.",
    retry: "Try again",
    on: "On",
    off: "Off",
    pushTitle: "Manut AI needs you",
    pushOne: "One new thing waits for you.",
    pushMany: (n) => `${n} new things wait for you.`,
  },

  needsTitle: "Needs you",
  loadingNeeds: "Loading what waits for you",
  nothingWaitsTitle: "Nothing waits for you",
  nothingWaitsBody: "When the team asks before something public, costly or final, it shows here.",
  shopUnreadable: (shop) => `Could not read ${shop} just now. What waits there shows once it can.`,
  shopLeft: (shop, why, date) =>
    why === "removed"
      ? `The owner removed you from ${shop}${date ? ` on ${date}` : ""}. Ask them if this is a mistake.`
      : `This account was unlinked from ${shop}${date ? ` on ${date}` : ""}. Ask the Manut AI team if this is a mistake.`,
  unreadable: (n) => `${plural(n, "request", "requests")} could not be read. Open Manut AI on the Mac to see ${n === 1 ? "it" : "them"}.`,

  kindTag: (kind, operation) => (operation && OPERATION_TAGS[operation]) ?? KIND_TAGS[kind] ?? kind,
  consequence: (kind, operation) =>
    (operation && CONSEQUENCES[operation]) ?? CONSEQUENCES[kind] ?? "Does something for the workspace.",
  replyLabel: "The reply, exactly as it will be sent",
  sentenceLabel: "Exactly what will be done",
  recipientLine: (recipient) => `To: ${recipient}`,
  otherAction: (operation, target) => `${operation} on ${target}`,
  askedIn: (shop, when) => `${shop}, asked ${when}`,
  expiresHint: (when) => `If nobody answers by ${when}, nothing is done.`,
  whenToday: (clock) => `${clock} today`,
  whenTomorrow: (clock) => `${clock} tomorrow`,
  whenOn: (clock, date) => `${clock} on ${date}`,
  passedOn: (name, note) => `${name} passed this on: “${note}”`,
  approve: "Approve",
  approving: "Approving",
  decline: "Decline",
  declining: "Declining",
  confirm: {
    checkRecipient: "Check recipient before sending",
    twoStepConfirm: "Two-step confirm",
    holdToConfirm: "Hold to approve",
    holdingLabel: "Keep holding…",
    releaseLabel: "Release to approve",
    confirmSend: "Confirm and send",
    cancelConfirm: "Cancel",
    confirmCancelled: "Confirmation cancelled. Nothing was sent.",
    confirmDisarmed: "The request changed. Review and confirm again.",
    armedAnnouncement: "Step 2 ready. Confirm and send, or press Escape to cancel.",
    checkStatus: "Check status",
    checkingStatus: "Checking status…",
    stageAccepted: "Accepted · Waiting for delivery · Read: not reported",
    stageDelivered: "Accepted · Delivered · Read: not reported",
  },
  ownerOnly: (kind) => OWNER_ONLY[kind] ?? "Only the owner can decide this.",
  waitsFor: (owner) => `It waits for ${owner}.`,
  outdated: "This needs a newer Manut AI to answer. Open Manut AI on the Mac.",

  sent: "Approved and sent.",
  practiceSent: "Approved. Practice sends nothing.",
  sending: "Approved. It's being sent now, once.",
  sendFailed: (line) =>
    line ? "You approved, but LINE did not accept the reply. Nothing was sent." : "You approved, but it could not be done. Nothing was sent.",
  sendUnknown: "We are not sure it was sent. Do not send it again; we will check.",
  declined: "You said no. Nothing was sent.",
  already: (who, approved, when) =>
    `${whoName(who, true)} already ${approved ? "approved" : "declined"} this${fromLink(who)}${when ? ` at ${when}` : ""}, so your answer was not used.`,
  nothingSentTwice: "Nothing was sent twice.",
  changed: "It changed since you saw it. Read it again before you answer.",
  superseded: (reason) =>
    reason === "withdrawn"
      ? "The team took this back. Nothing was decided."
      : reason === "attempt_ended" || reason === "turn_ended"
        ? "No longer asked: the work it was for has stopped. Nothing was decided."
        : "This no longer waits for an answer. Nothing was decided.",
  expired: (when) => `Nobody answered in time${when ? `: it ran out at ${when}` : ""}, so nothing was done.`,
  notOffered: "That answer isn't offered for this request. Nothing was decided.",
  consentRequired: (shop) => `${shop} hasn't agreed yet to let Manut AI send for it. Nothing was decided.`,
  switchedOff: "Answering is switched off for now. Nothing was decided.",
  gone: "This request is no longer here. Nothing was decided.",
  unclear: "We could not tell whether your answer arrived. Checking again before you can answer; nothing is ever sent twice.",

  recentTitle: "Answered lately",
  recentNone: "Nothing answered lately.",
  answeredBy: (who, approved, when) =>
    `${approved ? "Approved" : "Declined"} by ${whoName(who, false)}${fromLink(who)}${when ? ` at ${when}` : ""}.`,
  ranOut: (when) => `Nobody answered in time${when ? `. It ran out at ${when}` : ""}.`,
  noLongerAsked: "No longer asked.",

  offlineTitle: "You're offline",
  offlineBody: "What waits for you can't be shown or answered offline. It shows again when you're back online.",
  offlineHeld: (when) => `Read at ${when}. These may have changed, so they can't be answered until you're back online.`,
  backOnline: "Back online. Reading what waits for you again.",

  mac: macEn,

  oneChat: {
    back: "Back",
    loading: "Opening the chat",
    copyLink: "Copy link",
    copied: "Link copied. It opens this chat only for people who can already see it.",
    copyFailed: "Couldn't copy. Copy the link from here:",
    refusedTitle: "Can't open this",
    refusedBody: "This chat doesn't exist or you can't see it.",
    goToChats: "Go to my chats",
    failedTitle: "Couldn't open the chat",
    failedBody: "Something went wrong reading it. Try again in a moment.",
    offlineBody: "You're offline. Check your connection, then press Try again.",
    you: "You",
    manut: "Manut",
    messages: "Messages",
    cut: "This answer was cut short.",
    earlier: "Show earlier messages",
    gaveTo: (who) => `Manut gave this to ${who}`,
  },
};

export { th };

export function appStrings(lang: MobileLang = "en"): AppStrings {
  return lang === "th" ? th : en;
}
