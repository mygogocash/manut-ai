// Kit's lanes on the Code page (the design canvas's Code board and its StatesCode board): a band with one row for each coding
// session of the project that runs as a chat in the app. A row has the lane's title, who works on it, the branch Kit made for
// it, and its state as a tag, with a line under it for what the state means: what Kit asks, how many tests passed or which
// failed, that the turn was reverted. The state comes from lane.ts, which reads it from what the session's events showed.
// `LanesView` takes the rows and the time as props and reads only the row marks (sidebar/rows.ts, item 76: pinned on top, settled below,
// snoozed and archived put away behind one line), so a test can draw it; `useLaneRows` reads the stores.
//
// A row's state is one mark (item 167b, laneMark.ts): a tag here, where there is room for its words (the UI kit's, LaneTag.tsx, item 328), and
// the status dot in the side menu, the palette and the open lane's header, all from the same `LaneMark`. A lane whose turn ended while its chat was off
// screen has its title in weight 600 and its line saying when it finished, until the person opens it.
//
// The canvas's New lane is the band's quiet link (item 68). It is not a second way to start a lane: it opens the + menu on its
// Chat with Kit choice, with the folder chip on this project, so which agent and which folder are chosen where they always
// were. The band shows with that link while the project has no lane, since a person with none has the most need of it.
// The canvas's Open pull request is Put up for review under the row (item 75, Review.tsx, filled in by `below`): the app pushes
// the lane's branch and opens its pull request only after one ask that names exactly what goes, settled once, because going live
// always asks; Tasks is still where pull requests are read. Revert this turn is not here: Rewind (the session's line under the
// box) is the way to take a turn back, and a lane is started from the Code page's + menu, Chat with Kit (item 66, docs/code-editor.md), which New lane opens. A lane that
// was rewound says Reverted, and offers Bring it back while the shell still keeps the files from before the rewind (until the
// next turn starts): its panel (BringBack.tsx) opens under the row, filled in by `below`.
import { RequestStackChip } from "../tasks/StackChip";
import { checksLine } from "../tasks/board";
import { ForkLaneAction } from "../sessions/ForkLaneAction";
import { OpenLaneAction, ReturnLaneAction } from "../windows/MovedLane";
import { LanePorts, lanePorts } from "../running/LanePorts";
import { useLanePorts } from "../running/ports";
import { portSource } from "../running/portSources";
import type { LanePort } from "../running/portTypes";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Chip } from "@manut/ui-kit";
import { getDraft, setDraft } from "../app/drafts";
import { elapsed, hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import { agentLabel, folderName, type SessionRec } from "../sessions/agents";
import { pathKey } from "../sessions/folders";
import { getHost } from "../sessions/host";
import { workDir } from "./laneBranch";
import { openFolderInEditor, useEditorChoice } from "./editor";
import { getSessions, useSessions, type AgentLive } from "../sessions/sessions";
import { effortTitle } from "../chat/box/effort";
import type { SessionsState } from "../sessions/sessionTypes";
import { skipsEveryAsk } from "../sessions/controls";
import { pickTitle } from "../sessions/titles";
import { askText, getStore, selectAsks, useStore, type AppState } from "../state/store";
import { failedNames, laneFactsOf, laneLine, laneStatus, passedOf, testState, type LaneRecord, type LaneStatus } from "./lane";
import { changedFiles } from "./changes";
import { finishedWords, laneMarkOf, markWords } from "./laneMark";
import { LaneTag } from "./LaneTag";
import { LaneRowOne, LaneRowView } from "./LaneRowLine";
import { savedAt, unsavedIn } from "./editBuffers";
import { isLaneChat, laneOf, useLanesVersion } from "./laneStore";
import { LOOK_ICON, LOOK_VIEWS, setPaneView, type LookView } from "./paneState";
import { useLaneAway } from "../windows/displayState";
import type { Say } from "./command";
import type { PlanItem } from "../lib/protocol";
import { useLanePulls, usePullsVersion, type LanePull } from "../tasks/pulls";
import { asLanePull, chatPullOf, useChatPullsVersion } from "./chatPull";
import { MoreButton, settledWhy, useRowMenu } from "../sidebar/RowMenu";
import { MenuIcon } from "../ui/MenuIcon";
import { Icon } from "../ui/icons";
import "../jobs/ask.css";
import { AgentMark } from "../sessions/AgentMark";
import { arrange, sessionRowKey, settleDue, settleRows, untilWord, useRowMarks, type RowMark, type RowMarks, type RowPlace } from "../sidebar/rows";
import { useInbox } from "../sidebar/inbox";
import { boardColumns, boardNeighbor } from "./laneBoard";
import type { LaneView } from "./laneView";
import { useCodeView } from "./codeView";
import { showsCode, type CodeView } from "./viewChoice";
import {
  classifyLaneAttention,
  filterAttentionLanes,
  getAttentionCursor,
  getAttentionLive,
  getLaneAttentionFilter,
  isTerminalEventTarget,
  resetLaneAttentionFilter,
  setAttentionCursor,
  setLaneAttentionFilter,
  stepAttentionIndex,
  useLaneAttentionFilter,
  type AttentionKind,
  type LaneAttentionFilter,
  type LaneAttentionHit,
} from "./laneAttention";
import {
  peekReturnContext,
  popReturnContext,
  pushReturnContext,
  restoreReturnContext,
  useReturnContext,
} from "./returnContext";
import {
  compareLaneOverlaps,
  getOverlapPanelOpen,
  MAX_PATHS_PER_LANE,
  setOverlapPanelOpen,
  useOverlapPanelOpen,
  type LaneChangedPath,
  type LaneOverlapReport,
} from "./laneOverlap";
import { LaneOverlapPanelView } from "./LaneOverlapPanel";
import { helpedShop } from "../lib/shops";
import { useAccounts } from "../settings/accounts/useAccounts";
import {
  buildCapacityComparison,
  observeCapacityAccount,
  readTrackedCapacityAccounts,
  type CapacityComparisonReport,
  type CapacitySettingsTarget,
} from "./capacitySignals";
import { CapacityStrip } from "./CapacityStrip";

/** A lane's row key for its marks. */
export const laneKey = (row: Pick<LaneRow, "id" | "rowKey">): string => row.rowKey ?? sessionRowKey({ id: row.id });

/** The branch a lane's row shows, and why: Kit's own for the lane (with the folder of its own it works in), the folder's
 *  branch now that it is not the lane's, or the folder's own for a lane that made none. */
export type LaneBranchTag =
  | { name: string; kind: "own"; base: string; dir?: string }
  | { name: string; kind: "moved"; base: string; lane: string }
  | { name: string; kind: "folder" };

export interface LaneRow {
  ports?: LanePort[];
  /** The session's id. */
  id: string;
  /** Its row's key for the marks (sidebar/rows.ts `sessionRowKey`): its own folder, else the session's link id, so a lane's pin or
   *  snooze lasts across a restart (item 94). None (a test's row): by its id. */
  rowKey?: string;
  /** The folder of its own the lane works in, where its main-moved note reads git; null: it works in the session's folder. */
  dir: string | null;
  /** The folder the lane works in (`workDir`): its own folder when it has one, else the session's. What Open in <editor> opens. */
  folder?: string;
  /** The lane's worktree, the folder the app made for it (lane.rs): what Put up for review names to the shell (Review.tsx). */
  worktree?: string;
  sparseError?: string;
  title: string;
  /** The agent's name, as the session's row names it. */
  agent: string;
  /** The agent's id, which its mark is drawn by (item 122). */
  agentId?: string;
  /** The reasoning level the agent runs at (the dial's level, item 252), as the agent named it; none when it has no effort control. */
  effort?: string;
  branch: LaneBranchTag | null;
  status: LaneStatus;
  /** How many tests the last run passed, when it passed and counted them: the Checked tag says it ("Checked: 14 tests passed"). */
  passed?: number | null;
  /** The last test run came from a terminal-helper replay after a restart or reconnect (`lane.run.replayed`): local "checked" is not
   *  treated as verified for the current edits until a live run finishes. */
  replayed?: boolean;
  /** When the last local test run finished (ms), from `lane.run.at`; absent when no test ran. */
  ranAt?: number;
  line: Say | null;
  failed: { names: string[]; more: number };
  /** A turn runs: the step it names (the agent's own words, "" when it names none) and when it began (ms). */
  step: string;
  since: number | null;
  /** The turn is running the tests. */
  testing: boolean;
  /** How far a running turn has got through the agent's own todo list (item 328): what the owner's card says as "Building · 3 of 5"
   *  and draws as its bar. Only while the lane is working and its agent keeps such a list, so a bar never moves without a real step. */
  progress?: Progress;
  /** What the lane's chat added and removed, in lines, summed over the files it changed (`changedFiles`): the row's `+N -M`. None for a
   *  lane that changed nothing or that has no folder of its own to read a change from. */
  added?: number;
  removed?: number;
  /** The session's own words for how it ended in an error. */
  error: string;
  /** The open pull request made from the lane's branch, when the app has read one (tasks/pulls.ts); set by `useLaneRows`. */
  pull?: LanePull;
  /** The host said the pull request from the lane's own branch merged (tasks/pulls.ts `mergedFor`); set by `useLaneRows` (item 94). */
  merged?: boolean;
  /** When the last message either way was in its chat (ms), else when it started: what its quiet days count from (item 94). */
  lastAt?: number;
  /** The lane is Reverted by a rewind that put the files back, and the shell still keeps the files from before it: the row
   *  offers Bring it back. */
  canBringBack: boolean;
  /** The lane's last turn ended while its chat was off screen and the person has not opened it since (item 167b): its title is weight
   *  600 and its line says when it finished. The sessions store's `unseen` mark, shown only over the states a higher one does not
   *  cover (laneMark.ts). */
  notLooked: boolean;
  /** When that last turn ended (ms); set only with `notLooked`, and none when the lane never learned of an end. */
  finishedAt?: number;
  /** When the lane saw its last turn end (ms), whether or not it was looked at; none when it never saw one. Manut's updates
   *  (item 333a) post a finished coding job only on this, never on a start or a message's time. */
  endedAt?: number;
  /** That last turn ended with an error, though the session goes on: Manut's updates say Kit stopped, not finished. */
  endedInError?: boolean;
  /** That last turn was stopped by the person: Manut's updates post nothing for it. */
  endedInterrupted?: boolean;
  /** That last turn stopped because the person's plan is at its limit (item 293): the row says it waits and spends nothing. */
  atLimit?: boolean;
  /** The job (Ask several agents, item 102a) whose one message started the lane; the band groups a job's lanes under one row. */
  job?: string;
  /** When the lane was started (ms): the order of a job's lanes under its row. */
  startedAt?: number;
  /** A helper lane (item 102h): its lead's session, its number (Helper 1 is 1) and its lead's title. The band draws it indented under
   *  its lead's row while that row is listed. */
  helper?: { lead: string; n: number; leadTitle: string };
  /** The mode in force while it skips every ask (Bypass, Full access; item 355b), read as the open lane's header reads it: what the
   *  agent reported (`live.mode`), else what the lane was started with, and only while the agent runs. None when the mode is
   *  another, or unknown: the row never guesses a mark. */
  skipMode?: string;
  /** Repository root (`rec.cwd`) for strict single-repo overlap scoping (UX E06, #1120). */
  repoRoot?: string;
  /** Observed changed paths (with optional rename `from`), or null when path data has not been read yet. */
  changedPaths?: readonly LaneChangedPath[] | null;
  /** True when the observed changed-path list is known to be truncated or incomplete. */
  pathsIncomplete?: boolean;
  /** The agent's id and the lane's title as a job's row names them are `agentId` and `title`. */
}

export interface LaneRowInput {
  rec: Pick<SessionRec, "id" | "agent" | "cwd" | "status"> & Partial<Pick<SessionRec, "title" | "modelTitle" | "agentTitle" | "promptTitle" | "error" | "effort" | "mode" | "lane" | "linkId" | "startedAt" | "job" | "helperOf">>;
  agent: string;
  /** Observed changed paths from the lane's chat diffs (UX E06, #1120). */
  changedPaths?: readonly LaneChangedPath[] | null;
  pathsIncomplete?: boolean;
  /** A helper lane's lead's title, as its row names it (item 102h). */
  leadTitle?: string;
  live?: Pick<AgentLive, "branch"> & Partial<Pick<AgentLive, "effort" | "mode">>;
  lane: LaneRecord;
  /** How many files the lane's chat changed (`changedFiles`), which the line of a Checked lane says ("Edited 3 files and ran 14 tests").
   *  Read only for a lane whose last run passed; none counts as no file. */
  files?: number;
  /** What the lane's chat added and removed, in lines (see `LaneRow.added`); none counts as no change. */
  diff?: { added: number; removed: number };
  /** The chat's running turn, if one runs, with the agent's own todo list as it last stood (`Turn.plan`), when it keeps one. */
  turn: { status: string; startedAt: number; plan?: readonly Pick<PlanItem, "status">[] | undefined } | null;
  /** The words of each ask that waits, oldest first. */
  asks: string[];
  /** The shell keeps the files as they were just before the session's last rewind (the turn book's `backs`). */
  canBringBack?: boolean;
  /** When the last message either way was in its chat (ms); none: it has none yet. */
  lastMessage?: number;
  /** The sessions store says its last turn ended while the person was not looking and they have not opened the lane since. */
  unseen?: boolean;
}

/** How many of a todo list's items are done, out of all of them. */
export interface Progress {
  done: number;
  total: number;
}

/** A running turn's progress through the agent's own todo list (`Turn.plan`): null with no list, or an empty one, since nothing else
 *  says how far a turn has got and a count made up of anything else would be a guess. */
export function planProgress(plan: readonly Pick<PlanItem, "status">[] | undefined): Progress | null {
  if (!plan?.length) return null;
  return { done: plan.filter((p) => p.status === "completed").length, total: plan.length };
}

/** The branch a lane works on and the branch it was made from (`lane.base`), while its folder is on that branch: what the lane's
 *  main-moved note reads (MainMoved.tsx), in the lane's own folder. None for a lane with no branch of its own, and for one whose
 *  folder has left its branch, since the shell answers for the checked-out branch and has nothing to say about this lane's. */
export function laneBase(row: Pick<LaneRow, "branch">): { branch: string; base: string } | null {
  const b = row.branch;
  return b && b.kind === "own" ? { branch: b.name, base: b.base } : null;
}

/** The branch a lane's main-moved note reads, and the one it was made from: laneBase's, and also for a lane whose folder Kit
 *  switched to another branch, since the shell reads a named branch from its own commits (item 253). */
export function laneNoteBase(row: Pick<LaneRow, "branch">): { branch: string; base: string } | null {
  const b = row.branch;
  if (b && b.kind === "moved") return { branch: b.lane, base: b.base };
  return laneBase(row);
}

/** The branch a lane's row shows, from the lane's own record and the branch its folder is on now (as last read; "" when unread): the
 *  open lane's main-moved box reads the same tag as its row does, so the two never name different branches. */
export function branchTagOf(own: { name: string; base: string; dir?: string } | undefined, now: string): LaneBranchTag | null {
  if (own) return now && now !== own.name ? { name: now, kind: "moved", base: own.base, lane: own.name } : { name: own.name, kind: "own", base: own.base, ...(own.dir ? { dir: own.dir } : {}) };
  return now ? { name: now, kind: "folder" } : null;
}

/** The row of one lane. `time` writes a time of day. */
export function laneRowOf(i: LaneRowInput, time: (ms: number) => string = (ms) => hhmm(new Date(ms))): LaneRow {
  const { rec, lane, turn } = i;
  const own = rec.lane;
  const branch = branchTagOf(own, i.live?.branch ?? "");

  const status = laneStatus(laneFactsOf(rec, lane, !!turn, i.asks.length));
  // the count the Checked tag says; only a lane that is Checked has one
  const passed = status === "checked" ? passedOf(lane) : undefined;
  // how far the turn has got, only while it is the lane's state: a lane that asks mid-turn says Needs you and no count
  const progress = status === "working" ? planProgress(turn?.plan) : null;
  const notLooked = laneMarkOf(status, i.unseen === true).notLooked;
  const lastAt = rec.startedAt !== undefined || i.lastMessage !== undefined ? Math.max(rec.startedAt ?? 0, i.lastMessage ?? 0) : undefined;
  // when the turn ended, as the lane saw it; else the last message's time, which an end the lane never saw (a program that ended) is near
  const finishedAt = lane.endedAt ?? lastAt;
  const error = rec.error ?? "";
  const modeNow = i.live?.mode ?? rec.mode;
  const skipMode = rec.status === "running" && skipsEveryAsk(rec.agent, modeNow) ? modeNow : undefined;
  // when the turn was rewound, or its files brought back
  const at = lane.revertedAt ?? lane.backAt;
  return {
    id: rec.id,
    rowKey: sessionRowKey(rec),
    dir: own?.dir ?? null,
    folder: workDir(rec),
    ...(own?.worktree ? { worktree: own.worktree } : {}),
    ...(own?.sparseError ? { sparseError: maskSecrets(own.sparseError) } : {}),
    title: pickTitle(rec, folderName(rec.cwd)).title,
    agent: i.agent,
    agentId: rec.agent,
    // what the agent reported it runs at, else what the person picked before (the composer's chip reads them in this order)
    ...((i.live?.effort ?? rec.effort) ? { effort: i.live?.effort ?? rec.effort } : {}),
    branch,
    status,
    ...(passed !== undefined ? { passed } : {}),
    ...(lane.run?.replayed ? { replayed: true } : {}),
    ...(lane.run ? { ranAt: lane.run.at } : {}),
    // a lane works on a separate branch only while its folder is on it
    line: laneLine({ status, lane, files: i.files, branch: branch?.kind === "own", ask: i.asks[0], time: at === undefined ? undefined : time(at), error }),
    failed: status === "tests_failed" ? failedNames(lane) : { names: [], more: 0 },
    step: turn?.status ?? "",
    since: turn?.startedAt ?? null,
    testing: testState(lane) === "running",
    ...(progress ? { progress } : {}),
    ...(i.diff && (i.diff.added > 0 || i.diff.removed > 0) ? { added: i.diff.added, removed: i.diff.removed } : {}),
    error,
    // only a rewind that put the files back has files to bring back: the agent's own rewind of the last message left them
    canBringBack: status === "reverted" && lane.revertedFiles === true && i.canBringBack === true,
    notLooked,
    ...(notLooked && finishedAt !== undefined ? { finishedAt } : {}),
    ...(lane.endedAt !== undefined ? { endedAt: lane.endedAt } : {}),
    ...(lane.endedInError ? { endedInError: true } : {}),
    ...(lane.endedInterrupted ? { endedInterrupted: true } : {}),
    ...(lane.endedAtLimit ? { atLimit: true } : {}),
    ...(rec.job ? { job: rec.job } : {}),
    ...(skipMode ? { skipMode } : {}),
    ...(rec.helperOf ? { helper: { lead: rec.helperOf.lead, n: rec.helperOf.index + 1, leadTitle: i.leadTitle ?? "" } } : {}),
    ...(rec.startedAt !== undefined ? { startedAt: rec.startedAt } : {}),
    ...(lastAt !== undefined ? { lastAt } : {}),
    ...(rec.cwd ? { repoRoot: rec.cwd } : {}),
    ...(i.changedPaths !== undefined ? { changedPaths: i.changedPaths } : {}),
    ...(i.pathsIncomplete ? { pathsIncomplete: true } : {}),
  };
}

/** What the lanes are read from: the sessions, the app's chats and asks, the sessions whose last rewind's files the shell still
 *  keeps (the turn book's `backs`), and each session's chat. */
export interface LaneStores {
  /** `unseen`: what each session did while the person looked elsewhere (sessions.ts), whose "end" is a lane not looked at. */
  ss: Pick<SessionsState, "list" | "agents" | "live"> & Partial<Pick<SessionsState, "unseen">>;
  app: AppState;
  backs: Readonly<Record<string, unknown>>;
  chatKey: (id: string) => string | null;
}

/** The stores the lanes are read from, followed while the caller is drawn: the Lanes band reads one project's, the side menu every
 *  project's (item 167a). */
export function useLaneStores(): LaneStores {
  const ss = useSessions();
  const app = useStore();
  useLanesVersion();
  const sessions = getSessions();
  // the sessions whose last rewind's files the shell still keeps (the turn book): a lane offers Bring it back for those
  const book = sessions.turns;
  const { backs } = useSyncExternalStore(book.subscribe, book.getState, book.getState);
  return { ss, app, backs, chatKey: sessions.chatKey };
}

/** The same stores as they are now, for what reads them outside a component (the previous and next lane keys, item 167a). */
export function laneStoresNow(): LaneStores {
  const sessions = getSessions();
  return { ss: sessions.getState(), app: getStore().getState(), backs: sessions.turns.getState().backs, chatKey: sessions.chatKey };
}

/** The lines a set of changed files added and removed, in all. */
function diffCounts(files: readonly { added: number; removed: number }[]): { added: number; removed: number } {
  return files.reduce((n, f) => ({ added: n.added + f.added, removed: n.removed + f.removed }), { added: 0, removed: 0 });
}

/** The lanes among the sessions `keep` keeps: the coding sessions that run as a chat, in the sessions' order (newest first). No pull
 *  request is read here: `useLaneRows` adds them for the band. */
export function laneRowsFrom({ ss, app, backs, chatKey }: LaneStores, keep: (rec: SessionRec) => boolean): LaneRow[] {
  const asks = selectAsks(app);
  return ss.list.flatMap((rec) => {
    if (rec.status === "draft" || !keep(rec)) return [];
    // a session in its own terminal has no chat to read a lane from, and a Hermes folder chat is not a coding agent's
    const key = chatKey(rec.id);
    if (!isLaneChat(key)) return [];
    const turn = app.chats[key]?.turn;
    // a helper lane names its lead (item 102h)
    const lead = rec.helperOf ? ss.list.find((x) => x.id === rec.helperOf!.lead) : undefined;
    const lane = laneOf(key);
    const diffs = changedFiles(app.chats[key]);
    const observedPaths: readonly LaneChangedPath[] | null =
      diffs.length > 0
        ? diffs.slice(0, MAX_PATHS_PER_LANE).map((d) => ({ path: d.path, ...(d.from ? { from: d.from } : {}), kind: d.kind }))
        : null;
    const pathsIncomplete = diffs.length > MAX_PATHS_PER_LANE || diffs.some((d) => d.note === "left_out" || (d.more ?? 0) > 0);
    return [
      laneRowOf({
        rec,
        agent: agentLabel(rec.agent, ss.agents),
        ...(lead ? { leadTitle: pickTitle(lead, folderName(lead.cwd)).title } : {}),
        live: ss.live[rec.id],
        lane,
        // the files the chat changed, which only the line of a lane whose last run passed says: the others do not walk the chat for it
        ...(testState(lane) === "passed" ? { files: diffs.length } : {}),
        // the row's +N -M, read only for a lane with a folder of its own, since the others have no change of their own to count
        ...(rec.lane ? { diff: diffCounts(diffs) } : {}),
        changedPaths: observedPaths,
        ...(pathsIncomplete ? { pathsIncomplete: true } : {}),
        turn: turn ? { status: turn.status, startedAt: turn.startedAt, plan: turn.plan } : null,
        // the ask as plain words: its command sits between backticks for a place that draws markdown
        asks: asks.filter((a) => a.bot === key).map((a) => maskSecrets(askText(a.item)).replaceAll("`", "")),
        canBringBack: backs[rec.id] !== undefined,
        // seconds, as a message's time is kept
        lastMessage: (app.chats[key]?.messages ?? []).reduce((m, x) => Math.max(m, x.ts * 1000), 0) || undefined,
        unseen: ss.unseen?.[rec.id] === "end",
      }),
    ];
  });
}

/** The lanes of the project at `root`: its coding sessions that run as a chat, newest first. */
export function useLaneRows(root: string, away = false): LaneRow[] {
  const attentionFilter = useLaneAttentionFilter();
  useReturnContext();
  useOverlapPanelOpen(root);
  const stores = useLaneStores();
  const sessions = getSessions();
  const here = pathKey(root);
  const rows = laneRowsFrom(stores, (rec) => !!root && pathKey(rec.cwd) === here);
  const marks = useRowMarks();
  const ports = useLanePorts(away ? rows.length > 0 : laneOrder(rows, marks, Date.now()).length > 0);
  useChatPullsVersion();
  usePullsVersion();
  // each lane with a branch of its own gets the open pull request made from it, when the app has read one (tasks/pulls.ts)
  const pulls = useLanePulls(
    root,
    rows.flatMap((r) => (r.branch?.kind === "own" ? [r.branch.name] : [])),
  );
  const enriched = rows.map((r) => {
    const own = r.branch?.kind === "own" ? r.branch.name : null;
    // and any chat that opened a pull request itself shows it the same way (item 100, code/chatPull.ts)
    const pull = (own ? pulls.open.get(own) : undefined) ?? asLanePull(chatPullOf(sessions.chatKey(r.id))) ?? undefined;
    const merged = own !== null && pulls.merged.has(own);
    return { ...r, ports: lanePorts(ports, r.dir, portSource), ...(pull ? { pull } : {}), ...(merged ? { merged } : {}) };
  });
  // Terminal-safe Alt+[/Alt+] keyboard stepping across the active attention filter (UX E05, #1119).
  const keyStateRef = useRef({ rows: enriched, filter: attentionFilter, root });
  keyStateRef.current = { rows: enriched, filter: attentionFilter, root };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      if (isTerminalEventTarget(e.target) || isTerminalEventTarget(document.activeElement)) return;
      if (e.code !== "BracketRight" && e.code !== "BracketLeft") return;
      const cur = keyStateRef.current;
      if (!cur.rows.length) return;
      const hits = filterAttentionLanes(cur.rows, cur.filter, {
        now: Date.now(),
        metaOf: (r) => {
          const dir = r.dir ?? r.worktree ?? r.folder ?? null;
          return { projectRoot: cur.root || r.folder || r.dir || null, unsaved: unsavedIn(dir), savedAt: savedAt(dir) };
        },
      });
      if (!hits.length) return;
      e.preventDefault();
      stepAttentionHits(hits, e.code === "BracketRight" ? 1 : -1, openLane);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return enriched;
}

/** A lane settles by itself (item 94, sidebar/rows.ts `settleDue`) while the Code page lists it: when the host said its pull request
 *  merged, or after the quiet days Settings names. The one open in the main column, one whose turn runs and one that asks are left
 *  alone, and so is one the person marked. */
export function useLaneSettle(rows: readonly LaneRow[]): void {
  const inbox = useInbox();
  const marks = useRowMarks();
  const app = useStore();
  const open = app.ui.view === "session" ? app.ui.session : null;
  const due = settleDue(
    rows.map((r) => ({ key: laneKey(r), last: r.lastAt ?? null, needs: r.status === "needs_you", working: r.status === "working", merged: r.merged === true })),
    marks,
    Date.now(),
    { quietDays: inbox.quietDays, merged: inbox.merged },
    rows.find((r) => r.id === open) ? laneKey(rows.find((r) => r.id === open)!) : null,
  );
  const dueKey = due.map((d) => `${d.key}:${d.action.why}`).join("\n");
  useEffect(() => {
    if (due.length) settleRows(due);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dueKey]);
}

/** Opens the session of a lane in the main column, as a notification would. */
export const openLane = (id: string): void => getStore().actions.openSession(id);

/** Opens the lane with its pane on Diff, Preview or Tests (item 249): what a chip's press and its key do for the lane in view, for a lane
 *  that may not be in view yet. The pane is shown again if it was hidden (`setPaneView`), so the press always ends with the chip on screen. */
export function openLaneView(id: string, view: LookView): void {
  openLane(id);
  // a session with no chat has no pane to put a chip on
  const key = getSessions().chatKey(id);
  if (key) setPaneView(key, view);
}

export interface LanesProps {
  view?: LaneView;
  onView?: (view: LaneView) => void;
  /** The kept folders use their existing controls in Removed; no session is started by showing them. */
  removed?: ReactNode;
  rows: LaneRow[];
  /** The project's folder, which a list row reads its main-moved mark and starts its review in. None (a test's list): a row reads no git and
   *  offers no review. */
  root?: string;
  /** The time now (ms), for the time a turn has run. */
  now: number;
  onOpen: (id: string) => void;
  /** The pull request on a lane's row was pressed: Tasks opens on it. Without it the chip is shown and does nothing. */
  onPull?: (pull: LanePull, id: string) => void;
  /** "Ask Kit to fix it" on a row whose pull request has failing checks (item 252). Without it the link is not drawn. */
  onFix?: (row: LaneRow) => void;
  /** New lane: opens the + menu's Chat with Kit choice for this project. Without it the band has no link, and none draws no band. It
   *  shows no key: ⇧⌘N runs the plain + menu (New chat or terminal), which is another action, and a key names one action (item 358). */
  onNew?: () => void;
  /** The lane whose Bring it back is open, and the link on its line that opens or closes it. */
  backOpen?: string | null;
  onBack?: (id: string) => void;
  /** What a row shows under its line: Bring it back's panel (the Code page fills it, since the panel reads the stores). */
  below?: (row: LaneRow, board: boolean) => ReactNode;
  /** What the person did to each row (sidebar/rows.ts), by the session's row key; none: every lane is where it was. */
  marks?: RowMarks;
  /** The line that opens the snoozed and archived lanes is open, and the link that opens or closes it. */
  away?: boolean;
  onAway?: () => void;
  /** The rows of the machines this desktop is connected to, each marked with its machine (item 108e), under the list: not lanes of
   *  this project, so they are not arranged, pinned or put away here. The Code page fills it. */
  machines?: ReactNode;
  /** The jobs whose lanes are shown under their row, and the press that opens or closes one. */
  jobOpen?: readonly string[];
  onJob?: (job: string) => void;
  /** The lanes whose details (their lines under the row, item 353) are shown, and the press of the chevron that shows or hides them. */
  detailsOpen?: readonly string[];
  onDetails?: (id: string) => void;
  /** The job's row was pressed: its side-by-side view opens (item 102b). Without it the press shows or hides the lanes, as the chevron does. */
  onJobView?: (job: string) => void;
  /** Optional explicit attention filter override for deterministic testing. */
  attentionFilter?: LaneAttentionFilter;
  /** Optional advisory shared-path overlap report override for deterministic testing (UX E06, #1120). */
  overlapReport?: LaneOverlapReport;
  /** Optional read-only provider capacity report override for deterministic testing (UX X05, #1129). */
  capacityReport?: CapacityComparisonReport;
  /** Opens existing Settings controls without starting runs or switching providers (UX X05, #1129). */
  onOpenSettings?: (target: CapacitySettingsTarget) => void;
}

/** Build an advisory shared-path overlap report for `rows` scoped strictly to `root` (UX E06, #1120). */
export function overlapReportForRows(rows: readonly LaneRow[], root: string | null | undefined): LaneOverlapReport {
  return compareLaneOverlaps(
    rows.map((r) => ({
      id: r.id,
      title: r.title,
      branch: r.branch?.name ?? null,
      repoRoot: r.repoRoot ?? root ?? null,
      base: r.branch?.kind === "own" ? r.branch.base : null,
      status: r.status,
      merged: r.merged,
      paths: r.changedPaths !== undefined ? r.changedPaths : null,
      incomplete: r.pathsIncomplete,
      movedOffBranch: r.branch?.kind === "moved",
      incomparableBase: !r.branch || r.branch.kind !== "own",
      startedAt: r.startedAt,
      lastAt: r.lastAt,
      added: r.added,
      removed: r.removed,
    })),
    { repoRoot: root ?? null },
  );
}

/** A job's lanes in the order they started, with the job's name: the first message's words, as each lane is titled. */
export interface JobGroup {
  job: string;
  title: string;
  lanes: LaneRow[];
}

/** The jobs among `rows` (item 102a): a job with two or more lanes shown is one group, placed where its first lane stands; `head`
 *  maps that first lane's id to the group and `skip` holds the ids of the other lanes, which are drawn under the group. A job with
 *  a single lane left (the person closed the others) is not grouped: its lane is an ordinary row. */
export function jobGroups(rows: readonly LaneRow[]): { head: Map<string, JobGroup>; skip: Set<string> } {
  const by = new Map<string, LaneRow[]>();
  for (const r of rows) if (r.job) by.set(r.job, [...(by.get(r.job) ?? []), r]);
  const head = new Map<string, JobGroup>();
  const skip = new Set<string>();
  for (const [job, lanes] of by) {
    if (lanes.length < 2) continue;
    const ordered = [...lanes].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    head.set(lanes[0].id, { job, title: ordered[0].title, lanes: ordered });
    for (const l of lanes.slice(1)) skip.add(l.id);
  }
  return { head, skip };
}

/** The helper lanes among `rows` whose lead is listed too (item 102h): `of` maps a lead's id to its helper lanes in their round order,
 *  and `under` holds the ids drawn under their lead rather than as rows of their own. */
export function helperGroups(rows: readonly LaneRow[]): { of: Map<string, LaneRow[]>; under: Set<string> } {
  const ids = new Set(rows.map((r) => r.id));
  const of = new Map<string, LaneRow[]>();
  const under = new Set<string>();
  for (const r of rows) {
    if (!r.helper || !ids.has(r.helper.lead) || r.helper.lead === r.id) continue;
    of.set(r.helper.lead, [...(of.get(r.helper.lead) ?? []), r]);
    under.add(r.id);
  }
  for (const list of of.values()) list.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || (a.helper!.n - b.helper!.n));
  return { of, under };
}

