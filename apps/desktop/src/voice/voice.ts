// Voice in the chat box (item 81). What the microphone and voice mode decide (the languages, the person's choices, when
// listening may start, the words in the box, an answer made fit to read aloud) lives in @manut/voice since item 346a, so
// the iPhone and the web app decide it the same way; this file gives it back under the names the desktop's views always
// used, and adds what only the desktop has: those decisions in the words of its four dictionaries. The listening itself
// is the shell's (src-tauri/src/voice.rs), the reading aloud the web view's own speechSynthesis (engine.ts);
// docs/voice.md says what runs where.
import type { Refusal, Route, Spoken } from "@manut/voice";
import { t, type Key } from "../i18n";

export {
  chunks,
  decide,
  DEFAULT_PREFS,
  insertHeard,
  isRetryableRefusal,
  onPrefs,
  readPrefs,
  readStoredPrefs,
  refusalOf,
  restorePrefs,
  savePrefs,
  speakable,
  SPOKEN,
  withHeard,
  type Access,
  type HearStatus,
  type InsertResult,
  type Plan,
  type Refusal,
  type Route,
  type Spoken,
  type TextSelection,
  type VoicePrefs,
  type Where,
} from "@manut/voice";

/** Each spoken language's name in the app's language. */
const SPOKEN_NAME: Record<Spoken, Key> = { "th-TH": "voice.lang.th", "en-US": "voice.lang.en" };
export const spokenName = (lang: Spoken): string => t(SPOKEN_NAME[lang]);

const REFUSAL: Record<Refusal, Key> = {
  unsupported: "voice.err.unsupported",
  "mic-denied": "voice.err.micDenied",
  "speech-denied": "voice.err.speechDenied",
  "apple-not-allowed": "voice.err.appleNotAllowed",
  unavailable: "voice.err.unavailable",
  input: "voice.err.input",
  busy: "voice.err.busy",
  "not-here": "voice.err.notHere",
  failed: "voice.err.failed",
  nothing: "voice.err.nothing",
};

/** The refusal in plain words, naming the language where it matters. */
export const refusalText = (why: Refusal, lang: Spoken): string => t(REFUSAL[why], { lang: spokenName(lang) });

/** Where a recognition runs, in words for the line over the box. The Mac's shell reports only "onDevice" or "apple"; the
 *  browser's route is the web app's alone. */
export const routeText = (route: Route): string => t(route === "onDevice" ? "voice.whereDevice" : "voice.whereApple");
