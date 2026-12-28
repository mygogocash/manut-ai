// Kit's work in the Code room's Simple view, as cards (item 251e drew it as rows; item 328 made the rows the redesign's cards:
// docs/design/redesign/flows/code.md, "Choose your view" and "The owner's lane: one button"). A card is the lane's title, its one mark
// in an owner's words (ownerCard.ts: the mark's state and tone, plainer words), the progress Kit's own todo list shows while it builds,
// one sentence, the lane's request in plain words, and one button. The mark is the same `laneMarkOf` the side menu, the Lanes band and
// the palette draw (item 167b), so no two places can disagree about a lane's state, and the request's state is said in the words the
// lane's top bar says it in (`requestWords`, LaneStep.tsx), without its number or its stack chip. What the developer's band adds is not
// drawn: the branch, the agent, the ports, the commits, a row's menu, the Board, put-away lanes and the kept folders. Nothing on a card
// is a file path, a branch or a log.
//
// A card's one button only opens its lane (`openLane`, Lanes.tsx, as every row of the app does): it answers no ask, sends nothing and
// touches no approval, so a lane that asks opens with its card in view, unanswered, and the card names the exact action in both views.
// The list is the order the side menu lists lanes in (`laneOrder`): a lane the person put away (snoozed or archived) is left out, since
// this view has no row menu to put one away with or to bring one back. A snoozed or settled lane that asks is back in its place (rows.ts
// `placeOf`), and an archived one stays put away here as it does everywhere in the app, its ask still listed in Needs you.
// `OwnerWorkView` takes everything it shows as props and uses no hooks, so a test can draw it; KitPanel.tsx fills it, and `useCardNews`
// says aloud a card that turns into one that wants the person.
import "./room.css";
import "./codeU8.css";
import { Button } from "@manut/ui-kit";
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { RowMarks } from "../sidebar/rows";
import { requestWords } from "./LaneStep";
import { LaneTag } from "./LaneTag";
import { laneOrder, type LaneInOrder, type LaneRow } from "./Lanes";
import { cardNews, ownerCardOf, sayAgain, type CardKind } from "./ownerCard";

/** What a lane's request says on its card, in the order it is said, none while the app knows of no request for the lane. An open
 *  request names itself and then what the lane's top bar says beside it (its checks, its review, a conflict with its base: whatever the
 *  list the app read said, never a guess); a draft says only that it is a draft; a request the host said merged, which an open one
 *  from the same branch takes the place of, says Merged. A lane whose list has not been read yet has no request here, and nothing is
 *  said of one: "not sent yet" would be a claim the app cannot make. */
export function ownerRequestWords(row: Pick<LaneRow, "pull" | "merged">): string[] {
  const { pull } = row;
  if (pull) {
    const said = requestWords(pull).map((w) => w.text);
    return pull.state === "draft" ? said : [t("tasks.st.open"), ...said];
  }
  return row.merged ? [t("tasks.st.merged")] : [];
}

/** One lane's card. Its one button opens the lane; it is the dark one only while the card wants the person. */
function OwnerCardItem({ row, place, onOpen }: { row: LaneRow; place: LaneInOrder["place"]; onOpen: (id: string) => void }) {
  const card = ownerCardOf(row, place);
  const request = ownerRequestWords(row);
  const state = t(card.state);
  const progress = card.progress ? t("room.progress", { done: card.progress.done, total: card.progress.total }) : "";
  // what a screen reader says of the card as a whole, as the flow's "Order form, building, 3 of 5"
  const label = progress ? t("room.labelProgress", { title: row.title, state, progress }) : t("room.label", { title: row.title, state });
  return (
    <li
      className={`room-card${place === "settled" ? " settled" : ""}`}
      data-testid={`owner-lane-${row.id}`}
      data-status={row.status}
      data-kind={card.kind}
      data-place={place}
      data-not-looked={card.notLooked || undefined}
    >
      <div className="room-card-in" role="group" aria-label={label}>
        {/* a lane whose turn ended while the person was elsewhere has its title in weight 600 until they open it, as everywhere it is listed */}
        <h3 className={`room-card-t${card.notLooked ? " unread" : ""}`} data-testid="owner-lane-title">
          {row.title}
        </h3>
        <LaneTag tone={card.tone} testId="owner-lane-state">
          {progress ? `${state} · ${progress}` : state}
        </LaneTag>
        {card.progress && (
          // the bar moves only when a step of the agent's own list is done: it never fills by time
          <span
            className="room-bar"
            role="progressbar"
            aria-label={t("room.progressLabel", { done: card.progress.done, total: card.progress.total })}
            aria-valuemin={0}
            aria-valuemax={card.progress.total}
            aria-valuenow={card.progress.done}
            data-testid="owner-lane-bar"
          >
            <span style={{ width: `${Math.round((card.progress.done / card.progress.total) * 100)}%` }} />
          </span>
        )}
        <p className="room-card-line" data-testid="owner-lane-line">
          {t(card.line)}
        </p>
        {request.length > 0 && (
          <p className="mut room-card-req" data-testid="owner-lane-request">
            {request.join(" · ")}
          </p>
        )}
        <Button
          kind={card.primary ? "primary" : "secondary"}
          onClick={() => onOpen(row.id)}
          title={t("lane.open")}
          testId="owner-lane-open"
          data-primary={card.primary ? "true" : undefined}
        >
          {t("room.look")}
          {card.notLooked && <span className="vh">, {t("lane.notLooked")}</span>}
        </Button>
      </div>
    </li>
  );
}