/** One lane where the band draws it, read top to bottom: its place by its marks, and whether it is a helper drawn under its lead. */
export interface LaneInOrder {
  row: LaneRow;
  place: Exclude<RowPlace, "snoozed" | "archived">;
  helper: boolean;
}

/** The lanes the band lists, in the order it draws them with every job's lanes shown: pinned on top in the order pinned, then the rest
 *  as given (newest first), then the settled ones; a job's lanes where its first lane stands, in the order they started; a helper lane
 *  right under its lead. Snoozed and archived lanes are left out, as the band puts them behind its one line, and a lane that asks is
 *  never put away (rows.ts `placeOf`). The side menu lists lanes in this order (item 167a), and the previous and next lane keys step
 *  through it, so `LanesView` and the menu read one order from the same functions. */
export function laneOrder(rows: readonly LaneRow[], marks: RowMarks, now: number): LaneInOrder[] {
  const places = arrange(
    rows.map((r) => ({ key: laneKey(r), needs: r.status === "needs_you", working: r.status === "working", r })),
    marks,
    now,
  );
  const shown: { r: LaneRow; place: LaneInOrder["place"] }[] = [
    ...places.pinned.map((x) => ({ r: x.r, place: "pinned" as const })),
    ...places.normal.map((x) => ({ r: x.r, place: "normal" as const })),
    ...places.settled.map((x) => ({ r: x.r, place: "settled" as const })),
  ];
  const placeOfId = new Map(shown.map((x) => [x.r.id, x.place]));
  const jobs = jobGroups(shown.map((x) => x.r));
  const helpers = helperGroups(shown.map((x) => x.r));
  const out: LaneInOrder[] = [];
  // a lane, then its helpers, each in its own place, as the band's `item` draws them
  const item = (r: LaneRow, place: LaneInOrder["place"]) => {
    out.push({ row: r, place, helper: false });
    for (const h of helpers.of.get(r.id) ?? []) out.push({ row: h, place: placeOfId.get(h.id) ?? place, helper: true });
  };
  for (const { r, place } of shown) {
    const group = jobs.head.get(r.id);
    if (group) for (const l of group.lanes) item(l, placeOfId.get(l.id) ?? place);
    else if (!jobs.skip.has(r.id) && !helpers.under.has(r.id)) item(r, place);
  }
  return out;
}

