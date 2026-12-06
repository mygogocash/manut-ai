/// Every word of the owner's web app (`/app/`), in one table, as the other pages keep theirs (approve/strings.ts,
/// join/strings.ts). English for now; a Thai table is a second object of the same type, written by the owner's writer.
/// Sentences that hold a name, a number or a time are functions, because Thai puts them in a different place. Copy rules
/// from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The phone board ("Manut AI
/// on the phone") gives the greeting, "{n} need you", Buddy's morning brief and the tabs; a request's card says what it
/// does and shows its exact words, as the approval page does. Signing in uses the join page's words (join/strings.ts).

import { macEn, type ControlsWords, type MacStrings, type SettingsWords } from "@manut/mobile-ui";
import type { CompanionRefusal } from "./companion";
import type { AttachWords } from "@manut/mobile-ui";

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
    search: string;
    settings: string;
    /// Home (item 337), under the keys the phone's dictionaries use (`phone.greetNamed` and the rest).
    greetNamed: string;
    homeAsk: string;
    cannotStart: string;
    deck: string;
    allClear: string;
    needsYouCount: string;
  };
  /// The words of Settings and Search in the mobile shell (item 340), under the same keys the phone's dictionaries use
  /// (apps/desktop/src/i18n/<lang>/phone.ts), so the one screen is drawn with either. Workspace, never shop.
  settings: SettingsWords;
  /// The words of Scheduled and Customize (item 344a). English, as the app's other words are until its Thai table (item 334).
  controls: ControlsWords;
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
    tryAgain: string;
    earlier: string;
    loading: string;
    empty: string;
    /// The person owns no workspace that is open now: the conversation is an owner's.
    noOwned: string;
    /// Why it could not be read, or a message not sent.
    why: Record<CompanionRefusal, string>;
    /// A helper handing the owner a request they may not decide.
    passOnNote: (owner: string) => string;
    passOn: (owner: string) => string;
    passingOn: string;
    passedOn: (owner: string) => string;
    passOnBadNote: string;
    passOnFailed: string;
    /// Under the person's message the server let through to the model (item 343): never on a timer, never assumed.
    seen: string;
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
  /// Who may decide what, as approval-core's `mayDecide` says: a helper sees why a request waits for the owner.
  ownerOnly: (kind: string) => string;
  waitsFor: (owner: string) => string;
  outdated: string;

  sent: string;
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
};

// The Your Mac tab's words and their type live in @manut/mobile-ui (item 335b), which the iPhone app's frame reads too.
// They keep their names here for what imports them from this file.
export { fileWords, machineManagementWords, macEn, previewWords, simWords, type MacStrings } from "@manut/mobile-ui";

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
  command: "Shop records",
};

const OPERATION_TAGS: Readonly<Record<string, string>> = {
  "line.message.push": "LINE reply",
  "google.sheets.append": "Books",
  "browser.submit": "Website form",
};

const CONSEQUENCES: Readonly<Record<string, string>> = {
  "line.message.push": "Sends a reply to a customer on LINE. It can't be unsent.",
  "google.sheets.append": "Adds a month of the shop's books to the owner's Google Sheet.",
  "browser.submit": "Fills in a form on a website and sends it for the shop.",
  message: "Sends a message. It can't be unsent.",
  reply: "Sends a reply. It can't be unsent.",
  money: "Moves the shop's money.",
  public_post: "Posts where anyone can see it.",
  payment_confirmation: "Tells a customer their payment arrived, which releases the goods.",
  command: "Changes the shop's own records.",
};

const OWNER_ONLY: Readonly<Record<string, string>> = {
  money: "Only the owner can approve money.",
  public_post: "Only the owner can approve public posts.",
  payment_confirmation: "Only the owner can confirm that a payment arrived.",
  command: "Only the owner can approve changes to the shop's own records.",
};

