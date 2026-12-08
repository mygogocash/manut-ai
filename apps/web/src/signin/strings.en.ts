/// English email-code sign-in copy shared by the owner's web app (`/app/`, which stays English) and the English invite
/// page (`join/strings.ts`), kept in its own leaf module so `/app/` does not bundle the join page's five-language tables.
export type SignInStrings = {
  practiceCode: (code: string) => string;

  emailLabel: string;
  emailHelp: string;
  sendCode: string;
  sendingCode: string;

  codeTitle: string;
  /// The address partly hidden, and how long the code works.
  codeSentTo: (masked: string, life: string) => string;
  newCodeSent: string;
  codeLabel: string;
  signIn: string;
  signingIn: string;
  resendIn: (clock: string) => string;
  resend: string;
  resending: string;
  anotherEmail: string;

  /// A wrong code, with the tries it has left, or null when the answer did not say. At 0 it has ended.
  wrongCode: (triesLeft: number | null) => string;
  codeEnded: string;
  /// The address had a code in the last minute, or ten in a day.
  tooManyCodes: (wait: string) => string;
  /// Too many asks from one network.
  tooManyTries: (wait: string) => string;
  offline: string;
  badAddress: string;
  badCode: string;
  failed: string;
  minutes: (n: number) => string;
  hours: (n: number) => string;
};

export const signInEn: SignInStrings = {
  practiceCode: (code) => `Practice mode: no email was sent. Your code is ${code}.`,

  emailLabel: "Email",
  emailHelp: "We email you a 6-digit code. There is no password.",
  sendCode: "Send code",
  sendingCode: "Sending code",

  codeTitle: "Check your email",
  codeSentTo: (masked, life) => `We sent a code to ${masked}. It works for ${life}.`,
  newCodeSent: "We sent a new code. The one before no longer works.",
  codeLabel: "6-digit code",
  signIn: "Sign in",
  signingIn: "Signing in",
  resendIn: (clock) => `You can ask for a new code in ${clock}.`,
  resend: "Send a new code",
  resending: "Sending a new code",
  anotherEmail: "Use another email",

  wrongCode: (triesLeft) =>
    triesLeft === null
      ? "That code does not match. Check the newest email from Manut AI."
      : triesLeft <= 0
        ? "That code does not match, and it can't be tried again. Send a new code."
        : `That code does not match. ${triesLeft === 1 ? "1 try" : `${triesLeft} tries`} left. Check the newest email from Manut AI.`,
  codeEnded: "This code no longer works. Codes last 10 minutes, and five wrong tries end one. Send a new code.",
  tooManyCodes: (wait) => `Too many codes for this address. Try again in ${wait}.`,
  tooManyTries: (wait) => `Too many tries from this network. Try again in ${wait}.`,
  offline: "You're offline, or Manut AI can't be reached. Check your connection and try again.",
  badAddress: "Manut AI did not accept that address. Check it and try again.",
  badCode: "Manut AI did not accept that code. Check it and try again.",
  failed: "Something went wrong at Manut AI. Try again in a moment.",
  minutes: (n) => (n === 1 ? "1 minute" : `${n} minutes`),
  hours: (n) => (n === 1 ? "1 hour" : `${n} hours`),
};
