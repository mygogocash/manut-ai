// Voice in the mobile screens (item 346b): the microphone beside a box, and voice mode (Home's Voice, the Manut chat's Call).
// Both run `@manut/voice`'s controllers over the engine the host gives (MobileHost `voice`), and both ask the one question
// before audio leaves the device (`planListen`) before they listen the first time.
//
// The rule that holds them all: voice never answers an ask. An ask that opens (the `asking` flag the screen reads from its
// chat) stops listening and reading in the commit that shows it (layout effects, which run before the browser paints and before
// any more speech can be recognized), the one sentence is said, and nothing heard before it is sent.
// Dictation sends nothing at all; voice mode has no road to an ask's buttons, and its machine ignores what is heard while it
// waits on one (`@manut/voice` mode.ts, `ASK_RULE`). While an ask waits the microphone and Voice cannot be started.
import {
  createMic,
  createVoiceMode,
  isRetryableRefusal,
  OFF,
  planListen,
  readPrefs,
  refusalOf,
  voiceWords as consentWords,
  type ConsentWords,
  type MicView,
  type ModeState,
  type Platform,
  type Refusal,
  type TextSelection,
  type VoiceEngines,
} from "@manut/voice";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useOptionalMobileHost } from "../host";
import { ConsentCard, VoiceLine } from "./VoiceUi";
import { langName, routeName, voiceWords } from "./words";

/** What the host gives: its engines, and where its audio goes. None where it cannot listen. */
export function useVoiceHost(): { engines: VoiceEngines; platform: Platform } | null {
  const host = useOptionalMobileHost();
  const engines = host?.voice ?? null;
  return engines ? { engines, platform: host?.voicePlatform ?? "web" } : null;
}

/** The one question before audio leaves the device, drawn as a card over the box. `ask` resolves with the answer. */
function useConsent(): { card: ReactNode; ask: (words: ConsentWords) => Promise<boolean>; dismiss: () => void } {
  const [pending, setPending] = useState<{ words: ConsentWords; done: (yes: boolean) => void } | null>(null);
  const ask = useCallback((words: ConsentWords) => new Promise<boolean>((done) => setPending({ words, done })), []);
  const answer = (yes: boolean) => {
    pending?.done(yes);
    setPending(null);
  };
  // Leaving the screen is "not now": nothing listens and nothing is kept.
  const hold = useRef(pending);
  hold.current = pending;
  useEffect(() => () => hold.current?.done(false), []);
  // The question is withdrawn as "not now": a start that was waiting on it was cancelled meanwhile, so a late "yes" starts nothing.
  const dismiss = () => {
    hold.current?.done(false);
    setPending(null);
  };
  return { card: pending ? <ConsentCard words={pending.words} answer={answer} /> : null, ask, dismiss };
}

export interface Mic {
  /** Whether a microphone is shown at all: the host has an engine and nothing is blocking it. */
  available: boolean;
  view: MicView;
  /** The refusal to say, or none. */
  note: Refusal | null;
  /** Press: start, or stop and keep the words. */
  press: () => void;
  stop: () => void;
  /** The box was typed in or sent: drop the listening at once, keep what is in the box. */
  cancel: () => void;
  /** Explicit Cancel during dictation: drop listening and restore the pre-dictation draft. */
  discard: () => void;
  /** The line over the box and the consent card; draw them next to the box. */
  line: ReactNode;
  card: ReactNode;
  /** Whether it is listening or about to. */
  on: boolean;
}

/** Dictation into a box: the words appear at the cursor/selection as they are heard, and nothing is sent. `asking` is true
 *  while a request waits in the chat the box belongs to: dictation stops at once and says the one sentence. */
