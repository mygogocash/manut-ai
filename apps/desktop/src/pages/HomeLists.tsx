// Home's two lists (item 382c; docs/design/team-first, step 3), right under the box: what waits for the person, and who is at work now. A row
// says one thing, with whose it is under it, and has one button. Look opens the ask where it was asked, on its card. Watch opens the work.
//
// Nothing here answers an ask. A yes is given on the card, where all of what goes out is shown first; a list has room for a part of a long
// reply at the most, so it shows none of it, and offers nothing that would send it.
//
// Who works, and on what, is what the side menu, My team and the sentence over the box say too (teamNow.ts). Neither list is read out as it
// changes: the notices and My team's live region do that.
import { useId, useLayoutEffect, useRef, type FocusEvent, type ReactNode } from "react";
import { useNow } from "../elsewhere/useNow";
import { t } from "../i18n";
import { focusIfLost } from "../lib/focusLost";
import type { JobRow } from "../runtime/mission";
import { AskLine, age } from "../sidebar/Needs";
import { selectAsks, shopName, useStore } from "../state/store";
import { Avatar } from "../ui";
import { askedBy, askerFace } from "./asker";
import { askInShort, recentWork } from "./home";
import { rememberHomeFocus } from "./homeFocus";
import type { JobList } from "./jobList";
import { askRowKey } from "./needsStates";
import { asksOf } from "./team";
import { lineWords } from "./teamLine";
import { useTeamNow, watchMember, type TeamNow } from "./teamNow";
import type { TeamRow } from "./teamRows";
import { sameNames, tileName } from "./teamTiles";
import "./homeU2.css";

/** The most rows each list has; the rest are a press away, on Needs you and on My team. */
export const HOME_ASKS = 3;
export const HOME_AT_WORK = 5;

const FACE = 40;

interface RowProps {
  kind: "need" | "worker";
  face: ReactNode;
  /** what is asked, or what they are doing this second */
  says: string;
  who: string;
  /** what else the second line has: how it goes out, the workspace, since when */
  more: readonly string[];
  act: string;
  /** the line that tells this button from the others of its list, for someone who hears the buttons alone */
  names: "says" | "who";
  /** the button's test id, one of a kind on Home, which is how the keyboard finds it again (homeFocus.ts) */
  id: string;
  onOpen: () => void;
}

function Row({ kind, face, says, who, more, act, names, id, onOpen }: RowProps) {
  const own = useId();
  return (
    <li className="hrow" data-ask={kind === "need" || undefined} data-testid={`home-${kind}`}>
      {face}
      <span className="grow">
        <span className="l1">
          <span className="hsay" id={`${own}says`}>
            <AskLine text={says} />
          </span>
          {kind === "worker" && <span className="dotst run" aria-hidden="true" />}
        </span>
        <span className="l2">
          <span id={`${own}who`}>{who}</span>
          {more.filter(Boolean).map((x) => ` · ${x}`)}
        </span>
      </span>
      <button type="button" className="hopen" id={own} aria-labelledby={`${own} ${own}${names}`} onClick={onOpen} data-testid={id}>
        <span className="btn">{act}</span>
      </button>
    </li>
  );
}

/** A list under its name, with the way to the rest when it does not hold them all. */
function List({ id, name, rest, hold, children }: { id: string; name: string; rest: { id: string; words: string; open: () => void } | null; hold: ReturnType<typeof useHeldRow>; children: ReactNode }) {
  return (
    <section className="part" aria-labelledby={`${id}-h`} data-testid={id} {...hold}>
      <div className="band">
        <h2 id={`${id}-h`}>{name}</h2>
        {rest && (
          <button type="button" className="lk" onClick={rest.open} data-testid={rest.id}>
            {rest.words}
          </button>
        )}
      </div>
      <ul className="rows">{children}</ul>
    </section>
  );
}

/** Where the keyboard goes with its list gone: the sentence over the box, which says how things stand now, or the greeting where it says nothing,
 *  as it may for a person who only helps. */
const overTheBox = () => document.querySelector<HTMLElement>('.home [data-testid="home-news"]:not(:empty)') ?? document.getElementById("page-home-title");

/** Keeps the keyboard in the lists when the row it is on leaves, which happens without the person: an ask answered on the phone, a member who is
 *  done. It goes on to the row that took the place, or the last one, and from the way to the rest, which goes once the list holds them all, to the
 *  first row. React says nothing of a blur that its own drawing caused, so what was held still names the row then. */