export interface OwnerWorkProps {
  /** The project's lanes, as `useLaneRows` read them. */
  rows: readonly LaneRow[];
  /** What the person did to each lane (sidebar/rows.ts), which says which are settled and which are put away. None: every lane is where it was. */
  marks?: RowMarks | undefined;
  /** The time now (ms), which a snooze is read against. */
  now: number;
  onOpen: (id: string) => void;
  /** What a screen reader is told of the last card that changed into one that wants the person (`useCardNews`); "" says nothing. */
  news?: string;
}

/** The project's lanes as cards, or nothing while it has none: the box under them says what to do, so an empty list needs no words. */
export function OwnerWorkView({ rows, marks, now, onOpen, news = "" }: OwnerWorkProps) {
  const listed = laneOrder(rows, marks ?? {}, now);
  if (listed.length === 0) return null;
  return (
    <section className="owner-work" aria-labelledby="owner-work-h" data-testid="owner-work">
      <div className="band" data-testid="owner-work-band">
        <span id="owner-work-h">{t("kit.work")}</span>
      </div>
      <ul className="room-cards" data-testid="owner-lanes">
        {listed.map(({ row, place }) => (
          <OwnerCardItem key={row.id} row={row} place={place} onOpen={onOpen} />
        ))}
      </ul>
      {/* always in the page while there are cards, so a screen reader hears what is put in it */}
      <p className="vh" role="status" aria-live="polite" data-testid="owner-news">
        {news}
      </p>
    </section>
  );
}

/** How long the cards hold still before a change among them is said. A lane passes through a state for a moment: its turn ends, and
 *  Kit then runs the tests, so its card is Ready for some milliseconds, then Building until the tests end, then Ready. The news is of
 *  where a card came to rest, said once, and not of the moment between. */
const NEWS_SETTLE_MS = 1000;

/** The words a screen reader is told when one of `rows`' cards turns into one that wants the person (`cardNews`): the room learns it as
 *  the lane changes, never when it is opened, once the cards have held still for `NEWS_SETTLE_MS`, and keeps saying nothing new until
 *  another card changes. */
export function useCardNews(rows: readonly LaneRow[], marks: RowMarks | undefined, now: number): string {
  // the cards as the news last read them, to tell what changed since: none until the room has drawn its cards once
  const was = useRef<Map<string, CardKind> | null>(null);
  const [said, setSaid] = useState("");
  // the cards as one string, so the effect runs when a card changes and not on every draw, and reads them back from what it depends on
  const key = JSON.stringify(laneOrder(rows, marks ?? {}, now).map(({ row, place }) => ({ id: row.id, title: row.title, kind: ownerCardOf(row, place).kind })));
  useEffect(() => {
    const cards = JSON.parse(key) as { id: string; title: string; kind: CardKind }[];
    const kinds = new Map(cards.map((c) => [c.id, c.kind]));
    // the cards the room opens with are where the news starts from, and nothing is said of them
    if (!was.current) {
      was.current = kinds;
      return;
    }
    // A change before the cards have held still is weighed with this one, against the cards as last read: a card that was Ready
    // for a moment and is Building again has said nothing, and one that came to rest Ready says so once.
    const timer = setTimeout(() => {
      const news = cardNews(was.current ?? kinds, cards);
      was.current = kinds;
      if (!news) return;
      const words = t(news.key, { title: news.title });
      // the same news twice must change the region's text, or a screen reader would not say it the second time
      setSaid((before) => sayAgain(before, words));
    }, NEWS_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return said;
}