function JobItem({ group, now, open, onToggle, onView, lane }: { group: JobGroup; now: number; open: boolean; onToggle: () => void; onView?: () => void; lane: (r: LaneRow) => ReactNode }) {
  const needs = group.lanes.some((l) => l.status === "needs_you");
  return (
    <div className="lane lane-job" data-testid={`lane-job-${group.job}`} data-job={group.job} data-needs={needs ? "true" : undefined}>
      {/* the row opens the side-by-side view (item 102b); the chevron before it shows or hides the lanes as rows, as 102a's row did */}
      <div className="rowl job-head">
        <button type="button" className="job-chev" aria-expanded={open} aria-label={t("several.jobTip")} onClick={onToggle} title={t("several.jobTip")} data-testid="lane-job-toggle">
          <Icon name="chevron-right" size={12} />
        </button>
        <button type="button" className="job-open grow" onClick={onView ?? onToggle} title={t("jobview.openTip")} data-testid="lane-job-open">
          <span className="l1">{t("several.jobRow", { n: group.lanes.length, title: group.title })}</span>
          <span className="mut who job-who">
            {group.lanes.map((l) => {
              const mark = laneMarkOf(l.status, false, null, l.passed);
              return (
                <span key={l.id} className="job-one" data-testid={`lane-job-agent-${l.id}`} data-status={l.status}>
                  {l.agentId && <AgentMark agent={l.agentId} size={16} />}
                  <LaneTag tone={mark.tone}>
                    {l.status === "working" ? (
                      <>
                        {l.testing ? t("lane.testing") : l.step || markWords(mark)}
                        {l.since !== null && <span className="when">{elapsed(now - l.since)}</span>}
                      </>
                    ) : (
                      markWords(mark)
                    )}
                  </LaneTag>
                </span>
              );
            })}
          </span>
        </button>
      </div>
      {open && (
        <div className="job-lanes" data-testid="lane-job-lanes">
          {group.lanes.map((l) => lane(l))}
        </div>
      )}
    </div>
  );
}

