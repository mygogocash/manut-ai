// The message on the card of an ask of Manut or a team member (item 380b): the exact words a yes would send, in the reading face under a
// line that says how they go, never in the command block. A long one is cut at six lines with a fade (flows/approvals.md, "Read long
// text"), and while any of it is out of sight the card's main button only opens it: `useWholeMessage` says when that is.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../../i18n";
import { langOf } from "./teamAsk";

/** The lines of a message a card shows before it cuts it. */
export const MESSAGE_LINES = 6;
/** How long after a message opens no yes is taken, in ms. It is longer than a double click, whose second press would otherwise land on
 *  "Send it" the moment that replaces "Read it all" under the pointer. */
export const OPENED_HOLD_MS = 700;

export interface WholeMessage {
  /** Where the words' box is put, so it can be measured. */
  readonly box: (el: HTMLDivElement | null) => void;
  /** The box is held to six lines, whether or not the words fill them. */
  readonly clip: boolean;
  /** Some of the words were out of sight when the card was last drawn: the button says Read it all. */
  readonly hidden: boolean;
  /** The words opened only now, so no yes is taken yet. */
  readonly justOpened: boolean;
  /** Whether any of the words are out of sight at this moment. Asked at every press: the drawing can be a frame behind a column that has
   *  just become narrower, and a yes must never be for words that were not on the screen. */
  readonly hiddenNow: () => boolean;
  /** Shows all of the words, in place, and puts the focus on them. */
  readonly open: () => void;
}

/** Whether all of a message is on the screen, and the way to show it. `cuts` is false where the card has no button to open it with: its
 *  message is then drawn whole. */
export function useWholeMessage(text: string | null, cuts: boolean): WholeMessage {
  const [el, box] = useState<HTMLDivElement | null>(null);
  // the words the person opened: other words (a revision that arrives) are cut again, since nobody has read them
  const [opened, setOpened] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [justOpened, setJustOpened] = useState(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clip = cuts && text !== null && opened !== text;
  // the two heights are rounded from fractions of a pixel, so one pixel over is no hidden line
  const over = useCallback(() => clip && el !== null && el.scrollHeight > el.clientHeight + 1, [clip, el]);

  useLayoutEffect(() => {
    const look = () => setHidden(over());
    look();
    if (!el || typeof ResizeObserver === "undefined") return;
    // the box changes with the column's width; the words in it can grow when it does not, as when their font arrives
    const seen = new ResizeObserver(look);
    seen.observe(el);
    if (el.firstElementChild) seen.observe(el.firstElementChild);
    return () => seen.disconnect();
  }, [over, el, text]);

  useEffect(
    () => () => {
      if (hold.current) clearTimeout(hold.current);
    },
    [],
  );

  const open = () => {
    setOpened(text);
    setJustOpened(true);
    if (hold.current) clearTimeout(hold.current);
    hold.current = setTimeout(() => setJustOpened(false), OPENED_HOLD_MS);
    // The words are what there is to do next, so the focus goes to them: Enter there does nothing, and Tab goes on to the act. The
    // place on the screen is kept, since the first six lines were just read.
    el?.focus({ preventScroll: true });
  };
  return { box, clip, hidden, justOpened, hiddenNow: () => hidden || over(), open };
}

/** The words themselves, with `how` they go over them. Without `whole` they are drawn whole. */
export function MessageBox({ text, how, whole }: { text: string; how?: string; whole?: WholeMessage }) {
  return (
    <div className={whole?.hidden ? "card-msg cut" : "card-msg"} data-testid="card-message">
      {how && (
        <div className="card-msg-how" data-testid="card-message-how">
          {how}
        </div>
      )}
      <div
        ref={whole?.box}
        className={whole?.clip ? "card-msg-words clip" : "card-msg-words"}
        style={{ "--msg-lines": MESSAGE_LINES } as CSSProperties}
        tabIndex={-1}
        role="group"
        aria-label={t("card.change.label")}
        lang={langOf(text)}
        data-testid="card-message-words"
      >
        <div>{text}</div>
      </div>
    </div>
  );
}
