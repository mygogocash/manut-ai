// My team: one page for the people who do the work and the people who help (item 327; the redesign's team flow, "See the team").
// A tile for each member, in the order the sidebar listed them (selectSidebarBots: pinned first, then as they joined), with its
// face, name, role and status as one word with a dot (never colour alone), and under it what the member is doing or what waits
// for the person. A tile opens the member's own page (MemberPage.tsx, item 237l), where Message opens the chat. The status is team.ts's, the tile's words are teamTiles.ts's; the faces are the
// app's own avatars (item 322).
//
// Each tile has a More button and a menu, in the flow's order: Message, Edit look, Pause, then what the members had before
// (Pin to top, Restart) and Remove… last, after a line. team.ts decides what a member's menu offers and teamTiles.ts `memberMenu`
// puts the page's own entries among them; the tiles below carry what each entry does. Pause holds that member alone (`team.pauseMember`,
// Pause everyone's hold for one member), and the member's tile then says Paused, who paused it and since when, and its menu offers
// Resume in Pause's place; its asks stay in Needs you, answerable. Where the runtime cannot pause one member, Pause is drawn and
// unavailable, and the menu says so rather than hide it.
//
// Adding a member is the page's dialog (AddMember.tsx), reached by the top bar's Add, the Add a member tile and, on a team of
// Manut alone, the three suggested roles. People who help are the section under the tiles (TeamPeople.tsx).
//
// Pause everyone is this page's too: a button in the top bar, a question that names whom it stops, the banner over every page
// while everyone is paused (app/PauseBanner.tsx, not this page's), each member's Paused word, and, while paused, what was
// running and what still happens under the tiles. Pausing is the runtime's to do (`team.pause`): the demo runtime stops its
// members, and the connected one answers "not yet", which the page shows in the runtime's own words instead of a question it could
// not act on. Pausing never unsends anything and never takes a page offline; the rules and words are pause.ts's.
//
// The page is drawn from what it is given, with no hooks of its own (the tests call it as a function), in the states the flow
// names: loading (tile-shaped skeletons), error (Couldn't load the team, with Try again), offline (the last known tiles with
// their time), empty (Manut alone, and three roles to start with) and the helper's, which has the tiles and no Add, Pause or
// permissions.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { Banner } from "@manut/ui-kit";
import { usePlace } from "../palette/places";
import { memberName } from "../lib/lead";
import "./mission.css";
import "./teamTiles.css";
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { helpedShop } from "../lib/shops";
import type { PausedJob, TeamState } from "../runtime/mission";
import { leftOpen, RemovalIntent, RemovalSlot } from "../runtime/removalIntent";
import { useNow } from "../elsewhere/useNow";
import { can, createRuntime, runtimeKind } from "../runtime";
import type { VaultSignIn } from "../runtime/connections";
import { getStore, selectAsks, useStore } from "../state/store";
import { MenuIcon } from "../sidebar/menuIcons";
import { sayToast, withdrawToast } from "../ui/toasts";
import { BUDDY, lookIn } from "../ui/face";
import { useTeamReread } from "./useTeamReread";
import { LOADING, load, type Load } from "./load";
import { useFocusBack } from "./focusBack";
import { LookEditor } from "./LookEditor";
import { Empty, MenuPageFrame } from "./MenuPage";
import { OwnersOnly } from "./OwnersOnly";
import { goneOut, jobsLine, jobsOfMember, memberNames, pausedJobLine, PAUSE_START, pauseReduce, pauseStep, pauseWords, REMOVE_JOBS_SHOWN, removeBusyWords, routinesLine, type PauseUi } from "./pause";
import { showMember, useMemberShown } from "./memberShown";
import { adoptShared, pageReadDone, sharedPause, useSharedPause } from "./pauseShared";
import { useJobList } from "./jobList";
import { tryAction, turnOf, type MemberStatus } from "./team";
import { teamRows, type TeamRow } from "./teamRows";
import {
  keepTileCount,
  lastTileCount,
  memberMenu,
  mendsByRetry,
  offlineLine,
  orderTiles,
  removable,
  saidChanges,
  sameNames,
  statusChanges,
  teamLoad,
  tileName,
  tileWord,
  type TeamLoad,
} from "./teamTiles";
import { loadErrorBanner, suggestedRoles, teamActs, teamGrid, teamNotice, TeamSkeleton } from "./teamParts";
import { Icon } from "../ui/icons";
import { AddMember, addMemberOffer, type AddMemberOffer } from "./AddMember";
import { AddFromSentence, jobKindLabel } from "./AddFromSentence";
import { CharacterStudio } from "./CharacterStudio";
import {
  consumeStudioRequest,
  setActiveCharacterId,
  updateCharacterPower,
  useActiveCharacter,
  useCharacterList,
  useStudioRequest,
  type CharacterProfile,
} from "../runtime/characters";
import { DrawnFace } from "../ui";
import { lookOf } from "@manut/faces";
import { canCustomMemberWork } from "@manut/member-grants";
import { Button, Tag } from "@manut/ui-kit";
import { memberNeedsSignIn, undoKey, undoRemoval } from "./addMemberRules";
import { TeamPeople } from "./TeamPeople";
import { MemberPage, type MemberSpecialistPanel } from "./MemberPage";
import {
  createNoticeTracker,
  deriveStoreAccessSnapshot,
  detectAccessTransition,
  recordNotice,
  useCachedHelperPlace,
  type AccessTransition,
  type HelperAccessSnapshot,
} from "./helperAccess";
import "./teamU5.css";
import {
  activeSpecialistOrigin,
  clearSpecialistOrigin,
  resolveMemberControls,
  resolveMemberHistoryState,
  resolveUnansweredQuestions,
  returnToSource,
  useSpecialistOrigin,
} from "./specialistPath";

// The rows are teamRows.ts's, which the side menu draws from too; they are exported from here as well, where the page's parts and tests
// have always found them.
export { teamRows, type TeamRow, type TeamRowOptions } from "./teamRows";

/** How long a member just added reads "Just joined" and its face waves, before the tile is as any other. */
const JOINED_MS = 30_000;

/** What Pause everyone needs of the page that draws it: the runtime's word on the team, what the page itself holds (the
 *  question and a request on its way) and what each button does. */
export interface TeamPauseProps {
  state: Load<TeamState>;
  ui: PauseUi;
  nowMs: number;
  nameOf: (bot: string) => string;
  /** the top bar's Pause everyone */
  onAsk: () => void;
  /** Keep working */
  onKeep: () => void;
  /** the question's Pause everyone */
  onPause: () => void;
  onResume: () => void;
  onOpenJob: (id: string) => void;
}

/** What was running when everyone was paused, and what still happens: under the tiles while the team is paused. */
function PauseSide({ p, state }: { p: TeamPauseProps; state: TeamState }) {
  const words = pauseWords(state);
  return (
    <section className="side2 tp-paused u5-pause-card" aria-label={t(words.was)} data-testid="pause-side">
      <h2 className="h2">{t(words.was)}</h2>
      {state.running.length === 0 && <p className="hint">{t("pause.noneRunning")}</p>}
      {state.running.map((j) => (
        <div key={j.id} className="tr">
          <span className="grow">
            <button type="button" className="lk strong" onClick={() => p.onOpenJob(j.id)} data-testid={`pause-job-${j.id}`}>
              {j.title}
            </button>
            <span className="mut line">{pausedJobLine(j, p.nameOf, state.holds)}</span>
          </span>
        </div>
      ))}
      <h2 className="h2">{t("pause.still")}</h2>
      {words.still.map((k) => (
        <div key={k} className="tr">
          <span className="grow">{t(k)}</span>
        </div>
      ))}
    </section>
  );
}

/** The question before everyone is paused (aligned with U5 PauseAll): names whom it stops, splits what pauses vs what
 *  stays safe into a clear checklist, and holds its confirm while offline with the reason beside it. Keep working changes
 *  nothing and holds initial focus so a stray Enter keeps the team working. */
