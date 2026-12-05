/// Every word of the owner's web app (`/app/`), in one table, as the other pages keep theirs (approve/strings.ts,
/// join/strings.ts). English for now; a Thai table is a second object of the same type, written by the owner's writer.
/// Sentences that hold a name, a number or a time are functions, because Thai puts them in a different place. Copy rules
/// from the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The phone board ("Manut AI
/// on the phone") gives the greeting, "{n} need you", Buddy's morning brief and the tabs; a request's card says what it
/// does and shows its exact words, as the approval page does. Signing in uses the join page's words (join/strings.ts).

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
  greeting: (part: "morning" | "afternoon" | "evening", name: string | null) => string;

  briefTitle: string;
  briefWaits: string;
  waitingCount: (n: number) => string;
  openNeeds: string;

  chatTitle: string;
  chatBody: string;

  shopsTitle: string;
  youOwn: string;
  youHelp: (owner: string) => string;
  helperRule: (owner: string) => string;
  shopNotReady: string;
  signOut: string;
  signingOut: string;
  signOutOffline: string;
  signOutFailed: string;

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

/// Every word of the Your Mac tab. A phone pairs with the person's Mac by its code, then watches the Mac's chats and
/// answers their asks. The approval card's own words are the Mac's ("Allow once", "Approval needed", "in {cwd}",
/// "Start working on this plan?", apps/desktop/src/i18n/en.ts), so an ask reads the same on both.
export const machineManagementWords = {
  "machines.manage.details": "Details",
  "machines.manage.narrow": "Narrow this connection",
  "machines.manage.level": "Level",
  "machines.manage.watch": "Watch",
  "machines.manage.answer": "Answer",
  "machines.manage.work": "Work",
  "machines.manage.manage": "Work and Manage",
  "machines.manage.terminal": "Work and Terminal",
  "machines.manage.both": "Work, Terminal and Manage",
  "machines.manage.apply": "Apply level",
  "machines.manage.connections": "Connections",
  "machines.manage.lastSeen": "Last seen: {at}",
  "machines.manage.neverSeen": "Not seen yet",
  "machines.manage.version": "Version: {version}; newest: {newest}",
  "machines.manage.unknown": "Not reported",
  "machines.manage.room": "{working} of {cap} agents; {waiting} waiting; {asks} asks waiting",
  "machines.manage.disk": "Disk: {level}; {free} GB free",
  "machines.manage.disk.ok": "OK",
  "machines.manage.disk.low": "Low",
  "machines.manage.disk.critical": "Critical",
  "machines.manage.awake": "Keep awake: {state}",
  "machines.manage.on": "On",
  "machines.manage.off": "Off",
  "machines.manage.tailscale": "Tailscale: {state}",
  "machines.manage.tailscale.off": "Off",
  "machines.manage.tailscale.starting": "Starting",
  "machines.manage.tailscale.on": "On",
  "machines.manage.tailscale.failed": "Failed",
  "machines.manage.roads": "Roads on: {roads}",
  "machines.manage.road": "Road in use: {road}",
  "machines.manage.relay": "Relay",
  "machines.manage.tailnet": "Tailscale",
  "machines.manage.none": "None",
  "machines.manage.agents": "Agents: {agents}",
  "machines.manage.agent": "{name}: installed {installed}, enabled {enabled}, signed in {signedIn}",
  "machines.manage.signOut": "After a loss, sign out at these providers: {agents}. This is what the machine last reported.",
  "machines.manage.pair": "Pair a device from afar",
  "machines.manage.pairHelp": "Open this code on the new device. Type its four digits here, pick its level, then answer your passkey. A wrong or late code ends this pairing.",
  "machines.manage.pairState": "Pairing: {state}",
  "machines.manage.digits": "New device’s four digits",
  "machines.manage.allow": "Pair this device",
  "machines.manage.failed": "The machine did not confirm this request. Check its state before trying again.",
  "machines.manage.preference": "Use this machine",
  "machines.manage.prefer": "Prefer",
  "machines.manage.normal": "Normal",
  "machines.manage.less": "Less often",
  "machines.manage.manual": "Manual only",
  "machines.manage.updateAll": "Update all",
  "machines.manage.updateBody": "Each included machine checks its own signed feed and restarts when no turn runs and no ask waits. It waits up to a day, then expires if still busy. Nothing resumes by itself after the restart.",
  "machines.manage.updateRow": "{name}: {current} → {newest}; {working} lanes working; {result}",
  "machines.manage.restart": "Will restart",
  "machines.manage.skip.offline": "Skipped: offline",
  "machines.manage.skip.manual": "Skipped: Manual only",
  "machines.manage.skip.level": "Skipped: Manage required",
  "machines.manage.skip.unsupported": "Skipped: this version does not serve update",
  "machines.manage.skip.current": "Skipped: no update reported",
  "machines.manage.turns": "Now stops these turns first: {turns}",
  "machines.manage.whenIdle": "When idle",
  "machines.manage.now": "Now, stop named turns first",
  "machines.manage.updateAsked": "Update requested; the next status will show the result.",
  "machines.manage.updateState": "Update: {state}",
  "machines.manage.update.idle": "No update queued",
  "machines.manage.update.waiting": "Waiting for idle",
  "machines.manage.update.installing": "Installing",
  "machines.manage.update.failed": "Did not update",
  "machines.manage.reason.check_failed": "Could not check the signed feed.",
  "machines.manage.reason.install_failed": "Could not install the signed update or restart.",
  "machines.manage.reason.expired": "Did not become idle within a day. Request the update again.",
  "machines.manage.reason.level": "Manage permission was removed.",
  "machines.manage.reason.not_taken": "The connection changed. Request the update again.",
  "machines.manage.reason.unknown": "The update did not finish. Check the machine before trying again.",
  "machines.manage.permission": "Manage {name}",
  "machines.manage.currentLevel": "This connection: {level}",
  "machines.manage.pair.idle": "No pairing open",
  "machines.manage.pair.showing": "Open the code on the new device",
  "machines.manage.pair.checking": "Checking the new device",
  "machines.manage.pair.code": "Type the new device’s four digits",
  "machines.manage.pair.finishing": "Waiting for the new device’s passkey",
  "machines.manage.pair.paired": "Device paired",
  "machines.manage.pair.failed": "Pairing ended; request a new code"
};

