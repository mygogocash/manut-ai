// The words the moved frame tests read. The Mac words are this package's own English table; the words for when something
// happened are the web app's (apps/web/src/app/strings.ts, `whenToday` and the two beside it), written out here because the
// package's tests do not load an app. The frame's words are the desktop dictionaries' English `phone` area, a plain object
// with no imports of its own: they stay there so all four languages are written together (src/strings/frame.ts), and only
// src/ is held to the package's boundary (test/boundaries.test.ts).
import { phone as frameEn } from "../../../apps/desktop/src/i18n/en/phone";
import type { ControlsWords } from "../src/controls/words";
import { settingsWordsOf } from "../src/settings/words";
import { fill, type FrameWords, type MobileStrings } from "../src/strings/frame";
import { macEn } from "../src/strings/mac";

export { fill };

/** The strings table a host hands the views, as the phone's carries it. */
export function phoneStrings(): MobileStrings {
  return {
    locale: "en-GB",
    whenToday: (clock) => `${clock} today`,
    whenTomorrow: (clock) => `${clock} tomorrow`,
    whenOn: (clock, date) => `${clock} on ${date}`,
    mac: macEn,
  };
}

const frame: FrameWords = frameEn;

export const phoneWords = { frame, settings: settingsWordsOf(frameEn) };

/** The words of Scheduled and Customize (item 344a), as the web writes them in English; the full table is the web's
 *  (apps/web/src/app/strings.ts, `controls`), and typing it as `ControlsWords` here fails the check if a key is added there. */
export const controlsWords: ControlsWords = {
  scheduled: "Scheduled",
  scheduledHint: "What your team does on its own.",
  scheduledEmpty: "Nothing is scheduled yet.",
  customize: "Customize",
  customizeHint: "What Manut remembers.",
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
  nightSays: "From {from} to {to}, replies that only say where an order is go out without asking you.",
  nightTurnOn: "Turn on",
  nightCancel: "Cancel",
  nightIsOn: "Order-status replies go out on their own from {from} to {to}.",
  nightNotReply: "Night replies are only for a routine that replies to customers.",
  nightNotNight: "Night replies are only for a window crossing midnight.",
  remove: "Remove",
  removeNamed: "Remove {name}",
  removeAsk: "Remove this routine? This cannot be undone.",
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
  forgetAsk: "Forget “{text}”?",
  forgetYes: "Forget it",
  keep: "Keep it",
  sourceOwner: "You told Manut",
  sourceLearned: "Learned by Manut",
  corrected: "Corrected by you",
  alreadyKnown: "Manut already knows this.",
  invalidText: "Say it in 1 to 280 characters.",
  full: "Manut already holds {max} facts.",
  factGone: "That fact is gone already.",
  factChanged: "That fact changed while you were looking.",
  askEnded: "That question ran out, so nothing was forgotten.",
  forgotten: "Forgotten.",
};
