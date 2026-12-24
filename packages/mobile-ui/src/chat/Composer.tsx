// The chat's composer (item 338): the shell's pill, 48 points tall, with its send button at 48 (item 335d found the Mac
// message form's held at 44 by an inline `OWNER_TAP` style; item 335e raised that form's own button to 48, and this one is
// the stylesheet's alone). It is drawn only where the
// person may send now, and it sends nothing itself: `send` hands the words to the page, which sends them through the chat's
// `MacRemote` and keeps their receipt (ChatPage.tsx, chat/model.ts).
//
// On a phone Return is a new line, as in any messages app; Send is the button. With a hardware keyboard, Command or Control
// and Return sends too.
//
// With `mic` given and a voice engine in the host (item 346b), a microphone sits before Send: the words heard appear in the
// box after what was typed, and nothing is sent by itself. Typing, Send or Escape ends the listening (Escape and the
// button keep the words), and while an ask waits in the chat (`mic.asking`) the microphone is not shown.
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { SendIcon, StopIcon } from "../frame/icons";
import { useMic, useVoiceHost } from "../voiceui/useVoice";
import { MicButton } from "../voiceui/VoiceUi";
import "./chat.css";

/** The most a message to a coding chat may hold, as the Mac's message form allows (mac/MachineWork.tsx `SendMessage`). */
export const MESSAGE_MAX = 32000;

