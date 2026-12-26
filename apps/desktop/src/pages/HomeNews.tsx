// Home's sentence as it is drawn (item 382a; docs/design/team-first, step 3). teamNews.ts says which few things are told and in which order;
// here they become words in the person's own language, and each name, title and count is a way in. The greeting before it is the page's
// heading (HomePage.tsx), and this runs on from it in the same lines.
//
// A press opens and does nothing else: a member where their row in the side menu leads, a question where it is asked, a title at its job, a
// count at the list it counts. Nothing here answers, starts or sends anything.
//
// It is not read out as it changes. The notices and My team's live region do that, and a heading's own line that spoke at every change of
// every member would never be quiet.
import { Fragment, useRef, type ReactNode } from "react";
import { useNow } from "../elsewhere/useNow";
import { listNodes, sentenceGap, t, tx } from "../i18n";
import { selectAsks, useStore } from "../state/store";
import { Avatar } from "../ui";
import { faceState } from "../ui/face";
import { useFocusBack } from "./focusBack";
import { MAX_MEMBER_NAME } from "./addMemberRules";
import { rememberHomeFocus, useHomeFocusBack } from "./homeFocus";
import { teamNews, type Named, type NewsPart } from "./teamNews";
import type { useJobList } from "./jobList";
import { useAsksRead, useRetry } from "./needsHooks";
import { openMember, useTeamNow } from "./teamNow";
import { tileWord } from "./teamTiles";
import { isResultUnread, jobResult, useUnreadVersion } from "./unreadResults";

const FACE = 30;

/** The word of a name that stays on the line of the face before it, and the rest of the name. A first word longer than a name the app takes
 *  is not held: it would stand out of a narrow column. */
function held(name: string): readonly [string, string] {
  const [word] = name.split(/\s/, 1);
  return [...word].length > MAX_MEMBER_NAME ? ["", name] : [word, name.slice(word.length)];
}

/** What a press in the sentence opens. Each is given the test id of what was pressed, which is where the keyboard comes back to. */
export interface NewsWays {
  member: (id: string, from: string) => void;
  question: (ask: { readonly bot: string; readonly id: string }, from: string) => void;
  team: (from: string) => void;
  /** beside Home, which stays: the canvas gives the keyboard back itself as it closes */
  job: (id: string) => void;
  results: (from: string) => void;
  needs: (from: string) => void;
}

/** Try again, while something the sentence tells of could not be read and there is a connection to read it on. */
export interface NewsRetry {
  readonly trying: boolean;
  readonly again: () => void;
}

/** A way in that is part of the sentence. It is not a <button>, which is one box however it is displayed: a long title in one could not run on
 *  into the next line, and the words after it would stand beside the box. */
function Way({ id, onOpen, className, off = false, children }: { id: string; onOpen: (from: string) => void; className?: string; off?: boolean; children: ReactNode }) {
  const open = () => {
    if (!off) onOpen(id);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      className={className ? `nc-way ${className}` : "nc-way"}
      aria-disabled={off || undefined}
      data-testid={id}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        // a key held down is one press
        if (!e.repeat) open();
      }}
    >
      {children}
    </span>
  );
}

function Person({ who, onOpen }: { who: Named; onOpen: (from: string) => void }) {
  const [word, rest] = held(who.name);
  return (
    <Way id={`news-member-${who.id}`} onOpen={onOpen}>
      <span className="nc-held">
        <Avatar bot={who.id} size={FACE} state={faceState(who.status) ?? undefined} />
        {word}
      </span>
      {rest}
    </Way>
  );
}

const people = (part: { readonly who: readonly Named[]; readonly others: number }, ways: NewsWays): ReactNode =>
  listNodes([
    ...part.who.map((who) => <Person key={who.id} who={who} onOpen={(from) => ways.member(who.id, from)} />),
    ...(part.others > 0
      ? [
          <Way key="others" id="news-others" onOpen={ways.team}>
            {t("news.others", { n: part.others })}
          </Way>,
        ]
      : []),
  ]);

/** A count from two as it is said at the start of a sentence: a word where the language writes one, and the number past those. */
const counted = (n: number): string => t("news.count").split(" ")[n - 2] ?? String(n);