/** What a lane's branch tag says when pointed at: where the branch was made, or why the folder is on another (the lane's header too,
 *  LaneStep.tsx). */
function branchTitle(b: LaneBranchTag): string {
  switch (b.kind) {
    case "own":
      return b.dir ? t("lane.madeFromIn", { base: b.base, folder: b.dir }) : t("lane.madeFrom", { base: b.base });
    case "moved":
      return t("lane.moved", { branch: b.lane, now: b.name });
    case "folder":
      return t("lane.noBranch");
  }
}

/** A lane's branch as the board draws it (item 328): quiet code text beside the title. It is a name and not a state, so it wears no dot
 *  and no pill (those are the tag's, and say a state), and it gives way with an ellipsis before the state does. */
export function BranchName({ branch, testId }: { branch: LaneBranchTag; testId: string }) {
  return (
    <span className="lane-branch" title={branchTitle(branch)} data-testid={testId} data-kind={branch.kind}>
      {branch.name}
    </span>
  );
}

/** What a lane's card says under its title line, and a list row says in its details: the sparse fallback, the ports, which lead a helper
 *  works for, the pull request with its checks, what a turn costs, the stop at the plan's limit, why a settled lane was put away, the
 *  line for what the state means, and the names of the tests that failed. `answer`: the line carries Answer Kit (the board's card);
 *  a list row has that step on its own line, as its one button. */
