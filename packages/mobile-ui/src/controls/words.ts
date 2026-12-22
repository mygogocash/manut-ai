// The words of Scheduled and Customize (item 344a), by key. The host hands them over: the web's `/app/` writes them in English in
// its own table (apps/web/src/app/strings.ts, `controls`), as its other words are, and never says "shop" (the owner, 4 Dec
// 2026). The phone draws neither page until it can sign in to the cloud, so the four desktop dictionaries get these keys then.
export interface ControlsWords {
  scheduled: string;
  scheduledHint: string;
  scheduledEmpty: string;
  customize: string;
  customizeHint: string;
  customizeEmpty: string;
  loading: string;
  /** The read did not come: shown with Try again. */
  loadFailed: string;
  retry: string;
  /** What a change that did not work says, when the API's reason is not one of the known ones. */
  changeFailed: string;
  paused: string;
  /** `{when}`: the routine's next run. */
  nextRun: string;
  pause: string;
  resume: string;
  /** The routine's name goes in the button's name for a screen reader: `{name}`. */
  pauseNamed: string;
  resumeNamed: string;
  nightLabel: string;
  /** `{from}` and `{to}`: what the owner agrees to before the allowance exists. */
  nightSays: string;
  nightTurnOn: string;
  nightCancel: string;
  /** `{from}` and `{to}`. */
  nightIsOn: string;
  nightNotReply: string;
  nightNotNight: string;
  remove: string;
  removeNamed: string;
  removeAsk: string;
  removeYes: string;
  keepRoutine: string;
  notFound: string;
  ownerOnly: string;
  /** Customize. */
  waiting: string;
  waitingNote: string;
  itsTrue: string;
  correct: string;
  forget: string;
  /** `{text}`: the fact's own words in a button's name. */
  itsTrueNamed: string;
  correctNamed: string;
  forgetNamed: string;
  remember: string;
  rememberLabel: string;
  correctLabel: string;
  save: string;
  cancel: string;
  /** `{text}`: the exact words Forget will remove. */
  forgetAsk: string;
  forgetYes: string;
  keep: string;
  sourceOwner: string;
  sourceLearned: string;
  corrected: string;
  alreadyKnown: string;
  invalidText: string;
  /** Words given that look like they hold a password, a card number or a full ID number (item 364), none of which is kept. */
  looksLikePassword: string;
  looksLikeCardNumber: string;
  looksLikeIdNumber: string;
  /** The same, of a fact kept before item 364 that It's true would let Manut use: it is still kept, so these never say it is
   *  not, and they say how to remove it. */
  looksLikePasswordKept: string;
  looksLikeCardNumberKept: string;
  looksLikeIdNumberKept: string;
  /** A fact Manut keeps but does not use (item 378): the tag on its card, its reason when the API names one this build does not
   *  know (the kept words above say the others), and Forget's question for it, `{text}` being its exact words, which never says
   *  Manut stops using what it already does not use, nor that saying it again teaches it, since item 364 refuses the words.
   *  `forgetAskNotUsedOther` is that question for a reason this build does not know, which names no password or number. */
  notUsed: string;
  notUsedOther: string;
  forgetAskNotUsed: string;
  forgetAskNotUsedOther: string;
  full: string;
  factGone: string;
  factChanged: string;
  askEnded: string;
  forgotten: string;
}
