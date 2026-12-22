// Voice for every app (item 81 on the Mac, lifted here by item 346a for the iPhone and the web app at /app/): the rules
// (rules.ts), the engine interfaces each platform fills and the page's own speechSynthesis (engine.ts), the microphone
// (mic.ts), voice mode (mode.ts), the rule that voice never answers an ask as cases every engine runs (askRule.ts), and
// the consent asked once (consent.ts) with its words in Thai and English (words.ts). It imports nothing from an app
// (test/boundary.test.ts).
export {
  chunks,
  decide,
  DEFAULT_PREFS,
  insertHeard,
  isRetryableRefusal,
  onPrefs,
  PREF_KEYS,
  readPrefs,
  readStoredPrefs,
  REFUSALS,
  restorePrefs,
  refusalOf,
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
} from "./rules";
export { speechSynthesisMouth, type Ears, type HearCallbacks, type Hearing, type MacVoice, type Mouth, type SystemVoice, type VoiceEngines } from "./engine";
export { createMic, type MicDeps, type MicView } from "./mic";
export { createVoiceMode, OFF, PAUSE_MS, step, TICK_MS, WAIT_START_MS, type ModeDeps, type ModeEffect, type ModeEvent, type ModeState } from "./mode";
export { ASK_RULE, ASSENT, type AskRuleCase, type EngineHarness } from "./askRule";
export { voiceWords, type ConsentWords, type Platform, type VoiceWords } from "./words";
export { planListen, type ListenPlan } from "./consent";