export const en: AppStrings = {
  locale: "en-GB",
  brand: "Manut AI",
  documentTitle: "Manut AI",
  practiceMode: "Practice mode. This app uses sample data and sends nothing.",
  practiceReload: "Practice keeps you signed in until the page reloads. The real app stays signed in.",
  opening: "Opening Manut AI",

  signInTitle: "Sign in to Manut AI",
  signInBody: "Sign in with your email address to see what waits for you in your shops.",
  offTitle: "Signing in isn't on yet",
  offBody:
    "Manut AI can't sign you in with an email code yet, so this app can't open your shops today. The approval links Manut AI sends you on LINE still work.",
  signedOutTitle: "You're signed out",
  signedOutBody: "Your sign-in on this phone ended. Sign in again to see what waits for you.",
  startFailedTitle: "Manut AI did not answer",
  startFailedBody: "Check your connection and try again in a moment.",
  tryAgain: "Try again",

  needYou: (n) => `${n} need you`,
  tabs: { today: "Today", needs: "Needs you", chat: "Chat", shops: "Shops", mac: "Your machines" },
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
    search: "Search",
    settings: "Settings",
    greetNamed: "{greeting}, {name}",
    homeAsk: "What would you like to work on?",
    cannotStart: "Chatting with Manut is not available yet. It comes once the team's AI model is switched on.",
    deck: "Right now",
    allClear: "Nothing needs you",
    needsYouCount: "Needs you, {count} waiting",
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
    removeAsk: "Remove this routine? It stops running and its past runs are deleted. This cannot be undone.",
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
    full: "Manut already holds {max} facts. Forget one first.",
    factGone: "That fact is gone already.",
    factChanged: "That fact changed while you were looking. Look again.",
    askEnded: "That question ran out, so nothing was forgotten. Press Forget to ask again.",
    forgotten: "Forgotten.",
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
    "phone.set.language": "Language",
    "phone.set.budget": "Budget",
    "phone.set.budgetUsed": "Used this month",
    "phone.set.budgetLimit": "Monthly limit",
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
    tryAgain: "Try again",
    earlier: "Show earlier messages",
    loading: "Opening your chat with Manut",
    empty: "Say hello to Manut. Anything public, costly or final still asks you first, here in this chat.",
    noOwned: "Chatting with Manut belongs to a workspace's owner. What waits for you is here.",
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
    passOnNote: (owner) => `A note for ${owner}`,
    passOn: (owner) => `Pass on to ${owner}`,
    passingOn: "Passing on",
    passedOn: (owner) => `Passed on to ${owner}. It waits for them.`,
    passOnBadNote: "Write a note of up to 500 characters.",
    passOnFailed: "It could not be passed on just now. Try again in a moment.",
    seen: "Seen",
    attach: {
      attach: "Attach a text file",
      title: "Attach to your next message",
      chooseFile: "Choose a text file",
      pasteLabel: "Or paste text",
      nameLabel: "Name it (optional)",
      addPasted: "Attach the text",
      cancel: "Cancel",
      textOnly: "Text files only for now: pictures and other files can't be sent yet.",
      remove: (name) => `Remove ${name}`,
      chars: (count) => `${count.toLocaleString("en-GB")} characters`,
      why: {
        binary: "Only a text file can be attached. Pictures and other files can't be sent yet.",
        too_long: "That's more than 20,000 characters. Attach a shorter part.",
        empty: "There's nothing in it to attach.",
        bad_name: "That name can't be used. Use up to 120 characters on one line, with no double quotes.",
      },
    },
  },

  shopsTitle: "Your shops",
  youOwn: "You own this shop",
  youHelp: (owner) => `You help ${owner}`,
  helperRule: (owner) => `You can approve messages and replies. Money, public posts and everything else wait for ${owner}.`,
  shopNotReady: "Manut AI could not open this shop just now. Its requests show once it can.",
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
    (operation && CONSEQUENCES[operation]) ?? CONSEQUENCES[kind] ?? "Does something for the shop.",
  replyLabel: "The reply, exactly as it will be sent",
  sentenceLabel: "Exactly what will be done",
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
  ownerOnly: (kind) => OWNER_ONLY[kind] ?? "Only the owner can decide this.",
  waitsFor: (owner) => `It waits for ${owner}.`,
  outdated: "This needs a newer Manut AI to answer. Open Manut AI on the Mac.",

  sent: "Approved and sent.",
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
};

export function appStrings(): AppStrings {
  return en;
}
