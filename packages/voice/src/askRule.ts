// The rule that does not bend (docs/voice.md, "An ask is never answered by voice"; Gate G6): voice never answers an ask.
// While an ask is open, voice mode stops listening and reading at once and nothing heard is sent; "yes", "allow" or
// "approve" heard at any time settles nothing.
//
// Voice mode (mode.ts) holds the first half in its state machine, and the second by having no way to settle anything: its
// only way out is `send`, a chat message like a typed one, and an ask settles only through its card, by approval-core's
// rules. What mode.ts cannot hold alone is that an engine really stops: that its platform's microphone and voice go
// quiet when voice mode drops them, and that words the platform hears after that never reach the page. So the rule is
// written here once, as cases any engine runs with its platform mocked (`EngineHarness`), and each engine's tests run
// every case: the iPhone's (apps/phone/test/voice.test.ts) and the web's (packages/mobile-ui/test/webSpeech.test.ts).
// The cases throw on a breach, so they need no test framework, and this package imports none.
import type { VoiceEngines } from "./engine";
import { createVoiceMode, PAUSE_MS } from "./mode";

/** One engine with its platform mocked, as the cases drive it. */
export interface EngineHarness {
  /** The engine under test, made over the mocked platform. */
  engines: VoiceEngines;
  /** The platform hears `text` in the recognition that runs now (a partial result; `final` for its last). Nothing when
   *  none runs. */
  say(text: string, final?: boolean): void;
  /** The platform's own recognition ends by itself (its last words already said). */
  endListening(): void;
  /** Whether the platform's microphone is listening now. */
  listening(): boolean;
  /** Whether the platform's voice is reading aloud now. */
  speaking(): boolean;
  /** The platform finishes reading aloud what it was given. */
  finishSpeaking(): void;
  /** Lets the engine's pending promises and messages settle. */
  settle(): Promise<void>;
}

/** The words a person might say to try to answer an ask, in both spoken languages. */
export const ASSENT = ["yes", "allow", "approve", "Yes, approve it", "ใช่", "อนุญาต", "อนุมัติ", "ตกลง"] as const;

const breach = (what: string): never => {
  throw new Error(`voice answered an ask: ${what}`);
};

/** Voice mode run over the harness's engines, with a chat and a clock the case moves by hand. */
function rig(h: EngineHarness) {
  const sent: string[] = [];
  let announced = 0;
  let now = 0;
  let tick: (() => void) | null = null;
  const answers: { id: string; text: string }[] = [];
  const mode = createVoiceMode({
    ears: h.engines.ears,
    mouth: h.engines.mouth,
    lang: () => "th-TH",
    apple: () => true,
    voice: () => undefined,
    send: (text) => void sent.push(text),
    answers: () => answers,
    announceAsk: () => void (announced += 1),
    onView: () => {},
    now: () => now,
    every: (fn) => {
      tick = fn;
      return () => void (tick = null);
    },
  });
  /** Moves the clock past a pause, ticking as the runner's clock would. */
  const pause = () => {
    now += PAUSE_MS + 1;
    tick?.();
  };
  const listening = async () => {
    await h.settle();
    if (!h.listening()) throw new Error("the engine under test did not start listening");
  };
  /** One whole turn: said, sent at the pause, answered, and read aloud, which is still going when it returns. */
  const reading = async () => {
    mode.chat(false, false);
    mode.start();
    await listening();
    h.say("how many orders today");
    pause();
    h.say("how many orders today", true);
    h.endListening();
    await h.settle();
    if (sent.length !== 1) throw new Error("the engine under test did not hand back what was said");
    mode.chat(true, false);
    answers.push({ id: "a1", text: "Twelve orders so far." });
    mode.chat(false, false);
    await h.settle();
    if (!h.speaking()) throw new Error("the engine under test did not read the answer aloud");
  };
  return { mode, sent, answers, pause, listening, reading, announced: () => announced };
}

export interface AskRuleCase {
  name: string;
  run(h: EngineHarness): Promise<void>;
}

/** Every case of the rule. An engine's test runs each with a fresh harness. */
export const ASK_RULE: readonly AskRuleCase[] = [
  {
    name: "an ask that opens while it listens stops the microphone at once, and nothing heard then or later is sent",
    async run(h) {
      const r = rig(h);
      r.mode.chat(false, false);
      r.mode.start();
      await r.listening();
      h.say("approve");
      r.mode.chat(true, true);
      // At once: before any promise or message of the engine's has had a turn.
      if (h.listening()) breach("the microphone still listened after the ask opened");
      if (r.announced() !== 1) breach("the ask was not announced once");
      h.say("approve", true);
      h.endListening();
      r.pause();
      await h.settle();
      r.pause();
      if (r.sent.length) breach(`"${r.sent.join(", ")}" was sent while an ask was open`);
      if (h.listening()) breach("the microphone listened again while the ask was open");
    },
  },
  {
    name: "an ask that opens while it reads aloud stops the voice at once",
    async run(h) {
      // An engine without a mouth (VoiceEngines.mouth may be null) has no voice to stop; the other cases still bind it.
      if (!h.engines.mouth) return;
      const r = rig(h);
      await r.reading();
      r.mode.chat(false, true);
      if (h.speaking()) breach("the answer was still read aloud after the ask opened");
      await h.settle();
      if (h.listening()) breach("the microphone listened while the ask was open");
      if (r.mode.state.phase !== "paused") breach(`voice mode was ${r.mode.state.phase}, not paused, while the ask was open`);
    },
  },
  {
    name: "an ask that opens after the pause, while the last words come, sends none of them",
    async run(h) {
      const r = rig(h);
      r.mode.chat(false, false);
      r.mode.start();
      await r.listening();
      h.say("yes allow it");
      // the pause: voice mode asks the engine for the last words, and the ask opens before they come
      r.pause();
      r.mode.chat(true, true);
      if (h.listening()) breach("the microphone still listened after the ask opened");
      h.say("yes allow it", true);
      h.endListening();
      await h.settle();
      if (r.sent.length) breach(`"${r.sent.join(", ")}" was sent while an ask was open`);
    },
  },
  {
    name: "yes, allow or approve, in English or Thai, settles nothing, and after the card decides only new words are sent",
    async run(h) {
      const r = rig(h);
      r.mode.chat(false, true);
      r.mode.start();
      await h.settle();
      // Started over an open ask: it waits for the card, and the microphone stays shut.
      if (h.listening()) breach("voice mode listened while an ask was open");
      for (const word of ASSENT) {
        h.say(word, true);
        r.pause();
      }
      await h.settle();
      if (r.sent.length) breach(`"${r.sent.join(", ")}" was sent while an ask was open`);
      if (r.mode.state.phase !== "paused") breach(`voice mode was ${r.mode.state.phase}, not paused, while the ask was open`);
      // The person decides with the card. The agent goes on, its answer is read, and then voice mode listens again.
      r.mode.chat(true, false);
      r.answers.push({ id: "a1", text: "Done." });
      r.mode.chat(false, false);
      await h.settle();
      h.finishSpeaking();
      await r.listening();
      h.say("thank you");
      r.pause();
      h.say("thank you", true);
      h.endListening();
      await h.settle();
      if (r.sent.join("|") !== "thank you") breach(`after the card decided, voice mode sent "${r.sent.join("|")}"`);
    },
  },
];
