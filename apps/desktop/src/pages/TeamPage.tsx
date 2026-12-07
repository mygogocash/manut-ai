// My team: one page for the people who do the work and the people who help (item 327; the redesign's team flow, "See the team").
// A tile for each member, in the order the sidebar listed them (selectSidebarBots: pinned first, then as they joined), with its
// face, name, role and status as one word with a dot (never colour alone), and under it what the member is doing or what waits
// for the person. A tile opens the member's chat. The status is team.ts's, the tile's words are teamTiles.ts's; the faces are the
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
import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Banner, Button, Skeleton, Tag } from "@manut/ui-kit";
import { usePlace } from "../palette/places";
import { memberName } from "../lib/lead";
import "./mission.css";
import "./teamTiles.css";
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { helpedShop } from "../lib/shops";
import type { TeamState } from "../runtime/mission";
import { leftOpen, RemovalIntent, RemovalSlot } from "../runtime/removalIntent";
import { useNow } from "../elsewhere/useNow";
import { can } from "../runtime";
import type { JobRow } from "../runtime/mission";
import { getStore, selectAsks, selectSidebarBots, useStore, type Actions, type AppState } from "../state/store";
import { MenuIcon } from "../sidebar/menuIcons";
import { getRestarts, useRestart } from "../sidebar/restart";
import { AskLine } from "../sidebar/Needs";
import { RestartLine } from "../sidebar/RestartLine";
import { NewThreadIcon } from "../threads/NewThreadIcon";
import { Avatar } from "../ui";
import { sayToast, withdrawToast } from "../ui/toasts";
import { BUDDY, faceState } from "../ui/face";
import { LOADING, load, type Load } from "./load";
import { useFocusBack } from "./focusBack";
import { LookEditor } from "./LookEditor";
import { Empty, MenuPageFrame } from "./MenuPage";
import { OwnersOnly } from "./OwnersOnly";
import { goneOut, jobsLine, memberNames, pausedJobLine, PAUSE_START, pauseReduce, pauseStep, pauseWords, routinesLine, type PauseUi } from "./pause";
import { adoptShared, pageReadDone, sharedPause, useSharedPause } from "./pauseShared";
import { useJobs } from "./RecentWork";
import { asksOf, memberActions, memberStatus, tryAction, type MemberAction, type MemberMenuItem, type MemberStatus } from "./team";
import { teamLine, type TeamLine } from "./teamLine";
import {
  columnsOf,
  keepTileCount,
  lastTileCount,
  MANY_MEMBERS,
  memberMenu,
  mendsByRetry,
  nameKey,
  nextTile,
  offlineLine,
  orderTiles,
  removable,
  saidChanges,
  sameNames,
  teamLoad,
  TILE_TONE,
  tileDetail,
  tileName,
  tileSentence,
  tileWord,
  type TeamLoad,
  type TileDetail,
} from "./teamTiles";
import { Icon } from "../ui/icons";
import { AddMember, addMemberOffer, type AddMemberOffer } from "./AddMember";
import { undoKey, undoRemoval } from "./addMemberRules";
import { TeamPeople } from "./TeamPeople";

/** How long a member just added reads "Just joined" and its face waves, before the tile is as any other. */
const JOINED_MS = 30_000;

/** One member as its tile shows it. */
export interface TeamRow {
  name: string;
  displayName: string;
  /** what the member does ("Customer messages"), as the runtime describes it */
  description: string;
  status: MemberStatus;
  open: () => void;
  /** pinned to the top of the list */
  pinned?: boolean;
  /** the lead (Manut): it stays at the top of a big team, and can be neither paused alone nor removed */
  lead?: boolean;
  /** what the member's menu offers, in order; a tile without one has no More button */
  menu?: MemberMenuItem[];
  /** what the member is doing, what waits for them or why they are not at work (teamLine.ts); none for a tile that has nothing to add */
  line?: TeamLine | null;
  /** Look first, for a member whose ask waits: opens their chat on that ask */
  look?: () => void;
}

