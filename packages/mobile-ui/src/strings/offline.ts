// The words of Settings › Storage and the offline page (item 345). English only for now, as the cloud card's beside them
// (cloud.ts): the owner put language last (5 Dec 2026), and a later item moves them into the four dictionaries with the
// frame's. No word here says "shop": the person's places are workspaces on every screen (item 300).

export const offlineEn = {
  title: "Storage",
  memoryOnly: "Chats live in this phone's memory only. Nothing is kept when you close Manut AI, and you need a connection to see them.",
  switchLabel: "Keep a sealed copy for offline reading",
  switchHelp:
    "This phone keeps a sealed copy of what you've read, locked with Face ID, for reading when you're offline. It's deleted when you turn this off or sign out.",
  used: (size: string, cap: string) => `Using ${size} of ${cap}.`,
  clear: "Clear",
  clearing: "Clearing…",
  cleared: "The copy is deleted.",
  read: "Read the offline copy",
  opening: "Opening…",
  close: "Close",
  /** The Face ID sheet's line, when turning the copy on, keeping to it and opening it. */
  reason: "Unlock your offline copy",
  turningOn: "Turning on…",
  turningOff: "Turning off…",
  cancelled: "Nothing changed: Face ID was closed.",
  locked: "Unlock this phone, then try again.",
  failed: "This phone couldn't do that. Try again in a moment.",
  nothingKept: "Nothing is kept yet. What you read while online is kept here.",
  offlineAsOf: (when: string) => `Offline, as of ${when}`,
  readOnly: "This is a copy. Nothing you see here can be answered or sent until you're back online.",
  feed: "Feed",
  threads: "Chats",
  askOffline: "Answer this when you're back online.",
  noMessages: "No messages kept for this chat.",
};

export type OfflineWords = typeof offlineEn;
