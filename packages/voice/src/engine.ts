// The two halves voice needs, behind interfaces each platform fills and the tests drive with stand-ins (item 81, lifted
// into this package by item 346a; Gate G6 calls the pair the VoiceHost, the boundary a paid voice service could later
// sit behind with the owner's yes to its cost):
// - Ears: listening. The Mac's shell (apps/desktop/src-tauri/src/voice.rs), the iPhone's `manut-voice` plugin
//   (apps/phone/src/voice.ts) and the browser's Web Speech (@manut/mobile-ui's webSpeech.ts). The page never touches the
//   audio; it hears only the words.
// - Mouth: reading aloud. The web view's or the browser's own speechSynthesis (`speechSynthesisMouth` below), or the
//   iPhone's AVSpeechSynthesizer through the same plugin.
import { chunks, type HearStatus, type Route, type Spoken } from "./rules";

/** What the page hears from one recognition. Neither callback comes after `cancel`. */
export interface HearCallbacks {
  /** The words heard so far (each replaces the last); `final` on the last. */
  heard(text: string, final: boolean): void;
  /** It ended: by `stop`, by the recognizer itself, or with an error code (never what was heard). */
  ended(error?: string): void;
}

/** One recognition that started. */
export interface Hearing {
  route: Route;
  /** Finish: the last words come, then `ended`. */
  stop(): void;
  /** Drop it at once: nothing more comes. */
  cancel(): void;
}

export interface Ears {
  status(lang: Spoken): Promise<HearStatus>;
  /** Rejects with a refusal code (rules.ts `Refusal`) when it cannot start. `signal` aborts a recognition that has not yet
   *  resolved (the browser's handle exists only once capture has begun, so a drop in between could not reach it otherwise):
   *  an engine that can stop a pending start does, and its promise then rejects. One that cannot ignores it, and the caller
   *  cancels the late `Hearing` as it arrives. */
  listen(lang: Spoken, apple: boolean, on: HearCallbacks, signal?: AbortSignal): Promise<Hearing>;
}

/** A voice the system offers for reading aloud. The desktop's name for it is kept, since its pages say it. */
export interface MacVoice {
  id: string;
  name: string;
  lang: string;
}
export type SystemVoice = MacVoice;

export interface Mouth {
  voices(): MacVoice[];
  /** Read `text` aloud in `lang`, with voice `voice` when the system has it; `done` once it has all been read, or failed. */
  speak(text: string, lang: string, voice: string | undefined, done: () => void): void;
  /** Stop reading at once: `done` does not come. */
  cancel(): void;
}

/** What a platform gives the views for voice: its ears, and its mouth when it has one. A platform with no ears gives no
 *  VoiceEngines at all, and the views show no microphone there. */
export interface VoiceEngines {
  ears: Ears;
  mouth: Mouth | null;
}

/** Reading aloud with the page's own speechSynthesis (the Mac's web view, or a browser): each answer as short utterances,
 *  one after another. None where the page has no speechSynthesis. */
export function speechSynthesisMouth(): Mouth | null {
  const ss = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  if (!ss || typeof SpeechSynthesisUtterance === "undefined") return null;
  let run = 0;
  return {
    voices: () => ss.getVoices().map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang })),
    speak(text, lang, voice, done) {
      const mine = ++run;
      ss.cancel();
      const parts = chunks(text);
      const chosen = voice ? ss.getVoices().find((v) => v.voiceURI === voice) : undefined;
      let i = 0;
      const next = () => {
        if (mine !== run) return;
        if (i >= parts.length) {
          run += 1;
          done();
          return;
        }
        const u = new SpeechSynthesisUtterance(parts[i++]);
        u.lang = lang;
        if (chosen) u.voice = chosen;
        u.onend = next;
        u.onerror = () => {
          if (mine !== run) return;
          run += 1;
          done();
        };
        ss.speak(u);
      };
      next();
    },
    cancel() {
      run += 1;
      ss.cancel();
    },
  };
}
