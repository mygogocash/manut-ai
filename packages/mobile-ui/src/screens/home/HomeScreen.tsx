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
import { useCallback, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { MESSAGE_MAX } from "../../chat/Composer";
import { CloseIcon, NewChatIcon, SendIcon } from "../../frame/icons";
import { MemberFace } from "../../frame/Face";
import { fill, type FrameWords } from "../../strings/frame";
import { teamHomeWordsFor, type TeamHomeWords } from "../../strings/teamHome";
import { useMic } from "../../voiceui/useVoice";
import { MicButton } from "../../voiceui/VoiceUi";

/** The words Home reads, a part of the frame's: the web names the same keys from its own table. */
export type HomeWords = Pick<FrameWords, "phone.greetNamed" | "phone.homeAsk" | "phone.deck" | "phone.allClear" | "phone.needsYouCount">;
export type ComposerWords = Pick<FrameWords, "phone.askAnything" | "phone.cannotStart">;
import type { CardGo, ComposerState, HomeCard } from "./model";
import { THAI_SURFACE_LABELS, type MobileHomeContext } from "./chatHomeModel";
import { HomeNeedsList, HomeNewsSentence, TeamChatList } from "./TeamChatList";
import type { PhoneNeedsItem, PhoneNewsPart, PhoneTeamRow } from "./teamHomeModel";
import "./home.css";

export interface HomeScreenProps {
  words: HomeWords;
  /** "Good morning" and so on, already chosen for the person's clock. */
  greeting: string;
  /** The person's name where the host knows it (`greetName`); never made up. */
  name: string | null;
  /** How many ask, and the oldest one's line; null when nothing waits. */
  needs: { count: number; title: string; face?: string | null; who?: string | null } | null;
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
  /** Optional Thai-first workspace chat context (UX H01, #1150): current shop, แชต / งาน / ผลงาน + Code destinations,
   *  returning thread/signed reply/next action/review route or empty starter, provider fallback, and retained context age. */
  workspaceContext?: MobileHomeContext | null;
  /** Team-first Home news sentence parts (item 387a Part 1). Replaces the generic prompt line when provided. */
  teamNews?: readonly PhoneNewsPart[] | null;
  /** Team as a chat list rows (item 387a Part 1): face, name, time, what each member is doing. */
  teamRows?: readonly PhoneTeamRow[] | null;
  /** Oldest-first waiting asks for the Needs a yes surface (item 387a Part 1). Item 0 sits in Card 1; items 1..2 render below. */
  needsItems?: readonly PhoneNeedsItem[] | null;
  /** Total waiting asks for the "See all N" link when more than 3 wait. */
  needsTotal?: number;
  /** Exact count shown on "See all N" (0 hides the button when the target page would not include all asks). */
  needsSeeAllCount?: number;
  /** Opens the full Needs you page from "See all N". */
  onSeeAllNeeds?: () => void;
  /** Five-language strings for the team-first Home sections (defaults to English). */
  teamWords?: TeamHomeWords;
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
  const needsCardRef = useRef<HTMLButtonElement>(null);
  const greetingRef = useRef<HTMLHeadingElement>(null);
  // Tracks focus inside collapsible team-first sections and the Needs card so when any of them unmount
  // (e.g. asks drop 2 -> 1 -> 0 or team empties 1 -> 0), focus lands on a persistent Home landmark instead of `document.body`.
  const focusedSectionRef = useRef<{ el: HTMLElement; zone: "needs" | "needs-card" | "team" } | null>(null);
  const stop = deck.length > 1;
  useLayoutEffect(() => {
    if (!stop && deckList.current && document.activeElement === deckList.current) deckTitle.current?.focus({ preventScroll: true });
  }, [stop]);
  useLayoutEffect(() => {
    const held = focusedSectionRef.current;
    if (!held || held.el.isConnected) return;
    focusedSectionRef.current = null;
    if (document.activeElement === document.body || document.activeElement === null) {
      const target =
        held.zone === "needs" && needsCardRef.current?.isConnected
          ? needsCardRef.current
          : greetingRef.current;
      target?.focus({ preventScroll: true });
    }
  });
  const onHomeFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (!(e.target instanceof HTMLElement)) {
      focusedSectionRef.current = null;
      return;
    }
    if (e.target.closest('[data-testid="phone-home-needs"]')) {
      focusedSectionRef.current = { el: e.target, zone: "needs-card" };
    } else if (e.target.closest('[data-testid="phone-needs-surface"]')) {
      focusedSectionRef.current = { el: e.target, zone: "needs" };
    } else if (e.target.closest('[data-testid="phone-home-team"]')) {
      focusedSectionRef.current = { el: e.target, zone: "team" };
    } else {
      focusedSectionRef.current = null;
    }
  };
  const onHomeBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    focusedSectionRef.current = null;
  };
  const ws = props.workspaceContext ?? null;
  // Deduplicate returning-context pieces already shown on Home: the oldest approval title in `phone-home-needs`,
  // a brief summary already drawn in `deck`, and a `nextAction` button whose label duplicates `reviewRoute` beside it.
  const showCurrentThread = Boolean(
    ws?.currentThread && !(needs && ws.currentThread.title.trim() === needs.title.trim()),
  );
  const showSignedReply = Boolean(
    ws?.signedReply &&
      !deck.some((card) => {
        if (!card.text) return false;
        const cardText = card.text.replace(/\s+/g, " ").trim();
        const excerpt = ws.signedReply!.excerpt.replace(/\s+/g, " ").replace(/…$/, "").trim();
        return excerpt.length > 0 && (cardText === excerpt || cardText.startsWith(excerpt));
      }),
  );
  const showNextAction = Boolean(
    ws?.nextAction &&
      !(ws.reviewRoute && ws.nextAction.label.trim() === ws.reviewRoute.label.trim()) &&
      !(showCurrentThread && ws.currentThread && ws.nextAction.label.trim() === ws.currentThread.title.trim()),
  );
  const showReviewRoute = Boolean(ws?.reviewRoute);
  const showReturningCard = showCurrentThread || showSignedReply || showNextAction || showReviewRoute;
  const tw = props.teamWords ?? teamHomeWordsFor("en");
  const hasTeamNews = props.teamNews != null;
  return (
    <div className="pf-scroll">
      <div
        className="pf-page hs-page"
        data-testid="home"
        onFocusCapture={onHomeFocusCapture}
        onBlurCapture={onHomeBlurCapture}
      >
        {needs && (
          <button
            ref={needsCardRef}
            type="button"
            className="pf-card hs-needs"
            data-testid="phone-home-needs"
            data-count={needs.count}
            onClick={props.openNeeds}
          >
            <span className="hs-needs-head">
              {needs.face && <MemberFace member={needs.face} state="ask" size={24} />}
              <Tag tone="wait">{fill(words["phone.needsYouCount"], { count: needs.count })}</Tag>
              {needs.who && <span className="hs-needs-who">{needs.who}</span>}
            </span>
            <span className="pf-card-title">{needs.title}</span>
          </button>
        )}
        <div className="hs-hello">
          <h2 ref={greetingRef} tabIndex={-1} className="hs-greet" data-testid="home-greeting">
            {hello}
          </h2>
          {hasTeamNews ? (
            <HomeNewsSentence parts={props.teamNews!} words={tw} open={props.open} openNeeds={props.openNeeds} />
          ) : (
            <p className="hs-ask-line">{words["phone.homeAsk"]}</p>
          )}
        </div>
        {props.needsItems && props.needsItems.length > 0 && (
          <HomeNeedsList
            items={props.needsItems}
            total={props.needsTotal ?? props.needsItems.length}
            {...(props.needsSeeAllCount !== undefined ? { seeAllCount: props.needsSeeAllCount } : {})}
            words={tw}
            open={props.open}
            {...(props.onSeeAllNeeds ? { onSeeAll: props.onSeeAllNeeds } : {})}
          />
        )}
        {props.teamRows && props.teamRows.length > 0 && (
          <TeamChatList rows={props.teamRows} words={tw} open={props.open} />
        )}
        {props.workspaceContext && (
          <section
            className="hs-ws"
            aria-label={props.workspaceContext.destinations?.navLabel ?? props.workspaceContext.scope.shopName}
            data-testid="mobile-home-surface"
            data-shop-id={props.workspaceContext.scope.shopId}
            data-surface-kind={props.workspaceContext.kind}
            data-freshness={props.workspaceContext.scope.status}
          >
            <div className="hs-ws-top">
              <span className="hs-ws-shop" data-testid="mobile-current-shop">
                <span className="hs-ws-shop-name">{props.workspaceContext.scope.shopName}</span>
                {props.workspaceContext.scope.disambiguator && (
                  <span className="hs-ws-tag" data-testid="mobile-shop-disambiguator">
                    {props.workspaceContext.scope.disambiguator}
                  </span>
                )}
              </span>
              {props.workspaceContext.destinations && (
                <nav
                  className="hs-ws-nav"
                  aria-label={props.workspaceContext.destinations.navLabel}
                  data-testid="mobile-destinations"
                >
                  <button
                    type="button"
                    className="hs-ws-dest active"
                    aria-pressed="true"
                    onClick={props.workspaceContext.destinations.onChat}
                    data-testid="mobile-dest-chat"
                  >
                    {props.workspaceContext.destinations.labels?.chat ?? THAI_SURFACE_LABELS.chat}
                  </button>
                  <button
                    type="button"
                    className="hs-ws-dest"
                    onClick={props.workspaceContext.destinations.onJobs}
                    data-testid="mobile-dest-jobs"
                  >
                    <span>{props.workspaceContext.destinations.labels?.jobs ?? THAI_SURFACE_LABELS.jobs}</span>
                    {props.workspaceContext.counts.waitingJobs > 0 && (
                      <span className="hs-ws-count" data-testid="mobile-dest-jobs-count">
                        {props.workspaceContext.counts.waitingJobs}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="hs-ws-dest"
                    onClick={props.workspaceContext.destinations.onResults}
                    data-testid="mobile-dest-results"
                  >
                    <span>{props.workspaceContext.destinations.labels?.results ?? THAI_SURFACE_LABELS.results}</span>
                    {props.workspaceContext.counts.unreadResults > 0 && (
                      <span className="hs-ws-count" data-testid="mobile-dest-results-count">
                        {props.workspaceContext.counts.unreadResults}
                      </span>
                    )}
                  </button>
                  {props.workspaceContext.destinations.onCode && (
                    <button
                      type="button"
                      className="hs-ws-dest"
                      onClick={props.workspaceContext.destinations.onCode}
                      data-testid="mobile-dest-code"
                    >
                      {props.workspaceContext.destinations.codeLabel ?? "Code"}
                    </button>
                  )}
                </nav>
              )}
            </div>
            {props.workspaceContext.retainedNotice && (
              <p className="hs-ws-retained" role="status" data-testid="mobile-retained-age">
                {props.workspaceContext.retainedNotice}
              </p>
            )}
            {props.workspaceContext.providerUnavailable && (
              <div className="hs-ws-provider" role="status" data-testid="mobile-provider-unavailable">
                <p className="hs-ws-provider-msg">{props.workspaceContext.providerUnavailable.message}</p>
                <div className="hs-ws-acts">
                  <button
                    type="button"
                    className="hs-ws-btn primary"
                    onClick={props.workspaceContext.providerUnavailable.onSetup}
                    data-testid="mobile-provider-setup"
                  >
                    {props.workspaceContext.providerUnavailable.setupLabel}
                  </button>
                  <button
                    type="button"
                    className="hs-ws-btn"
                    onClick={props.workspaceContext.providerUnavailable.onSample}
                    data-testid="mobile-provider-sample"
                  >
                    {props.workspaceContext.providerUnavailable.sampleLabel}
                  </button>
                </div>
              </div>
            )}
            {props.workspaceContext.kind === "returning" ? (
              showReturningCard && (
                <div className="hs-ws-card" data-testid="mobile-returning">
                  {showCurrentThread && props.workspaceContext.currentThread && (
                    <button
                      type="button"
                      className="hs-ws-thread"
                      onClick={props.workspaceContext.currentThread.onOpen}
                      data-testid="mobile-current-thread"
                    >
                      <span className="hs-ws-thread-title">{props.workspaceContext.currentThread.title}</span>
                    </button>
                  )}
                  {showSignedReply && props.workspaceContext.signedReply && (
                    <div className="hs-ws-reply" data-testid="mobile-signed-reply">
                      <span className="hs-ws-reply-by">{props.workspaceContext.signedReply.senderName}</span>
                      <span className="hs-ws-reply-text">{props.workspaceContext.signedReply.excerpt}</span>
                    </div>
                  )}
                  {(showNextAction || showReviewRoute) && (
                    <div className="hs-ws-acts">
                      {showNextAction && props.workspaceContext.nextAction && (
                        <button
                          type="button"
                          className="hs-ws-btn primary"
                          onClick={props.workspaceContext.nextAction.onRun}
                          data-testid="mobile-next-action"
                        >
                          {props.workspaceContext.nextAction.label}
                        </button>
                      )}
                      {showReviewRoute && props.workspaceContext.reviewRoute && (
                        <button
                          type="button"
                          className="hs-ws-btn"
                          onClick={props.workspaceContext.reviewRoute.onOpen}
                          data-testid="mobile-review-route"
                        >
                          <span>{props.workspaceContext.reviewRoute.label}</span>
                          {props.workspaceContext.reviewRoute.count > 0 && (
                            <span className="hs-ws-count" data-testid="mobile-review-count">
                              {props.workspaceContext.reviewRoute.count}
                            </span>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            ) : (
              props.workspaceContext.starter && (
                <button
                  type="button"
                  className="pf-card hs-ws-starter"
                  onClick={() => props.workspaceContext?.starter?.onPick(props.workspaceContext.starter.text)}
                  data-testid="mobile-empty-starter"
                >
                  <span className="hs-ws-reply-by">{props.workspaceContext.starter.label}</span>
                  <span className="hs-card-text">{props.workspaceContext.starter.text}</span>
                </button>
              )
            )}
          </section>
        )}
        {!needs && props.clear && !hasTeamNews && (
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
 *  says why. When `onSend` is provided, the pill upgrades into an elevated live composer so typing starts a chat directly. */
export function HomeComposer({
  words,
  state,
  onStart,
  onSend,
  sendLabel = "Send",
  mic = false,
}: {
  words: ComposerWords;
  state: ComposerState;
  onStart: (message?: string) => void;
  onSend?: (message: string) => void;
  sendLabel?: string;
  mic?: boolean;
}) {
  const [said, setSaid] = useState("");
  const composingRef = useRef(false);
  const voice = useMic({ enabled: mic && state === "start", text: said, setText: setSaid, asking: false, max: MESSAGE_MAX });
  const pillNode = useRef<HTMLButtonElement | null>(null);
  const inputNode = useRef<HTMLInputElement | null>(null);
  const lostFocus = useRef(false);
  const holdPill = useCallback((el: HTMLButtonElement | null) => {
    if (el === null && pillNode.current && document.activeElement === pillNode.current) lostFocus.current = true;
    pillNode.current = el;
  }, []);
  const holdInput = useCallback((el: HTMLInputElement | null) => {
    if (el === null && inputNode.current && document.activeElement === inputNode.current) lostFocus.current = true;
    inputNode.current = el;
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
  const canSubmit = said.trim() !== "";
  const control = onSend ? (
    <form
      className="hs-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (composingRef.current) return;
        if (!canSubmit) {
          onStart();
          return;
        }
        voice.cancel();
        const msg = said.trim();
        setSaid("");
        onSend(msg);
      }}
    >
      <input
        ref={holdInput}
        type="text"
        className="hs-composer-in"
        value={said}
        maxLength={MESSAGE_MAX}
        placeholder={words["phone.askAnything"]}
        aria-label={words["phone.askAnything"]}
        data-testid="home-composer"
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onBlur={() => {
          composingRef.current = false;
        }}
        onKeyDown={(e) => {
          // Guard Enter while an IME composition is active (both standard isComposing and legacy WebKit keyCode 229)
          // so confirming a Thai, Japanese, Korean, or Chinese candidate never submits a half-formed message.
          if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229 || composingRef.current)) {
            e.preventDefault();
          }
        }}
        onChange={(e) => {
          voice.cancel();
          setSaid(e.target.value);
        }}
      />
      {mic && voice.available && <MicButton on={voice.on} onPress={voice.press} testId="home-mic" />}
      <button type="submit" className="hs-composer-send" aria-label={sendLabel} disabled={!canSubmit} data-testid="home-send">
        <SendIcon />
      </button>
    </form>
  ) : (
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
  if (!mic || onSend) {
    if (!mic) return control;
    return (
      <div className="vu-home">
        {voice.card}
        {voice.line}
        {control}
      </div>
    );
  }
  return (
    <div className="vu-home">
      {voice.card}
      {voice.line}
      <div className="vu-home-row">
        {control}
        {voice.available && <MicButton on={voice.on} onPress={voice.press} testId="home-mic" />}
      </div>
    </div>
  );
}
