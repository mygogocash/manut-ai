// The iPhone's voice engine (item 346a, docs/voice.md, "The phone and the web"): @manut/voice's Ears and Mouth over the
// `manut-voice` plugin (src-tauri/voice), which listens with SFSpeechRecognizer and reads aloud with AVSpeechSynthesizer.
// The shared microphone and voice mode drive these exactly as they drive the Mac's; the screens that show them are items
// 337 and 338.
//
// The words of each recognition come on a channel this page makes for it and gives `listen`, as on the Mac (item 163n):
// only this page hears them. Every call to the plugin is made at once, not after an import, so a cancel stops the
// microphone in the same turn as the ask that caused it (@manut/voice's ask rule, test/voice.test.ts). Each `listen`
// carries a fresh caller token so an abort arriving before the plugin answers with an id still calls `stop` in that same
// turn and cancels the pending start before capture begins (item 346c, docs/decisions/346c-voice-pending-listen.md).
import { chunks, type Ears, type HearStatus, type MacVoice, type Mouth, type Route, type VoiceEngines } from "@manut/voice";
import { Channel, invoke } from "@tauri-apps/api/core";

/** How long the page waits for the end after `stop` before it calls the recognition over itself. */
const STOP_GRACE_MS = 4_000;

/** Fresh per page load so start tokens never collide across a web view reload. */
const tokenPrefix = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);
let nextListenToken = 0;

const call = <T>(command: string, args?: Record<string, unknown>) => invoke<T>(`plugin:manut-voice|${command}`, args);

/** The plugin's refusal as its code alone (@manut/voice `refusalOf` reads it): Tauri hands the page `{ message, code }`. */
function codeOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code;
  return "failed";
}

/** What the plugin says about one recognition on its channel (VoiceCore `Said`): the words so far, then the end. */
type Said = { kind: "heard"; id: number; text: string; final: boolean } | { kind: "ended"; id: number; error: string | null };

/** Listening through the plugin. The channel is made before the start, so nothing said between the plugin's answer and
 *  the page reading it is missed, and each message is matched to the recognition's id. */
export function phoneEars(): Ears {
  return {
    async status(lang) {
      try {
        return await call<HearStatus>("status", { lang });
      } catch (e) {
        throw new Error(codeOf(e), { cause: e });
      }
    },
    listen(lang, apple, on, signal) {
      if (signal?.aborted) return Promise.reject(new Error("aborted"));
      const token = `${tokenPrefix}:${++nextListenToken}`;
      let id: number | null = null;
      let over = false;
      let settled = false;
      let grace: ReturnType<typeof setTimeout> | null = null;
      const early: Said[] = [];
      const said = new Channel<Said>();
      const finish = () => {
        over = true;
        early.length = 0;
        if (grace) clearTimeout(grace);
        grace = null;
        said.onmessage = () => {};
      };
      const take = (s: Said) => {
        if (over || s.id !== id) return;
        if (s.kind === "heard") on.heard(s.text, s.final);
        else {
          finish();
          on.ended(s.error ?? undefined);
        }
      };
      // Set before the channel goes to the plugin: a message that comes before a handler is set is not replayed.
      said.onmessage = (s) => (id === null ? early.push(s) : take(s));

      return new Promise((resolve, reject) => {
        const onAbort = () => {
          if (over || settled) return;
          settled = true;
          finish();
          // Reach the Swift plugin in the same turn, before `listen` returns an id, so pending capture aborts at once.
          void call("stop", { token, keep: false }).catch(() => undefined);
          reject(new Error("aborted"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });

        let pending: Promise<{ id: number; route: Route }>;
        try {
          pending = call<{ id: number; route: Route }>("listen", { lang, apple, onSaid: said, token });
        } catch (e) {
          signal?.removeEventListener("abort", onAbort);
          if (settled) return;
          settled = true;
          finish();
          reject(new Error(codeOf(e), { cause: e }));
          return;
        }

        pending.then(
          (started) => {
            signal?.removeEventListener("abort", onAbort);
            if (settled || over) {
              // `Started` was already in flight across IPC when the abort fired: stop by id too in case capture began.
              void call("stop", { id: started.id, keep: false }).catch(() => undefined);
              return;
            }
            settled = true;
            id = started.id;
            const buffered = early.splice(0);
            try {
              for (const s of buffered) take(s);
            } catch (e) {
              // If a replayed listener callback throws, tear down capture immediately so listen never hangs with a live mic.
              finish();
              void call("stop", { id, keep: false }).catch(() => undefined);
              reject(e);
              return;
            }
            resolve({
              route: started.route,
              stop() {
                if (over) return;
                void call("stop", { id, keep: true }).catch(() => undefined);
                grace ??= setTimeout(() => {
                  if (over) return;
                  finish();
                  on.ended();
                }, STOP_GRACE_MS);
              },
              cancel() {
                if (over) return;
                finish();
                void call("stop", { id, keep: false }).catch(() => undefined);
              },
            });
          },
          (e) => {
            signal?.removeEventListener("abort", onAbort);
            if (settled) return;
            settled = true;
            finish();
            reject(new Error(codeOf(e), { cause: e }));
          },
        );
      });
    },
  };
}

/** The most pieces the plugin reads in one call (`readableParts` in VoiceRules.swift keeps 64). */
const MAX_NATIVE_PARTS = 64;

/** Reading aloud through the plugin: the answer in short pieces, `done` once the last is read, and nothing after a
 *  cancel. The voices are read once, when the mouth is made, since a settings list asks for them at once. */
export function phoneMouth(): Mouth {
  let run = 0;
  let voices: MacVoice[] = [];
  void call<{ voices: MacVoice[] }>("voices")
    .then((r) => (voices = r.voices))
    .catch(() => undefined);
  return {
    voices: () => voices,
    speak(text, lang, voice, done) {
      const mine = ++run;
      const finished = () => {
        if (mine !== run) return;
        run += 1;
        done();
      };
      // The plugin reads at most MAX_NATIVE_PARTS pieces a call and a new call replaces the one in progress, so a long
      // answer goes in batches, each sent once the one before has been read, and `done` follows the last.
      const batches: string[][] = [];
      const all = chunks(text);
      for (let i = 0; i < all.length; i += MAX_NATIVE_PARTS) batches.push(all.slice(i, i + MAX_NATIVE_PARTS));
      const send = (at: number) => {
        if (mine !== run) return;
        if (at >= batches.length) return finished();
        const onDone = new Channel<{ kind: "done" }>();
        onDone.onmessage = () => send(at + 1);
        void call("speak", { parts: batches[at], lang, voice: voice ?? null, onDone }).catch(finished);
      };
      // An empty answer still makes one call, so the plugin ends the turn and lets other audio come back.
      if (batches.length === 0) batches.push([]);
      send(0);
    },
    cancel() {
      run += 1;
      void call("hush").catch(() => undefined);
    },
  };
}

let made: VoiceEngines | null = null;
/** This phone's voice, made once, in the app (Tauri's bridge is there); none in a browser preview of the app, where the
 *  views show no microphone. */
export function phoneVoice(): VoiceEngines | null {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null;
  made ??= { ears: phoneEars(), mouth: phoneMouth() };
  return made;
}
