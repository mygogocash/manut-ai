// Words for removing a cloud chat from the mobile drawer (item 339b). English only for now, following cloud.ts and
// cloudReads.ts: the owner put language last (5 Dec 2026), and a later item moves them into the four desktop dictionaries.
// Every sentence names a workspace, never a shop (item 300), and distinguishes confirmed refusal from an unknown outcome.

export const removeChatEn = {
  /** Short swipe action label on a cloud chat row in the drawer. */
  remove: "Remove",
  /** Accessible button label naming the exact chat to remove. */
  removeNamed: "Remove {title}",
  /** Heading of the motionless removal approval sheet. */
  sheetTitle: "Remove this chat?",
  /** Exact chat name and permanent consequence shown before the person decides. */
  sheetBody: "“{title}” and all its messages will be removed for good. This can't be undone.",
  /** Shown while step 1 is opening the approval request on the server. */
  opening: "Preparing removal",
  /** Destructive confirm button that settles the approval yes and removes the chat. */
  confirm: "Remove chat",
  /** Busy label while step 2 and step 3 are in flight. */
  removing: "Removing",
  /** Secondary button that settles the approval no and leaves the chat intact. */
  keep: "Keep it",
  /** Busy label while step 2 decline is in flight. */
  keeping: "Keeping",
  /** Closes the sheet without answering the approval. */
  later: "Answer later",
  /** Closes the sheet once an error or uncertain outcome leaves no approval action to take. */
  close: "Close",
  /** Polite confirmation after step 3 removes the chat. */
  removed: "Chat removed.",
  /** Accessible description shown when deletion completed after the host callback threw. */
  removedNote: "This chat has been removed.",
  /** Warning when the chat was removed in the cloud, but clearing the local offline copy failed. */
  offlineClearFailed: "Chat removed, but the offline copy on this device couldn't be cleared. Clear it from Offline storage.",
  /** Shown when the device is offline and cannot open or settle a removal. */
  offline: "You're offline. Connect, then try again.",
  /** Shown when step 3's network reply was lost after step 2 already settled yes. */
  uncertain: "We couldn't confirm whether the chat was removed. Check your chats before trying again.",
  /** Generic refusal when a removal step failed and its outcome is not confirmed. */
  failed: "That didn't work. Check your chats before trying again.",
  /** Shown when saving local removal tracking failed before sending step 3. */
  notSent: "That didn't work, so this try wasn't sent. Try again.",
  /** Known API refusal codes in plain words. */
  refusal: {
    offline: "You're offline. Connect, then try again.",
    owner_only: "Only the workspace's owner can remove a chat.",
    thread_not_found: "That chat is gone already.",
    thread_changed: "That chat changed while you were looking. Refresh and try again.",
    approval_expired: "This approval expired. Check your chats before trying again.",
    approval_required: "This approval can't be used anymore. Check your chats before trying again.",
    approval_consumed: "This approval was already used. Check your chats before trying again.",
    approval_not_found: "This approval couldn't be found. Check your chats before trying again.",
    approval_mismatch: "This approval no longer matches. Check your chats before trying again.",
    approval_owner_mismatch: "Only the workspace's owner can remove a chat.",
    already_decided: "This approval was already answered. Check your chats before trying again.",
    in_flight: "That answer is already on its way.",
    approval_declined: "This approval was declined. Check your chats before trying again.",
    changed: "This request changed before it finished. Check your chats before trying again.",
    rate_limited: "Too many tries. Wait a minute, then try again.",
    invalid_request: "That chat can't be removed from here.",
    signed_out: "You're signed out of your workspace.",
    session_ended: "Your workspace session ended. Sign in again, then try again.",
  } as Readonly<Record<string, string>>,
};

export type RemoveChatWords = typeof removeChatEn;
