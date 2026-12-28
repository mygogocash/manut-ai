// The starters under the new chat's box (item 324, docs/design/redesign/flows/chat.md, "Start a new chat"), drawn as a row of quiet
// chips since item 382b: each a few words a person might start with, read as "Starter: …". A press puts its words in the box, unsent,
// with the cursor at the end, so they can be changed first; nothing goes until Send. They come after the box in the Tab order.
//
// Whose they are is home.ts's (`startersOf`): they go with who gets the words, so another member's box may have none.
//
// The flow's states are the component's: while the starters are being written they show as three skeletons, for a second at
// most, and then are not shown; ones that could not be written are simply not shown. The box works either way. Today every
// starter is one the app or a character already holds, so the page never waits; the states are here for ones a runtime writes from the
// person's week.
import { useEffect, useState } from "react";
import { Skeleton } from "@manut/ui-kit";
import { t } from "../i18n";

/** How long the skeletons may show before the cards are given up on. */
export const STARTERS_WAIT_MS = 1_000;

export type Starters = readonly string[] | "loading" | null;

/** What the cards' place shows: the cards, the skeletons while they are written (until `late`, a second on), or nothing, when
 *  there are none, none could be written, or they took too long. */
export function startersShown(cards: Starters, late: boolean): "cards" | "skeletons" | "none" {
  if (cards === "loading") return late ? "none" : "skeletons";
  return cards && cards.length > 0 ? "cards" : "none";
}

export function StarterCards({ cards, onPick }: { cards: Starters; onPick: (words: string) => void }) {
  const loading = cards === "loading";
  // the second the skeletons may show has passed: the cards are given up on until they come
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!loading) return;
    setLate(false);
    const id = setTimeout(() => setLate(true), STARTERS_WAIT_MS);
    return () => clearTimeout(id);
  }, [loading]);
  if (startersShown(cards, late) === "none") return null;
  return (
    <div className="nc-chips" role="group" aria-label={t("nc.starters")} aria-busy={loading || undefined} data-testid="nc-starters">
      {cards === "loading"
        ? [0, 1, 2].map((i) => (
            <div key={i} className="nc-chip nc-chip-skel" aria-hidden="true">
              <Skeleton lines={["100%"]} />
            </div>
          ))
        : (cards ?? []).map((words) => (
            <button key={words} type="button" className="nc-chip" aria-label={t("nc.starter", { words })} onClick={() => onPick(words)} data-testid="nc-starter">
              {words}
            </button>
          ))}
    </div>
  );
}