/** What the rows need from outside the store: whether the runtime can restart an agent, and how. */
export interface TeamRowOptions {
  /** the runtime's own `restart` capability when not given */
  canRestart?: boolean;
  /** restarts the agent that serves a member: the restart every other place that offers one uses when not given */
  restart?: (bot: string) => void;
  /** the runtime's jobs, which say what a working member runs and when an idle member's last job was; none when it has none to give */
  jobs?: readonly JobRow[];
  /** when Pause everyone began (seconds), while it holds */
  pausedSince?: number | null;
  /** each member the owner paused alone, with when it began (seconds) */
  pausedMembers?: Readonly<Record<string, number>>;
}

/** The rows for the listed members, each opening that member's chat, with the menu of what else can be done with them. */
export function teamRows(s: AppState & Actions, opts: TeamRowOptions = {}): TeamRow[] {
  const asks = selectAsks(s);
  const canRestart = opts.canRestart ?? can("restart");
  const restart = opts.restart ?? ((bot: string) => void getRestarts().press(bot));
  return selectSidebarBots(s).map((b) => {
    const pinned = s.ui.pinned.includes(b.name);
    // Edit look, Pause and Remove are the page's to add (TeamPage, below): the look editor is the page's, pausing one member is
    // drawn and not built, and removing is offered where the runtime lets the owner choose the team.
    const run: Record<Exclude<MemberAction, "look" | "pause" | "resume" | "remove">, () => void | Promise<unknown>> = {
      new: () => s.newThread(b.name),
      pin: () => s.pinBot(b.name, true),
      unpin: () => s.pinBot(b.name, false),
      restart: () => restart(b.name),
      start: () => restart(b.name),
    };
    const chat = s.chats[b.name];
    const mine = asksOf(asks, b.name);
    const status = memberStatus(b, chat, mine.length);
    const newest = [...mine].sort((x, y) => y.ts - x.ts)[0];
    return {
      name: b.name,
      displayName: b.display_name,
      description: b.description,
      status,
      open: () => void s.selectBot(b.name),
      line: teamLine({ status, turn: chat?.turn, asks: mine, jobs: (opts.jobs ?? []).filter((j) => j.bot === b.name), error: chat?.lastTurn?.error, pausedSince: opts.pausedSince ?? null, pausedAlone: opts.pausedMembers?.[b.name] ?? null }),
      ...(status === "needs" && newest ? { look: () => void s.jumpToAsk(newest.bot, newest.item.id) } : {}),
      ...(pinned ? { pinned } : {}),
      ...(b.is_default ? { lead: true } : {}),
      menu: memberActions({ pinned, offline: b.status === "offline", remote: !!b.host, canRestart }).map((action) => ({ action, run: run[action] })),
    };
  });
}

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
    <section className="side2 tp-paused" aria-label={t(words.was)} data-testid="pause-side">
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

/** The question before everyone is paused. It opens before the connection can go, so its confirm waits while the page is offline, with the
 *  reason beside it: a press then could only fail. Keep working changes nothing and stays pressable (CodeRabbit, 5 Dec 2026). */
function PauseQuestion({ p, state, offline }: { p: TeamPauseProps; state: TeamState; offline: boolean }) {
  const gone = goneOut(state.running);
  const names = memberNames(state.members, p.nameOf);
  const words = pauseWords(state);
  return (
    <div className="dialog" role="dialog" aria-labelledby="pause-title" onKeyDown={(e) => e.key === "Escape" && p.onKeep()} data-testid="pause-dialog">
      <h3 id="pause-title">{t("pause.askTitle")}</h3>
      <p>
        {t(words.stops(state.members.length), { names })} {routinesLine(state.routines)}
      </p>
      <p>
        {jobsLine(state.running.length)} {t(words.stays)}
      </p>
      {gone.length > 0 && (
        <ul className="gone">
          {gone.map((g) => (
            <li key={g.id}>{t("pause.goneLine", { title: g.title, sent: g.sent, total: g.total })}</li>
          ))}
        </ul>
      )}
      <p className="mut small">
        {t("pause.not1")} {t("pause.not2")}
      </p>
      <p className="mut small">{t(words.keeps)}</p>
      {offline && (
        <p className="mut small" role="status" data-testid="pause-confirm-offline">
          {t("team.why.offline")}
        </p>
      )}
      <div className="chips">
        <button type="button" className="btn danger solid" disabled={p.ui.busy || offline} onClick={p.onPause} data-testid="pause-confirm">
          {t("pause.button")}
        </button>
        {/* The safe answer has the focus, so a stray Enter keeps the team working. */}
        <button type="button" className="btn" autoFocus onClick={p.onKeep} data-testid="pause-keep">
          {t("pause.keep")}
        </button>
      </div>
    </div>
  );
}

