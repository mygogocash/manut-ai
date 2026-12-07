// The words of the cloud account card (item 341c): signing in to Manut AI with a code sent by email, the person's
// workspaces, and signing out. English only for now, as the Mac pages' words beside it (mac.ts): the owner put language
// last (5 Dec 2026), and a later item moves them into the four dictionaries with the frame's. No word here says "shop":
// the person's places are workspaces on every screen (item 300).

/** Whole minutes or hours, as a wait is said: at least one minute, and hours from two of them. */
function waitWords(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 120) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  return `${Math.ceil(minutes / 60)} hours`;
}

export const cloudEn = {
  title: "Your Manut AI account",
  body: "Sign in to see your workspaces from anywhere. Your paired Macs and practice work as they did, signed in or not.",
  start: "Sign in with email",
  checking: "Checking your account",
  emailLabel: "Email",
  emailHelp: "We'll send a 6-digit code to this address.",
  sendCode: "Send code",
  sendingCode: "Sending…",
  codeLabel: "Code",
  codeSentTo: (address: string) => `We sent a 6-digit code to ${address}. Type it here.`,
  confirm: "Sign in",
  signingIn: "Signing in…",
  resend: "Send a new code",
  resending: "Sending…",
  newCodeSent: "A new code is on its way. The one before it no longer works.",
  resendIn: (seconds: number) => `You can ask for a new code in ${waitWords(seconds)}.`,
  anotherEmail: "Use another email",
  cancel: "Cancel",
  wrongCode: (left: number | null) =>
    left === null
      ? "That code isn't right. Check it and try again."
      : left <= 0
        ? "That code isn't right, and it has no tries left. Ask for a new one."
        : `That code isn't right. ${left === 1 ? "1 try" : `${left} tries`} left.`,
  codeEnded: "That code has ended. Ask for a new one.",
  emailOff: "Signing in with email isn't turned on yet. Your paired Macs and practice still work.",
  tooManyCodes: (seconds: number) => `Too many codes were asked for. Try again in ${waitWords(seconds)}.`,
  tooManyTries: (seconds: number) => `Too many tries. Try again in ${waitWords(seconds)}.`,
  badAddress: "That doesn't look like an email address. Check it and try again.",
  badCode: "A code is 6 digits.",
  offline: "This phone is offline. Try again when it's back online.",
  failed: "Manut AI didn't answer as expected. Try again in a moment.",
  tryAgain: "Try again",
  workspaces: "Your workspaces",
  noWorkspaces: "You're not in a workspace yet.",
  owner: "You own it",
  helperOf: (owner: string) => `You help ${owner}`,
  notReady: "Not ready yet",
  signOut: "Sign out",
  signingOut: "Signing out…",
  signOutOffline: "You're still signed in: this phone is offline. Try again when it's back online.",
  /** Sign-out when the server ended the session but this device could not forget its own copy of it: the card is already the
   *  signed-out one, so it does not say "still signed in". */
  signOutEnded: "You're signed out. This phone couldn't finish clearing its sign-in and will try again.",
  signOutFailed: "You're still signed in: Manut AI didn't answer as expected. Try again in a moment.",
};

export type CloudWords = typeof cloudEn;
