// Home, the shell's first tab (item 337; reference screen e9e0c606; Gate G2 in docs/decisions/2026-12-05-mobile-redesign.md):
//
// 1. the greeting by the person's own clock, with their name only where the host knows it, and a second line asking what to
//    work on;
// 2. `Needs you`, card 1: whenever an ask waits, one stationary card above everything else with the count and the oldest
//    one's line. It is a plain button that opens the chat (and its sheet). It has no swipe, no dismiss, no reorder and no
//    approve or decline of its own: an ask is answered in its sheet, by the sheet's own buttons;
// 3. the deck beneath: cards a horizontal swipe moves through (native scroll with snapping, so it also scrolls by keyboard
//    and reads to a screen reader as a list). A card says something or opens a page; none answers an ask.
//
// The screen draws what it is handed and decides nothing about an ask. The composer pill is a separate piece
// (`HomeComposer`) because the shell docks it above the tab bar, outside the page's scroll.
import { Tag } from "@manut/ui-kit";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MESSAGE_MAX } from "../../chat/Composer";
import { CloseIcon, NewChatIcon } from "../../frame/icons";
import { fill, type FrameWords } from "../../strings/frame";
import { useMic } from "../../voiceui/useVoice";
import { MicButton } from "../../voiceui/VoiceUi";

/** The words Home reads, a part of the frame's: the web names the same keys from its own table. */
export type HomeWords = Pick<FrameWords, "phone.greetNamed" | "phone.homeAsk" | "phone.deck" | "phone.allClear" | "phone.needsYouCount">;
export type ComposerWords = Pick<FrameWords, "phone.askAnything" | "phone.cannotStart">;
import type { CardGo, ComposerState, HomeCard } from "./model";
import "./home.css";

export interface HomeScreenProps {
  words: HomeWords;
  /** "Good morning" and so on, already chosen for the person's clock. */
  greeting: string;
  /** The person's name where the host knows it (`greetName`); never made up. */
  name: string | null;
  /** How many ask, and the oldest one's line; null when nothing waits. */
  needs: { count: number; title: string } | null;
  /** Where a card goes when pressed: a chat, or More. Only ever moves the person. */
  open: (to: NonNullable<CardGo>) => void;
  deck: readonly HomeCard[];
  /** The deck is still being read (no Mac has said what it has), shown as loading lines where the cards would be. */
  loading?: ReactNode;
  /** Said when nothing waits and every source is connected: "Nothing needs you". */
  clear: boolean;
  /** Under the deck: Manut's updates for a signed-in workspace (item 341e, `FeedCard`), where there are any to read. */
  feed?: ReactNode;
  /** Under the deck: the notifications switch. */
  foot?: ReactNode;
  /** The Needs you card's open: the oldest ask's chat on the phone, the Needs you view on the web. Only moves the person. */
  openNeeds: () => void;
}

function Card({ card, open }: { card: HomeCard; open: HomeScreenProps["open"] }) {
  const body = (
    <>
      <span className="pf-card-title">{card.title}</span>
      {card.text && <span className="hs-card-text">{card.text}</span>}
      {(card.tag || card.line) && (
        <span className="pf-card-sub">
          {card.tag && <Tag tone={card.tag.tone}>{card.tag.text}</Tag>}
          {card.line && <span className="pf-card-when">{card.line}</span>}
        </span>
      )}
    </>
  );
  const go = card.go;
  const dismiss = card.dismiss;
  if (dismiss) {
    // A card that can be dismissed is two buttons side by side, never one inside the other: the card's own, which opens where
    // it goes, and the small one that hides it on this device.
    return (
      <div className="hs-card hs-dismissable" data-card={card.id}>
        {go ? (
          <button type="button" className="pf-card hs-card-open" onClick={() => open(go)}>
            {body}
          </button>
        ) : (
          <div className="hs-note hs-card-open">{body}</div>
        )}
        <button type="button" className="hs-dismiss" aria-label={dismiss.label} title={dismiss.label} onClick={dismiss.run} data-testid={`home-card-dismiss-${card.id}`}>
          <CloseIcon />
        </button>
      </div>
    );
  }
  return go ? (
    <button type="button" className="pf-card hs-card" data-card={card.id} onClick={() => open(go)}>
      {body}
    </button>
  ) : (
    // A note says something and goes nowhere, so it is not a button that does nothing.
    <div className="hs-card hs-note" data-card={card.id}>
      {body}
    </div>
  );
}