// The preview from a machine (item 108g). The machine's own window title is the desktop's words, in its language, so none of
// that is here: only what this page says about the picture it shows.
export const previewWords = {
  "open": "View preview",
  "port": "Preview port on the machine",
  "failed": "The preview could not open. Check that its preview server is running on this machine.",
  "unavailable": "The machine could not take a preview picture. Close this view and try again after updating the machine.",
  "idle": "The preview closed after 15 minutes without use. Open it again to keep looking.",
  "loading": "Waiting for a preview picture...",
  "picture": "Preview picture from the machine",
  "take": "Take control",
  "held": "You are holding control. Click the picture or send typing.",
  "hold": "Hold Take control while clicking or sending typing. Release to stop.",
  "text": "Typing for the preview",
  "send": "Send typing",
  "close": "Close preview"
};

/// A machine's phone simulators (item 110, docs/phone-simulators.md): listed, started and shut down with Work, and shown
/// on 108g's picture screen. Erasing one stays on the machine.
export const simWords = {
  "title": "Phone simulators",
  "help": "The iPhone simulators and Android virtual devices on this machine. Starting one and seeing its screen need your passkey; erasing one is done on the machine itself.",
  "open": "Show phone simulators",
  "close": "Hide phone simulators",
  "loading": "Asking the machine for its simulators...",
  "failed": "The machine did not list its simulators. Try again.",
  "none": "This machine has no phone simulators. It needs Xcode or Android Studio.",
  "iosFailed": "Xcode is on the machine but did not list its simulators.",
  "androidFailed": "Android Studio is on the machine but did not list its virtual devices.",
  "empty": "The machine has no simulators yet.",
  "off": "Off",
  "starting": "Starting",
  "on": "On",
  "stopping": "Stopping",
  "busy": "Busy",
  "start": "Start",
  "stop": "Shut down",
  "show": "Show screen",
  "closeScreen": "Close screen",
  "screenOnly": "An iPhone simulator shows its screen only. Taps and typing work on an Android device.",
  "ascii": "Only English letters, digits and punctuation can be typed into an Android device from here.",
  "tooLong": "Up to seven %s can be typed into an Android device in one go. Send the rest separately.",
  "openFailed": "The simulator's screen could not open. Check that it is on, then try again."
};

