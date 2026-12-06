/// The words of the operator console's states and of the two screens the redesign draws for it: the Shops table and one shop
/// (docs/design/redesign/flows/weblinks.md, "The operator console"). The console's other pages keep their words in `../words.ts`.
///
/// English only is shown, as every page of this app is until its Thai arrives (see approve/strings.ts). The Thai the design gives
/// is kept beside it in `consoleStringsTh`, word for word, so the dictionary item (334) has it; nothing selects it yet, because the
/// web app has no language switch and the owner's native read of the word list is still to come. A sentence that holds a name, a
/// number or a time is a function, because Thai puts them in a different place. Copy rules: plain words, sentence case, no
/// exclamation marks, no emoji, no em dashes; an error says what failed, what is safe, and one thing to do.

/// How many shops a banner names before it says "and 3 more", so a console with many shops that cannot be read is not a wall of
/// names.
const NAMED = 3;

function listOf(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function countText(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export type ConsoleStrings = {
  navGroup: string;

  offline: {
    /// The banner on the Shops page: frozen at the last good load.
    asOf: (clock: string) => string;
    /// The banner on the Shops page before anything was ever loaded.
    nothingLoaded: string;
    /// The banner on every other page, whose own actions the console cannot switch off, so it says only what is true of them.
    elsewhere: string;
    /// Why an action is switched off, for the button's own description.
    actionsOff: string;
  };

  /// Signed in, but the API says this is not a staff key: no data is drawn at all.
  notStaff: { title: string; body: string; enterAnother: string; goToMyShop: string };

  sessionEnded: { title: string; body: string; signInAgain: string };

  shops: {
    title: string;
    refresh: string;
    searchLabel: string;
    clear: string;
    tableLabel: string;
    columns: { shop: string; plan: string; month: string; state: string };
    /// "3 shops", or "2 of 3 shops" while a search narrows them.
    count: (shown: number, total: number) => string;
    range: (from: number, to: number, total: number) => string;
    pagesLabel: string;
    previous: string;
    next: string;
    pageOf: (page: number, pages: number) => string;
    plan: {
      trial: string;
      ended: string;
      paid: string;
      notStarted: string;
      startsWhen: string;
      endedDetail: (day: number) => string;
      paidOn: (date: string) => string;
      /// What has come in of the price, for a shop that has paid part of it.
      partly: (paid: string, price: string) => string;
    };
    state: { ok: string; failed: (count: number) => string; paused: string; checking: string };
    checkingHelp: string;
    unreadable: string;
    capOf: (cap: string) => string;
    loadingCell: string;
    selfServe: string;
    selfServeHelp: string;
    noShops: string;
    noShopsHint: string;
    noMatch: (query: string) => string;
    loading: string;
    stillLoading: string;
    couldntLoad: string;
    lastLoaded: (clock: string) => string;
    tryAgain: string;
    gateFailed: string;
    partsFailed: (failures: { name: string; parts: string[] }[]) => string;
    parts: { usage: string; health: string };
  };

  oneShop: {
    back: string;
    factsLabel: string;
    team: string;
    teamOn: string;
    teamOff: string;
    /// After the tag "Paused": "since 14:02".
    since: (when: string) => string;
    failedRuns: string;
    noFailedRuns: string;
    failedAt: (clock: string) => string;
    approvals: string;
    noApprovals: string;
    approvalsValue: (count: number, oldest: string) => string;
    /// The approvals waiting, one row each, as a screen reader names the list.
    waitingList: string;
    /// A row of that list: when the reply began to wait and when its approval link stops working, each a clock time, with the date
    /// when it is another day. Nothing of what the reply says or who it is to.
    waitingRow: (since: string, until: string) => string;
    /// A send of the owner's card again that the API refused before any push, so nothing went: `why` is the refusal in words. Not
    /// 409 `card_sending`, which the API also answers after a push whose record lost its claim to a newer push: that is `cardUnsure`.
    cardNotSent: (why: string) => string;
    /// A send whose answer did not come back, or that the API failed part way, or that it answered `card_sending`, so it may have
    /// gone. LINE takes every push of one card under one retry key, so another press is safe.
    cardUnsure: (why: string) => string;
    /// `why`, for a send the console gave up on after `READ_TIMEOUT_MS` with no answer: the API may have pushed the card before it went
    /// quiet, which is why this is said inside `cardUnsure` and never `cardNotSent`.
    cardTimedOut: string;
    spend: string;
    pages: string;
    couldntRead: string;
    loading: string;
    couldntLoad: string;
    /// The same banner beside a pause: while a failed pause has not been followed by a good read of the team (what became of it is not
    /// known), and once a pause is confirmed or the team is found paused (something was changed), so it does not say that nothing was.
    couldntLoadNeutral: string;
    /// The shop's own record could not be read again (Refresh asks for it with the rest), so what is drawn from it, whether LINE is linked,
    /// may be out of date.
    recordStale: string;
    tryAgain: string;
  };

  pause: {
    button: string;
    title: (shop: string) => string;
    reasonLabel: string;
    reasonHelp: string;
    reasonFirst: string;
    yes: string;
    no: string;
    busy: string;
    /// On the Pause button while the team is read again after a pause that failed.
    checking: string;
    done: (shop: string) => string;
    yourReason: (reason: string) => string;
    ownerNotTold: string;
    alreadyPaused: string;
    resumeWhere: string;
  };
};

export const consoleStrings: ConsoleStrings = {
  navGroup: "Console",

  offline: {
    asOf: (clock) => `Offline. Showing workspaces as of ${clock}. Actions are off.`,
    nothingLoaded: "Offline. Workspaces will load when you are back. Actions are off.",
    elsewhere: "Offline. What is on screen was loaded earlier, and changes will not go through until you are back.",
    actionsOff: "Actions are off while you are offline.",
  },

  notStaff: {
    title: "This page is for Manut AI staff",
    body: "The API refused the operator key. Check the key, and that this browser is signed in to Cloudflare Access.",
    enterAnother: "Enter another key",
    goToMyShop: "Go to my workspace",
  },

  sessionEnded: {
    title: "Signed out after 30 minutes",
    body: "Staff sessions end after 30 minutes without use, and the operator key was forgotten.",
    signInAgain: "Sign in again",
  },

  shops: {
    title: "Workspaces",
    refresh: "Refresh",
    searchLabel: "Search workspaces",
    clear: "Clear",
    tableLabel: "Every workspace",
    columns: { shop: "Workspace", plan: "Plan", month: "This month", state: "State" },
    count: (shown, total) => (shown === total ? countText(total, "workspace", "workspaces") : `${shown.toLocaleString("en-US")} of ${countText(total, "workspace", "workspaces")}`),
    range: (from, to, total) => `Showing ${from.toLocaleString("en-US")} to ${to.toLocaleString("en-US")} of ${countText(total, "workspace", "workspaces")}`,
    pagesLabel: "Pages of workspaces",
    previous: "Previous page",
    next: "Next page",
    pageOf: (page, pages) => `Page ${page.toLocaleString("en-US")} of ${pages.toLocaleString("en-US")}`,
    plan: {
      trial: "Free trial",
      ended: "Trial ended",
      paid: "Paid",
      notStarted: "Not started",
      startsWhen: "Starts when LINE is connected",
      endedDetail: (day) => `Day ${day}, not paid`,
      paidOn: (date) => `Paid ${date}`,
      partly: (paid, price) => `${paid} of ${price} paid`,
    },
    state: { ok: "OK", failed: (count) => `${count} failed`, paused: "Paused", checking: "Checking…" },
    checkingHelp: "This workspace's health has not been read yet, so it is not shown as OK. It is checked again on its own.",
    unreadable: "Could not be read",
    capOf: (cap) => `of ${cap}`,
    loadingCell: "Loading",
    selfServe: "Made by its owner",
    selfServeHelp: "Its owner made it in the app, signed in, with no operator. The pilot gate leaves it out unless an operator adds it.",
    noShops: "No workspaces yet.",
    noShopsHint: "Workspaces appear here when an owner signs up, or when you add one with New workspace in the side menu.",
    noMatch: (query) => `No workspaces match “${query}”.`,
    loading: "Loading workspaces",
    stillLoading: "Still loading. You can leave this page.",
    couldntLoad: "Couldn't load workspaces. Nothing was changed.",
    lastLoaded: (clock) => `Last loaded ${clock}.`,
    tryAgain: "Try again",
    gateFailed: "The pilot gate could not be read, so plans are not shown. Try again.",
    partsFailed: (failures) => {
      const named = failures.slice(0, NAMED).map((failure) => `${failure.name} (${listOf(failure.parts)})`);
      const more = failures.length - named.length;
      const list = more > 0 ? `${named.join(", ")} and ${more.toLocaleString("en-US")} more` : listOf(named);
      return `Some workspaces could not be read in full: ${list}. Try again.`;
    },
    parts: { usage: "model spend", health: "health" },
  },

  oneShop: {
    back: "All workspaces",
    factsLabel: "This workspace",
    team: "Team",
    teamOn: "On",
    teamOff: "Off",
    since: (when) => `since ${when}`,
    failedRuns: "Last failed runs",
    noFailedRuns: "No failed runs.",
    failedAt: (clock) => `Failed ${clock}`,
    approvals: "Approvals waiting",
    noApprovals: "None waiting.",
    approvalsValue: (count, oldest) => `${count.toLocaleString("en-US")} · oldest ${oldest}`,
    waitingList: "Approvals waiting, oldest first",
    waitingRow: (since, until) => `Waiting since ${since} · link works until ${until}`,
    cardNotSent: (why) => `Not sent. ${why}`,
    cardUnsure: (why) => `Not sure the card was sent. ${why} LINE never shows it twice, so sending it again is safe.`,
    cardTimedOut: "The API did not answer in time.",
    spend: "Spend this month",
    pages: "Open",
    couldntRead: "Could not be read",
    loading: "Loading this workspace",
    couldntLoad: "Couldn't read all of this workspace. Nothing was changed.",
    couldntLoadNeutral: "Couldn't read all of this workspace.",
    recordStale: "Couldn't read this workspace's record again, so what it says about LINE may be out of date.",
    tryAgain: "Try again",
  },

  pause: {
    button: "Pause this workspace's team…",
    title: (shop) => `Pause ${shop}'s team?`,
    reasonLabel: "Reason",
    reasonHelp: "Say why. For now the reason stays on this page: the API does not send it to the owner, so tell them yourself.",
    reasonFirst: "Write a reason first.",
    yes: "Pause",
    no: "Cancel",
    busy: "Pausing…",
    checking: "Checking…",
    done: (shop) => `Paused ${shop}'s team. Nothing new starts until it is resumed.`,
    yourReason: (reason) => `Your reason: “${reason}”`,
    ownerNotTold: "The owner has not been told. Tell them yourself.",
    alreadyPaused: "This workspace's team is already paused.",
    resumeWhere: "To resume, use Resume on the Routines page.",
  },
};

/// The Thai the design gives for these screens, word for word: step 3's words (`weblinks.md`) and the word list's entries for the
/// states (`flows/words.html`, a draft until the owner has read it as a Thai speaker). Not shown anywhere yet; see the top of
/// this file.
export const consoleStringsTh = {
  pauseThisShopsTeam: "หยุดทีมของร้านนี้",
  reasonRequired: "ต้องระบุเหตุผล",
  paused: "หยุดไว้",
  offline: "ออฟไลน์",
  tryAgain: "ลองอีกครั้ง",
  signInAgain: "ต้องเข้าใหม่",
  search: "ค้นหา",
  required: "ต้องกรอก",
} as const;
