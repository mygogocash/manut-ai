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
import type { ReactNode } from "react";
import { NewChatIcon } from "../../frame/icons";
import { fill, type FrameWords } from "../../strings/frame";
import type { CardGo, ComposerState, HomeCard, NeedsCard } from "./model";
import "./home.css";

export interface HomeScreenProps {
  words: FrameWords;
  /** "Good morning" and so on, already chosen for the person's clock. */
  greeting: string;
  /** The person's name where the host knows it (`greetName`); never made up. */
  name: string | null;
  needs: NeedsCard | null;
  /** Where a card goes when pressed: a chat, or More. Only ever moves the person. */
  open: (to: NonNullable<CardGo>) => void;
  deck: readonly HomeCard[];
  /** The deck is still being read (no Mac has said what it has), shown as loading lines where the cards would be. */
  loading?: ReactNode;
  /** Said when nothing waits and every source is connected: "Nothing needs you". */
  clear: boolean;
  /** Under the deck: the notifications switch. */
  foot?: ReactNode;
  /** The needs card's own open, where it is not a chat (the web's Needs you view). */
  openNeeds?: () => void;
}

function Card({ card, open }: { card: HomeCard; open: HomeScreenProps["open"] }) {
  const body = (
    <>
      <span className="pf-card-title">{card.title}</span>
      {(card.tag || card.line) && (
        <span className="pf-card-sub">
          {card.tag && <Tag tone={card.tag.tone}>{card.tag.text}</Tag>}
          {card.line && <span className="pf-card-when">{card.line}</span>}
        </span>
      )}
    </>
  );
  const go = card.go;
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
  return (
    <div className="pf-scroll">
      <div className="pf-page hs-page" data-testid="home">
        {needs && (
          <button
            type="button"
            className="pf-card hs-needs"
            data-testid="phone-home-needs"
            data-count={needs.count}
            onClick={() => (props.openNeeds ? props.openNeeds() : props.open({ kind: "chat", place: { host: needs.oldest.host, chat: needs.oldest.row.chat } }))}
          >
            <span className="hs-needs-head">
              <Tag tone="wait">{fill(words["phone.needsYouCount"], { count: needs.count })}</Tag>
            </span>
            <span className="pf-card-title">{needs.oldest.row.title}</span>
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
            <h3 id="hs-deck-title" className="pf-day hs-deck-title">
              {words["phone.deck"]}
            </h3>
            {/* Scrolls sideways by touch and, being focusable, by the arrow keys. Each card snaps into place. */}
            <ul className="hs-deck" tabIndex={0} aria-labelledby="hs-deck-title" data-testid="home-deck">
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
        {props.foot}
      </div>
    </div>
  );
}

/** The composer pill, above the tab bar (the shell's `pill` slot): "Ask anything", which starts a new chat where the person
 *  may start one now. Where they may not (the phone's watch-and-answer cap until item 342), there is no pill and one plain line
 *  says why. The `+`, the mic and Voice are not drawn: attachments are item 343, voice item 346. */
export function HomeComposer({ words, state, onStart }: { words: FrameWords; state: ComposerState; onStart: () => void }) {
  if (state === "reason") {
    return (
      <p className="hs-reason" data-testid="home-composer-reason">
        {words["phone.cannotStart"]}
      </p>
    );
  }
  return (
    <button type="button" className="pf-pill hs-ask" data-testid="home-composer" onClick={onStart}>
      <NewChatIcon />
      <span>{words["phone.askAnything"]}</span>
    </button>
  );
}
