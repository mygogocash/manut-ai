// The parts voice draws on a phone screen (item 346b): the microphone button, the line that says what voice is doing, and the
// one question asked before audio leaves the device. They hold no state of their own; `useVoice.tsx` does.
import type { ConsentWords } from "@manut/voice";
import { MicIcon } from "../frame/icons";
import { voiceWords } from "./words";
import "./voice.css";

/** The microphone beside a box. Pressed, it listens; pressed again, it stops and the words stay. */
export function MicButton({ on, onPress, testId }: { on: boolean; onPress: () => void; testId: string }) {
  return (
    <button type="button" className="vu-mic" aria-pressed={on} aria-label={on ? voiceWords.micStop : voiceWords.mic} onClick={onPress} data-testid={testId}>
      <MicIcon />
    </button>
  );
}

export interface VoiceLineAction {
  label: string;
  onClick: () => void;
  testId: string;
}

/** What voice is doing, in one line a screen reader says too, with the words heard so far and actions (Stop, Cancel, Retry). */
export function VoiceLine({
  text,
  heard,
  stop,
  actions,
  live,
  testId,
}: {
  text: string;
  heard?: string;
  stop?: { label: string; onStop: () => void } | null;
  actions?: readonly VoiceLineAction[] | undefined;
  live?: "polite" | "assertive" | undefined;
  testId: string;
}) {
  return (
    <div className="vu-line" role="status" aria-live={live} data-testid={testId}>
      <p className="vu-text">
        {text}
        {heard ? <span className="vu-heard">{` ${heard}`}</span> : null}
      </p>
      {stop && (
        <button type="button" className="vu-stop" onClick={stop.onStop} data-testid="voice-stop">
          {stop.label}
        </button>
      )}
      {actions?.map((a) => (
        <button key={a.testId} type="button" className="vu-stop" onClick={a.onClick} data-testid={a.testId}>
          {a.label}
        </button>
      ))}
    </div>
  );
}

/** The question before audio leaves the device, with what is sent, to whom, and that nothing is kept (in `@manut/voice`'s
 *  words). "Not now" listens to nothing and keeps nothing. */
export function ConsentCard({ words, answer }: { words: ConsentWords; answer: (yes: boolean) => void }) {
  return (
    <section className="vu-consent" aria-label={words.title} data-testid="voice-consent">
      <h3 className="vu-consent-title">{words.title}</h3>
      <p className="vu-consent-body">{words.body}</p>
      <div className="vu-consent-row">
        <button type="button" className="vu-consent-yes" onClick={() => answer(true)} data-testid="voice-consent-yes">
          {words.yes}
        </button>
        <button type="button" className="vu-consent-no" onClick={() => answer(false)} data-testid="voice-consent-no">
          {words.no}
        </button>
      </div>
    </section>
  );
}