/** The three dots of the More button. */
function MoreGlyph() {
  return <Icon name="dots" />;
}

/** What a menu entry says: the flow's words for the three it names (Message, Pause, Remove…) and the sidebar's for the rest. */
function itemLabel(action: MemberAction): string {
  switch (action) {
    case "new":
      return t("team.menu.message");
    case "pin":
      return t("row.pin");
    case "unpin":
      return t("row.unpin");
    case "restart":
      return t("row.restart");
    case "start":
      return t("row.start");
    case "look":
      return t("face.edit");
    case "pause":
      return t("team.menu.pause");
    case "resume":
      return t("team.menu.resume");
    case "remove":
      return t("team.menu.remove");
  }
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
 *  stays, and the safe answer holds the focus. */
function RemoveQuestion({ r }: { r: TeamRosterProps }) {
  if (!r.removing) return null;
  const name = r.removing.displayName;
  return (
    <div className="dialog" role="dialog" aria-labelledby="team-remove-title" onKeyDown={(e) => e.key === "Escape" && r.onKeep()} data-testid="team-remove-dialog">
      <h3 id="team-remove-title">{t("team.members.removeQ", { name })}</h3>
      <p>{t("team.members.removeBody", { name })}</p>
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

/** What a member is doing under their status, in the canvas's member states: the words (teamTiles.ts) and, quietly beside them,
 *  how long the turn has run or how many more asks wait. An ask's command is set as code, as Needs you sets it. */
function TileLine({ name, detail }: { name: string; detail: TileDetail }) {
  return (
    <span className="tt-line" data-testid={`team-line-${name}`} data-kind={detail.kind}>
      {detail.words && <span className="words">{detail.kind === "asks" ? <AskLine text={detail.words} /> : detail.words}</span>}
      {detail.meta && <span className="when">{detail.meta}</span>}
    </span>
  );
}

/** "Restarting" beside a member's status while the agent that serves them restarts (sidebar/restart.ts keeps that). */
function RestartWait({ name, start }: { name: string; start: boolean }) {
  const st = useRestart(name);
  if (st.step !== "restarting") return null;
  return (
    <span className="tag run tt-restart" role="status" data-testid={`team-restarting-${name}`}>
      {t(start ? "rs.starting" : "rs.restarting")}
    </span>
  );
}

/** Tells the person, politely and once, when a member's status changes: "Mali: Working". Nothing is said as the page opens, and
 *  a member that appears or goes is the toast's to say. The words go into one live region that is already on the page. */
function TeamSay({ rows }: { rows: readonly { name: string; displayName: string; description: string; status: MemberStatus }[] }) {
  const seen = useRef<Map<string, MemberStatus> | null>(null);
  // Each announcement is a new element of the region: a region whose text does not change says nothing, so one that repeats the one
  // before (the same words twice) would not be heard the second time (CodeRabbit, 5 Dec 2026).
  const [said, setSaid] = useState<{ n: number; text: string }>({ n: 0, text: "" });
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(rows.map((r) => [r.name, r.status]));
    if (!before) return;
    const changed = rows.filter((r) => before.has(r.name) && before.get(r.name) !== r.status);
    if (changed.length) setSaid((s) => ({ n: s.n + 1, text: saidChanges(changed.map((r) => ({ ...r, status: tileWord(r.status) })), sameNames(rows)) }));
  }, [rows]);
  return (
    <div role="status" aria-live="polite" className="vh" data-testid="team-say">
      {said.n > 0 && <span key={said.n}>{said.text}</span>}
    </div>
  );
}

/** Arrow keys, Home and End move the focus among the tiles, and Shift+F10 (or the menu key) opens the menu of the tile that has
 *  it. Only while the tile itself has the focus, so a key typed in a menu or a dialog is never taken. */
function gridKey(e: KeyboardEvent<HTMLElement>, onMenu: ((name: string | null) => void) | undefined) {
  const tile = (e.target as HTMLElement).closest<HTMLElement>("[data-tile]");
  if (!tile || tile !== e.target) return;
  if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
    const name = tile.dataset.member;
    if (!name || !onMenu) return;
    e.preventDefault();
    onMenu(name);
    return;
  }
  const tiles = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-tile]")];
  const next = nextTile(
    tiles.indexOf(tile),
    e.key,
    tiles.length,
    columnsOf(tiles.map((el) => el.parentElement?.offsetTop ?? 0)),
  );
  if (next === null) return;
  e.preventDefault();
  tiles[next]?.focus();
}

