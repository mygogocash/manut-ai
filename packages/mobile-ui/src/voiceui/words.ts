// The words of voice on the phone and at `/app/` (item 346b), in English beside the phone's other words. A later language pass
// moves them into the dictionaries (item 334 brings Thai). The consent's question and the sentence said when an ask opens
// are not here: `@manut/voice` keeps those in Thai and English (words.ts there), since the question must be asked in the
// language the person speaks.
import type { Refusal, Route, Spoken } from "@manut/voice";

export interface VoiceUiWords {
  mic: string;
  micStop: string;
  voice: string;
  call: string;
  endCall: string;
  stop: string;
  cancel: string;
  retry: string;
  /** Where the line says what it listens to, so a person always knows. */
  listening: (lang: string, where: string) => string;
  starting: string;
  stopping: string;
  readyDraft: string;
  interrupted: string;
  keyboardFallback: string;
  sending: string;
  waiting: string;
  speaking: string;
  /** The line while an ask waits: voice stops and the card is the person's. */
  asked: string;
  refusals: Record<Refusal, string>;
  noAnswer: string;
}

export const langName = (lang: Spoken): string => (lang === "th-TH" ? "Thai" : "English");

export const routeName = (route: Route, platform: "iphone" | "web"): string =>
  route === "onDevice" ? (platform === "iphone" ? "on this phone" : "on this device") : platform === "iphone" ? "through Apple's servers" : "through your browser's speech service";

export const voiceWords: VoiceUiWords = {
  mic: "Speak your message",
  micStop: "Stop listening",
  voice: "Voice",
  call: "Call",
  endCall: "End the call",
  stop: "Stop",
  cancel: "Cancel",
  retry: "Try again",
  listening: (lang, where) => `Listening in ${lang}, ${where}.`,
  starting: "Getting ready to listen.",
  stopping: "Finishing dictation.",
  readyDraft: "Dictated text added to your draft. Edit it or press Send when ready.",
  interrupted: "Listening stopped before finishing. Your draft was kept; you can edit it or try again.",
  keyboardFallback: "Voice input is unavailable here. You can type with the keyboard instead.",
  sending: "Sending what you said.",
  waiting: "Waiting for the answer.",
  speaking: "Reading the answer aloud.",
  asked: "There is something to approve. Voice waits: decide with the card, as always.",
  noAnswer: "No answer came. Listening again.",
  refusals: {
    unsupported: "This device cannot listen in that language.",
    "mic-denied": "The microphone is off for Manut AI. Turn it on in the phone's settings.",
    "speech-denied": "Speech recognition is off for Manut AI. Turn it on in the phone's settings.",
    "apple-not-allowed": "That language needs your yes before it can be listened to.",
    unavailable: "Listening is not available right now.",
    input: "No microphone could be reached.",
    busy: "Something else is listening. Try again in a moment.",
    "not-here": "Listening is not available here.",
    failed: "Listening did not work. Try again.",
    nothing: "Nothing was heard.",
  },
};