export function useMic({
  enabled,
  text,
  selection,
  setText,
  asking,
  max,
  scopeKey = "",
}: {
  enabled: boolean;
  text: string;
  selection?: () => TextSelection | null;
  setText: (text: string, caret?: number) => void;
  asking: boolean;
  max?: number | undefined;
  scopeKey?: string | undefined;
}): Mic {
  const host = useVoiceHost();
  const engines = enabled ? (host?.engines ?? null) : null;
  const platform = host?.platform ?? "web";
  const [view, setView] = useState<MicView>({ kind: "off" });
  const [note, setNote] = useState<Refusal | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const [readyNote, setReadyNote] = useState<string | null>(null);
  const consent = useConsent();
  const now = useRef(text);
  now.current = text;
  const sel = useRef(selection);
  sel.current = selection;
  const set = useRef(setText);
  set.current = setText;
  const limit = useRef(max);
  limit.current = max;
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const activeScope = useRef(scopeKey);
  const self = useRef<ReturnType<typeof createMic> | null>(null);
  const mic = useMemo(
    () =>
      engines
        ? createMic({
            ears: engines.ears,
            text: () => now.current,
            selection: () => sel.current?.() ?? null,
            setText: (heard, caret) => {
              if (activeScope.current !== scopeRef.current) return;
              // The box never holds more than it sends: the words that would pass the limit are cut, and listening stops there, since
              // anything more heard would be dropped without the person seeing it go.
              const cap = limit.current;
              const over = cap !== undefined && heard.length > cap;
              let t = over ? heard.slice(0, cap) : heard;
              if (over && /[\ud800-\udbff]$/.test(t)) t = t.slice(0, -1);
              now.current = t;
              const clampedCaret = caret === undefined ? undefined : Math.min(caret, t.length);
              set.current(t, clampedCaret);
              if (over) self.current?.stop();
            },
            onView: setView,
            onRefusal: (why) => {
              if (activeScope.current !== scopeRef.current) return;
              setReadyNote(null);
              setInterrupted(false);
              setNote(why);
            },
            onInterrupted: (why) => {
              if (activeScope.current !== scopeRef.current) return;
              setReadyNote(null);
              setInterrupted(true);
              setNote(why);
            },
            onReady: () => {
              if (activeScope.current !== scopeRef.current) return;
              setNote(null);
              setInterrupted(false);
              setReadyNote(voiceWords.readyDraft);
            },
          })
        : null,
    [engines],
  );
  self.current = mic;
  // Each press that is still waiting (on the status read or on the consent card) holds a number; leaving the screen, an ask
  // opening, switching chat/workspace, or typing moves the counter on, and a start whose number is old begins nothing.
  const attempt = useRef(0);
  const dismiss = useRef(consent.dismiss);
  dismiss.current = consent.dismiss;
  const drop = () => {
    attempt.current += 1;
    dismiss.current();
  };
  // Switching chat or workspace immediately ends any pending/active dictation so a late transcript never crosses scopes.
  const prevScope = useRef(scopeKey);
  useLayoutEffect(() => {
    if (prevScope.current === scopeKey) return;
    prevScope.current = scopeKey;
    activeScope.current = scopeKey;
    drop();
    setNote(null);
    setInterrupted(false);
    setReadyNote(null);
    mic?.cancel();
  }, [scopeKey, mic]);
  useEffect(
    () => () => {
      attempt.current += 1;
      // The question open for this microphone is settled as "not now" with it: a stale card must not return when the box makes a
      // new microphone, whose "yes" would be saved for a listen that can no longer start.
      dismiss.current();
      mic?.cancel();
    },
    [mic],
  );

  // An ask opened while it listened: stop at once and say the one sentence. Nothing was ever going to be sent. One that opens
  // while the question before audio leaves is still open withdraws the question too, so a "yes" after it starts nothing.
  const was = useRef(false);
  useLayoutEffect(() => {
    const opened = asking && !was.current;
    was.current = asking;
    if (!opened) return;
    drop();
    setReadyNote(null);
    if (!mic || mic.view.kind === "off") return;
    mic.cancel();
    const lang = readPrefs().lang;
    engines?.mouth?.speak(consentWords(lang).askSpoken, lang, undefined, () => undefined);
  }, [asking, mic, engines]);

  const press = () => {
    if (!mic || !engines || asking) return;
    if (mic.view.kind !== "off") return mic.stop();
    setNote(null);
    setInterrupted(false);
    setReadyNote(null);
    const lang = readPrefs().lang;
    // A card left open by an earlier press is withdrawn: that request ends as "not now" and saves no consent for a listen this
    // press has made stale.
    consent.dismiss();
    const mine = ++attempt.current;
    const startScope = scopeRef.current;
    activeScope.current = startScope;
    // The question is opened only for a press that is still the current one: a press cancelled while the status read was
    // pending must not put a card on the screen, whose "yes" would be saved as consent for a listen that never starts.
    const ask = (words: ConsentWords) => (attempt.current === mine && scopeRef.current === startScope ? consent.ask(words) : Promise.resolve(false));
    planListen(engines.ears, lang, platform, ask).then(
      (plan) => {
        if (attempt.current !== mine || scopeRef.current !== startScope) return;
        if (plan.kind === "listen") void mic.start(lang, plan.apple);
        else if (plan.kind === "refuse") setNote(plan.why);
      },
      // A status read that failed (the plugin call threw) is said, as a refused start is, instead of failing silently.
      (error: unknown) => {
        if (attempt.current === mine && scopeRef.current === startScope) setNote(refusalOf(error));
      },
    );
  };
  const discard = () => {
    drop();
    setNote(null);
    setInterrupted(false);
    setReadyNote(null);
    mic?.discard();
  };
  const on = view.kind !== "off";
  const where = view.kind === "listening" || view.kind === "stopping" ? routeName(view.route, platform) : null;
  const refusalLine = note !== null ? (interrupted ? voiceWords.interrupted : voiceWords.refusals[note]) : "";
  const retryable = note !== null && (interrupted || isRetryableRefusal(note));
  const line =
    note !== null && !on ? (
      <VoiceLine
        testId="voice-mic-line"
        text={retryable ? refusalLine : `${refusalLine} ${voiceWords.keyboardFallback}`}
        actions={retryable ? [{ label: voiceWords.retry, onClick: press, testId: "voice-retry" }] : undefined}
      />
    ) : view.kind !== "off" ? (
      <VoiceLine
        testId="voice-mic-line"
        text={view.kind === "stopping" ? voiceWords.stopping : where ? voiceWords.listening(langName(readPrefs().lang), where) : voiceWords.starting}
        actions={[
          { label: voiceWords.stop, onClick: () => mic?.stop(), testId: "voice-mic-stop" },
          { label: voiceWords.cancel, onClick: discard, testId: "voice-mic-cancel" },
        ]}
      />
    ) : readyNote ? (
      <VoiceLine testId="voice-ready" text={readyNote} live="polite" />
    ) : null;
  return {
    available: mic !== null && !asking,
    view,
    note,
    press,
    stop: () => mic?.stop(),
    cancel: () => {
      drop();
      setReadyNote(null);
      mic?.cancel();
    },
    discard,
    line,
    card: consent.card,
    on,
  };
}