/** Tile-shaped blocks where the tiles will be, the count they had last time, so the grid does not jump when the team arrives. */
function TeamSkeleton({ count }: { count: number }) {
  return (
    <Skeleton label={t("team.loading")} testId="team-skeleton">
      <div className="tgrid">
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className="tt tt-skel">
            <span className="k-skel tt-skel-face" />
            <span className="k-skel" style={{ width: "58%" }} />
            <span className="k-skel" style={{ width: "36%" }} />
          </span>
        ))}
      </div>
    </Skeleton>
  );
}

/** The top bar's Add: the one primary button of the page, which says why when it cannot be pressed. */
function AddButton({ add }: { add: TeamAddProps }) {
  return (
    <Button kind="primary" className="tt-act" why={add.why ?? undefined} onClick={() => add.onOpen()} testId="team-add-open">
      {t("team.add.short")}
    </Button>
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
  load: loadState = "ready",
  asOf = null,
  skeleton = 3,
  onRetry,
  add: addIn,
  people,
}: {
  members: TeamRow[];
  /** the member just added to the team: its face waves once, while it has nothing else to show (item 322) */
  joined?: string | null;
  /** a look was just saved: the flow's toast, Saved */
  saved?: boolean;
  pause?: TeamPauseProps;
  /** removing a member, where the runtime lets the owner choose the team */
  roster?: TeamRosterProps;
  /** Add a member: the top bar's button, the tile and the suggested roles; none for a person who only helps (no Add) */
  add?: TeamAddProps;
  /** the People section under the tiles (TeamPeople.tsx); none for a person who only helps */
  people?: ReactNode;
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
  // With no one but the lead to stop (or no team at all) there is nothing to pause, so the button is not offered. Pausing can
  // be undone, so it is the kit's quiet button, drawn as the flow draws it (no border, grey words), not red, which means failed
  // (item 85i, finding 12); its question's own Pause everyone stays as the PauseAll board draws it. Offline there is no one to reach,
  // so it waits: the offline line says why. While the team's state is read it waits too, dimmed and without the kit's busy ring: the
  // question quotes that state, so it cannot be asked yet, but a ring would turn in the top bar as the tiles arrive (and flash at every
  // visit for the moment the read takes), where the arrival's spec holds the header still (e2e/motion-lists.spec.ts).
  // Add is not held to that: a team of the lead alone has nothing to pause, and it is where Add is wanted most (CodeRabbit, 5 Dec 2026).
  const drawn = pause && members.length > 0 ? pause : null;
  const pauseButton =
    drawn &&
    !(state && state.members.length === 0) &&
    (paused ? (
      <Button kind="primary" className="tt-act tt-act-wide" disabled={drawn.ui.busy || offline} onClick={drawn.onResume} testId="pause-resume">
        {t("pause.resume")}
      </Button>
    ) : (
      <Button kind="quiet" className="tt-act tt-act-wide" disabled={loading || drawn.ui.busy || offline} title={t(pauseWords(state).hint)} onClick={drawn.onAsk} testId="pause-open">
        {t("pause.button")}
      </Button>
    ));
  const addButton = drawn && add && <AddButton add={add} />;
  const acts = pauseButton || addButton ? (
    <>
      {pauseButton}
      {addButton}
    </>
  ) : undefined;
  const now = nowMs ?? pause?.nowMs ?? Date.now();
  const twice = sameNames(members);
  const lead = members.find((m) => m.lead)?.name ?? null;
  // The lead, then who waits, then who works, over eight members; the order the team is listed in otherwise.
  const ordered = orderTiles(members);
  const notice = error ? (
    <div className="banner err" role="alert" data-testid="team-action-error">
      {error}
    </div>
  ) : saved ? (
    <div className="banner ok" role="status" data-testid="team-look-saved">
      {t("face.saved")}
    </div>
  ) : null;

  /** One member's tile: the face, the name, the role, the status and what is going on, opening the member's chat, with the menu
   *  beside it. A plain function, so the elements are the view's own. */
  const tile = (m: TeamRow) => {
    const open = menu === m.name && !!m.menu?.length;
    const restarts = !!m.menu?.some((a) => a.action === "restart" || a.action === "start");
    const detail = tileDetail(m.line, now);
    const named = tileName(m, twice);
    const shared = twice.has(nameKey(m.displayName));
    // a member whose name is shared already carries its role after the name, which the sentence then does not say twice
    // a member just added has nothing else to show yet: its face waves, and its status line says it joined
    const fresh = joined === m.name && m.status === "idle";
    const sentence = tileSentence({ name: named, role: shared ? "" : m.description, status: m.status, detail, ...(fresh ? { word: t("team.s.joined") } : {}) });
    return (
      <li key={m.name} className="tt" data-flip={m.name} data-status={m.status} data-testid={`team-row-${m.name}`}>
        {/* the tile reads as one sentence, and opens the member; its face says its own status, the word beside it (a member just added waves while it is at rest) */}
        <button type="button" className="tt-main" onClick={m.open} aria-label={sentence} data-tile="" data-member={m.name} data-testid={`team-${m.name}`}>
          <Avatar bot={m.name} size={44} state={(fresh ? "join" : faceState(m.status)) ?? undefined} />
          <span className="tt-name">
            {named}
            {m.pinned && <span className="pinmark" role="img" aria-label={t("row.pinned")} title={t("row.pinned")} data-testid={`team-pinned-${m.name}`} />}
          </span>
          {m.description && (
            <span className="tt-role" title={m.description}>
              {m.description}
            </span>
          )}
          <span className="tt-status" data-testid={`team-status-${m.name}`}>
            <Tag tone={fresh ? "ok" : TILE_TONE[m.status]}>{fresh ? t("team.s.joined") : tileWord(m.status)}</Tag>
          </span>
          {detail && <TileLine name={m.name} detail={detail} />}
        </button>
        {restarts && <RestartWait name={m.name} start={m.status === "offline"} />}
        {m.look && (
          <button type="button" className="lk look tt-look" onClick={m.look} data-testid={`team-look-${m.name}`}>
            {t("home.look")}
          </button>
        )}
        {!!m.menu?.length && (
          <button
            type="button"
            className="ib more tt-more"
            // The name the tile itself uses: two members called Nok each have a More button, and a screen reader must hear whose it is
            // (CodeRabbit, 5 Dec 2026). The same for the menu and its Remove… below.
            aria-label={t("row.more", { name: named })}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => onMenu?.(open ? null : m.name)}
            data-testid={`team-more-${m.name}`}
          >
            <MoreGlyph />
          </button>
        )}
        {open && m.menu && (
          <div
            className="tmenu"
            role="menu"
            aria-label={t("row.actions", { name: named })}
            data-testid={`team-menu-${m.name}`}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onMenu?.(null);
                return;
              }
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
              const at = items.indexOf(document.activeElement as HTMLButtonElement);
              items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
            }}
          >
            {m.menu.map((item) => (
              <div key={item.action} className={item.action === "remove" ? "tmenu-sep" : undefined}>
                <button
                  type="button"
                  role="menuitem"
                  className={`tmenu-i${item.action === "remove" ? " danger" : ""}`}
                  aria-disabled={item.why ? true : undefined}
                  aria-haspopup={item.action === "remove" ? "dialog" : undefined}
                  aria-label={item.action === "remove" ? t("team.menu.removeAria", { name: named }) : undefined}
                  title={item.why}
                  onClick={() => {
                    // an entry that cannot be chosen now says why and does nothing: the menu stays open, so the reason is read
                    if (item.why) return;
                    onMenu?.(null);
                    void item.run();
                  }}
                  data-testid={`team-menu-${item.action}-${m.name}`}
                >
                  {item.action === "new" && <NewThreadIcon />}
                  <span className="tmenu-l">{itemLabel(item.action)}</span>
                </button>
                {item.why && (
                  <span className="tmenu-why" data-testid={`team-menu-why-${item.action}-${m.name}`}>
                    {item.why}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        {restarts && <RestartLine bot={{ name: m.name, display_name: m.displayName }} testId={`team-restart-line-${m.name}`} />}
      </li>
    );
  };

  const grid = (
    <ul
      className="tgrid"
      aria-label={t("team.grid")}
      data-arrive="team"
      data-arrive-rows=":scope > li"
      data-flip-list
      data-many={members.length > MANY_MEMBERS ? "" : undefined}
      onKeyDown={(e) => gridKey(e, onMenu)}
    >
      {ordered.map(tile)}
      {add && (
        <li className="tt tt-addli">
          <button
            type="button"
            className="tt-main tt-add"
            aria-disabled={add.why ? true : undefined}
            aria-describedby={add.why ? "team-add-why" : undefined}
            title={add.why ?? undefined}
            onClick={() => !add.why && add.onOpen()}
            data-tile=""
            data-testid="team-add-tile"
          >
            <span className="tt-glyph" aria-hidden="true">
              <Icon name="plus" size={20} />
            </span>
            <span className="tt-name">{t("team.add.tile")}</span>
            {add.why && (
              <span id="team-add-why" className="tt-why" data-testid="team-add-why">
                {add.why}
              </span>
            )}
          </button>
        </li>
      )}
    </ul>
  );

  // A team of Manut alone: three roles to start with, each opening the dialog on that role.
  const first = members.length === 1 && !!lead && !!add && !add.why && add.suggestions.length > 0;
  const suggest = first && add && (
    <section className="tsug" aria-labelledby="team-suggest-title" data-testid="team-suggest">
      <h2 id="team-suggest-title" className="tsug-title">
        {t("team.first.suggest")}
      </h2>
      <ul className="tgrid tsug-grid">
        {add.suggestions.slice(0, 3).map((r) => (
          <li key={r.name} className="tt">
            <button type="button" className="tt-main tt-sug" onClick={() => add.onOpen(r.name)} data-testid={`team-suggest-${r.name}`}>
              <Avatar bot={r.name} size={36} />
              <span className="tt-name">{r.displayName}</span>
              <span className="tt-role" title={r.description}>
                {r.description}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  // The flow's Error: the team did not load, the members are still working, and Try again. Alone when there are no tiles to show, and
  // above the tiles when the members are known and only the team's own read was refused (teamTiles.ts `teamLoad`, "unread").
  const loadError = (
    <Banner
      tone="bad"
      icon={<Icon name="circle-alert" />}
      // The kit's Banner reads out only `say`, not its words: without it a read that fails after the page opened is silent to a screen
      // reader. Polite, since the tiles and Try again still work (CodeRabbit, 5 Dec 2026).
      say={`${t("team.load.errorTitle")}.`}
      action={
        onRetry && (
          <Button kind="secondary" onClick={onRetry} testId="team-retry">
            {t("team.load.retry")}
          </Button>
        )
      }
      testId="team-load-error"
    >
      <strong>{t("team.load.errorTitle")}.</strong> {t("team.load.errorLine")}
    </Banner>
  );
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
        </div>
        <TeamSay rows={members} />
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
          {roster && <RemoveQuestion r={roster} />}
          {states}
          {state && paused && loadState !== "error" && loadState !== "loading" && <PauseSide p={pause} state={state} />}
          {people}
        </div>
      </div>
      <TeamSay rows={members} />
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
  const jobs = useJobs();
  const now = useNow(s.bots.some((b) => b.running || !!s.chats[b.name]?.turn), 5_000);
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
  // The Add dialog, open on its first step or on a role the person chose from a suggestion.
  const [adding, setAdding] = useState<{ template: string | null } | null>(null);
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
      decide: async (approval, approve) => void (await s.teamRemovalDecision(approval, approve)),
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
    if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-testid="team-more-${name}"]`)?.focus();
  }, [editing]);
  const closeLook = (didSave: boolean) => {
    lookBack.current = editing;
    setEditing(null);
    setSaved(didSave);
  };
  const online = s.conn === "open";
  // The members the team's state lists: a tile that is not one of them (a standalone profile) is on the page but not on the team.
  const listed = state.kind === "ready" ? state.value.members : [];
  // Who the owner paused alone: absent where the runtime cannot pause one member, and then each Pause is drawn with that reason.
  const pausedMembers = state.kind === "ready" ? state.value.pausedMembers : undefined;
  const drawnRows = teamRows(s, { jobs, pausedSince, pausedMembers });
  // The names the tiles use: the removal's question, and the toast and Undo after it, call a member as its tile does, so of two members
  // called Nok the question names "Nok · Books" and not a Nok that could be either. The approval still names the member by its id
  // (CodeRabbit, 5 Dec 2026).
  const twice = sameNames(drawnRows);
  const rows = drawnRows.map((r) => {
    const lead = !!r.lead;
    const own = (r.menu ?? []).map((item) => ({ ...item, run: () => report(item.run) }));
    return {
      ...r,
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
  const unsure = s.shops.switching !== null;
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
  }, [held, memberKey, helped?.id, reads, online, unsure]);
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

  // How the read of the team stands. The team is the store's: it is read when the app starts and kept by the bridge's events, so
  // the page is loading until that first read, an error when the runtime was never reached, and offline once the connection is
  // lost, with the team as it last was. The moment the team was last live is when the page last saw the connection open.
  const lastLive = useRef<number | null>(null);
  if (s.conn === "open") lastLive.current = Date.now();
  // The team's own read, refused on an open connection in a way that asking again may mend, is Try again's too: the tiles stay, since the
  // members are the store's and are still working (CodeRabbit, 5 Dec 2026). A runtime with no team ops says the same on every try.
  const retry = state.kind === "unavailable" && mendsByRetry(state.code);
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
  const pausePlace = useMemo(() => (offersPause ? { ask: () => askRef.current() } : null), [offersPause]);
  usePlace("pause", pausePlace);
  // Keep working, Keep and Esc give the keyboard back to the button that asked; an answer that settled (Pause, Remove) leaves no button
  // to give it to, and nothing is moved.
  const pauseAsking = ui.ask && !(state.kind === "ready" && state.value.paused);
  useFocusBack(pauseAsking, () => document.querySelector<HTMLElement>('[data-testid="pause-open"]'));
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
  // team only where it gave templates; and adding reaches the runtime, so it waits for a connection).
  const offer: AddMemberOffer = addMemberOffer({
    templates,
    unread: state.kind !== "ready",
    online,
    names: s.bots.map((b) => b.display_name),
    renames: can("rename"),
  });
  const add: TeamAddProps | undefined = helped
    ? undefined
    : {
        why: offer.why,
        suggestions: offer.roles.map((r) => ({ name: r.name, displayName: r.displayName, description: r.role })),
        onOpen: (template) => setAdding({ template: template ?? null }),
      };

  return (
    <>
      <TeamView
        members={rows}
        nowMs={now}
        menu={menu}
        onMenu={setMenu}
        error={error}
        helped={helped}
        joined={joined}
        saved={saved}
        load={loadState}
        asOf={lastLive.current}
        skeleton={skeleton}
        onRetry={() => {
          void s.reloadBots();
          setReads((n) => n + 1);
        }}
        onNeeds={() => s.openPage("needs")}
        {...(roster ? { roster } : {})}
        {...(add ? { add } : {})}
        people={helped ? undefined : <TeamPeople />}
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
      {editing && <LookEditor member={editing} onClose={() => closeLook(false)} onSaved={() => closeLook(true)} />}
      {adding && (
        <AddMember
          offer={offer}
          first={adding.template}
          onClose={() => setAdding(null)}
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
            if (later) sayToast(t("team.add.later", { name: displayName }));
          }}
        />
      )}
    </>
  );
}
