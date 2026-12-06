// The web app's voice engine for `/app/` (item 346a, docs/voice.md, "The phone and the web"; Gate G6: the platform's own
// speech, no paid service): @manut/voice's Ears over the browser's Web Speech `SpeechRecognition`, and its Mouth over the
// browser's `speechSynthesis`. Here, apart from the web app, so the iPhone's views and the web's draw the same microphone
// from one MobileHost field, and this package imports nothing from an app.
//
// Where the words are made. A browser's recognition sends the audio to its maker's speech service (Apple's in Safari,
// Google's in Chrome), and no browser says for certain that a language stays on the device, so the web reads every
// language as off the device: the person's yes comes before the first listen (@manut/voice `planListen`), and a listen
// without it is refused here again, whatever the page did. Where the browser has no recognition, there is no engine, and
// the views show no microphone.
import { speechSynthesisMouth, type Access, type Ears, type HearStatus, type Refusal, type VoiceEngines } from "@manut/voice";

/** The part of a browser's SpeechRecognition this engine uses (the DOM library types its events, not the object). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionClass = new () => Recognition;

/** The browser's recognition, under either of its names (Safari and Chrome still name it `webkitSpeechRecognition`). */
function recognitionClass(): RecognitionClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** How long the page waits for the end after `stop` before it calls the recognition over itself. */
const STOP_GRACE_MS = 4_000;

/** A Web Speech error as one of @manut/voice's refusals; none for an end that is not a fault (silence, our own abort). */
export function webRefusal(error: string): Refusal | null {
  switch (error) {
    case "not-allowed":
      return "mic-denied";
    case "service-not-allowed":
      return "speech-denied";
    case "audio-capture":
      return "input";
    case "network":
      return "unavailable";
    case "language-not-supported":
      return "unsupported";
    case "no-speech":
    case "aborted":
      return null;
    default:
      return "failed";
  }
}

/** The microphone's permission as the browser reports it, where it does; never a prompt. */
async function micAccess(): Promise<Access> {
  try {
    const p = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return p.state === "granted" ? "allowed" : p.state === "denied" ? "denied" : "notAsked";
  } catch {
    return "notAsked";
  }
}

/** Listening with the browser's own recognition. One at a time; each recognition's words reach only the callbacks it was
 *  started with, and nothing after a cancel. */
export function webSpeechEars(Rec: RecognitionClass): Ears {
  let busy = false;
  return {
    async status(lang): Promise<HearStatus> {
      const mic = await micAccess();
      // The browser asks nothing for recognition beyond the microphone, so the two read the same.
      return { lang, supported: true, available: typeof navigator === "undefined" || navigator.onLine !== false, onDevice: false, speech: mic, mic };
    },
    listen(lang, apple, on, signal) {
      if (!apple) return Promise.reject(new Error("apple-not-allowed"));
      if (busy) return Promise.reject(new Error("busy"));
      if (signal?.aborted) return Promise.reject(new Error("aborted"));
      busy = true;
      const r = new Rec();
      r.lang = lang;
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 1;
      let started = false;
      let over = false;
      let fault: Refusal | null = null;
      let grace: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        over = true;
        busy = false;
        if (grace) clearTimeout(grace);
        r.onstart = r.onresult = r.onerror = r.onend = null;
      };
      return new Promise((resolve, reject) => {
        const hearing = {
          route: "browser" as const,
          stop() {
            if (over) return;
            r.stop();
            grace ??= setTimeout(() => {
              if (over) return;
              finish();
              r.abort();
              on.ended();
            }, STOP_GRACE_MS);
          },
          cancel() {
            if (over) return;
            finish();
            r.abort();
          },
        };
        r.onstart = () => {
          started = true;
          resolve(hearing);
        };
        r.onresult = (e) => {
          if (over) return;
          // every result so far, final and not, is the words heard so far: each update replaces the last
          const words = Array.from(e.results, (res) => res[0]?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
          on.heard(words, false);
        };
        r.onerror = (e) => {
          fault ??= webRefusal(e.error);
        };
        r.onend = () => {
          if (over) return;
          finish();
          if (!started) reject(new Error(fault ?? "failed"));
          else on.ended(fault ?? undefined);
        };
        try {
          r.start();
        } catch {
          finish();
          reject(new Error("busy"));
          return;
        }
        // Dropped after `start` but before `onstart`: the page holds no Hearing yet, so the signal is the only way to stop the
        // recognizer now, and not when the browser finally reports it has begun to capture.
        signal?.addEventListener(
          "abort",
          () => {
            if (over || started) return;
            finish();
            r.abort();
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
    },
  };
}

/** The web app's voice, where the browser can listen; none where it cannot, and the views show no microphone. */
export function webSpeechVoice(): VoiceEngines | null {
  const Rec = recognitionClass();
  if (!Rec) return null;
  return { ears: webSpeechEars(Rec), mouth: speechSynthesisMouth() };
}