/// A remote lane's files, read only (item 278h, docs/multi-machine.md, part 15): listed with Work, and a file opened with the
/// session's passkey. Saving one is item 278i's, so nothing here writes.
export const fileWords = {
  "title": "Files",
  "help": "This lane's files on the machine, read only. Opening a file may ask for your passkey first.",
  "open": "Show files",
  "close": "Hide files",
  "refresh": "List again",
  "loading": "Asking the machine for this lane's files...",
  "empty": "This lane has no files.",
  "cut": "The file list was cut short, so some files are not in it.",
  "find": "Find a file by name",
  "noMatch": "No listed file matches.",
  "more": (left: number) => `Show more files (${left} left)`,
  "reading": "Reading the file...",
  "back": "Back to the files",
  "readOnly": "Read only",
  "fileCut": "This file was cut short. The rest is only on the machine.",
  "binary": "This file is not text or a picture, so it is not shown here."
};

export type MacStrings = {
  preview: typeof previewWords;
  sims: typeof simWords;
  files: typeof fileWords;
  terminalTitle: (machine: string) => string;
  terminalHelp: (machine: string) => string;
  terminalOpen: string;
  terminalOpening: string;
  terminalClose: string;
  terminalClosed: string;
  terminalFailed: string;
  terminalInputFailed: string;
  terminalFolder: string;
  terminalHome: string;
  terminalInput: string;
  management: typeof machineManagementWords;
  title: string;
  pairMachine: string;
  machine: string;
  machineList: string;
  newThread: string;
  project: string;
  agent: string;
  chooseAgent: string;
  freest: string;
  noMachine: string;
  noMachineRole: (names: string) => string;
  roleChanged: (name: string) => string;
  chipKept: (named: string) => string;
  roleOption: (name: string, role: string) => string;
  roleNamed: string;
  roleProjects: (names: string) => string;
  roleProjectsNone: string;
  noRoom: string;
  pickChanged: string;
  start: string;
  startFailed: string;
  threadTitle: string;
  firstMessage: string;
  model: string;
  effort: string;
  machineDefault: string;
  messageLabel: string;
  sendMessage: string;
  pictureFailed: string;
  revoke: string;
  revokeDevice: string;
  revokeBody: string;
  revokeConfirm: string;
  actionDone: string;
  actionUnknown: string;
  chooseProject: string;
  revokeEverywhere: string;
  revokeEverywhereBody: string;
  revokeEverywhereConfirm: string;
  revokeEverywhereAsked: (asked: number, missed: number) => string;
  online: string;
  rowConnecting: string;
  chooseMachine: string;
  chipAgent: string;
  notSeen: string;
  loadFailed: string;
  machineNumber: (n: number) => string;
  freestNamed: (name: string) => string;
  projectOn: (project: string, machine: string) => string;
  lastSeen: (when: string) => string;
  machineLoad: (working: number, waiting: number, asks: number) => string;
  showPicture: (name: string) => string;
  checking: string;
  unavailableTitle: string;
  unavailableBody: string;

  scanTitle: string;
  scanBody: string;
  scan: string;
  scanning: string;
  cancelScan: string;
  noScanner: string;
  cameraRefused: string;
  scanNotCode: string;
  pasteLabel: string;
  pasteHelp: string;
  pasteFirst: string;
  pair: string;
  outsideTitle: string;
  outsideBody: string;
  copyLink: string;
  copied: string;

  connecting: string;
  digitsTitle: string;
  digitsBody: string;
  digitsSpoken: (digits: string) => string;
  waitingForMac: string;
  passkeyTitle: string;
  passkeyBody: string;
  makePasskey: string;
  passkeyClosed: string;
  finishing: string;
  failed: Record<
    | "bad_link"
    | "other_site"
    | "used"
    | "storage"
    | "no_passkeys"
    | "door"
    | "relay_off"
    | "unreachable"
    | "mac_away"
    | "ended"
    | "taken"
    | "full"
    | "passkey_failed",
    string
  >;
  failedTitle: string;
  startAgain: string;

  live: string;
  reaching: string;
  down: (why: string, away: "offline" | "paused" | "sleeping" | "off" | null) => string;
  greyed: (when: string) => string;
  /// A chat kept from before, shown at once while the Mac is asked for what it missed (item 278c).
  catchingUp: (when: string) => string;
  clearedTitle: string;
  clearedBody: string;
  forgottenTitle: string;
  forgottenBody: string;
  states: { working: string; needs_you: string; done: string };
  loadingChats: string;
  /// Under an open chat whose answer is slower than 3 seconds (docs/multi-machine.md, part 13).
  stillLoading: string;
  /// What stands in place of a chat's messages while nothing of it is held: never an empty chat.
  chatLoading: string;
  chatNotLoaded: string;
  /// The chat is gone at the Mac (`no_chat`): the person is back at the list, and is told so.
  chatGone: string;
  noChatsTitle: string;
  noChatsBody: string;
  updated: (when: string) => string;
  allChats: string;
  stepNow: (step: string) => string;
  you: string;
  reply: string;
  messagesTitle: string;
  linksNote: string;
  asksTitle: string;

  approvalNeeded: string;
  startPlan: string;
  inCwd: (cwd: string) => string;
  askedBy: (who: string) => string;
  allowOnce: string;
  allowing: string;
  no: string;
  sayingNo: string;
  confirm: string;
  answerLabel: string;
  otherLabel: string;
  sendAnswer: string;
  answerFirst: string;
  sending: string;
  skipHint: string;
  onlyOnMac: string;
  /// A command longer than a phone is sent: its start is shown, and only the Mac can allow it.
  tooLongHere: string;
  /// A command the Mac shows as it is because it may hold a key: it stays on the Mac, and only the Mac can allow it.
  keyedHere: string;
  /// A command that holds characters that do not show: each is a visible mark, as on the Mac's card.
  hiddenHere: string;
  answerWhenBack: string;
  /// An ask shown without its buttons until the Mac has answered for its chat on this link, since it may have been settled there.
  askWaiting: string;
  notes: Record<
    | "allowed"
    | "declined"
    | "answered"
    | "stopped"
    | "confirm"
    | "passkey_failed"
    | "changed"
    | "closed"
    | "gone"
    | "not_offered"
    | "needs_update"
    | "busy"
    | "late"
    | "not_taken"
    | "no_turn"
    | "passkey_refused"
    | "forgotten"
    | "level"
    | "no_answer"
    | "uncertain"
    | "in_use"
    | "already_open"
    | "one_preview"
    | "too_long"
    | "no_lane"
    | "path_refused"
    | "unread"
    | "no_editor"
    | "no_project"
    | "role"
    | "not_editable"
    | "too_large"
    | "unwritten"
    | "displaced_kept",
    string
  >;
  outcomes: { allowed: string; declined: string; expired: string; answered: string };
  stop: string;
  stopping: string;

  forget: string;
  forgetting: string;
  forgetTitle: string;
  forgetBody: string;
  forgetConfirm: string;
  keep: string;
  forgetFailed: string;

  /// "Tell me when my Mac needs me" (item 78d): the switch, what it does, and why it did not turn on.
  notifyTitle: string;
  notifyBody: string;
  notifyInstall: string;
  notifyNotes: Record<"denied" | "failed" | "refused" | "mac" | "later", string>;
  /// The notification itself, which the service worker shows on a push (src/app/swPush.ts holds the same words, since the
  /// worker is built on its own and cannot import this table; a test keeps the two the same).
  pushTitle: string;

  passkeyName: string;
  practice: string;
  practiceDigits: string;
  practiceTypeDigits: string;
};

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
  greeting: (part, name) => `Good ${part}${name ? `, ${name}` : ""}`,

  briefTitle: "Manut's morning brief",
  briefWaits: "Manut writes a brief each morning once the team's AI model is switched on. It isn't on yet.",
  waitingCount: (n) => (n === 0 ? "Nothing waits for you right now." : `${plural(n, "request waits", "requests wait")} for you.`),
  openNeeds: "Open Needs you",

  chatTitle: "Chat with Manut",
  chatBody:
    "Chatting with Manut comes once the team's AI model is switched on. Until then, the team asks before anything public, costly or final, and you answer in Needs you.",

  shopsTitle: "Your shops",
  youOwn: "You own this shop",
  youHelp: (owner) => `You help ${owner}`,
  helperRule: (owner) => `You can approve messages and replies. Money, public posts and everything else wait for ${owner}.`,
  shopNotReady: "Manut AI could not open this shop just now. Its requests show once it can.",
  signOut: "Sign out",
  signingOut: "Signing out",
  signOutOffline: "You're offline. Sign out when you're back online, so this phone keeps nothing.",
  signOutFailed: "Manut AI did not answer, so you're still signed in. Try again.",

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

  mac: {
    preview: previewWords,
    sims: simWords,
    files: fileWords,
    terminalTitle: (machine) => `Terminal on ${machine}`,
    terminalHelp: (machine) => `What you type here runs on ${machine}, as if you sat at it. It closes after 15 minutes without typing, and when the connection drops.`,
    terminalOpen: "Open a terminal",
    terminalOpening: "Opening terminal",
    terminalClose: "Close terminal",
    terminalClosed: "Terminal closed. Open again with your passkey.",
    terminalFailed: "The terminal could not open. Try again.",
    terminalInputFailed: "Your typing could not be sent. Close the terminal and open it again.",
    terminalFolder: "Start in",
    terminalHome: "Home folder",
    terminalInput: "Type in terminal",
    management: machineManagementWords,
    title: "Your machines",
    pairMachine: "Pair a machine",
    machine: "Machine",
    machineList: "Paired machines",
    newThread: "New thread",
    project: "Project",
    agent: "Agent",
    chooseAgent: "Choose an agent",
    freest: "Freest",
    noMachine: "No machine can take this thread.",
    noMachineRole: (names) => `No machine can take this thread. Kept for other work: ${names}`,
    roleChanged: (name) => `${name} is now kept for other projects, so nothing was sent. Pick another machine.`,
    chipKept: (named) => `${named}, kept for this project`,
    roleOption: (name, role) => `${name} (${role})`,
    roleNamed: "Only when picked by name",
    roleProjects: (names) => `Kept for ${names}`,
    roleProjectsNone: "Kept for projects it does not list now",
    noRoom: "No room now. This thread will wait.",
    pickChanged: "The machine pick changed. Read the chip and press Start again.",
    start: "Start",
    startFailed: "The thread did not start. Read the result and try again.",
    threadTitle: "Thread title",
    firstMessage: "First message",
    model: "Model",
    effort: "Effort",
    machineDefault: "Machine default",
    messageLabel: "Message this coding chat",
    sendMessage: "Send message",
    pictureFailed: "This picture could not be read. Try again.",
    revoke: "Revoke a device",
    revokeDevice: "Device id (leave empty for this browser)",
    revokeBody: "This machine removes the device and closes its connections. Revoking another device needs its own passkey confirmation. Revoking this browser needs none.",
    revokeConfirm: "Revoke on this machine",
    actionDone: "Done on this machine.",
    actionUnknown: "The machine did not confirm the result. Check its chats before trying again.",
    chooseProject: "Choose a project",
    revokeEverywhere: "Revoke this browser everywhere",
    revokeEverywhereBody: "Remove this browser from every connected machine? A machine that is offline still lists it until you revoke it there.",
    revokeEverywhereConfirm: "Revoke everywhere",
    revokeEverywhereAsked: (asked, missed) =>
      `Asked ${asked === 1 ? "1 machine" : `${asked} machines`} to remove this browser.${missed > 0 ? ` ${missed === 1 ? "1 machine was" : `${missed} machines were`} not connected and still ${missed === 1 ? "lists" : "list"} it.` : ""}`,
    online: "Online",
    rowConnecting: "Connecting",
    chooseMachine: "Choose a machine to see its chats.",
    chipAgent: "Choose an agent to see which machine takes this thread.",
    notSeen: "Not seen in this tab yet",
    loadFailed: "The paired machines could not be read. Try opening this tab again.",
    machineNumber: (n) => `Machine ${n}`,
    freestNamed: (name) => `Freest: ${name}`,
    projectOn: (project, machine) => `${project} (on ${machine})`,
    lastSeen: (when) => `Last seen ${when}`,
    machineLoad: (working, waiting, asks) => `${working} working, ${waiting} waiting, ${asks} need you`,
    showPicture: (name) => `Show picture: ${name}`,
    checking: "Checking whether your Mac can be reached",
    unavailableTitle: "Reaching your Mac isn't available yet",
    unavailableBody: "Manut AI hasn't switched on the way a phone reaches a Mac. Sharing and access in your Mac's Settings says when it is.",

    scanTitle: "Scan the code on your Mac",
    scanBody: "On your Mac, open Settings, then Sharing and access, and press Pair a phone.",
    scan: "Scan",
    scanning: "Point the camera at the code on your Mac.",
    cancelScan: "Cancel",
    noScanner: "This browser can't read a code with the camera. Press Copy link on your Mac and paste it below.",
    cameraRefused: "The camera isn't available, so nothing was scanned. Paste the link instead.",
    scanNotCode: "That code isn't from Manut AI. Scan the code under Pair a phone on your Mac.",
    pasteLabel: "or paste the link",
    pasteHelp: "The link your Mac copies when you press Copy link. It works once.",
    pasteFirst: "Paste the link from your Mac first.",
    pair: "Pair",
    outsideTitle: "Pair from the app on your Home Screen",
    outsideBody:
      "This link opened in the browser, which keeps nothing for the app on your Home Screen, so nothing was paired. Copy the link, open Manut AI from your Home Screen, go to Your machines and paste it there.",
    copyLink: "Copy link",
    copied: "Copied. Paste it in the app.",

    connecting: "Reaching your Mac",
    digitsTitle: "Type these on your Mac",
    digitsBody: "Your Mac asks for the four digits this phone shows. They work once.",
    digitsSpoken: (digits) => `The four digits are ${digits.split("").join(" ")}`,
    waitingForMac: "Waiting for your Mac",
    passkeyTitle: "Your Mac took the code",
    passkeyBody: "Make a passkey to finish. Your phone asks for Face ID or its passcode, and every Allow from this phone asks again.",
    makePasskey: "Make a passkey",
    passkeyClosed: "The passkey wasn't made. Press Make a passkey again while your Mac waits.",
    finishing: "Finishing",
    failed: {
      bad_link: "That isn't a pairing code from Manut AI. Copy the link on your Mac again.",
      other_site: "That code is for another Manut AI address. Pair from the Manut AI your Mac uses.",
      used: "This phone already used that code. On your Mac, press Pair a phone again for a new one.",
      storage: "This phone could not keep the pairing. If your Mac lists this phone, unpair it there, then start again.",
      no_passkeys: "This browser can't make a passkey, so it can't answer for your Mac. Use Safari on an iPhone, or Chrome on Android.",
      door: "That code has run out or was used. On your Mac, press Pair a phone again for a new one.",
      relay_off: "Reaching your Mac isn't available yet.",
      unreachable: "Manut AI could not be reached. Check your connection, then start again on your Mac.",
      mac_away: "Your Mac isn't connected. Open Manut AI on your Mac, then start again there.",
      ended: "Your Mac ended this pairing. If the digits were typed wrong or too late, press Pair a phone on your Mac and start again.",
      taken: "That passkey already belongs to another phone your Mac knows. Start again on your Mac.",
      full: "Your Mac already has the most phones it pairs. Unpair one on your Mac, then start again.",
      passkey_failed: "This phone could not make the passkey. Start again on your Mac.",
    },
    failedTitle: "This phone isn't paired",
    startAgain: "Start again",

    live: "Connected to your Mac",
    reaching: "Reaching your Mac",
    down: (why, away) =>
      why === "offline"
        ? "You're offline."
        : why === "mac_away"
          ? away === "sleeping"
            ? "Your Mac is asleep."
            : away === "paused" || away === "off"
              ? "Your Mac has reaching it from a phone switched off."
              : "Your Mac isn't connected."
          : why === "relay_off"
            ? "Reaching your Mac isn't available right now."
            : why === "replaced"
              ? "Another copy of this phone connected to your Mac."
              : "Your Mac isn't answering.",
    greyed: (when) => `What you see was current at ${when}. Nothing can be answered until your Mac is back, and this clears 15 minutes after that time.`,
    catchingUp: (when) => `As of ${when}. Bringing it up to date.`,
    clearedTitle: "Waiting for your Mac",
    clearedBody: "Your Mac hasn't answered for 15 minutes, so this phone cleared what it showed. It shows again when your Mac is back.",
    forgottenTitle: "Your Mac doesn't know this phone",
    forgottenBody: "It was unpaired on the Mac. Forget this Mac here, then pair again from your Mac if you want to.",
    states: { working: "Working", needs_you: "Needs you", done: "Done" },
    loadingChats: "Loading your Mac's chats",
    stillLoading: "Still loading",
    chatLoading: "Loading",
    chatNotLoaded: "Not loaded. Your Mac is not connected.",
    chatGone: "That chat is no longer on your Mac.",
    noChatsTitle: "No chats yet",
    noChatsBody: "Chats you start on your Mac show here.",
    updated: (when) => `Updated ${when}`,
    allChats: "All chats",
    stepNow: (step) => `Now: ${step}`,
    you: "You",
    reply: "Reply",
    messagesTitle: "Messages",
    linksNote: "Links in replies don't open from here. Open them on your Mac.",
    asksTitle: "Asks",

    approvalNeeded: "Approval needed",
    startPlan: "Start working on this plan?",
    inCwd: (cwd) => `in ${cwd}`,
    askedBy: (who) => `Asked by ${who}`,
    allowOnce: "Allow once",
    allowing: "Allowing",
    no: "No",
    sayingNo: "Saying no",
    confirm: "Confirm",
    answerLabel: "Your answer",
    otherLabel: "Or type your own",
    sendAnswer: "Send answer",
    answerFirst: "Choose or type an answer first.",
    sending: "Sending",
    skipHint: "Leave one empty to skip it.",
    onlyOnMac: "Answer this one on your Mac.",
    tooLongHere: "This command is too long to show here in full, so only your Mac can allow it.",
    keyedHere: "This command may hold a key, so it stays on your Mac, and only your Mac can allow it.",
    hiddenHere: "This command holds hidden characters. Each is shown here as a mark like ⟨U+202E⟩.",
    answerWhenBack: "It can be answered once your Mac is back.",
    askWaiting: "Waiting for your Mac",
    notes: {
      allowed: "Allowed once.",
      declined: "You said no.",
      answered: "Answer sent.",
      stopped: "Stopped.",
      confirm: "This needs Face ID or your passcode. Press Confirm to try again.",
      passkey_failed: "This phone could not use its passkey. Answer it on your Mac instead.",
      changed: "It changed since you saw it. Read it again before you answer.",
      closed: "This was already answered.",
      gone: "This is no longer on your Mac.",
      not_offered: "That answer is only on your Mac.",
      needs_update: "This needs a newer Manut AI on the Mac. Answer it on your Mac.",
      busy: "Your Mac has too many answers waiting. Try again in a moment.",
      late: "That took too long. Try again.",
      not_taken: "Your Mac could not do it. Look on your Mac.",
      uncertain: "It may have typed part of that. Look at the picture before sending it again.",
      in_use: "Another phone has control of that, or your Mac is busy with it. Try again in a moment.",
      already_open: "Your Mac already has that screen open for this phone. Close it first. If you cannot see it here, try again in a few seconds.",
      one_preview: "Your Mac can show only one preview at a time, and one is open now. Try again once it is closed.",
      too_long: "That has too many %s to type in one go. Send it in parts.",
      no_turn: "Nothing is running in this chat now.",
      passkey_refused: "Your Mac did not accept this phone's passkey. Answer it on your Mac instead.",
      forgotten: "Your Mac doesn't know this phone any more.",
      level: "Your Mac doesn't let this phone do that. Answer it on your Mac, or change what this phone can do in Settings, Sharing and access on your Mac.",
      no_answer: "Your Mac did not answer, so nothing was done. Try again once it is back.",
      no_lane: "That lane is no longer on your Mac.",
      path_refused: "Your Mac doesn't show that file from here. List the files again and try once more.",
      unread: "Your Mac could not read that. Try again.",
      no_editor: "Your Mac does not have that editor now.",
      no_project: "That project is not on your Mac's list now.",
      role: "That machine is kept for other projects now. Pick another machine and press Start again.",
      not_editable: "Your Mac does not save that file from here: it shows it masked, cut short or as not text. Nothing was written.",
      too_large: "That text is over the 256 KiB a save carries. Nothing was written.",
      unwritten: "Your Mac could not write the file. Nothing was written.",
      displaced_kept: "Your Mac may have written your draft, and a newer version of the file was kept beside it in a .manut-edit file. Look at the file before you save again.",
    },
    outcomes: { allowed: "Allowed", declined: "Declined", expired: "Nobody answered in time", answered: "Answered" },
    stop: "Stop",
    stopping: "Stopping",

    forget: "Forget this machine",
    forgetting: "Forgetting",
    forgetTitle: "Forget this machine?",
    forgetBody:
      "This browser deletes its key for this machine and stops showing its chats. If connected, it also asks the machine to revoke this browser. If offline, unpair it on the machine too. The passkey stays in this phone's passwords until you delete it there.",
    forgetConfirm: "Forget",
    keep: "Keep it",
    forgetFailed: "This phone could not delete its key. Try again.",

    notifyTitle: "Tell me when a machine needs me",
    notifyBody:
      "When something waits for you and this phone isn't connected, it shows “Your Mac needs you” and nothing more. To send it, the relay keeps this phone's push address.",
    notifyInstall: "To be told when your Mac needs you, open Manut AI from your Home Screen.",
    notifyNotes: {
      denied: "Notifications are off for Manut AI on this phone. Turn them on in the phone's Settings, then try again.",
      failed: "This phone could not turn on notifications. Try again.",
      refused: "This browser's notifications can't come from your Mac. Use Safari on an iPhone, or Chrome on Android.",
      mac: "Your Mac can't send notifications yet. Update Manut AI on your Mac, then try again.",
      later: "Your Mac hears this the next time this phone connects.",
    },
    pushTitle: "Your Mac needs you",

    passkeyName: "Your Mac",
    practice: "There is no Mac in practice: paste any text to pair with a pretend one, which is forgotten when the page reloads.",
    practiceDigits: "There is no Mac in practice to type these into.",
    practiceTypeDigits: "Type them for me",
  },
};

export function appStrings(): AppStrings {
  return en;
}