function said(part: NewsPart, ways: NewsWays, retry: NewsRetry | null): ReactNode {
  // Try again stands right after the words that say what could not be seen, and only one part ever says so (teamNews.ts).
  const unseen = (words: string) => (
    <>
      {words}
      {retry && (
        <>
          {sentenceGap()}
          <Way id="news-retry" onOpen={retry.again} off={retry.trying}>
            {retry.trying ? tileWord("checking") : t("team.load.retry")}
          </Way>
        </>
      )}
    </>
  );
  const whole = (id: string, words: string, onOpen: (from: string) => void, className?: string) => (
    <Way id={id} onOpen={onOpen} className={className}>
      {words}
    </Way>
  );
  switch (part.say) {
    case "unseen":
      return unseen(t("news.unseen"));
    case "unseenRest":
      return unseen(t("news.unseenRest"));
    case "asksUnseen":
      return unseen(t("news.asksUnseen"));
    case "look":
      return part.who.length === 1 ? tx("news.look", { name: people(part, ways) }) : tx("news.lookMany", { names: people(part, ways) });
    case "working":
      if (part.who.length > 1) return tx("news.workingMany", { names: people(part, ways) });
      return part.on ? tx("news.workingOn", { name: people(part, ways), what: t("news.quoted", { what: part.on }) }) : tx("news.working", { name: people(part, ways) });
    case "ready":
      return tx("news.ready", {
        name: <Person who={part.who} onOpen={(from) => ways.member(part.who.id, from)} />,
        what: tx("news.quoted", {
          what: (
            <Way id="news-job" onOpen={() => ways.job(part.job)}>
              {part.what}
            </Way>
          ),
        }),
      });
    case "readyMany":
      return whole("news-results", part.n === 1 ? t("news.readyOne") : t("news.readyMany", { n: counted(part.n) }), ways.results);
    case "paused":
      return t("news.paused");
    case "free":
      return t("news.free");
    case "still":
      return t("news.still");
    case "question":
      return tx("news.question", { name: <Person who={part.who} onOpen={(from) => ways.question(part.ask, from)} /> });
    case "yes":
      return whole("news-needs", part.n === 1 ? t("news.yesOne") : t("news.yes", { n: counted(part.n) }), ways.needs, "waits");
    case "waiting":
      return whole("news-needs", part.n === 1 ? t("news.waitingOne") : t("news.waiting", { n: counted(part.n) }), ways.needs, "waits");
    case "nothing":
      return t("news.nothing");
  }
}

/** The sentence, for the parts it is given. */
export function NewsLine({ parts, ways, retry = null }: { parts: readonly NewsPart[]; ways: NewsWays; retry?: NewsRetry | null }) {
  const line = useRef<HTMLParagraphElement>(null);
  // Try again leaves once it worked. The keyboard then goes to the sentence itself, which reads out what was found.
  useFocusBack(retry !== null, () => line.current);
  return (
    <p ref={line} className="nc-news" tabIndex={-1} data-testid="home-news">
      {parts.map((part) => (
        <Fragment key={part.say}>
          {sentenceGap()}
          {said(part, ways, retry)}
        </Fragment>
      ))}
    </p>
  );
}

/** The sentence for the workspace shown. `lead` is the member whose chat is Manut's, `list` the runtime's jobs as Home read them, and `helping`
 *  whether the person only helps here. Give it the workspace as its key: a try that is running is one workspace's. */
export function HomeNews({ lead, list, helping }: { lead: string | null; list: ReturnType<typeof useJobList>; helping: boolean }) {
  const s = useStore();
  const shop = s.shops.current;
  const now = useNow(true, 60_000);
  // what the person has opened changes which drafts are news
  useUnreadVersion();
  const team = useTeamNow(lead, list);
  const asksRead = useAsksRead(s);
  const { retrying, retry } = useRetry(shop ?? "", asksRead);
  const parts = teamNews({
    rows: team.members,
    read: team.read,
    lost: team.lost,
    jobs: list.jobs,
    jobsRead: list.read,
    asks: selectAsks(s),
    asksRead,
    paused: team.pause?.paused ?? false,
    helping,
    shop,
    nowS: now / 1000,
    opened: (job) => !isResultUnread(shop ?? "local", jobResult(job)),
  });
  useHomeFocusBack(shop ?? "local", asksRead === "ready" && team.read === "read" && list.read === "ready");
  const leave = (from: string, open: () => void) => {
    rememberHomeFocus(shop ?? "local", from);
    open();
  };
  const ways: NewsWays = {
    member: (id, from) => leave(from, () => openMember(s, { id, lead: id === lead })),
    question: (ask, from) => leave(from, () => void s.jumpToAsk(ask.bot, ask.id)),
    team: (from) => leave(from, () => s.openPage("team")),
    job: (id) => s.openJob(id),
    results: (from) => leave(from, () => s.openPage("artifacts")),
    needs: (from) => leave(from, () => s.openPage("needs")),
  };
  // The members and the asks are read by one read, which starts with whatever has not answered; the jobs have their own.
  const failed = asksRead === "failed" || team.jobsFailed;
  const again = () => {
    if (asksRead === "failed") retry();
    if (team.jobsFailed) list.reload();
  };
  return <NewsLine parts={parts} ways={ways} retry={failed && team.live ? { trying: retrying || (team.jobsFailed && list.trying), again } : null} />;
}
