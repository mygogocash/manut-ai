// Kit's work on the Code page in the owner's view (item 251e; `docs/code-editor.md`, "The owner's view of Kit's work", "What each sees"):
// the project's lanes as rows of work. A row is three things and no more: the lane's title, its one mark in words, and its request's
// state. The mark is the same `laneMarkOf` the Lanes band, the side menu and the palette draw (item 167b), so no two places can say
// different things of one lane, and the request's state is said in the words the lane's top bar says it in (`requestWords`,
// LaneStep.tsx), without the request's number or its stack chip. What the developer's band adds is not drawn here: the branch, the
// ports, the commits' note, the pin, a row's menu, the Board, the line that holds put-away lanes, a job's or a helper's grouping,
// Bring it back and the kept folders.
//
// A row only opens its lane (`openLane`, Lanes.tsx, as every row of the app does): it answers no ask, sends nothing and touches no
// approval, so a lane that asks opens with its card in view, unanswered, and the card names the exact action in both views. The list
// is the order the side menu lists lanes in (`laneOrder`): a lane the person put away (snoozed or archived) is left out, since this
// view has no row menu to put one away with or to bring one back. A snoozed or settled lane that asks is back in its place (rows.ts
// `placeOf`), and an archived one stays put away here as it does everywhere in the app, its ask still listed in Needs you.
// `OwnerWorkView` takes everything it shows as props and uses no hooks, so a test can draw it; KitPanel.tsx fills it.
import { t } from "../i18n";
import type { RowMarks } from "../sidebar/rows";
import { laneMarkOf } from "./laneMark";
import { requestWords } from "./LaneStep";
import { laneOrder, type LaneInOrder, type LaneRow } from "./Lanes";

/** What a lane's request says in its row, in the order it is said, none while the app knows of no request for the lane. An open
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

/** One lane's row. The whole row is the button that opens the lane, as a row of the band is. */
function OwnerRow({ row, place, onOpen }: { row: LaneRow; place: LaneInOrder["place"]; onOpen: (id: string) => void }) {
  // a lane whose turn ended while the person was elsewhere has its title in weight 600 until they open it, as everywhere it is listed
  const mark = laneMarkOf(row.status, row.notLooked);
  const request = ownerRequestWords(row);
  return (
    <li
      className={`lane${place === "settled" ? " settled" : ""}`}
      data-testid={`owner-lane-${row.id}`}
      data-status={row.status}
      data-place={place}
      data-not-looked={mark.notLooked || undefined}
    >
      <button type="button" className="rowl" onClick={() => onOpen(row.id)} title={t("lane.open")} data-testid="owner-lane-open">
        <span className={`grow l1${mark.notLooked ? " unread" : ""}`} data-testid="owner-lane-title">
          {row.title}
        </span>
        <span className={`tag ${mark.tone}`.trim()} data-testid="owner-lane-state" data-tone={mark.tone || "plain"}>
          {t(mark.words)}
        </span>
        {mark.notLooked && <span className="vh">, {t("lane.notLooked")}</span>}
      </button>
      {request.length > 0 && (
        <p className="mut lline" data-testid="owner-lane-request">
          {request.join(" · ")}
        </p>
      )}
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
}

/** The project's lanes as rows of work, or nothing while it has none: the box over them says what to do, so an empty list needs no words. */
export function OwnerWorkView({ rows, marks, now, onOpen }: OwnerWorkProps) {
  const listed = laneOrder(rows, marks ?? {}, now);
  if (listed.length === 0) return null;
  return (
    <section className="owner-work" aria-labelledby="owner-work-h" data-testid="owner-work">
      <div className="band" data-testid="owner-work-band">
        <span id="owner-work-h">{t("kit.work")}</span>
      </div>
      <ul className="lanes owner-lanes" data-testid="owner-lanes">
        {listed.map(({ row, place }) => (
          <OwnerRow key={row.id} row={row} place={place} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}
