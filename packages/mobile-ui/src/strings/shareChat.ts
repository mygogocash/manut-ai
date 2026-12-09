// Words for sharing a cloud chat as a read-only link from the phone (item 331d). English only, as removeChat.ts and cloud.ts
// are: `packages/mobile-ui` carries no other language yet (the owner put language last, 5 Dec 2026), and a later item moves
// these into the four desktop dictionaries. Every sentence says "workspace", never "shop" (item 300), and keeps what is
// confirmed, what was refused and what is not known apart (rule 7).

export const shareChatEn = {
  /** The Share action on a cloud chat's row and at the top of an open cloud chat. */
  share: "Share",
  /** Accessible label naming the exact chat to share. */
  shareNamed: "Share {title}",
  /** Heading of the share sheet while the ask is open. */
  sheetTitle: "Share this chat as a link?",
  /** Shown while the ask is being opened on the server. */
  asking: "Getting this ready",
  /** The chat's title as the link will show it. */
  chatTitle: "“{title}”",
  /** How many messages the link carries: all of them. */
  messagesAll: "Messages in the link: {count}",
  /** How many messages the link carries: only the newest, since the chat holds more than a link copies. */
  messagesNewest: "Messages in the link: the newest {shown} of {count}",
  /** Whether amounts and people's names are in the link. Hiding reads the words, not a record, so a name written alone
   *  ("Alice will come") stays (`hideDetails` in apps/api/src/chat-link-store.ts): the sentence says so before the yes. */
  detailsHidden: "Amounts, email addresses, phone numbers and account numbers it recognises are hidden. Other details, such as a number written with spaces, or a name written on its own, may still show.",
  detailsShown: "Amounts and names are included.",
  /** Who can open the link and for how long, in days, a day, or hours. */
  lastsDays: "Anyone with the link can read it, but not reply. It works for {count} days.",
  lastsDay: "Anyone with the link can read it, but not reply. It works for a day.",
  lastsHours: "Anyone with the link can read it, but not reply. It works for {count} hours.",
  /** The yes: settles the ask and makes the link. */
  confirm: "Make link",
  confirming: "Making link",
  /** The no: settles the ask and makes nothing. */
  decline: "Don't share",
  declining: "Answering",
  /** Closes the sheet without answering. */
  later: "Not now",
  close: "Close",
  /** Heading and status once the link is made and its address is shown. */
  made: "Link made",
  madeNote: "Copy the link now. Its address is shown only this once.",
  /** The link's address field, for a screen reader. */
  linkLabel: "Link to this chat",
  copy: "Copy",
  copied: "Copied.",
  copyFailed: "Couldn't copy. Select the link and copy it.",
  /** The ask was answered already, and that answer made a link whose address this phone does not hold. */
  earlierLink: "This was answered already, and a link to this chat was made. Its address can't be shown again. Stop it from your open links and share again if you need the address.",
  /** The ask was answered already, and that answer made no link. */
  earlierNo: "This was answered already, and no link was made.",
  /** A no was settled. */
  declined: "Nothing was shared.",
  /** The chat's title or messages changed between the ask and the yes: nothing was shared. */
  changed: "This chat changed since you were asked, so nothing was shared. Ask again to share it as it is now.",
  askAgain: "Ask again",
  /** A yes whose answer was lost: whether a link was made is not known. */
  unknown: "We couldn't confirm whether the link was made.",
  checking: "Checking your open links",
  checkAgain: "Check again",
  /** The re-read found no new link on this chat: the same ask can be answered again, and the server settles it once. */
  notFound: "No new link shows for this chat. You can answer again.",
  /** Offline before anything was sent. */
  offline: "You're offline. Connect, then try again.",
  /** The chat's open links could not be read before a yes, so nothing was sent: a lost answer could not be checked. */
  noBaseline: "Couldn't check this chat's open links, so nothing was sent. Try again.",
  /** Anything else that went wrong before a decision was sent. */
  failed: "That didn't work. Try again.",
  /** Known refusals in plain words. */
  refusal: {
    not_yours: "Only the workspace's owner can share its chats.",
    approval_owner_mismatch: "Only the person who asked can answer this.",
    feature_disabled: "Sharing chats as links is switched off for now.",
    web_origin_not_configured: "Sharing chats as links isn't set up yet.",
    thread_not_found: "That chat is gone.",
    too_many: "This workspace has as many open links as it can. Stop one, then try again.",
    too_many_asks: "Too many shares are waiting for an answer. Try again later.",
    approval_expired: "This question expired, so nothing was shared. Ask again.",
    approval_not_found: "This question couldn't be found, so nothing was shared. Ask again.",
    changed: "This question changed before you answered, so nothing was shared. Ask again.",
    rate_limited: "Too many tries. Wait a minute, then try again.",
    invalid_request: "That chat can't be shared from here.",
  } as Readonly<Record<string, string>>,
};

export type ShareChatWords = typeof shareChatEn;