export function LaneLines({ row, now, onOpen, onPull, onFix, backOpen, onBack, place, mark, answer = true }: { row: LaneRow; now: number; onOpen: (id: string) => void; onPull?: LanesProps["onPull"]; onFix?: LanesProps["onFix"]; place: RowPlace; mark: RowMark | undefined; answer?: boolean } & Pick<LanesProps, "onBack"> & { backOpen: boolean }) {
  const line = row.status === "failed" ? row.error : row.line ? t(row.line.key, row.line.vars) : "";
  // a lane whose turn ended while the person was elsewhere says when, in front of what its state says
  const finished = finishedWords(row.notLooked, row.finishedAt, now);
  // named pull request checks carried on the list read so the row names failing checks without another request (item 237r)
  const pullChecks = row.pull ? checksLine(row.pull.checks) : null;
  return (
    <>
      {row.sparseError && <p className="mut lline" data-testid="lane-sparse-fallback">{t("lane.sparseFallback", { error: row.sparseError })}</p>}
      <LanePorts ports={row.ports} />
      {row.helper && (
        <p className="mut lline lane-helper-of" data-testid="lane-helper-of">
          {t("helpers.run.laneOf", { n: row.helper.n, lead: row.helper.leadTitle })}
        </p>
      )}
      {row.pull && (
        <p className="mut lline lpull" data-testid="lane-pull-line">
          <button type="button" className="lk" title={t("lane.prTip")} onClick={() => row.pull && onPull?.(row.pull, row.id)} data-testid="lane-pr" data-state={row.pull.state}>
            {t("lane.pr", { n: row.pull.number, state: t(row.pull.state === "draft" ? "tasks.st.draft" : "tasks.st.open") })}
          </button>
          {pullChecks && (
            <>
              {": "}
              <span className="lpull-checks" data-testid="lane-pr-checks" data-tone={pullChecks.tone}>
                {pullChecks.text}
              </span>
            </>
          )}
          {row.pull.source === "github" && <RequestStackChip repo={row.pull.repo} number={row.pull.number} />}
          {/* a failing check is for Kit to look at, in words the owner can send: the effort it will work at is named beside it */}
          {onFix && row.pull.checks && row.pull.checks.failed > 0 && (
            <>
              {" "}
              <button type="button" className="lk" title={t("lane.fixTip")} onClick={() => onFix(row)} data-testid="lane-fix">
                {t("lane.fix")}
              </button>
              {row.effort && (
                <span className="mut" data-testid="lane-fix-effort">
                  {" · "}
                  {effortTitle(row.effort)}
                </span>
              )}
            </>
          )}
        </p>
      )}
      {/* sessions run on the developer's own sign-in, so a turn in progress draws nothing from the AI budget */}
      {row.status === "working" && (
        <p className="mut lline" data-testid="lane-plan">
          {t("lane.free")}
        </p>
      )}
      {/* a turn stopped at the plan's limit waits for the plan: nothing here offers the AI budget instead (item 293) */}
      {row.atLimit && row.status !== "working" && (
        <p className="mut lline" data-testid="lane-at-limit">
          {t("lane.atLimit")}
        </p>
      )}
      {place === "settled" && settledWhy(mark) && (
        <p className="mut lline" data-testid="lane-why">
          {settledWhy(mark)}
        </p>
      )}
      {(line || finished) && (
        <p className="mut lline" data-testid="lane-line">
          {finished && <span data-testid="lane-finished">{finished}</span>}
          {finished && line && " "}
          {line}
          {answer && row.status === "needs_you" && (
            <>
              {" "}
              <button type="button" className="lk" onClick={() => onOpen(row.id)}>
                {t("lane.answer")}
              </button>
            </>
          )}
          {row.canBringBack && (
            <>
              {" "}
              <button type="button" className="lk" aria-expanded={backOpen} onClick={() => onBack?.(row.id)} data-testid="lane-back">
                {t("lane.back")}
              </button>
            </>
          )}
        </p>
      )}
      {row.failed.names.length > 0 && (
        <ul className="lnames mono" data-testid="lane-failed">
          {row.failed.names.map((n) => (
            <li key={n}>{n}</li>
          ))}
          {row.failed.more > 0 && <li className="mut">{t("lane.moreNames", { n: row.failed.more })}</li>}
        </ul>
      )}
    </>
  );
}