export function HomeScreen(props: HomeScreenProps) {
  const { words, greeting, name, needs, deck } = props;
  const hello = name ? fill(words["phone.greetNamed"], { greeting, name }) : greeting;
  // The deck is a tab stop only from two cards. When an update leaves one while the list holds focus, a browser would drop focus
  // to the page; it goes to the deck's heading, the list's own name, instead (CodeRabbit on #889).
  const deckList = useRef<HTMLUListElement>(null);
  const deckTitle = useRef<HTMLHeadingElement>(null);
  const stop = deck.length > 1;
  useLayoutEffect(() => {
    if (!stop && deckList.current && document.activeElement === deckList.current) deckTitle.current?.focus({ preventScroll: true });
  }, [stop]);
  return (
    <div className="pf-scroll">
      <div className="pf-page hs-page" data-testid="home">
        {needs && (
          <button
            type="button"
            className="pf-card hs-needs"
            data-testid="phone-home-needs"
            data-count={needs.count}
            onClick={props.openNeeds}
          >
            <span className="hs-needs-head">
              <Tag tone="wait">{fill(words["phone.needsYouCount"], { count: needs.count })}</Tag>
            </span>
            <span className="pf-card-title">{needs.title}</span>
          </button>
        )}
        <div className="hs-hello">
          <h2 className="hs-greet" data-testid="home-greeting">
            {hello}
          </h2>
          <p className="hs-ask-line">{words["phone.homeAsk"]}</p>
        </div>
        {!needs && props.clear && (
          <p className="hs-clear" role="status" data-testid="home-clear">
            {words["phone.allClear"]}
          </p>
        )}
        {deck.length > 0 ? (
          <section aria-labelledby="hs-deck-title" className="hs-deck-box">
            <h3 id="hs-deck-title" ref={deckTitle} tabIndex={-1} className="pf-day hs-deck-title">
              {words["phone.deck"]}
            </h3>
            {/* Scrolls sideways by touch and, being focusable, by the arrow keys. Each card snaps into place. A lone card fills the
                column and never overflows (`.hs-slide:only-child`), so there is nothing to scroll and no stop of its own: the
                card's own controls are the stops. From two cards the list is a named stop (its heading names it) for the arrows. */}
            <ul ref={deckList} className="hs-deck" tabIndex={deck.length > 1 ? 0 : undefined} aria-labelledby="hs-deck-title" data-testid="home-deck">
              {deck.map((card) => (
                <li key={card.id} className="hs-slide">
                  <Card card={card} open={props.open} />
                </li>
              ))}
            </ul>
          </section>
        ) : (
          props.loading
        )}
        {props.feed}
        {props.foot}
      </div>
    </div>
  );
}

/** The composer pill, above the tab bar (the shell's `pill` slot): "Ask anything", which starts a new chat where the person
 *  may start one now. Where they may not (the phone's watch-and-answer cap until item 342), there is no pill and one plain line
 *  says why. The `+` is not drawn: attachments are item 343.
 *
 *  With `mic` (item 346b: the host has a voice engine and the person may start a chat), a microphone sits beside the pill. The
 *  pill is a button, not a field, so the words heard appear in it as they are heard and go into New chat's first message when
 *  the pill is pressed: nothing is sent by itself, and the microphone stops when the pill is pressed. */
export function HomeComposer({ words, state, onStart, mic = false }: { words: ComposerWords; state: ComposerState; onStart: (message?: string) => void; mic?: boolean }) {
  const [said, setSaid] = useState("");
  const voice = useMic({ enabled: mic && state === "start", text: said, setText: setSaid, asking: false, max: MESSAGE_MAX });
  // The pill is replaced by the reason line when starting stops being possible (the connection dropped). If the pill held focus
  // when it went, the line takes it, so a keyboard person is not sent back to the top of the page (CodeRabbit on #889). The ref
  // callback sees the pill leave while it is still the active element, which is the one moment that can be known.
  const pillNode = useRef<HTMLButtonElement | null>(null);
  const lostFocus = useRef(false);
  const holdPill = useCallback((el: HTMLButtonElement | null) => {
    if (el === null && pillNode.current && document.activeElement === pillNode.current) lostFocus.current = true;
    pillNode.current = el;
  }, []);
  const reasonLine = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (state !== "reason" || !lostFocus.current) return;
    lostFocus.current = false;
    reasonLine.current?.focus({ preventScroll: true });
  }, [state]);
  if (state === "reason") {
    return (
      <p ref={reasonLine} tabIndex={-1} className="hs-reason" data-testid="home-composer-reason">
        {words["phone.cannotStart"]}
      </p>
    );
  }
  const pill = (
    <button
      ref={holdPill}
      type="button"
      className="pf-pill hs-ask"
      data-testid="home-composer"
      onClick={() => {
        voice.cancel();
        onStart(said.trim() === "" ? undefined : said);
      }}
    >
      <NewChatIcon />
      <span>{said.trim() === "" ? words["phone.askAnything"] : said}</span>
    </button>
  );
  if (!mic) return pill;
  return (
    <div className="vu-home">
      {voice.card}
      {voice.line}
      <div className="vu-home-row">
        {pill}
        {voice.available && <MicButton on={voice.on} onPress={voice.press} testId="home-mic" />}
      </div>
    </div>
  );
}
