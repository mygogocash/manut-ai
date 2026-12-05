import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from "react";
import { consoleStrings } from "./strings";

const W = consoleStrings.pause;

/// The ask that comes before a shop's team is paused. It names the shop, needs a reason typed in words, and its focus starts on
/// Cancel, so a stray Enter on opening it pauses nothing. Escape is Cancel. The Pause button is switched off until a reason is
/// typed, and says why to a screen reader, as the delete link's button does. It is the only thing the console can do to a shop's
/// team: it cannot approve, send or spend.
///
/// The reason is asked for and shown back, but it is not sent: the API's pause route takes no reason, and nothing it writes
/// (the audit log is ids and codes only) could hold one, so the ask says so rather than promise the owner will read it.
export function PauseAsk({ ref, shop, busy, checking, error, offline, onPause, onCancel }: {
  /// The ask's own box, so the page that puts the ask away can tell whether the keyboard was in it.
  ref?: Ref<HTMLDivElement>;
  shop: string;
  /// The pause is on its way: nothing can be pressed, and Escape and Cancel wait, since a write cannot be taken back.
  busy: boolean;
  /// A pause failed, and the team is being read again to see whether it was made anyway: Pause waits for that, so it is not asked
  /// for a second time on a page that may be out of date. The reason typed stays, and Cancel still closes the ask.
  checking: boolean;
  /// Why the last try did not pause the team, in words, when it did not.
  error: string | null;
  offline: boolean;
  onPause: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const inputId = useId();
  const helpId = useId();
  const whyId = useId();
  const typed = reason.trim();
  const blocked = typed === "" ? W.reasonFirst : offline ? consoleStrings.offline.actionsOff : null;

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (blocked !== null || busy || checking) return;
    onPause(typed);
  }

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || busy) return;
    event.preventDefault();
    onCancel();
  }

  return (
    <div ref={ref} className="dialog con-ask" role="dialog" aria-labelledby={titleId} aria-describedby={helpId} onKeyDown={closeOnEscape}>
      <h3 id={titleId}>{W.title(shop)}</h3>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor={inputId}>{W.reasonLabel}</label>
          <input
            id={inputId}
            className="input"
            autoComplete="off"
            maxLength={500}
            required
            disabled={busy || checking}
            value={reason}
            aria-describedby={helpId}
            onChange={(event) => setReason(event.target.value)}
          />
          <div id={helpId} className="help">
            {W.reasonHelp}
          </div>
        </div>
        {error ? (
          <div className="banner err" role="alert">
            <span className="grow">{error}</span>
          </div>
        ) : null}
        <div className="chips">
          <button
            type="submit"
            className="btn danger solid"
            disabled={blocked !== null || busy || checking}
            aria-busy={busy || checking ? true : undefined}
            aria-describedby={blocked !== null ? whyId : undefined}
          >
            {busy ? W.busy : checking ? W.checking : W.yes}
          </button>
          <button ref={cancel} type="button" className="btn" disabled={busy} onClick={onCancel}>
            {W.no}
          </button>
        </div>
        <span id={whyId} className="vh">
          {blocked}
        </span>
      </form>
    </div>
  );
}