function LaneItem({ row, now, onOpen, onPull, onFix, backOpen, onBack, below, place, mark, root, detailsOpen = false, onDetails, board = false, attention = null }: { detailsOpen?: boolean; onDetails?: LanesProps["onDetails"]; row: LaneRow; now: number; onOpen: (id: string) => void; onPull?: LanesProps["onPull"]; onFix?: LanesProps["onFix"]; place: RowPlace; mark: RowMark | undefined; root?: string; board?: boolean; attention?: LaneAttentionHit | null } & Pick<LanesProps, "onBack" | "below"> & { backOpen: boolean }) {
  // a list draws each lane as one row (item 353, LaneRowLine.tsx); the Board keeps the card, with each lane's lines under its title
  // with no project folder (a test's list) the row reads no git and holds no review, so it is drawn as the plain function of its props
  const bufferDir = row.dir ?? row.worktree ?? row.folder ?? null;
  if (!board && !root) return <LaneRowView row={row} now={now} onOpen={onOpen} onPull={onPull} onFix={onFix} backOpen={backOpen} onBack={onBack} detailsOpen={detailsOpen} onDetails={onDetails} place={place} mark={mark} below={below?.(row, false)} unsaved={unsavedIn(bufferDir)} savedAt={savedAt(bufferDir)} attention={attention} />;
  if (!board) return <LaneRowOne row={row} now={now} onOpen={onOpen} onPull={onPull} onFix={onFix} backOpen={backOpen} onBack={onBack} below={below} place={place} mark={mark} root={root} detailsOpen={detailsOpen} onDetails={onDetails} attention={attention} />;
  // one mark a lane (laneMark.ts): the tag is the kit's, with the state's words and its tone, and only the working one moves
  const lm = laneMarkOf(row.status, row.notLooked, null, row.passed);
  return (
    <div
      className={`lane${place === "settled" ? " settled" : ""}${row.helper ? " lane-helper" : ""}`}
      data-testid={`lane-${row.id}`}
      data-row-key={laneKey(row)}
      data-status={row.status}
      data-place={place}
      data-not-looked={row.notLooked || undefined}
      {...(row.helper ? { "data-helper-of": row.helper.lead } : {})}
    >
      {/* dragged onto an open chat's box, the lane brings its context (item 97) */}
      <button type="button" className="rowl" data-lane-open={row.id} onClick={() => onOpen(row.id)} title={t("lane.open")}>
        {place === "pinned" && (
          <span className="lane-pin" role="img" aria-label={t("row.pinned")} title={t("row.pinned")} data-testid="lane-pin">
            ◆
          </span>
        )}
        <span className={`grow l1${row.notLooked ? " unread" : ""}`} data-testid="lane-title">
          {row.title}
        </span>
        <span className="mut who">
          {row.agentId && <AgentMark agent={row.agentId} size={16} />}
          {t("lane.who", { agent: row.agent })}
          {row.effort && (
            <span className="lane-effort" data-testid="lane-effort">
              {" · "}
              {effortTitle(row.effort)}
            </span>
          )}
        </span>
        {row.branch && <BranchName branch={row.branch} testId="lane-branch" />}
        <LaneTag tone={lm.tone} testId="lane-state">
          {row.status === "working" ? (
            <>
              {row.testing ? t("lane.testing") : row.step || markWords(lm)}
              {row.since !== null && <span className="when">{elapsed(now - row.since)}</span>}
            </>
          ) : (
            markWords(lm)
          )}
        </LaneTag>
      </button>
      <LaneLines row={row} now={now} onOpen={onOpen} onPull={onPull} onFix={onFix} backOpen={backOpen} onBack={onBack} place={place} mark={mark} />
      {below?.(row, true)}
      <LaneMore row={row} mark={mark} />
    </div>
  );
}

/** Whether the lane whose session is `rec` has its pane beside its chat in the main column: the session shows its chat and not its
 *  terminal (the keys for the pane's chips leave a terminal alone too, app/shortcuts.ts), the lane is not in its own window, whose
 *  pane is drawn there (`away`), and the view is the developer's, since the owner's view draws no pane (item 251b). A press that shows
 *  a chip is offered only then, since it would show nothing otherwise. */
export const paneInMain = (rec: Pick<SessionRec, "view"> | undefined, away: boolean, view: CodeView): boolean => !!rec && rec.view !== "terminal" && !away && showsCode(view);

/** The More menu entries that open the lane's pane on Diff, Preview or Tests (item 249), in the pane's own order, each pressing `show` with
 *  its look after the menu has closed. A function of its props, so a test can draw it. */
export function LaneLooksView({ show, done }: { show: (view: LookView) => void; done: () => void }) {
  return (
    <>
      {LOOK_VIEWS.map((view) => (
        <button
          key={view}
          type="button"
          role="menuitem"
          className="row-mi"
          onClick={() => {
            done();
            show(view);
          }}
          data-testid={`lane-show-${view}`}
        >
          <MenuIcon name={LOOK_ICON[view]} />
          {t(`lane.show.${view}` satisfies Key)}
        </button>
      ))}
    </>
  );
}

/** Those entries for one lane, which may not be in view: the same press as the chip's. A lane in its own window, or whose session shows
 *  its terminal, or that is drawn in the owner's view, has no pane to show them on, and offers none (a lane in its window offers Return
 *  instead, windows/MovedLane.tsx). */
function LaneLookActions({ row, done }: { row: Pick<LaneRow, "id">; done: () => void }) {
  const away = useLaneAway(row.id);
  const view = useCodeView();
  const rec = useSessions().list.find((r) => r.id === row.id);
  if (!paneInMain(rec, away, view)) return null;
  return <LaneLooksView done={done} show={(view) => openLaneView(row.id, view)} />;
}

/** A lane's menu (Pin, Snooze, Done for now, Archive): the one part of a row that keeps state, so the rest of the view stays a
 *  function of its props. It draws the quiet "more" button, and a right-click anywhere on the row opens the menu too. `className`
 *  is the button's: the band's `lane-more`, or the side menu's `rec-more` for a lane listed there (item 167a). `lead`: the entries a list
 *  row puts first, which act on state the row holds (LaneRowLine.tsx). */