function PauseQuestion({ p, state, offline }: { p: TeamPauseProps; state: TeamState; offline: boolean }) {
  const gone = goneOut(state.running);
  const names = memberNames(state.members, p.nameOf);
  const words = pauseWords(state);
  return (
    <div className="dialog u5-pause-dialog" role="dialog" aria-labelledby="pause-title" onKeyDown={(e) => e.key === "Escape" && p.onKeep()} data-testid="pause-dialog">
      <h3 id="pause-title">{t("pause.askTitle")}</h3>
      <p className="u5-pause-lead">
        {t(words.stops(state.members.length), { names })} {routinesLine(state.routines)}
      </p>
      <ul className="u5-pause-steps" data-testid="pause-steps">
        <li className="u5-pause-step u5-stop">
          <Icon name="pause" />
          <span>
            {jobsLine(state.running.length)} {t(words.stays)}
          </span>
        </li>
        <li className="u5-pause-step u5-safe">
          <Icon name="check" />
          <span>
            {t("pause.not1")} {t("pause.not2")}
          </span>
        </li>
        <li className="u5-pause-step u5-safe">
          <Icon name="check" />
          <span>{t(words.keeps)}</span>
        </li>
      </ul>
      {gone.length > 0 && (
        <ul className="gone">
          {gone.map((g) => (
            <li key={g.id}>{t("pause.goneLine", { title: g.title, sent: g.sent, total: g.total })}</li>
          ))}
        </ul>
      )}
      {offline && (
        <p className="mut small" role="status" data-testid="pause-confirm-offline">
          {t("team.why.offline")}
        </p>
      )}
      <div className="chips">
        {/* Pausing… while the request is on its way, as Remove says Removing…: a held button that keeps its name reads as one that did
            nothing (flows/team.md, "Pause everyone", Loading; item 359). */}
        <button type="button" className="btn danger solid" disabled={p.ui.busy || offline} onClick={p.onPause} data-testid="pause-confirm">
          {p.ui.busy ? t("pause.pausing") : t("pause.button")}
        </button>
        {/* The safe answer has the focus, so a stray Enter keeps the team working. */}
        <button type="button" className="btn" autoFocus onClick={p.onKeep} data-testid="pause-keep">
          {t("pause.keep")}
        </button>
      </div>
    </div>
  );
}


/** Choosing who is on the team (item 237e): the owner removes a member through the shared removal approval, and adds one from a
 *  template (AddMember.tsx). The removal's question is this page's; what it settled is a toast with Undo. */
export interface TeamRosterProps {
  /** a member being added or removed, or a removal settling: every button waits */
  busy: boolean;
  /** the connection is down: the question that is open holds its Remove, since a press could only fail (Keep and Escape stay) */
  offline?: boolean;
  /** the member whose removal is being asked about */
  removing: { name: string; displayName: string } | null;
  onRemove: () => void;
  onKeep: () => void;
}

/** What Add does on this page: the three places that offer it (the top bar's button, the Add a member tile and the suggested roles
 *  of a team of Manut alone) share the one answer for whether it can be pressed. */
export interface TeamAddProps {
  /** why Add cannot be pressed now ("You're offline", "Practice has a fixed team"), or null when it can */
  why: string | null;
  /** the ready roles the runtime offers, not on the team yet: a team of Manut alone suggests them */
  suggestions: { name: string; displayName: string; description: string }[];
  /** opens the dialog, already on a role the person chose (a suggestion), or on its first step */
  onOpen: (template?: string) => void;
}

/** The question before a member leaves the team, as the People page asks before a helper does: it names the member, says what
 *  stays, and the safe answer holds the focus. `jobs` are the member's running jobs, as the team's last read has them (Pause everyone's
 *  question is drawn from the same read). Where the runtime stops running jobs on pause and removal (`holds !== "routines"`, item 359b),
 *  the question names up to three jobs and says removing stops them at the next safe point, what has gone out stays out and waiting
 *  requests end. On an older API (`holds === "routines"`), it keeps the honest fallback saying removing does not stop them and how to
 *  stop a job first. */
function RemoveQuestion({ r, jobs, holds }: { r: TeamRosterProps; jobs: readonly PausedJob[]; holds?: TeamState["holds"] }) {
  if (!r.removing) return null;
  const name = r.removing.displayName;
  const shown = jobs.slice(0, REMOVE_JOBS_SHOWN);
  const more = jobs.length - shown.length;
  const words = removeBusyWords(holds);
  const note = holds === "routines" ? t(words.note, { keep: t("team.members.keep", { name }), stop: t("job.stop") }) : t(words.note);
  return (
    <div className="dialog u5-remove-dialog" role="dialog" aria-labelledby="team-remove-title" onKeyDown={(e) => e.key === "Escape" && r.onKeep()} data-testid="team-remove-dialog">
      <h3 id="team-remove-title">{t("team.members.removeQ", { name })}</h3>
      {jobs.length === 0 ? (
        <p>{t("team.members.removeBody", { name })}</p>
      ) : (
        <>
          <p data-testid="team-remove-busy">{t(words.lead(jobs.length), { name, n: jobs.length })}</p>
          {/* the list the pause question's lines use: a plain list in the dialog */}
          <ul className="gone" data-testid="team-remove-jobs">
            {shown.map((j) => (
              <li key={j.id}>{j.title}</li>
            ))}
            {more > 0 && <li>{t("team.members.removeBusyMore", { n: more })}</li>}
          </ul>
          <p>{t(words.body, { name })}</p>
          <p className="mut small">{note}</p>
        </>
      )}
      {r.offline && (
        <p className="mut small" role="status" data-testid="team-remove-offline">
          {t("team.why.offline")}
        </p>
      )}
      <div className="chips">
        <button type="button" className="btn danger solid" disabled={r.busy || !!r.offline} onClick={r.onRemove} data-testid="team-remove-confirm">
          {r.busy ? t("team.removing") : t("team.members.removeYes", { name })}
        </button>
        <button type="button" className="btn" autoFocus onClick={r.onKeep} data-testid="team-remove-keep">
          {t("team.members.keep", { name })}
        </button>
      </div>
    </div>
  );
}


/** Tells the person, politely and once, when a member's status changes: "Mali: Working". Nothing is said as the page opens, which lasts
 *  until the jobs were first read (`reading`): before that nobody's status is known, and learning it is not a change. A member that
 *  appears or goes is the toast's to say, and a check that failed is not said for each member (teamTiles.ts `statusChanges`). The words go
 *  into one live region that is already on the page. */
function TeamSay({ rows, reading }: { rows: readonly { name: string; displayName: string; description: string; status: MemberStatus }[]; reading: boolean }) {
  const seen = useRef<Map<string, MemberStatus> | null>(null);
  // Each announcement is a new element of the region: a region whose text does not change says nothing, so one that repeats the one
  // before (the same words twice) would not be heard the second time (CodeRabbit, 5 Dec 2026).
  const [said, setSaid] = useState<{ n: number; text: string }>({ n: 0, text: "" });
  useEffect(() => {
    if (reading) return;
    const { seen: now, changed } = statusChanges(seen.current, rows);
    seen.current = now;
    if (changed.length) setSaid((s) => ({ n: s.n + 1, text: saidChanges(changed.map((r) => ({ ...r, status: tileWord(r.status) })), sameNames(rows)) }));
  }, [rows, reading]);
  return (
    <div role="status" aria-live="polite" className="vh" data-testid="team-say">
      {said.n > 0 && <span key={said.n}>{said.text}</span>}
    </div>
  );
}


