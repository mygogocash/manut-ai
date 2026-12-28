// The words of the workspace's reads on the phone (item 341e): the Manut tab's lifelong conversation, the requests in it,
// the chats kept in the cloud and their read errors. English only for now, as the account card's beside them (cloud.ts):
// the owner put language last (5 Dec 2026), and a later item moves them into the four dictionaries with the frame's. The
// feed's sentences are not here: they are the desktop's own `mfeed` words (item 333a), which the host hands over. No word
// here says "shop": the person's places are workspaces on every screen (item 300).
import type { TaskReplyRefusal } from "../cloud/reads";

export const cloudReadsEn = {
  /** Where a chat lives, beside a Mac's "On {machine}". */
  inCloud: "In the cloud",
  /** Section heading for cloud chats in More when no localized frame table is passed (item 339c). */
  chatsHeading: "Chats",
  /** Accessible name template for a cloud chat row's actions toggle in More when no localized frame table is passed. */
  chatActions: "Actions for {title}",
  loading: "Reading your workspace",
  failed: "This couldn't be read from your workspace.",
  offline: "You're offline. Connect, then try again.",
  retry: "Try again",
  /** A removal attempt could not be confirmed yet, so the chat may or may not be gone; the rows shown may be stale. */
  removalUnsettled: "We couldn't confirm the chat was removed. Try again to check.",
  showEarlier: "Show earlier messages",
  readingEarlier: "Reading earlier messages",
  earlierFailed: "Earlier messages couldn't be read.",
  empty: "This is your conversation with Manut. Ask anything, and it stays here.",
  messageLabel: "Message Manut",
  send: "Send",
  sending: "Sending",
  /** A helper reads the requests here; the conversation itself is the owner's. */
  helperNote: "Requests that wait for you show here. The conversation with Manut is the workspace owner's.",
  /** The box under a task chat, and what is said when a reply's answer never came (it may have been written). */
  replyLabel: "Reply in this chat",
  replyUnknown: "We couldn't confirm this was sent. Check the chat before you send it again.",
  showEarlierUpdates: "Show earlier updates",
  /** Morning-note fallback copy for night replies (item 374) when a host's FeedWords omits the optional mfeed.night.* keys. */
  nightQuiet: "Nobody wrote last night.",
  nightAnsweredWaitingOne: "Answered {count} last night. 1 is waiting for you.",
  nightAnsweredWaitingMany: "Answered {count} last night. {waiting} are waiting for you.",
  nightWaitingOne: "1 is waiting for you from last night.",
  nightWaitingMany: "{waiting} are waiting for you from last night.",
  nightFailedOne: "1 reply couldn't be confirmed last night. Open to check.",
  nightFailedMany: "{failed} replies couldn't be confirmed last night. Open to check.",
  /** A post that opens a place says so to a screen reader, by the sentence it already shows and where it goes. */
  opensManut: "Opens Manut",
  opensMore: "Opens More",
  opensSettings: "Opens Settings",
  noChat: "This chat has no messages.",
  waiting: "Waiting for you",
  waitsForOwner: "This waits for the workspace's owner.",
  approve: "Approve",
  decline: "Decline",
  answering: "Sending your answer",
  approved: "You approved this.",
  declined: "You declined this.",
  already: "Someone answered this first.",
  over: "This request has ended.",
  unclear: "We couldn't tell whether your answer arrived. Try again in a moment.",
  checkAgain: "Check again",
  /** What a request without a sentence would do, by its operation and where it goes, as the web app's card says it. */
  otherAction: (operation: string, target: string): string => `${operation} on ${target}`,
  /** What Approve does when the request carries its own words: the action and who it goes to, beside the exact text. */
  actionTo: (operation: string, recipient: string | undefined): string => {
    const what = operation === "line.message.push" ? "Sends this LINE message" : `Does ${operation}`;
    return recipient ? `${what} to ${recipient}` : what;
  },
  /** A helper hands a request they may not decide to the workspace's owner, with a note (the web's `companion.passOn*`). */
  passOnNote: (owner: string): string => `A note for ${owner}`,
  passOn: (owner: string): string => `Pass on to ${owner}`,
  passingOn: "Passing on",
  passedOn: (owner: string): string => `Passed on to ${owner}. It waits for them.`,
  /** The request was already passed on, here or on another device; the card then shows who and the note. */
  passedOnBefore: (name: string, note: string): string => `${name} passed this on: “${note}”`,
  passOnBadNote: "Write a note of up to 500 characters.",
  passOnFailed: "It could not be passed on just now. Try again in a moment.",
  /** The answer never arrived: the request is read again, and the card says what it found. */
  passOnUnclear: "We couldn't confirm this was passed on. Checking the request again.",
  signedOutChat: "You're signed out of your workspace, so this chat can't be shown.",
  notAllowed: "You can't answer this one.",
  update: "Update Manut AI to answer this request.",
  /** A line in a chat where Manut handed a request to a team member (item 383c5). */
  gaveTo: (who: string): string => `Manut gave this to ${who}`,
  sendFailed: (why: TaskReplyRefusal): string => SEND_FAILED[why],
};

const SEND_FAILED: Readonly<Record<TaskReplyRefusal, string>> = {
  offline: "Didn't send: you're offline.",
  signed_out: "Didn't send: you're signed out.",
  session_ended: "Didn't send: the workspace needs opening again. Try again.",
  owner_only: "Didn't send: only the workspace's owner writes here.",
  switched_off: "Didn't send: chat is switched off for this workspace.",
  consent_required: "Didn't send: cloud work needs the owner's consent first.",
  rate_limited: "Didn't send: that's a lot of messages this hour. Try again later.",
  budget_exceeded: "Didn't send: this month's AI budget is used up.",
  companion_full: "Didn't send: this conversation is full.",
  not_configured: "Didn't send: chat isn't set up for this workspace yet.",
  too_long: "Didn't send: that message is too long.",
  bad_file: "Didn't send: that file can't be sent.",
  unavailable: "Didn't send. Try again in a moment.",
  thread_full: "Didn't send: this chat is full. Start a new one.",
  chats_full: "Didn't send: your chats with Manut are full. Remove one to go on.",
  chat_files_full: "Didn't send: your chats with Manut have reached their file limit. Remove a chat with files to attach another.",
  thread_gone: "Didn't send: this chat is no longer in your workspace.",
};

export type CloudReadsWords = typeof cloudReadsEn;