export function LaneMore({ row, mark, className = "lane-more", lead }: { row: LaneRow; mark: RowMark | undefined; className?: string; lead?: (done: () => void) => ReactNode }) {
  // Open in <editor>, for the lane's own folder (never the developer's), only while an editor is installed here (code/editor.ts)
  const folder = row.folder ?? row.dir;
  const editor = useEditorChoice(getHost(), folder);
  const [why, setWhy] = useState("");
  const menu = useRowMenu({
    rowKey: laneKey(row),
    kind: "lane",
    mark,
    name: row.title,
    working: row.status === "working",
    extra: (done) => (
      <>
        {/* what a list row's card used to carry as buttons: Let Kit merge, Put up for review, Remove (item 353, LaneRowLine.tsx) */}
        {lead?.(done)}
        {/* what the pane beside the lane shows, a press from the row as it is from the pane and its keys (item 249) */}
        <LaneLookActions row={row} done={done} />
        <ForkLaneAction id={row.id} menu done={done} onError={setWhy} />
        {/* only while the switch is on and the lane is here (item 163n): open it in its own window */}
        <OpenLaneAction laneId={row.id} menu done={done} />
        {/* only while the lane is in its own window (item 163g): bring it back here */}
        <ReturnLaneAction laneId={row.id} done={done} />
        {editor && folder && (
          <button
              type="button"
              role="menuitem"
              className="row-mi"
              onClick={() => {
                done();
                setWhy("");
                void openFolderInEditor(getHost(), folder).catch((e: unknown) => setWhy(e instanceof Error ? e.message : ""));
              }}
              data-testid="lane-open-editor"
            >
              <MenuIcon mark={{ id: editor.id, title: editor.label }} />
              {t("editor.open", { name: editor.label })}
          </button>
        )}
      </>
    ),
  });
  const here = useRef<HTMLSpanElement>(null);
  const open = menu.open;
  useEffect(() => {
    const lane = here.current?.parentElement;
    if (!lane) return;
    const on = (e: MouseEvent) => {
      e.preventDefault();
      open(e.clientX, e.clientY, lane);
    };
    lane.addEventListener("contextmenu", on);
    return () => lane.removeEventListener("contextmenu", on);
  }, [open]);
  return (
    <span ref={here} className="lane-more-wrap">
      <MoreButton name={row.title} onOpen={menu.open} className={className} />
      {menu.menu}
      {why && (
        <span className="lane-editor-why" role="alert" data-testid="lane-editor-why">
          {why}
        </span>
      )}
    </span>
  );
}

/** Words for where a put-away lane is: Snoozed until a time, or Archived. */
function awayWord(mark: RowMark | undefined, now: number): string {
  if (mark?.archived !== undefined) return t("row.archived");
  if (mark?.untilDone !== undefined) return t("row.snoozedDone");
  return mark?.snoozed !== undefined ? t("row.snoozed", { when: untilWord(mark.snoozed, now) }) : "";
}


function captureAndJump(targetId: string, focusId: string | null, onOpen: (id: string) => void): void {
  const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
  const scroller = typeof document !== "undefined" ? document.querySelector<HTMLElement>(".mpage-body") : null;
  let openId: string | null = null;
  let fromLabel = t("menu.code");
  let draftText: string | null = null;
  try {
    const ui = getStore().getState().ui;
    openId = ui.view === "session" ? ui.session : null;
    const s = getSessions().getState();
    const fromRec = openId ? s.list.find((r) => r.id === openId) : null;
    if (fromRec) fromLabel = pickTitle(fromRec, fromRec.lane?.name ?? fromRec.id).title;
    const fromKey = openId ? getSessions().chatKey(openId) : null;
    const draft = fromKey ? getDraft(fromKey) : null;
    if (draft && draft.length > 0) draftText = draft;
  } catch {
    // ignore outside initialized runtime stores (unit tests)
  }
  pushReturnContext({
    fromLaneId: openId,
    fromLabel,
    filePath: null,
    selection: null,
    scrollTop: scroller?.scrollTop ?? 0,
    draftText,
    focusTestId: active?.dataset?.testid ?? focusId,
  });
  onOpen(targetId);
}

function stepAttentionHits(hits: readonly LaneAttentionHit[], delta: 1 | -1, onOpen: (id: string) => void): void {
  if (!hits.length) return;
  const nextIdx = stepAttentionIndex(hits.length, getAttentionCursor(), delta);
  if (nextIdx < 0) return;
  const target = hits[nextIdx]!;
  const live = `${target.row.title}${target.reasonText ? ` · ${target.reasonText}` : ""}`;
  setAttentionCursor(nextIdx, live);
  captureAndJump(target.row.id, delta === 1 ? "lane-attention-next" : "lane-attention-prev", onOpen);
}

function handleReturnContext(onOpen: (id: string) => void): void {
  const popped = popReturnContext();
  if (!popped) return;
  restoreReturnContext(popped, {
    openLane: (id) => onOpen(id),
    openCode: () => getStore().actions.openPage("code"),
    restoreDraft: (laneId, text) => {
      const key = getSessions().chatKey(laneId);
      if (key) setDraft(key, text);
    },
    getScrollElement: () => (typeof document !== "undefined" ? document.querySelector<HTMLElement>(".mpage-body") : null),
    root: typeof document !== "undefined" ? document : null,
  });
}