export function Composer({ label, sendLabel, locked, send, mic, max = MESSAGE_MAX, attach = null, hasFile = false, inputRef, enterToSend = false, working = false, onStop, stopLabel }: {
  /** The box's name for a screen reader, and its placeholder. */
  label: string;
  sendLabel: string;
  /** Something else is on its way to the Mac (a send, a passkey): the box keeps its words and waits. */
  locked: boolean;
  /** A page whose send can fail answers false, or a promise of false, and the box keeps the words so nothing the person
   *  wrote is lost; anything else clears it, as it always has. A send that is uncertain is never sent again by itself. */
  send: (text: string) => void | boolean | Promise<boolean>;
  /** Dictation (item 346b): given where the person may send; `asking` is true while a request waits in this chat. */
  mic?: {
    asking: boolean;
    /** Voice mode runs on this chat: it holds the one microphone, so this one is not shown. */
    off?: boolean;
    /** The chat cannot yet say whether an ask waits (its approvals are not read in full): the microphone is withheld, and a
     *  listening already going is dropped, instead of dictating over an ask that may be there. The box itself stays as it is. */
    unsure?: boolean;
    /** Optional workspace/chat scope key so switching chats or workspaces immediately cancels dictation and drops late callbacks. */
    scopeKey?: string;
  };
  /** The most the box takes, where the one it sends to takes fewer than a coding chat does. */
  max?: number;
  /** What goes before the box: the + of a chat that takes a file (item 343, Attach.tsx), or nothing. */
  attach?: ReactNode;
  /** A file is attached and the page sends it with this message (item 343c): Send is ready with no words, since the file
   *  says something. A page whose wire does not take a file with no words never sets it. */
  hasFile?: boolean;
  /** Optional ref to the composer textarea so nearby controls (such as attaching a file) can return keyboard focus to an
   *  enabled input when `+` becomes disabled. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Desktop fine-pointer web mode: Enter sends, Shift+Enter inserts a newline. Always IME-safe. */
  enterToSend?: boolean;
  /** Optional inline Stop button rendered in the right action slot when a turn is running and `onStop` is provided. */
  working?: boolean;
  onStop?: () => void;
  stopLabel?: string;
}) {
  const [text, setText] = useState("");
  // Counts edits, so a send that went clears the box only when nothing was typed since it began, even when the person
  // typed and then restored the very words that were sent (CodeRabbit on #571).
  const edits = useRef(0);
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const placeCaret = useRef<number | null>(null);
  const ready = (text.trim() !== "" || hasFile) && !locked;
  const hosted = useVoiceHost() !== null;
  const voice = useMic({
    enabled: mic !== undefined && !mic.unsure,
    text,
    selection: () =>
      box.current
        ? {
            start: box.current.selectionStart ?? text.length,
            end: box.current.selectionEnd ?? text.length,
          }
        : null,
    // Words heard are edits too: a send that went must not clear them.
    setText: (heard, caret) => {
      edits.current += 1;
      if (caret !== undefined) placeCaret.current = caret;
      setText(heard);
    },
    asking: mic?.asking ?? false,
    max,
    scopeKey: mic?.scopeKey,
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // JS auto-resize fallback for browsers without CSS `field-sizing: content` (older Safari/Firefox).
    const supportsFieldSizing = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");
    if (!supportsFieldSizing) {
      el.style.height = "auto";
      if (el.scrollHeight > 0) {
        el.style.height = `${Math.min(144, Math.max(48, el.scrollHeight))}px`;
      }
    }
    if (placeCaret.current === null) return;
    const pos = Math.max(0, Math.min(text.length, placeCaret.current));
    placeCaret.current = null;
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      // ignore if textarea cannot set selection in headless environments
    }
  }, [text]);
  // Call is asked for on this chat: dictation lets go of the one microphone first, keeping the words already in the box, so Call is not
  // refused as busy by the engine the box still held.
  const callOn = mic?.off ?? false;
  const dictation = useRef(voice);
  dictation.current = voice;
  useEffect(() => {
    if (callOn) dictation.current.cancel();
  }, [callOn]);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    // Sending ends the listening at once; what was heard is already in the box and goes with the message.
    // A send whose page locks the box disables Send, so focus leaves it first and does not fall to the page (CodeRabbit rule: focus moves before the state change).
    if (document.activeElement instanceof HTMLButtonElement && document.activeElement.form === box.current?.form) box.current?.focus();
    voice.cancel();
    const sent = text;
    const revision = edits.current;
    const result = send(sent);
    if (result instanceof Promise) {
      // Cleared only if it went, and only if the person has not already changed the words meanwhile.
      void result.then((went) => {
        if (went !== false && edits.current === revision) setText("");
      }, () => undefined);
      return;
    }
    if (result !== false) {
      edits.current += 1;
      setText("");
    }
  };
  const isImeComposing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposing(e)) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (enterToSend && !e.shiftKey))) {
      e.preventDefault();
      submit();
    }
  };
  // Escape is read on the form, so it stops dictation wherever focus is inside it: the box, or the microphone that was started
  // with Enter or Space and keeps focus.
  const onFormKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (isImeComposing(e)) return;
    if (e.key === "Escape" && voice.on) voice.stop();
  };
  const showStop = working && Boolean(onStop) && !ready;
  const form = (
    <form className="pc-composer" onSubmit={submit} onKeyDown={onFormKey} data-testid="chat-composer">
      {attach}
      <label htmlFor={id} className="k-vh">
        {label}
      </label>
      <textarea
        id={id}
        ref={(node) => {
          // The box is read here for focus, and the page that asked for inputRef reads it too.
          box.current = node;
          if (inputRef) inputRef.current = node;
        }}
        className="pc-input"
        rows={1}
        value={text}
        placeholder={label}
        maxLength={max}
        onChange={(e) => {
          edits.current += 1;
          // A key typed ends the listening; the words heard so far stay.
          voice.cancel();
          setText(e.target.value);
        }}
        onKeyDown={onKey}
      />
      {voice.available && !mic?.off && <MicButton on={voice.on} onPress={voice.press} testId="chat-mic" />}
      {showStop ? (
        <button type="button" className="pc-send" aria-label={stopLabel ?? sendLabel} onClick={onStop} data-testid="phone-stop">
          <StopIcon />
        </button>
      ) : (
        <button type="submit" className="pc-send" aria-label={sendLabel} disabled={!ready} data-testid="chat-send">
          <SendIcon />
        </button>
      )}
    </form>
  );
  // Without voice the form stands alone, as it did before item 346b.
  if (mic === undefined || !hosted) return form;
  return (
    <div className="vu-box">
      {voice.card}
      {voice.line}
      {form}
    </div>
  );
}