/** What voice mode needs of the conversation it is bound to. */
export interface VoiceChat {
  /** A turn runs on the Mac. */
  running: boolean;
  /** A message is on its way to the Mac and has not been answered yet. It is not a turn: the turn it starts may be shown
   *  after the send answers, so voice mode never takes a send's end for a turn that ended. */
  sending?: boolean;
  /** An ask waits (an approval or a question). */
  asking: boolean;
  /** The answers now, oldest first. */
  answers: readonly { id: string; text: string }[];
  /** Send what was said, through the chat's own road. */
  send: (text: string) => void;
  /** The most one message may hold in this chat. Voice mode stops listening there, so it never sends what the chat would refuse. */
  max?: number;
}

export interface Mode {
  available: boolean;
  state: ModeState;
  on: boolean;
  /** Resolves true once voice mode is on, false when it did not start (a refusal, "not now", an ask waiting). */
  start: () => Promise<boolean>;
  /** Ends voice mode, and cancels a start still waiting on the question before audio leaves, so none begins later. */
  stop: () => void;
  line: ReactNode;
  card: ReactNode;
}

/** Voice mode bound to one conversation: listen, send on a pause, read the answer aloud, listen again; Stop ends it. */
export function useVoiceMode(chat: VoiceChat): Mode {
  const host = useVoiceHost();
  const platform = host?.platform ?? "web";
  const [state, setState] = useState<ModeState>(OFF);
  const consent = useConsent();
  const live = useRef(chat);
  live.current = chat;
  const engines = host?.engines ?? null;
  const mode = useMemo(
    () =>
      engines
        ? createVoiceMode({
            ears: engines.ears,
            mouth: engines.mouth,
            lang: () => readPrefs().lang,
            apple: () => readPrefs().where === "apple",
            voice: () => readPrefs().voices[readPrefs().lang],
            send: (text) => live.current.send(text),
            limit: () => live.current.max,
            answers: () => [...live.current.answers],
            announceAsk: () => {
              const lang = readPrefs().lang;
              engines.mouth?.speak(consentWords(lang).askSpoken, lang, undefined, () => undefined);
            },
            onView: setState,
          })
        : null,
    [engines],
  );
  // A start is waiting from the press until the status read and the question have been answered. Stopping, leaving the screen
  // or an ask opening ends that wait: its number is old when it comes back, and then it starts nothing.
  const attempt = useRef(0);
  const dismiss = useRef(consent.dismiss);
  dismiss.current = consent.dismiss;
  const cancel = () => {
    attempt.current += 1;
    dismiss.current();
  };
  const stop = () => {
    cancel();
    mode?.stop();
  };
  useEffect(
    () => () => {
      attempt.current += 1;
      mode?.stop();
    },
    [mode],
  );
  // The chat's state reaches voice mode on every change: an ask that opens stops it listening and reading in this commit (a layout effect, before paint).
  const last = chat.answers.at(-1)?.id ?? "";
  useLayoutEffect(() => {
    mode?.chat(chat.running, chat.asking, chat.sending ?? false);
  }, [mode, chat.running, chat.asking, chat.sending, last, chat.answers.length]);
  useLayoutEffect(() => {
    if (chat.asking) {
      attempt.current += 1;
      dismiss.current();
    }
  }, [chat.asking]);

  // Voice was asked for while an ask waited: it says so, in the line and aloud, and listens to nothing, until the ask is decided.
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!chat.asking) setRefused(false);
  }, [chat.asking]);
  const start = async (): Promise<boolean> => {
    if (!mode || !engines) return false;
    if (chat.asking) {
      setRefused(true);
      const lang = readPrefs().lang;
      engines.mouth?.speak(consentWords(lang).askSpoken, lang, undefined, () => undefined);
      return false;
    }
    if (mode.state.phase !== "off") return false;
    const lang = readPrefs().lang;
    const mine = ++attempt.current;
    // As for the microphone, a start that is no longer the current one never opens the question.
    const ask = (words: ConsentWords) => (attempt.current === mine ? consent.ask(words) : Promise.resolve(false));
    let plan;
    try {
      plan = await planListen(engines.ears, lang, platform, ask);
    } catch (error) {
      // A status read that failed refuses the start with words, so Call turns off and says why, instead of staying on unheard.
      if (attempt.current === mine) setState({ ...OFF, note: refusalOf(error) });
      return false;
    }
    // The ask may have opened while the person was answering the question, and the person may have stopped, left or turned
    // Call off meanwhile: any of these makes this start an old one, and it stops here.
    if (attempt.current !== mine) return false;
    if (plan.kind === "listen" && !live.current.asking) {
      mode.start();
      return true;
    }
    if (plan.kind === "refuse") setState({ ...OFF, note: plan.why });
    return false;
  };
  const on = state.phase !== "off";
  const waiting = refused && chat.asking && !on;
  const text = waiting ? voiceWords.asked : lineOf(state, platform);
  const line = text ? <VoiceLine testId="voice-mode-line" text={text} heard={state.phase === "listening" ? state.heard : ""} stop={on ? { label: voiceWords.stop, onStop: stop } : null} /> : null;
  return { available: mode !== null && !chat.asking, state, on, start, stop, line, card: consent.card };
}

function lineOf(s: ModeState, platform: Platform): string {
  switch (s.phase) {
    case "starting":
      return voiceWords.starting;
    case "listening":
    case "finishing":
      return s.phase === "finishing" ? voiceWords.sending : voiceWords.listening(langName(readPrefs().lang), s.route ? routeName(s.route, platform) : "");
    case "waiting":
      return voiceWords.waiting;
    case "speaking":
      return voiceWords.speaking;
    case "paused":
      return voiceWords.asked;
    case "off":
      return s.note === null ? "" : s.note === "noAnswer" ? voiceWords.noAnswer : voiceWords.refusals[s.note];
  }
}