/** Hook-free attention filter bar, Next/Prev stepper, and Return-in-context control (UX E05, #1119). */
function LaneAttentionBar({
  rows,
  hits,
  attentionCount,
  currentBranch,
  projects,
  filter,
  onOpen,
}: {
  rows: readonly LaneRow[];
  hits: readonly LaneAttentionHit[];
  attentionCount: number;
  currentBranch: string | null;
  projects: readonly string[];
  filter: LaneAttentionFilter;
  onOpen: (id: string) => void;
}) {
  const returnSnap = peekReturnContext();
  const live = getAttentionLive();

  const kinds: { id: AttentionKind; label: string }[] = [
    { id: "all", label: t("lane.attention.filter.all") },
    { id: "attention", label: t("lane.attention.filter.attention", { n: attentionCount }) },
    { id: "waiting", label: t("lane.attention.filter.waiting") },
    { id: "failed", label: t("lane.attention.filter.failed") },
    { id: "stale", label: t("lane.attention.filter.stale") },
  ];

  if (!rows.length) return null;

  return (
    <div className="lane-attention-bar" data-testid="lane-attention-bar">
      <div className="lane-attention-filters" role="group" aria-label={t("lane.attention.filters")}>
        {kinds.map((k) => (
          <Chip
            key={k.id}
            on={filter.kind === k.id}
            onClick={() => {
              setLaneAttentionFilter({ kind: k.id });
              setAttentionCursor(-1, t("lane.attention.count", { n: hits.length }));
            }}
            testId={`lane-filter-${k.id}`}
          >
            {k.label}
          </Chip>
        ))}
        {currentBranch && (
          <Chip
            on={filter.branch === currentBranch}
            onClick={() => setLaneAttentionFilter({ branch: filter.branch === currentBranch ? null : currentBranch })}
            testId="lane-filter-branch"
          >
            {t("lane.attention.filter.branch", { branch: currentBranch })}
          </Chip>
        )}
        {projects.length > 1 && (
          <select
            className="lane-attention-select"
            aria-label={t("lane.attention.filter.project")}
            value={filter.project ?? ""}
            onChange={(e) => setLaneAttentionFilter({ project: e.target.value || null })}
            data-testid="lane-filter-project"
          >
            <option value="">{t("lane.attention.filter.allProjects")}</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {folderName(p)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="lane-attention-nav">
        <Button kind="quiet" disabled={hits.length === 0} onClick={() => stepAttentionHits(hits, -1, onOpen)} testId="lane-attention-prev">
          {t("lane.attention.prev")}
        </Button>
        <Button kind="quiet" disabled={hits.length === 0} onClick={() => stepAttentionHits(hits, 1, onOpen)} testId="lane-attention-next">
          {t("lane.attention.next")}
        </Button>
        {returnSnap && (
          <Button kind="secondary" onClick={() => handleReturnContext(onOpen)} testId="lane-attention-return">
            {t("lane.attention.returnTo", { place: returnSnap.fromLabel })}
          </Button>
        )}
      </div>
      <p className="vh" role="status" data-testid="lane-attention-live">
        {live}
      </p>
    </div>
  );
}

/** Live read-only capacity strip for the Code page: reads existing local snapshots only (zero runs, zero paid polls). */
function LiveLanesCapacity({
  rows,
  now,
  onOpenSettings,
}: {
  rows: readonly LaneRow[];
  now: number;
  onOpenSettings?: (target: CapacitySettingsTarget) => void;
}) {
  const ss = useSessions();
  const accounts = useAccounts();
  const shops = useStore().shops;
  const authorized = shops?.list ? !helpedShop(shops) : true;
  const atLimitSessionIds = new Set(rows.filter((r) => r.atLimit).map((r) => r.id));
  const lastSeen = readTrackedCapacityAccounts();
  useEffect(() => {
    if (!authorized || !accounts.groups) return;
    for (const g of accounts.groups) {
      if (g.active) observeCapacityAccount(g.cli, g.active);
    }
  }, [authorized, accounts.groups]);
  const report = buildCapacityComparison({
    agents: ss.agents ?? [],
    sessions: ss.list ?? [],
    atLimitSessionIds,
    groups: accounts.groups,
    accountStatus: accounts.status,
    lastSeenAccounts: lastSeen,
    nowMs: now,
    authorized,
  });
  return (
    <CapacityStrip
      report={report}
      onOpenSettings={onOpenSettings ?? ((target) => getStore().actions.openSettings(target))}
    />
  );
}

export function LanesView({ rows, root, now, onOpen, onPull, onFix, onNew, backOpen = null, onBack, below, marks = {}, away = false, onAway, machines, jobOpen = [], onJob, onJobView, detailsOpen = [], onDetails, view = "list", onView, removed, attentionFilter, overlapReport, capacityReport, onOpenSettings }: LanesProps) {
  if (rows.length === 0 && !onNew) return machines ?? null;
  const filter = attentionFilter ?? getLaneAttentionFilter();
  const metaOf = (r: LaneRow) => {
    const bufferDir = r.dir ?? r.worktree ?? r.folder ?? null;
    return {
      projectRoot: root ?? r.folder ?? r.dir ?? null,
      unsaved: unsavedIn(bufferDir),
      savedAt: savedAt(bufferDir),
    };
  };
  const allClassified = rows.map((r) => classifyLaneAttention(r, { now, ...metaOf(r) }));
  const attentionCount = allClassified.filter((h) => h.needsAttention).length;
  const activeFilterOn = filter.kind !== "all" || filter.project !== null || filter.branch !== null;
  const hits = filterAttentionLanes(rows, filter, { now, metaOf });
  const hitById = new Map(hits.map((h) => [h.row.id, h] as const));
  const filteredRows = activeFilterOn ? hits.map((h) => h.row) : rows;
  const currentBranch = rows.find((r) => r.branch?.name)?.branch?.name ?? null;
  const projects = [...new Set(rows.map((r) => root ?? r.folder ?? r.dir).filter((x): x is string => !!x))];
  // pinned on top, in the order pinned, then the rest, then the settled ones, small and quiet. Snoozed and archived lanes are put
  // away: a line under the list counts them and opens them. A lane that asks something is never put away (rows.ts `placeOf`).
  const places = arrange(
    filteredRows.map((r) => ({ key: laneKey(r), needs: r.status === "needs_you", working: r.status === "working", r })),
    marks,
    now,
  );
  const shown: { r: LaneRow; place: RowPlace }[] = [
    ...places.pinned.map((x) => ({ r: x.r, place: "pinned" as const })),
    ...places.normal.map((x) => ({ r: x.r, place: "normal" as const })),
    ...places.settled.map((x) => ({ r: x.r, place: "settled" as const })),
  ];
  const hidden = [...places.snoozed, ...places.archived];
  // the lanes one Ask several message started (item 102a) are one row, whose lanes open under it; a job with one lane left shows as it is
  const jobs = jobGroups(shown.map((x) => x.r));
  // a helper lane is drawn indented under its lead's row while that row is listed here (item 102h); one whose lead is not is a row
  const helpers = helperGroups(shown.map((x) => x.r));
  const isShown = (id: string) => !jobs.skip.has(id) && !helpers.under.has(id);
  const openFromRow = root ? (id: string) => captureAndJump(id, null, onOpen) : onOpen;
  const one = (r: LaneRow, place: RowPlace) => <LaneItem key={r.id} row={r} now={now} onOpen={openFromRow} onPull={onPull} onFix={onFix} backOpen={backOpen === r.id} onBack={onBack} below={below} place={place} mark={marks[laneKey(r)]} root={root} detailsOpen={detailsOpen.includes(r.id)} onDetails={onDetails} board={view === "board"} attention={hitById.get(r.id) ?? null} />;
  const item = (r: LaneRow, place: RowPlace) => {
    const mine = helpers.of.get(r.id);
    if (!mine) return one(r, place);
    return (
      <div key={r.id} className="lane-with-helpers" data-testid={`lane-with-helpers-${r.id}`}>
        {one(r, place)}
        <div className="lane-helpers" data-testid={`lane-helpers-${r.id}`}>
          {mine.map((h) => one(h, shown.find((x) => x.r.id === h.id)?.place ?? place))}
        </div>
      </div>
    );
  };
  // Board shows each lane once, including put-away lanes, just as the switcher can find them.
  const columns = view === "board" ? boardColumns(rows) : [];
  return (
    <>
      <div className="band" data-testid="lanes-band">
        <span>{t("lane.title")}</span>
        <span className="lane-views" role="group" aria-label={t("lane.view")}>
          {/* the kit's chips (item 328): a choice says whether it is on with aria-pressed and is filled when it is, so the view in use is never told by colour alone */}
          {(["list", "board"] as const).map(v => <Chip key={v} on={view === v} onClick={() => onView?.(v)} testId={`lane-view-${v}`}>{t(`lane.view.${v}`)}</Chip>)}
        </span>
        {onNew && (
          <span className="lk-w">
            <button type="button" className="lk" onClick={onNew} title={t("lane.newTip")} data-testid="lane-new">
              {t("lane.new")}
            </button>
          </span>
        )}
      </div>
      {view === "list" && rows.length > 0 && (root !== undefined || attentionFilter !== undefined) && (
        <LaneAttentionBar
          rows={rows}
          hits={hits}
          attentionCount={attentionCount}
          currentBranch={currentBranch}
          projects={projects}
          filter={filter}
          onOpen={onOpen}
        />
      )}
      {view === "board" ? (
        <div className="lane-board" data-testid="lane-board" role="group" aria-label={t("lane.view.board")} onKeyDown={e => {
          const target = e.target as HTMLElement;
          const id = target.dataset.laneOpen;
          if (!id || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
          if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) onOpen(id); return; }
          const next = boardNeighbor(columns, id, e.key);
          if (next === null) return;
          e.preventDefault();
          e.stopPropagation();
          Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-lane-open]")).find(b => b.dataset.laneOpen === next)?.focus();
        }}>
          {columns.map(g => <section className="lane-column" key={g.column} aria-label={t(`lane.column.${g.column}`)} data-testid={`lane-column-${g.column}`}>
            <h3>{t(`lane.column.${g.column}`)}</h3>
            {g.column === "removed" ? removed ?? <p className="mut lane-board-empty">{t("lane.board.empty")}</p> : g.rows.length ? g.rows.map(r => one(r, shown.find(x => x.r.id === r.id)?.place ?? (marks[laneKey(r)]?.archived !== undefined ? "archived" : "snoozed"))) : <p className="mut lane-board-empty">{t("lane.board.empty")}</p>}
          </section>)}
        </div>
      ) : activeFilterOn && filteredRows.length === 0 ? (
        <div className="lane-attention-empty" data-testid="lane-attention-empty">
          <p className="mut">{t("lane.attention.empty")}</p>
          <Button kind="secondary" onClick={resetLaneAttentionFilter} testId="lane-attention-reset">
            {t("lane.attention.reset")}
          </Button>
        </div>
      ) : filteredRows.length > 0 && (
        <div className="lanes" data-testid="lanes">
          {shown.map(({ r, place }) => {
            const group = jobs.head.get(r.id);
            if (group) return <JobItem key={`job-${group.job}`} group={group} now={now} open={jobOpen.includes(group.job)} onToggle={() => onJob?.(group.job)} onView={onJobView ? () => onJobView(group.job) : undefined} lane={(l) => item(l, shown.find((x) => x.r.id === l.id)?.place ?? place)} />;
            return isShown(r.id) ? item(r, place) : null;
          })}
          {hidden.length > 0 && (
            <>
              <button type="button" className="lk lane-away" aria-expanded={away} onClick={onAway} data-testid="lane-away">
                {t("lane.away", { n: hidden.length })}
              </button>
              {away &&
                hidden.map((x) => (
                  <div key={x.r.id} className="lane-away-row" data-testid={`lane-away-${x.r.id}`}>
                    <span className="mut lane-away-word">{awayWord(marks[x.key], now)}</span>
                    {item(x.r, marks[x.key]?.archived !== undefined ? "archived" : "snoozed")}
                  </div>
                ))}
            </>
          )}
        </div>
      )}
      {(root !== undefined || overlapReport !== undefined) && rows.length >= 2 && (() => {
        const report = overlapReport ?? overlapReportForRows(rows, root);
        const repoKey = root ?? report.repoRoot;
        return (
          <LaneOverlapPanelView
            report={report}
            open={overlapReport !== undefined ? true : getOverlapPanelOpen(repoKey)}
            onToggle={(next) => setOverlapPanelOpen(repoKey, next)}
            onOpenLane={openFromRow}
          />
        );
      })()}
      {capacityReport !== undefined ? (
        <CapacityStrip report={capacityReport} defaultOpen onOpenSettings={onOpenSettings} />
      ) : root !== undefined ? (
        <LiveLanesCapacity rows={rows} now={now} onOpenSettings={onOpenSettings} />
      ) : null}
      {machines}
    </>
  );
}
