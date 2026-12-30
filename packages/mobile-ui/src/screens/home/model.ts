// What Home shows, apart from how it is drawn (item 337, Gate G2 in docs/decisions/2026-12-05-mobile-redesign.md), so each
// rule is tested on its own (test/homeModel.test.ts): the greeting by the person's own clock, the one stationary Needs you
// card, the deck's cards from a function per source, and whether the composer may start a chat.
//
// Nothing here answers anything. A card only says where it goes; an ask is answered by its own buttons in the ask sheet,
// through the remote, which the Mac settles through approval-core.
import type { TagTone } from "@manut/ui-kit";
import type { ChatPlace, PhoneChat } from "../../frame/model";
import { waitingChats } from "../../frame/model";

export type PartOfDay = "morning" | "afternoon" | "evening";

/** The greeting for the hour on the person's own clock: morning until noon, afternoon until six, evening after. `timeZone` is
 *  an IANA name; without one the device's own is read, which is the person's own whatever country they are in (the shop
 *  calendar's Bangkok is for dates a team shares, not for saying good morning). */
export function partOfDay(now: number, timeZone?: string): PartOfDay {
  const parts = new Intl.DateTimeFormat("en-GB", { ...(timeZone ? { timeZone } : {}), hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

/** The name to greet, or null. Never invented: only what the host knows, trimmed, and nothing for a blank. */
export const greetName = (name: string | null | undefined): string | null => {
  const trimmed = name?.trim();
  return trimmed ? trimmed : null;
};

/** The one card above everything else: how many chats wait and the oldest one's line (its title, the one line a Mac's chat
 *  list holds). Null when nothing waits, so the card is gone, never an empty one. */
export interface NeedsCard {
  readonly count: number;
  readonly oldest: PhoneChat;
}

export function needsCardOf(chats: readonly PhoneChat[]): NeedsCard | null {
  const waiting = waitingChats(chats);
  const oldest = waiting[0];
  return oldest ? { count: waiting.length, oldest } : null;
}

/** Where the Needs you card goes: one ask opens its chat, with its sheet up; several open the oldest one's chat, which is
 *  where the person starts, and Back leads to the rest on Home. Either way it only moves the person. */
export function needsTarget(card: NeedsCard): ChatPlace {
  return { host: card.oldest.host, chat: card.oldest.row.chat };
}

/** Where a deck card or team row goes when pressed: a chat, Manut, Needs you, the page that says what is wrong with a Mac,
 *  Manut's updates (the morning brief, item 350a), or nowhere (a note). */
export type CardGo = { kind: "chat"; place: ChatPlace } | { kind: "more" } | { kind: "feed" } | { kind: "manut" } | { kind: "needs" } | null;

/** One card of the deck. `id` is stable across renders, so a card keeps its place and the list can drop a repeat. Nothing on
 *  a card answers an ask: a card either says something or opens a page. */
export interface HomeCard {
  readonly id: string;
  /** Which source made it, for the card's kind (and a test). */
  readonly source: string;
  readonly title: string;
  /** The one line under the title. */
  readonly line?: string;
  /** A small tag: the chat's state, or a note's tone. */
  readonly tag?: { readonly text: string; readonly tone: TagTone };
  /** Words of the card's own under the title: the morning brief's summary (item 350a), already masked and capped by the API. */
  readonly text?: string;
  /** Hides the card on this device (the morning brief's); a card without it stays until its source drops it. */
  readonly dismiss?: { readonly label: string; readonly run: () => void };
  readonly go: CardGo;
}

/** What a source reads from: the chats of every Mac, the clock, and the words. A later source (item 333's morning brief,
 *  item 350's) gets its own function over this and nothing else is changed. */
export interface DeckContext<Ctx = unknown> {
  readonly chats: readonly PhoneChat[];
  readonly now: number;
  readonly multi: boolean;
  /** The host's own data for a source of its own (the notes on a Mac that is away need the machines). */
  readonly extra: Ctx;
}

/** A source of cards: a pure function of what exists now, so a deck is the list its sources give. */
export type CardSource<Ctx = unknown> = (ctx: DeckContext<Ctx>) => readonly HomeCard[];

/** The most cards a deck holds: a stack to swipe through, not a feed. */
export const DECK_MAX = 12;

/** The deck: each source's cards in the sources' order, each id once (the first wins), at most `DECK_MAX`. A source that
 *  throws is left out and the others still show: a card's failure never costs the person what waits. */
export function deckOf<Ctx>(sources: readonly CardSource<Ctx>[], ctx: DeckContext<Ctx>): HomeCard[] {
  const seen = new Set<string>();
  const out: HomeCard[] = [];
  for (const source of sources) {
    let cards: readonly HomeCard[];
    try {
      cards = source(ctx);
    } catch {
      continue;
    }
    for (const card of cards) {
      if (seen.has(card.id) || out.length === DECK_MAX) continue;
      seen.add(card.id);
      out.push(card);
    }
  }
  return out;
}

/** The morning brief as a deck card (item 350a): its title, the summary's words, when it was written, the feed it opens and
 *  the button that hides it on this device. The words are the API's, already masked and capped; nothing is added to them. */
export function briefCard(brief: { readonly id: string; readonly text: string }, words: { title: string; dismiss: string }, when: string, dismiss: () => void, go: CardGo): HomeCard {
  return { id: `brief:${brief.id}`, source: "brief", title: words.title, text: brief.text, line: when, go, dismiss: { label: words.dismiss, run: dismiss } };
}

/** A deck with a card put first (the morning brief is the deck's first card), each id once, at most `DECK_MAX`. */
export function leadWith(card: HomeCard | null, deck: readonly HomeCard[]): HomeCard[] {
  if (!card) return [...deck];
  return [card, ...deck.filter((c) => c.id !== card.id)].slice(0, DECK_MAX);
}

/** What the composer pill does on Home: starts a chat, or says in one line why it cannot (and then is not shown). */
export type ComposerState = "start" | "reason";

/** The pill is shown only where a chat may be started now. The phone's watch-and-answer cap (apps/phone/src/answerOnly.ts)
 *  still holds until item 342, so there `may("start")` is false and the person is told so, in one line. */
export const composerState = (canStart: boolean): ComposerState => (canStart ? "start" : "reason");
