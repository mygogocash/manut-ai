// A stand-in voice engine for the screens' tests (item 346b): the platform's listening and reading aloud as a few counters and
// handles a test moves by hand, so no microphone is needed and every claim is about what the screens did with the engine.
import type { HearCallbacks, HearStatus, VoiceEngines } from "@manut/voice";

export function standIn(over: Partial<HearStatus> = {}) {
  const log = { listens: [] as { lang: string; apple: boolean }[], cancelled: 0, stopped: 0, spoken: [] as string[], hushed: 0 };
  let on: HearCallbacks | null = null;
  let listening = false;
  let finish: (() => void) | null = null;
  let done: (() => void) | null = null;
  let speaking = false;
  const engines: VoiceEngines = {
    ears: {
      status: async (lang) => ({ lang, supported: true, available: true, onDevice: true, speech: "allowed", mic: "allowed", ...over }),
      async listen(lang, apple, cb) {
        log.listens.push({ lang, apple });
        on = cb;
        listening = true;
        return {
          route: apple ? "browser" : "onDevice",
          // The last words come, then the end: held until the test lets it, so "between the pause and the last words" is real.
          stop() {
            log.stopped += 1;
            finish = () => {
              listening = false;
              const end = on;
              on = null;
              finish = null;
              end?.ended();
            };
          },
          cancel() {
            log.cancelled += 1;
            listening = false;
            on = null;
            finish = null;
          },
        };
      },
    },
    mouth: {
      voices: () => [],
      speak(text, _lang, _voice, end) {
        log.spoken.push(text);
        speaking = true;
        done = end;
      },
      cancel() {
        log.hushed += 1;
        speaking = false;
        done = null;
      },
    },
  };
  return {
    engines,
    log,
    /** The platform hears `text` (a partial result, or the last with `final`). Nothing when no recognition runs. */
    hear: (text: string, final = false) => on?.heard(text, final),
    /** The held end of a stopped recognition comes. */
    end: () => finish?.(),
    listening: () => listening,
    speaking: () => speaking,
    finishSpeaking: () => {
      const end = done;
      speaking = false;
      done = null;
      end?.();
    },
  };
}