/** Concise summary line above the tiles (U5 Team screen): member count, active/waiting counts, and paused status. */
function TeamSummary({ members, paused }: { members: readonly TeamRow[]; paused: boolean }) {
  if (members.length === 0) return null;
  const working = members.filter((m) => m.status === "working").length;
  const waiting = members.filter((m) => m.status === "needs").length;
  return (
    <p className="u5-summary" data-testid="team-summary">
      <span>{members.length === 1 ? t("team.summary.members1") : t("team.summary.members", { n: members.length })}</span>
      {working > 0 && (
        <>
          <span className="u5-summary-dot" aria-hidden="true" />
          <span>{t("team.summary.working", { n: working })}</span>
        </>
      )}
      {waiting > 0 && (
        <>
          <span className="u5-summary-dot" aria-hidden="true" />
          <span>{t("team.summary.waiting", { n: waiting })}</span>
        </>
      )}
      {paused && <span className="u5-summary-paused">{t("team.summary.paused")}</span>}
    </p>
  );
}

export function TeamView({
  members,
  pause,
  menu = null,
  onMenu,
  error,
  nowMs,
  helped = null,
  onNeeds,
  roster,
  joined = null,
  saved = false,
  reading = false,
  load: loadState = "ready",
  asOf = null,
  skeleton = 3,
  onRetry,
  add: addIn,
  people,
  characters,
  tints,
}: {
  members: TeamRow[];
  /** the member just added to the team: its face waves once, while it has nothing else to show (item 322) */
  joined?: string | null;
  /** a look was just saved: the flow's toast, Saved */
  saved?: boolean;
  /** the first read of the jobs is on its way, so no member's status is known yet and none is said aloud as a change */
  reading?: boolean;
  pause?: TeamPauseProps;
  /** removing a member, where the runtime lets the owner choose the team */
  roster?: TeamRosterProps;
  /** Add a member: the top bar's button, the tile and the suggested roles; none for a person who only helps (no Add) */
  add?: TeamAddProps;
  /** the People section under the tiles (TeamPeople.tsx); none for a person who only helps */
  people?: ReactNode;
  /** custom characters roster rendered inside the centered page column */
  characters?: ReactNode;
  /** validated allow-listed hex tint per member from their active look */
  tints?: ReadonlyMap<string, string>;
  /** how reading the team stands (teamTiles.ts `teamLoad`) */
  load?: TeamLoad;
  /** when the team was last read (ms), for the offline line */
  asOf?: number | null;
  /** how many tiles the skeleton draws: the count the grid had last time */
  skeleton?: number;
  /** Try again, on the error */
  onRetry?: () => void;
  /** The shop shown, when the person only helps there: its team and Pause everyone are its owner's, so the page lists Buddy,
   *  who holds what waits for them, and says whose the rest is. Pause is never offered for it. */
  helped?: Pick<ShopRow, "name" | "owner"> | null;
  /** opens Needs you, from the words a helper's shop shows */
  onNeeds?: () => void;
  /** the time the lines are told against (ms); the clock when not given */
  nowMs?: number;
  /** the member whose menu is open */
  menu?: string | null;
  /** opens a member's menu, or closes the open one (null) */
  onMenu?: (name: string | null) => void;
  /** why the last action was not taken, in the runtime's own words */
  error?: string | null;
}) {
  // A person who only helps at the shop has no Add: choosing the team is its owner's, so the view leaves it out whatever it is given.
  const add = helped ? undefined : addIn;
  const state = pause?.state.kind === "ready" ? pause.state.value : null;
  const paused = !!state?.paused;
  const loading = pause?.state.kind === "loading";
  const offline = loadState === "offline";
  const acts = teamActs({ pause, members, add, state, paused, loading, offline });
  const now = nowMs ?? pause?.nowMs ?? Date.now();
  const twice = sameNames(members);
  // The lead, then who waits, then who works, over eight members; the order the team is listed in otherwise.
  const ordered = orderTiles(members);
  const notice = teamNotice(error, saved);
  const grid = teamGrid({ members, ordered, add, ctx: { menu, joined, now, twice, offline, tints, onMenu } });
  // A team of Manut alone: three roles to start with, each opening the dialog on that role.
  const suggest = suggestedRoles({ members, add });
  // The flow's Error: the team did not load, the members are still working, and Try again. Alone when there are no tiles to show, and
  // above the tiles when the members are known and only the team's own read was refused (teamTiles.ts `teamLoad`, "unread").
  const loadError = loadErrorBanner(onRetry);
  const states =
    loadState === "error" ? (
      loadError
    ) : loadState === "loading" ? (
      <TeamSkeleton count={skeleton} />
    ) : (
      <>
        {offline && (
          <div className="tt-note">
            <Banner tone="warn" icon={<Icon name="clock" />} say={offlineLine(asOf)} testId="team-offline">
              {offlineLine(asOf)}
            </Banner>
          </div>
        )}
        {loadState === "unread" && <div className="tt-note">{loadError}</div>}
        {members.length ? (
          <>
            <TeamSummary members={members} paused={paused} />
            {grid}
            {suggest}
          </>
        ) : helped ? null : (
          <Empty icon={<MenuIcon row="team" />} title={t("team.emptyTitle")} text={t("team.emptyText")} testId="team-empty" />
        )}
      </>
    );

  if (!pause || helped)
    return (
      <MenuPageFrame page="team" title={t("menu.myTeam")}>
        <div className="pane">
          {notice}
          {states}
          {helped && <OwnersOnly shop={helped} screen="team" icon={<MenuIcon row="team" />} onNeeds={onNeeds} />}
          {characters}
        </div>
        <TeamSay rows={members} reading={reading} />
      </MenuPageFrame>
    );
  return (
    <MenuPageFrame page="team" title={t("menu.myTeam")} acts={acts || undefined}>
      <div className="teamp tp">
        <div className="pane">
          {pause.ui.error && (
            <div className="banner err" role="alert" data-testid="pause-error">
              {pause.ui.error}
            </div>
          )}
          {state && !paused && pause.ui.ask && <PauseQuestion p={pause} state={state} offline={offline} />}
          {state && !paused && pause.ui.back && (
            <div className="banner ok" role="status" data-testid="pause-back">
              {t("pause.back")}
            </div>
          )}
          {notice}
          {roster && <RemoveQuestion r={roster} jobs={state && roster.removing ? jobsOfMember(state.running, roster.removing.name) : []} holds={state?.holds} />}
          {states}
          {state && paused && loadState !== "error" && loadState !== "loading" && <PauseSide p={pause} state={state} />}
          {people}
          {characters}
        </div>
      </div>
      <TeamSay rows={members} reading={reading} />
    </MenuPageFrame>
  );
}

/** My team for the shop shown. A team is a shop's, and the runtime's team ops name no shop (they act on the one it shows), so another shop
 *  is another page: a switch starts it afresh, loading, with no menu, question or dialog left open about the shop that was left, and
 *  reads the team of the one now shown (CodeRabbit, 5 Dec 2026). */
export function TeamPage() {
  const shop = useStore().shops.current;
  return <ShopTeam key={shop ?? ""} shop={shop} />;
}

