// The chat's composer (item 338): the shell's pill, 48 points tall, with its send button at 48 (item 335d found the Mac
// message form's held at 44 by an inline `OWNER_TAP` style; this one is the stylesheet's alone). It is drawn only where the
// person may send now, and it sends nothing itself: `send` hands the words to the page, which sends them through the chat's
// `MacRemote` and keeps their receipt (ChatPage.tsx, chat/model.ts).
//
// On a phone Return is a new line, as in any messages app; Send is the button. With a hardware keyboard, Command or Control
// and Return sends too.
import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { SendIcon } from "../frame/icons";
import "./chat.css";

/** The most a message to a coding chat may hold, as the Mac's message form allows (mac/MachineWork.tsx `SendMessage`). */
export const MESSAGE_MAX = 32000;

export function Composer({ label, sendLabel, locked, send, max = MESSAGE_MAX, attach = null }: {
  /** The box's name for a screen reader, and its placeholder. */
  label: string;
  sendLabel: string;
  /** Something else is on its way to the Mac (a send, a passkey): the box keeps its words and waits. */
  locked: boolean;
  /** A page whose send can fail answers false, or a promise of false, and the box keeps the words so nothing the person
   *  wrote is lost; anything else clears it, as it always has. A send that is uncertain is never sent again by itself. */
  send: (text: string) => void | boolean | Promise<boolean>;
  /** The most the box takes, where the one it sends to takes fewer than a coding chat does. */
  max?: number;
  /** What goes before the box: the + of a chat that takes a file (item 343, Attach.tsx), or nothing. */
  attach?: ReactNode;
}) {
  const [text, setText] = useState("");
  const id = useId();
  const ready = text.trim() !== "" && !locked;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    const sent = text;
    const result = send(sent);
    if (result instanceof Promise) {
      // Cleared only if it went, and only if the person has not already changed the words meanwhile.
      void result.then((went) => {
        if (went !== false) setText((now) => (now === sent ? "" : now));
      }, () => undefined);
      return;
    }
    if (result !== false) setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
  };
  return (
    <form className="pc-composer" onSubmit={submit} data-testid="chat-composer">
      {attach}
      <label htmlFor={id} className="k-vh">
        {label}
      </label>
      <textarea
        id={id}
        className="pc-input"
        rows={1}
        value={text}
        placeholder={label}
        maxLength={max}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <button type="submit" className="pc-send" aria-label={sendLabel} disabled={!ready} data-testid="chat-send">
        <SendIcon />
      </button>
    </form>
  );
}