function useHeldRow() {
  const held = useRef<{ list: HTMLElement; button: HTMLElement; at: number } | null>(null);
  // The places are the rows' alone: the way to the rest stands over them, and may go at the same moment as a row.
  const places = (list: HTMLElement) => (list.isConnected ? [...list.querySelectorAll<HTMLElement>("li button")] : []);
  useLayoutEffect(() => {
    const was = held.current;
    if (!was) return;
    const now = places(was.list);
    if (was.button.isConnected) {
      was.at = now.indexOf(was.button);
      return;
    }
    held.current = null;
    focusIfLost(now[Math.max(0, Math.min(was.at, now.length - 1))] ?? overTheBox());
  });
  return {
    onFocus: (e: FocusEvent<HTMLElement>) => {
      held.current = { list: e.currentTarget, button: e.target, at: places(e.currentTarget).indexOf(e.target) };
    },
    onBlur: () => {
      held.current = null;
    },
  };
}

/** What the lists are made from: `lead` is the member whose chat is Manut's, `list` the runtime's jobs as Home read them, and `helping` whether
 *  the person only helps here: the team is its owner's then, and nobody of it is listed. */
interface Lists {
  lead: string | null;
  list: Pick<JobList, "jobs" | "read">;
  helping: boolean;
}

/** Who At work now lists. Who works at this moment is known only of a team that was read, over a connection that holds. */
const atWork = (team: TeamNow, helping: boolean): TeamRow[] => (helping || team.lost || team.read !== "read" ? [] : team.members.filter((r) => r.status === "working"));

/** The jobs that neither list speaks of, for Recent work under them. */
export function useRecentWork({ lead, list, helping }: Lists): readonly JobRow[] {
  const s = useStore();
  const named = atWork(useTeamNow(lead, list), helping).flatMap((r) => (r.doing && "job" in r.doing ? [r.doing.job] : []));
  const asks = selectAsks(s);
  return recentWork(list.jobs, new Set(named), (member) => asksOf(asks, member, s.shops.current).length > 0);
}

/** Both lists for the workspace shown. */
export function HomeLists({ lead, list, helping }: Lists) {
  const s = useStore();
  const team = useTeamNow(lead, list);
  const hold = useHeldRow();
  const asks = selectAsks(s);
  const working = atWork(team, helping);
  const now = useNow(asks.length + working.length > 0, 5_000);
  const twice = sameNames(team.members);
  const leave = (from: string, open: () => void) => {
    rememberHomeFocus(s.shops.current ?? "local", from);
    open();
  };
  return (
    <>
      {asks.length > 0 && (
        <List
          id="home-needs"
          name={t("menu.needs")}
          hold={hold}
          rest={asks.length > HOME_ASKS ? { id: "home-see-all", words: t("home.seeAll", { n: asks.length }), open: () => leave("home-see-all", () => s.openPage("needs")) } : null}
        >
          {asks.slice(0, HOME_ASKS).map((a) => {
            const { title, how } = askInShort(a.item);
            const shop = a.item.kind === "approval" && a.item.shop ? shopName(s, a.item.shop) : "";
            const id = `home-look-${askRowKey(a)}`;
            return (
              <Row
                key={askRowKey(a)}
                kind="need"
                face={askerFace(s, a, FACE)}
                says={title}
                who={askedBy(s, a)}
                more={[how, shop, age(a.ts, now)]}
                act={t("home.look")}
                names="says"
                id={id}
                onOpen={() => leave(id, () => void s.jumpToAsk(a.bot, a.item.id))}
              />
            );
          })}
        </List>
      )}
      {working.length > 0 && (
        <List
          id="home-working"
          name={t("home.working")}
          hold={hold}
          rest={working.length > HOME_AT_WORK ? { id: "home-see-team", words: t("home.seeTeam"), open: () => leave("home-see-team", () => s.openPage("team")) } : null}
        >
          {working.slice(0, HOME_AT_WORK).map((r) => {
            const { words, meta } = lineWords(r.line ?? { kind: "doing", text: "", since: null }, now);
            const id = `home-watch-${r.name}`;
            const open = () => watchMember(s, r);
            return (
              <Row
                key={r.name}
                kind="worker"
                face={<Avatar bot={r.name} size={FACE} state="work" />}
                says={words}
                who={tileName(r, twice)}
                more={[meta ?? ""]}
                act={t("home.watch")}
                names="who"
                id={id}
                // a job opens beside Home, which stays, and gives the keyboard back itself as it closes
                onOpen={r.doing && "job" in r.doing ? open : () => leave(id, open)}
              />
            );
          })}
        </List>
      )}
    </>
  );
}