function ShopTeam({ shop }: { shop: string | null }) {
  const s = useStore();
  const [state, setState] = useState<Load<TeamState>>(LOADING);
  const [ui, dispatch] = useReducer(pauseReduce, PAUSE_START);
  const [menu, setMenu] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What an operation of this page found (Pause, Resume, Add, Remove): the team as the runtime has it after the change. It outranks every
  // read of the team still on its way, here and in the banner, so a slow read cannot put an older team back (pages/pauseShared.ts).
  // `order` is the operation's place from when it was sent (`sharedPause.issue`): an answer older than one already settled, of this kind of
  // operation or the other, is not drawn (CodeRabbit on #546).
  const settled = (next: TeamState, order?: number) => {
    if (sharedPause.settle(next, shop, order)) setState({ kind: "ready", value: next });
  };
  // A press anywhere but the open menu and its button closes it. The focus goes to the first entry as the menu opens and
  // back to its button when it closes, unless the person has already put it somewhere else.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (menu) document.querySelector<HTMLElement>(`[data-testid="team-menu-${menu}"] button:not([aria-disabled="true"])`)?.focus();
    else if (opened.current && (!document.activeElement || document.activeElement === document.body)) document.querySelector<HTMLElement>(`[data-testid="team-more-${opened.current}"]`)?.focus();
    opened.current = menu;
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest(`[data-testid="team-menu-${menu}"], [data-testid="team-more-${menu}"]`)) setMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menu]);
  // An action the runtime does not take (a new thread on the connected runtime, for now) says so in the runtime's words.
  const report = async (run: () => void | Promise<unknown>) => {
    setError(null);
    setError(await tryAction(getStore(), run));
  };
  // The runtime's jobs tell what a working member runs and when an idle member last finished one; the clock moves a running
  // turn's time on while a member works.
  const { jobs, read: jobsRead, reload: reloadJobs } = useJobList();
  const now = useNow(s.bots.some((b) => b.running || turnOf(s, b.name) !== null), 5_000);
  const pausedSince = state.kind === "ready" && state.value.paused ? state.value.since : null;
  // Choosing the team (item 237e), where the runtime offers it: the members' templates not on the team yet, offered by Add, and
  // Remove… in each member's menu but the lead's, through the shared removal approval.
  const templates = state.kind === "ready" ? state.value.templates : undefined;
  const [removing, setRemoving] = useState<{ name: string; displayName: string; intent: RemovalIntent } | null>(null);
  const [busy, setBusy] = useState(false);
  // The member just added, whose face waves once (item 322), until the next change of the team.
  const [joined, setJoined] = useState<string | null>(null);
  // "Just joined" and the wave are for the first moments: they go after a while, as the next change of the team would end them.
  useEffect(() => {
    if (!joined) return;
    const id = setTimeout(() => setJoined(null), JOINED_MS);
    return () => clearTimeout(id);
  }, [joined]);
  // The look editor (item 322) on the member it was opened for, and its Saved, until the next thing done here.
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // The Add dialog, open on its first step or on a role the person chose from a suggestion or from chat.
  const [adding, setAdding] = useState<{ template: string | null } | null>(null);
  // The member whose own page is open (item 237l): a tile opens it, Back returns to the grid with the focus on that tile.
  // When opened from a signed specialist reply (UX C03, #1157), Back returns to the source thread, exact message, scroll, and draft.
  // Kept outside the page (memberShown.ts, item 381a), since the side menu marks that member's row and its heading goes back to the grid.
  const viewing = useMemberShown(shop);
  const setViewing = useCallback((member: string | null) => showMember(shop, member), [shop]);
  useEffect(() => () => showMember(shop, null), [shop]);
  const viewed = useRef<string | null>(null);
  const lastViewedRow = useRef<{ name: string; displayName: string; role: string; status: MemberStatus } | null>(null);
  if (viewing) viewed.current = viewing;
  const specialistOrigin = useSpecialistOrigin(shop);
  const cachedPlace = useCachedHelperPlace(shop);
  const accessSnapshot = useMemo(
    () =>
      deriveStoreAccessSnapshot(
        { list: s.shops.list, current: s.shops.current, left: s.shops.left ?? [] },
        shop,
        { place: cachedPlace, nowMs: now },
      ),
    [s.shops, shop, cachedPlace, now],
  );
  const prevAccessRef = useRef<HelperAccessSnapshot | null>(null);
  const noticeTrackerRef = useRef(createNoticeTracker());
  const [accessNotice, setAccessNotice] = useState<AccessTransition | null>(null);
  useEffect(() => {
    if (!accessSnapshot) {
      prevAccessRef.current = null;
      return;
    }
    const transition = detectAccessTransition(prevAccessRef.current, accessSnapshot);
    prevAccessRef.current = accessSnapshot;
    const { tracker, notify } = recordNotice(noticeTrackerRef.current, transition, accessSnapshot);
    noticeTrackerRef.current = tracker;
    if (notify) setAccessNotice(notify);
    else if (accessSnapshot.role === "owner" && !accessSnapshot.left && !accessSnapshot.refreshFailed) {
      setAccessNotice(null);
    }
  }, [accessSnapshot]);
  useFocusBack(
    viewing !== null && specialistOrigin === null,
    () =>
      document.querySelector<HTMLElement>(`[data-testid="team-${viewed.current}"]`) ??
      document.querySelector<HTMLElement>(`[data-testid="team-char-open-${viewed.current}"]`),
  );
  // Members added with "Later" on the sign-in step in this session, plus the workspace's vault sign-ins so "Needs LINE" persists
  // across visits whenever a connection-backed member has no working sign-in.
  const [laterAdded, setLaterAdded] = useState<ReadonlySet<string>>(() => new Set());
  const [signIns, setSignIns] = useState<VaultSignIn[] | null>(null);
  const slot = useRef(new RemovalSlot()).current;
  // Leaving the page settles an open removal no and stops one whose approval is still being decided from being carried out.
  useEffect(() => () => slot.drop(), [slot]);
  const changeTeam = async (change: () => Promise<TeamState | null>) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    setJoined(null);
    try {
      const order = sharedPause.issue(shop);
      const next = await change();
      // Nothing changed: the owner pressed Keep while the removal was being approved, so it was never carried out.
      if (!next) return false;
      settled(next, order);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  // Pausing one member, or resuming it (the redesign's "Pause or remove one member"): Pause everyone's hold for that member alone, asked
  // of the runtime with nothing asked of the person first, since it sends, posts, pays and deletes nothing and takes nothing back. Its
  // asks stay in Needs you, answerable. What the runtime refused is said with the member's name and the runtime's own words, which say
  // whether anything changed (a change with no answer is read again, never sent again).
  const pauseOne = async (name: string, displayName: string, paused: boolean) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const order = sharedPause.issueMember(shop);
      const next = await (paused ? s.teamResumeMember(name) : s.teamPauseMember(name));
      // An answer older than one already settled is not drawn: it would put back a team without the newer hold.
      if (sharedPause.settleMember(next, shop, order)) setState({ kind: "ready", value: next });
      // Resuming one member while Pause everyone is still on does not put it back to work, so the toast must not say it did.
      sayToast(t(paused ? (next.paused ? "team.pauseOne.resumedHeld" : "team.pauseOne.resumed") : "team.pauseOne.paused", { name: displayName }));
    } catch (e) {
      const why = e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e);
      setError(t(paused ? "team.pauseOne.resumeFailed" : "team.pauseOne.failed", { name: displayName, why }));
    } finally {
      setBusy(false);
    }
  };
  const askRemove = (name: string, displayName: string) => {
    const intent = new RemovalIntent({
      open: () => s.teamRemoval(name),
      decide: async (approval, approve) => { await s.teamRemovalDecision(approval, approve); },
    });
    slot.hold(intent);
    setRemoving({ name, displayName, intent });
  };
  // A shop the person only helps at: its team is its owner's, so it is never read here, never paused from here, and no look
  // in it is changed from here.
  const helped = helpedShop(s.shops);
  const openLook = (name: string) => {
    setError(null);
    setSaved(false);
    setEditing(name);
  };
  // The editor gives the focus back to what held it as it opened, which was the menu entry that is gone with the menu, so the
  // member's More button takes it: the keyboard carries on from the row it was on. That waits for the editor to be gone: while
  // it is open it keeps the focus inside itself, and would take back a focus moved out from here. React runs the editor's
  // cleanups before this page's effects, so by then nothing holds the focus unless the editor put it back somewhere itself.
  const lookBack = useRef<string | null>(null);
  useEffect(() => {
    const name = lookBack.current;
    if (editing || !name) return;
    lookBack.current = null;
    if (!document.activeElement || document.activeElement === document.body) {
      const target =
        document.querySelector<HTMLElement>('[data-testid="member-edit-look"]') ??
        document.querySelector<HTMLElement>(`[data-testid="team-more-${name}"]`);
      target?.focus();
    }
  }, [editing]);
  const closeLook = (didSave: boolean) => {
    lookBack.current = editing;
    setEditing(null);
    setSaved(didSave);
  };
  const online = s.conn === "open";
  const unsure = s.shops.switching !== null;
  // How the read of the team stands, plus per-member last-live timestamps so each tile can show its own "As of HH:MM" offline.
  const lastLive = useRef<number | null>(null);
  const memberSeen = useRef<Map<string, number>>(new Map());
  if (online) {
    const liveAt = Date.now();
    lastLive.current = liveAt;
    for (const b of s.bots) {
      if (b.status !== "offline") memberSeen.current.set(b.name, liveAt);
    }
  }
  // Read the workspace's vault sign-ins once online for owned shops so tiles can show a persistent "Needs LINE" / "Needs a sign-in"
  // prompt with a direct Connect button. Fails silently on runtimes without connections.list (such as the E2E loopback bridge).
  const connReads = useRef(0);
  useEffect(() => {
    if (helped || !online || unsure || runtimeKind() === "websocket") return;
    let live = true;
    const gen = ++connReads.current;
    const own = createRuntime();
    void (async () => {
      try {
        if (own.status !== "open") {
          await own.connect().catch(() => undefined);
        }
        if (!live || connReads.current !== gen) return;
        const res = await own.request("connections.list", {});
        if (!live || connReads.current !== gen) return;
        if (shop === null || res.shop === shop || res.shop === null) {
          setSignIns(res.signIns);
        } else {
          setSignIns(null);
        }
      } catch {
        // Clear any earlier read so a failed refresh falls back to unknown instead of showing stale sign-in coverage.
        if (live && connReads.current === gen) {
          setSignIns(null);
        }
      } finally {
        own.close();
      }
    })();
    return () => {
      live = false;
      own.close();
    };
  }, [helped, online, unsure, shop]);
  // The members the team's state lists: a tile that is not one of them (a standalone profile) is on the page but not on the team.
  const listed = state.kind === "ready" ? state.value.members : [];
  // Who the owner paused alone: absent where the runtime cannot pause one member, and then each Pause is drawn with that reason.
  const pausedMembers = state.kind === "ready" ? state.value.pausedMembers : undefined;
  const drawnRows = teamRows(s, { jobs, jobsRead, pausedSince, pausedMembers });
  // The names the tiles use: the removal's question, and the toast and Undo after it, call a member as its tile does, so of two members
  // called Nok the question names "Nok · Books" and not a Nok that could be either. The approval still names the member by its id
  // (CodeRabbit, 5 Dec 2026).
  const twice = sameNames(drawnRows);
  const rows = drawnRows.map((r) => {
    const lead = !!r.lead;
    const own = (r.menu ?? []).map((item) => ({ ...item, run: () => report(item.run) }));
    const missingSignIn = !helped ? memberNeedsSignIn(r.name, signIns, laterAdded) : null;
    const asOf = memberSeen.current.get(r.name) ?? lastLive.current;
    return {
      ...r,
      // a tile opens the member's own page; Message there opens the chat the tile used to (item 237l)
      open: () => {
        clearSpecialistOrigin(shop);
        setViewing(r.name);
      },
      ...(missingSignIn ? { needsSignIn: missingSignIn, onConnect: () => s.openPage("customize", { tab: "connections" }) } : {}),
      ...(asOf !== null ? { asOf } : {}),
      menu: memberMenu({
        own,
        look: r.name !== BUDDY && !helped ? () => openLook(r.name) : null,
        pause: lead || helped ? null : {
          paused: pausedMembers?.[r.name] !== undefined,
          // Only a member the team lists can be paused alone: a tile that is not on the team (a standalone profile) is not the runtime's to hold.
          run: pausedMembers && listed.includes(r.name) ? () => void pauseOne(r.name, tileName(r, twice), pausedMembers[r.name] !== undefined) : null,
        },
        remove: removable({ templates, lead, name: r.name, members: listed }) ? () => askRemove(r.name, tileName(r, twice)) : null,
        offline: !online,
      }),
    };
  });
  // Undo for a removal: the member comes back from its template, which is all a removal ever took away, and only in the shop that
  // removed it (addMemberRules.ts `undoRemoval`). It is the toast's, so it still works after the person has left this page; a refusal,
  // or a press made after another shop was shown, is said by a toast of its own.
  const undoRemove = async (name: string, displayName: string) => {
    const order = sharedPause.issue(shop);
    const done = await undoRemoval({ member: name, shop, viewing: () => getStore().getState().shops.current, add: getStore().actions.teamAdd });
    if (done.kind === "restored") {
      settled(done.team, order);
      setJoined(name);
      sayToast(t("team.members.restored", { name: displayName }));
    } else if (done.kind === "elsewhere") {
      // The toast that was pressed is gone, and the words promise the way back: they carry an Undo of their own, for the same removal and
      // under the same key, so it works once the person has switched back to the shop that made it (CodeRabbit, 5 Dec 2026).
      sayToast(t("team.undoElsewhere", { name: displayName }), () => void undoRemove(name, displayName), undoKey(shop, name));
    } else if (done.kind === "switching") {
      // Refused before it went out, while a switch of shops was on its way: the same Undo again, under the same key, for a moment later; it
      // looks at the shop shown again before it asks anything (CodeRabbit, 5 Dec 2026).
      sayToast(t("team.undoSwitching", { name: displayName }), () => void undoRemove(name, displayName), undoKey(shop, name));
    } else if (done.kind === "unsure") {
      // The member may be back: the toast says to look, not to add the member again (CodeRabbit, 5 Dec 2026).
      sayToast(t("team.undoUnsure", { name: displayName }));
    } else sayToast(t("team.undoFailed", { name: displayName }));
  };
  const roster: TeamRosterProps | undefined = templates && {
    busy,
    offline: !online,
    removing,
    onRemove: () => {
      // a question that was open when the connection went is not answered into it, whatever the button's state (CodeRabbit, 5 Dec 2026)
      if (!removing || !online) return;
      const { name, displayName, intent } = removing;
      let after: TeamState | null = null;
      void changeTeam(async () => {
        // Only while this very dialog is still the open one: another member's dialog, or leaving the page, ends it.
        const went = await intent.perform(() => slot.isCurrent(intent), async (approval) => { after = await s.teamRemove(name, approval.id); });
        if (!after && !went) return null;
        if (!after) throw new Error(t("rt.change.noReply"));
        return after;
      }).then((ok) => {
        if (!ok) return;
        // Only what is still this removal's: while it was carried out the owner may have opened the question for another member, whose
        // approval the slot holds now and whose dialog is the open one, and those stay (CodeRabbit, 5 Dec 2026).
        slot.clear(intent);
        setRemoving((open) => leftOpen(open, intent));
        // The removal deleted nothing, so Undo is the member added again from its own template, for as long as the toast holds it. It is
        // the last removal's alone: an older Undo for this member in this shop leaves the shelf as this one comes (CodeRabbit, 5 Dec 2026).
        sayToast(t("team.members.removed", { name: displayName }), () => void undoRemove(name, displayName), undoKey(shop, name));
      });
    },
    onKeep: () => {
      slot.drop();
      setRemoving(null);
    },
  };
  // The team's state is read when the page opens and again whenever a member is paused or resumed, from anywhere, and when
  // the switcher shows another shop.
  const held = s.bots.map((b) => (b.paused ? b.name : "")).join();
  // Who is on the team too: the templates offered are the ones nobody on it already is, so a change of members between two
  // unpaused teams must read them again (CodeRabbit, 4 Dec 2026).
  const memberKey = s.bots.map((b) => b.name).join();
  const [reads, setReads] = useState(0);
  // The connection too, so the team is read when it opens and not while it is down: a read that failed for want of the connection is made
  // again when it returns, and a read that was on its way when it dropped is let go, so neither replaces a team that is ready with "could
  // not read" (CodeRabbit, 5 Dec 2026). A read that failed with the connection open is the page's Try again, not a loop.
  // And a switch of shops whose end the app has not seen: the runtime may show the other shop meanwhile, so the team is read once the shop is
  // known again, and a read on its way as the switcher was pressed is let go (state/createStore.ts `whileShown`, CodeRabbit, 5 Dec 2026).
  // A change of the team's own Pause everyone moves none of the dependencies below, so the host's word of it reads the team again.
  const teamHeard = useTeamReread(getStore().actions.onBridgeEvent);
  useEffect(() => {
    if (helped || !online || unsure) return;
    let live = true;
    const at = sharedPause.mark(shop);
    // The shared team as the read begins: one put there while it is out (the banner's read) stands in for a read of the page's own that fails.
    const seen = sharedPause.get(shop);
    void load(() => getStore().actions.teamState()).then((r) => {
      if (!live) return;
      // An operation that answered while this read was on its way, or the banner's read, may be newer than what this read says; and the banner
      // over every page learns what the page read in this same step, never later from what was drawn (pauseShared.ts `pageReadDone`).
      const next = pageReadDone(r, at, seen);
      if (next) setState(next);
    });
    return () => {
      live = false;
    };
    // `helped` is read by its id: a new object for the same shop reads nothing again. `reads` is Try again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, memberKey, helped?.id, reads, teamHeard, online, unsure]);
  // Whatever the page learns of the team, the banner over every page learns with it: a read in the step that checks it is still the newest
  // word (above), an operation by `settled`. And the other way: what another place settles or reads for this shop's team, the banner's Resume above all, is the team as the runtime
  // has it, and the page takes it. A pause that holds routines alone flags no member, so no flag changes to make the page read again, and it
  // would go on showing Resume and the paused details after the banner had resumed the team (CodeRabbit, 5 Dec 2026).
  const shared = useSharedPause(shop);
  useEffect(() => {
    // The shared place as it is now, not as this render saw it: when the page's own team has changed too, the effect above has just put it
    // there, and the older team this render saw would be handed back to the page, for that effect to put there again, for ever. Practice's
    // Pause everyone did exactly that, until the page said it did not load.
    // A read of the page's own that failed is replaced as well (pauseShared.ts `adoptShared`).
    const latest = adoptShared(state, sharedPause.get(shop));
    if (latest) setState({ kind: "ready", value: latest });
    // only when the shared team changes: the page's own state is copied out above, and taking it back on every change of that would loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);

  // The team's own read, refused on an open connection in a way that asking again may mend, is Try again's too: the tiles stay, since the
  // members are the store's and are still working (CodeRabbit, 5 Dec 2026). A runtime with no team ops says the same on every try.
  // The jobs' read is part of the team's: when it failed the tiles say Couldn't check, and Try again asks for them again (item 381a).
  const retry = (state.kind === "unavailable" && mendsByRetry(state.code)) || jobsRead === "failed";
  const loadState = teamLoad({ conn: s.conn, read: s.hello !== null, members: s.bots.length, retry });
  // What the skeleton keeps of this team for next time.
  const count = rows.length;
  useEffect(() => keepTileCount(count), [count]);
  const [skeleton] = useState(() => lastTileCount());

  // The command palette offers Pause everyone while this page offers it: the button's own question, nothing more.
  const offersPause = !helped && rows.length > 0 && !(state.kind === "ready" && (state.value.paused || state.value.members.length === 0)) && state.kind !== "loading" && !ui.busy && online;
  const askPause = () => (state.kind === "unavailable" ? dispatch({ type: "failed", message: state.message }) : dispatch({ type: "ask" }));
  const askRef = useRef(askPause);
  askRef.current = askPause;
  // The question lives in the grid: from a member's page the palette's Pause goes back to the grid first, so it is seen (CodeRabbit on #849)
  const pausePlace = useMemo(() => (offersPause ? { ask: () => (setViewing(null), askRef.current()) } : null), [offersPause, setViewing]);
  usePlace("pause", pausePlace);
  // Pause everyone asked for from Settings › Security (item 359) is this same question, opened through this same place: Security has no way
  // to pause of its own and the pause is still pressed here. The ask is read once, at the first moment the page can say what it offers (a read
  // that is on its way is waited for, and so is a switch of workspaces, which holds that read and may end showing another team), and is gone
  // after that whether the question opened or not: a pause that is not offered now (paused already, nobody to pause, offline, a person who
  // only helps) must not open its question later on a quiet moment. An ask for another shop is left for the switch to clear
  // (`shop.switched`).
  const pauseAsk = s.ui.pauseAsk;
  const readingTeam = !helped && online && (unsure || state.kind === "loading");
  useEffect(() => {
    if (!pauseAsk || pauseAsk.shop !== shop || readingTeam || loadState === "loading") return;
    s.clearPauseAsk();
    pausePlace?.ask();
    // `s` is the store handle; `pausePlace` follows what the page offers now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pauseAsk, shop, readingTeam, loadState, pausePlace]);
  // An ask this page never got to read (it was left first) is not kept for a later visit.
  useEffect(() => () => getStore().actions.clearPauseAsk(), []);
  // A member found by name in the command menu opens their page here (item 359; the flow's "⌘K, then type a member's name"), read once. It
  // needs no read of the team: the page is drawn from the members the store lists, which are the ones the menu found them among. It is taken
  // whether or not the page could open (a person who only helps has no members here, and the menu opens their chat), so an ask that could not
  // be met opens nothing on a later quiet moment. An ask for another shop is left for the switch to clear, as the pause ask is.
  // When opened via a signed specialist reply (UX C03, #1157), allow opening even for a removed specialist (history view) or restricted helper.
  const memberOpen = s.ui.memberOpen;
  useEffect(() => {
    if (!memberOpen || memberOpen.shop !== shop) return;
    s.clearMemberOpen();
    const origin = activeSpecialistOrigin(shop);
    const fromSignedReply = origin !== null && origin.signedMemberId === memberOpen.bot;
    if (fromSignedReply || (!helped && rows.some((r) => r.name === memberOpen.bot))) {
      setViewing(memberOpen.bot);
    }
    // `s` is the store handle, and `rows` and `helped` are read as this draw has them, which is the draw the ask arrived in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberOpen, shop]);
  useEffect(() => () => getStore().actions.clearMemberOpen(), []);
  // Picks a currently laid-out element so narrow-viewport focus recovery lands on the visible overflow trigger when desktop buttons are hidden.
  const visibleEl = (selector: string): HTMLElement | null => {
    const el = document.querySelector<HTMLElement>(selector);
    return el && el.getClientRects().length > 0 ? el : null;
  };
  // Keep working, Keep and Esc give the keyboard back to the button that asked; an answer that settled (Pause, Remove) leaves no button
  // to give it to, and nothing is moved.
  const pauseAsking = ui.ask && !(state.kind === "ready" && state.value.paused);
  useFocusBack(pauseAsking, () =>
    visibleEl('[data-testid="pause-open"]') ??
    visibleEl('[data-testid="team-top-menu-open"]') ??
    document.querySelector<HTMLElement>('[data-testid="pause-open"], [data-testid="team-top-menu-open"]'),
  );
  const removingName = removing?.name ?? null;
  const removeFrom = useRef(removingName);
  if (removingName) removeFrom.current = removingName;
  useFocusBack(removingName !== null, () => document.querySelector<HTMLElement>(`[data-testid="team-more-${removeFrom.current}"]`));

  const run = async (resuming: boolean) => {
    // the question can be open when the connection goes: nothing is sent into it (CodeRabbit, 5 Dec 2026)
    if (!online) return;
    dispatch({ type: "begin" });
    const order = sharedPause.issue(shop);
    const step = await pauseStep(() => (resuming ? s.teamResume() : s.teamPause()), resuming);
    if (step.state) settled(step.state, order);
    dispatch(step.action);
  };

  // Add, for an owner: the ready roles not on the team yet, and why it cannot be pressed (the runtime lets the owner choose the
  // team only where it gave templates; adding reaches the runtime, so it waits for a connection; and a plan member limit holds Add
  // once reached).
  const offer: AddMemberOffer = addMemberOffer({
    templates,
    unread: state.kind !== "ready",
    online,
    names: s.bots.map((b) => b.display_name),
    renames: can("rename"),
    ...(state.kind === "ready" ? { memberCount: state.value.members.length, ...(state.value.memberLimit !== undefined ? { memberLimit: state.value.memberLimit } : {}) } : {}),
  });
  // Consume an Add-from-chat draft once the workspace's team state is ready, pre-filling the matched role (or falling back to the
  // role step when that role is already on the team). Never adds silently.
  const addDraft = s.ui.addMemberDraft;
  useEffect(() => {
    if (!addDraft || helped || state.kind !== "ready") return;
    if (addDraft.shop !== shop) return;
    s.clearAddMemberDraft();
    if (offer.why) {
      // the grid says why adding is not offered; a member's page does not, so the page goes back to the grid to show it. The reason sits
      // in the Add tile, which focus does not reach, so it is also said in the toasts' polite region (CodeRabbit on #915).
      sayToast(offer.why);
      setViewing(null);
      return;
    }
    const wanted = addDraft.template && offer.roles.some((r) => r.name === addDraft.template) ? addDraft.template : null;
    // Focus the visible team Add trigger (or phone overflow menu button) before opening so `useDialogFocus` returns focus cleanly on Escape/Close.
    const opener =
      visibleEl('[data-testid="team-add-open"]') ??
      visibleEl('[data-testid="team-top-menu-open"]') ??
      document.querySelector<HTMLElement>('[data-testid="team-add-open"], [data-testid="team-top-menu-open"]');
    opener?.focus();
    setAdding({ template: wanted });
    // `s` is the store handle; `offer.roles` and `offer.why` follow `state`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addDraft, helped, state.kind, shop, offer.why]);
  const add: TeamAddProps | undefined = helped
    ? undefined
    : {
        why: offer.why,
        suggestions: offer.roles.map((r) => ({ name: r.name, displayName: r.displayName, description: r.role })),
        onOpen: (template) => setAdding({ template: template ?? null }),
      };

  const viewedRow = viewing ? rows.find((r) => r.name === viewing) : undefined;
  const activeOrigin = viewing && specialistOrigin?.signedMemberId === viewing ? specialistOrigin : null;
  const viewedMember = viewedRow
    ? { name: viewedRow.name, displayName: tileName(viewedRow, twice), role: viewedRow.description, status: viewedRow.status }
    : viewing && (activeOrigin || lastViewedRow.current?.name === viewing)
      ? {
          name: viewing,
          displayName: activeOrigin?.signedMemberName ?? lastViewedRow.current?.displayName ?? viewing,
          role: activeOrigin?.signedMemberRole ?? lastViewedRow.current?.role ?? "",
          status: "offline" as const,
        }
      : null;
  if (viewedMember) lastViewedRow.current = viewedMember;

  const returnToSourceThread = () => {
    setViewing(null);
    if (activeOrigin) returnToSource(activeOrigin, (bot) => void s.selectBot?.(bot));
  };

  const specialistPanel: MemberSpecialistPanel | null = viewedMember
    ? (() => {
        const teamPaused = state.kind === "ready" && state.value.paused;
        const leadName = memberName(s.bots, BUDDY);
        const history = resolveMemberHistoryState({
          memberId: viewedMember.name,
          memberDisplayName: viewedMember.displayName,
          origin: activeOrigin,
          bots: s.bots,
          jobs,
          teamPaused,
          pausedMembers,
          leadName,
        });
        const controls = resolveMemberControls({ access: accessSnapshot, historyKind: history.kind });
        const questions = resolveUnansweredQuestions({
          asks: selectAsks(s),
          memberId: viewedMember.name,
          shop,
          access: accessSnapshot,
          ownerName: accessSnapshot?.owner || helped?.owner,
        });
        return {
          origin: activeOrigin,
          history,
          questions,
          controls,
          access: accessSnapshot,
          accessNotice:
            accessNotice || accessSnapshot?.refreshFailed
              ? {
                  transition: accessNotice,
                  refreshFailed: accessSnapshot?.refreshFailed === true,
                  onReturn: () => {
                    if (activeOrigin) returnToSourceThread();
                    else s.openPage(accessNotice?.kind === "removed" ? "home" : "needs");
                  },
                }
              : null,
          onOpenLinkedJob: (id) => s.openJob?.(id),
          onReturnToThread: activeOrigin ? returnToSourceThread : undefined,
          onContactLead: () => {
            if (activeOrigin) clearSpecialistOrigin(shop);
            void s.selectBot?.(BUDDY);
          },
          onOpenQuestion: (askId) => {
            const match = selectAsks(s).find((a) => a.item.id === askId);
            if (match) void s.jumpToAsk?.(match.bot, match.item.id);
          },
        };
      })()
    : null;

  const charShop = shop ?? "";
  const { characters, failed: charactersFailed, reload: reloadCharacters } = useCharacterList(charShop);
  const activeCharacter = useActiveCharacter(charShop);
  const studioReq = useStudioRequest();
  const [studio, setStudio] = useState<{ open: boolean; editing: CharacterProfile | null }>({ open: false, editing: null });
  const [fromSentence, setFromSentence] = useState<{ open: boolean; initial: string }>({ open: false, initial: "" });
  // Close open one-sentence modal whenever workspace changes so it never retargets another shop mid-edit.
  useEffect(() => {
    setFromSentence({ open: false, initial: "" });
  }, [shop]);
  useEffect(() => {
    if (!studioReq) return;
    const req = consumeStudioRequest();
    if (!req) return;
    if (req.id) {
      const found = characters.find((c) => c.id === req.id) ?? null;
      setStudio({ open: true, editing: found });
    } else if (!helped) {
      setStudio({ open: true, editing: null });
    }
  }, [studioReq, characters, helped]);

  const viewedCharacter = viewing ? (characters.find((c) => c.id === viewing) ?? null) : null;
  const viewedCharacterId = viewedCharacter?.id ?? null;
  const handleUpdateCustomPower = useCallback(
    async (power: string, answer: "ask" | "never") => {
      if (!viewedCharacterId) return { ok: false, error: t("powers.notChanged") };
      try {
        const updated = await updateCharacterPower(charShop, viewedCharacterId, power, answer);
        if (!updated.ok) return { ok: false, error: t("powers.notChanged") };
        return { ok: true, never: updated.character.neverPowers ?? [] };
      } catch {
        return { ok: false, error: t("powers.notChanged") };
      }
    },
    [charShop, viewedCharacterId],
  );
  const closeFromSentence = useCallback(() => {
    setFromSentence({ open: false, initial: "" });
    queueMicrotask(() => {
      if (!document.activeElement || document.activeElement === document.body) {
        (
          document.querySelector<HTMLElement>('[data-testid="team-sentence-open"]') ??
          document.querySelector<HTMLElement>('[data-testid="team-add"]')
        )?.focus();
      }
    });
  }, []);
  const effectiveViewedMember = viewedMember ?? (viewedCharacter
    ? {
        name: viewedCharacter.id,
        displayName: viewedCharacter.name,
        role: viewedCharacter.role,
        status: "idle" as const,
      }
    : null);

  const charactersSection = (
    <section className="tc-sec" data-testid="team-characters-section">
      <div className="tc-head">
        <h2 className="tc-h">{t("char.section")}</h2>
        {!helped && (
          <div className="tc-head-acts">
            <Button
              kind="primary"
              onClick={() => setFromSentence({ open: true, initial: "" })}
              testId="team-sentence-open"
            >
              {t("msent.open")}
            </Button>
            <Button kind="secondary" onClick={() => setStudio({ open: true, editing: null })} testId="team-char-new">
              {t("char.new")}
            </Button>
          </div>
        )}
      </div>
      {/* a file that could not be opened is not a workspace with no characters: the ones read before stay under the note */}
      {charactersFailed && (
        <p className="tc-empty tc-failed" data-testid="team-char-failed">
          {t("char.loadFailed")}{" "}
          <Button kind="quiet" onClick={reloadCharacters} testId="team-char-retry">
            {t("team.load.retry")}
          </Button>
        </p>
      )}
      {characters.length === 0 ? (
        !charactersFailed && <p className="tc-empty">{t("char.empty")}</p>
      ) : (
        <div className="tc-grid">
          {characters.map((c) => {
            const active = activeCharacter?.id === c.id;
            const works = canCustomMemberWork(c);
            return (
              <div
                key={c.id}
                className={`tc-card${active ? " tc-card-active" : ""}`}
                data-testid={`team-char-card-${c.id}`}
              >
                <div className="tc-card-top">
                  <DrawnFace look={lookOf(c.look)} size={36} label={c.name} />
                  <div className="tc-card-meta">
                    <div className="tc-card-name">{c.name}</div>
                    <div className="tc-card-role">{c.role}</div>
                    <div className="tc-card-badge">
                      {works ? (
                        <>
                          <Tag tone="ok">{t("msent.canWorkTag")}</Tag>
                          <span className="tc-card-job" data-testid={`team-char-job-${c.id}`}>
                            {jobKindLabel(c.jobKind)}
                          </span>
                        </>
                      ) : (
                        <span data-testid={`team-char-talkonly-${c.id}`}>
                          <Tag tone="wait">{t("msent.talkOnlyTag")}</Tag>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="tc-card-acts">
                  <Button
                    kind="secondary"
                    onClick={() => setViewing(c.id)}
                    testId={`team-char-open-${c.id}`}
                  >
                    {t("msent.openPage")}
                  </Button>
                  <Button
                    kind="secondary"
                    onClick={() => setStudio({ open: true, editing: c })}
                    testId={`team-char-edit-${c.id}`}
                  >
                    {helped ? t("char.view") : t("char.edit")}
                  </Button>
                  <Button
                    kind={active ? "quiet" : "primary"}
                    onClick={() => {
                      setActiveCharacterId(charShop, c.id);
                      s.openManut();
                    }}
                    testId={`team-char-chat-${c.id}`}
                  >
                    {t("char.chatWith", { name: c.name })}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  const tints = new Map<string, string>(rows.map((r) => [r.name, lookIn(s, r.name).ground]));

  return (
    <>
      {effectiveViewedMember ? (
        <MemberPage
          shop={shop}
          switching={unsure}
          row={effectiveViewedMember}
          line={viewedCharacter ? null : (viewedRow?.line ?? null)}
          nowMs={now}
          tint={viewedCharacter ? lookOf(viewedCharacter.look).ground : lookIn(s, effectiveViewedMember.name).ground}
          onBack={returnToSourceThread}
          onMessage={() => {
            if (viewedCharacter) {
              setActiveCharacterId(charShop, viewedCharacter.id);
              s.openManut();
              return;
            }
            if (activeOrigin) clearSpecialistOrigin(shop);
            void s.selectBot?.(effectiveViewedMember.name);
          }}
          specialist={viewedCharacter ? null : specialistPanel}
          customMember={viewedCharacter}
          {...(viewedCharacter && !helped && canCustomMemberWork(viewedCharacter)
            ? { onUpdateCustomPower: handleUpdateCustomPower }
            : {})}
          {...(!viewedCharacter && effectiveViewedMember.name !== BUDDY && !helped ? { onEditLook: () => openLook(effectiveViewedMember.name) } : {})}
          {...(viewedCharacter && !helped
            ? { onEditCharacter: () => setStudio({ open: true, editing: viewedCharacter }) }
            : !viewedCharacter && effectiveViewedMember.name === BUDDY && !helped
              ? { onEditCharacter: () => setStudio({ open: true, editing: activeCharacter ?? null }) }
              : {})}
        />
      ) : (
        <TeamView
          members={rows}
          tints={tints}
          nowMs={now}
          menu={menu}
          onMenu={setMenu}
          error={error}
          helped={helped}
          joined={joined}
          saved={saved}
          reading={jobsRead === "loading"}
          load={loadState}
          asOf={lastLive.current}
          skeleton={skeleton}
          onRetry={() => {
            void s.reloadBots();
            setReads((n) => n + 1);
            reloadJobs();
          }}
          onNeeds={() => s.openPage("needs")}
          {...(roster ? { roster } : {})}
          {...(add ? { add } : {})}
          people={helped ? undefined : <TeamPeople />}
          characters={charactersSection}
          pause={{
            state,
            ui,
            nowMs: Date.now(),
            nameOf: (bot) => memberName(s.bots, bot),
            // A runtime that cannot say who is working cannot pause them either: its own "not yet" shows instead of a question.
            onAsk: askPause,
            onKeep: () => dispatch({ type: "keep" }),
            onPause: () => void run(false),
            onResume: () => void run(true),
            onOpenJob: (id) => s.openJob(id),
          }}
        />
      )}
      {editing && <LookEditor member={editing} onClose={() => closeLook(false)} onSaved={() => closeLook(true)} />}
      {studio.open && (
        <CharacterStudio
          shopId={charShop}
          initial={studio.editing}
          editable={!helped}
          onClose={() => setStudio({ open: false, editing: null })}
          onSaved={(savedChar) => {
            setActiveCharacterId(charShop, savedChar.id);
            setStudio({ open: false, editing: null });
            s.openManut();
          }}
          onDeleted={() => {
            setStudio({ open: false, editing: null });
          }}
        />
      )}
      {adding && (
        <AddMember
          offer={offer}
          first={adding.template}
          onClose={() => setAdding(null)}
          onStartFromScratch={helped ? undefined : () => {
            setAdding(null);
            setStudio({ open: true, editing: null });
          }}
          onCreateFromSentence={helped ? undefined : (sentence) => {
            setAdding(null);
            setFromSentence({ open: true, initial: sentence });
          }}
          // The team as the runtime has it the moment the member is on it, which is before the rename that may follow: a Pause or Resume
          // that answers while the rename is awaited then stands, and this older team does not put it back (CodeRabbit, 5 Dec 2026).
          onTeam={settled}
          onAdded={(name, displayName, later) => {
            setAdding(null);
            setJoined(name);
            // The member is back on this shop's team, so the Undo of its removal has nothing left to offer: pressed, it would add a member
            // that is there, and the owner would be told it could not be restored (CodeRabbit, 5 Dec 2026).
            withdrawToast(undoKey(shop, name));
            // The toast outlives this page and a switch of shops, and a bot is named by its id alone, so the action opens the member only in
            // the shop that added it: in another it would open a member of the same name there (CodeRabbit, 5 Dec 2026).
            sayToast(t("team.add.here", { name: displayName }), {
              say: t("team.add.joined", { name: displayName }),
              action: {
                label: t("team.add.firstJob"),
                run: () => {
                  if (getStore().getState().shops.current === shop) void s.selectBot(name);
                  else sayToast(t("team.add.firstJobElsewhere", { name: displayName }));
                },
              },
            });
            if (later) {
              setLaterAdded((prev) => new Set([...prev, name]));
              sayToast(t("team.add.later", { name: displayName }));
            }
          }}
        />
      )}
      {fromSentence.open && !helped && (
        <AddFromSentence
          shopId={charShop}
          existingNames={[...rows.map((r) => r.displayName), ...characters.map((c) => c.name)]}
          initialSentence={fromSentence.initial}
          onClose={closeFromSentence}
          onCreated={(created) => {
            setFromSentence({ open: false, initial: "" });
            setViewing(created.id);
          }}
        />
      )}
    </>
  );
}
