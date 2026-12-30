import { beginMachineInput, machineUpdateHeld } from "../remote/updateGate";
// SESSIONS: the agent sessions manut started in this run of the app. Each one is an allow-listed agent
// (claude, codex, omo, dsh, omh, pi, omp, grok) in a folder the person picked. Most open as a chat: Claude Code,
// Codex, OmO, pi and oh-my-pi run in their structured mode in the desktop shell (src-tauri/src/agent_chat.rs),
// oh-my-hermes opens a Hermes chat in that folder through the bridge (`folder.open`). Their events land in
// the app store under the session's own chat key, so the bot chat's timeline, activity line, cards and
// composer draw them. DSH (DeepSeek Harness) is a chat too, one headless run per message continuing the harness's
// own session (`--session-id`); it has no terminal view. Grok has no chat mode here, so it stays a terminal (xterm on
// a pseudo-terminal). Every other chat can switch to its agent's terminal view.
//
// SESSIONS + opens a small menu of the agents; picking one opens a New session chat on it at once (a draft), its
// folder in the chip under the composer (the last folder used, else home). Nothing starts until the first message, which becomes the
// agent's first prompt (a terminal agent starts on Start and is sent nothing); then agent and folder are fixed.
// Closing a draft starts nothing.
//
// A session's program lives only while the app runs. The list itself comes back after a restart (resume.ts saves
// it): a Claude Code or Codex chat that was running continues its conversation in the same folder and account,
// the others come back paused with a Resume button, ended ones stay ended, and a draft comes back as a draft
// (never started). The last few folders (with the agent that used each) are remembered on this computer.
//
// Files the person attaches (paste, the + menu, a drop) are saved by the shell under manut's own folder, one per
// session (`~/.manut/session-files/<id>/`, removed when the session is closed). A picture goes to the agent as its
// own image input (Claude Code and OmO / pi inline, Codex by the saved path); any other file is named in the
// message by its saved copy's path. An oh-my-hermes session takes no files: the bridge attaches files to a bot's
// main chat only.
import { useSyncExternalStore } from "react";
import { readTermSettings } from "./term/settings";
import { forgetHistory, pruneHistory, watchHistorySetting } from "./term/history";
import { onPanelReady, onPendingPanelClose, savedPanelDaemons, savedPanelKeys } from "../terminal/state";
import { LINK_COPIED_EVENT, newLinkId, termLinkUrl } from "./termLink";
import { acpRow, agentDef, agentLabel, asksFirst, continues, draftAgent, draftFolder, draftOpen, hermesOnly, installLine, isAgentId, isBuiltin, isGone, isShell, isTerminalRec, OPEN_KEY, opensAs, pushRecent, savedOpen, RECENT_KEY, registerAcp, SHELL, sessionMode, folderName, type AgentId, type OpenAs, type Unseen, type SessionRec } from "./agents";
import { clearSuggestion, noteSuggestion } from "../chat/suggestion";
import { suggestOn, suggestWorks } from "../lib/suggest";
import { acceptTitle, chatMaterial, titleRequest, wantsTitle, whyKey } from "./titleWords";
import { titleModel } from "../lib/titleModel";
import { NAME_MAX, pickTitle, promptTitle, putTitle, TITLES_KEY } from "./titles";
import { draftGen } from "../app/draftScope";
import { getDraft, leftOfDraft, setDraft as setUnsent } from "../app/drafts";
import { foldJournal, journalHeldIds, newerThan, olderThan } from "./journalFold";
import { getHost, type ChatEvent, type ChatInput, type HeldChat, type OutboxEffect, type PastChat, type SessionHost } from "./host";
import { heldByCore, noticeEvent } from "./turnNotice";
import { DaemonLaneAsks } from "./daemonLaneAsks";
import { answerInCore, LOCAL_OWNER } from "./coreAnswer";
import { localBot } from "../peers/peerKey";
import { askOpen, folderKey, getStore, notifyErrorsEnabled, notifySessionEvent, notifySessionNote, onBridgeEvent, asksIn, setChatRoute, setSessionKeyLookup, type ApprovalItem, type OutFile, type Store } from "../state/store";
import { createSentFiles, type Prepared } from "./sentFiles";
import { createSteerQueue, SIGNED_OUT } from "./steerQueue";
import { createWindowHeld, pageName } from "./windowHeld";
import { createTerminals, loadXterm, type Adoptable, type Xterm } from "./terminals";
import { isDaemonId, KEPT_GONE, KEPT_UNREACHABLE, type DaemonHeld } from "./term/daemon";
import type { TermOwner } from "./termOwner";
import type { AccountGroup, ApprovalChoice, BridgeEvent, ClarifyAnswers, DiffFile, EventOf, Msg } from "../lib/protocol";
import { settleApproval } from "../chat/cards/respond";
import { afterBranchRead, beforeBranchRead, dialVerdict, gitDecides, kitAnswer, noteChange, savesAlone } from "../code/kitAsks";
import type { GitSettings } from "../code/command";
import { askReachedWithoutDial, replayEnded } from "../measures/dial";
import type { DialVerdict } from "../measures/shell";
import { chatContinues, chatNotContinuing, chatSpoke } from "../measures/start";
import { readSaved, SAVED_READ_MS } from "../code/secrets";
import { laneBranchNames, planLaneBranch, workDir, type LaneBranch, type LaneSource } from "../code/laneBranch";
import { openFolderInEditor, setFolderRows } from "../code/editor";
import { startOf, worktreeSettings } from "../lib/worktrees";
import { forgetLane, keptLanesChanged, laneOf, noteKeptAtClose, noteLaneEvent } from "../code/laneStore";
import { forgetChatPull, noteChatPull } from "../code/chatPull";
import { taskHost, type TaskHost } from "../tasks/host";
import { adoptPreviews as adoptRunningPreviews, forgetPreview, holdPreviewAdoption, previewKeyFor, releasePreviewAdoptionHold } from "../code/previewStore";
import { forgetTermPreview } from "../code/termPreviewPane";
import { forgetOwnerPreview } from "../code/ownerPreviewState";
import { requestLaneScripts, withdrawLaneSetup } from "../code/laneScripts";
import { continuesItself, flushResume, MAX_QUEUED_FIRST, MAX_QUEUED_TOTAL, type SavedQueued, type SavedSession } from "../app/resume";
import { accountGroups } from "../settings/accounts/useAccounts";
import { ASK_MODE, modesOf, skipsEveryAsk, startAgain, steersOf } from "./controls";
import { skipConfirmations } from "./skipAsk";
import { askRefusal, type AskPick, type AskRefusal } from "../jobs/ask";
import { noteChoices } from "../jobs/choices";
import { followUp as savedFollowUp, type FollowUp } from "../chat/box/keys";
import { draftFolders } from "../app/stash";
import { bareText, carry, type Scope } from "../chat/box/carry";
import { busyMate, continuedDraft, laneFree, type ContinuePick } from "./continueWith";
import { parseCommands, type AgentCommand } from "../chat/parts/commands";
import { noteMcpSeen } from "../settings/mcp/agentConfig";
import { t as tr, type Key } from "../i18n";
import { recordError } from "../report/errors";
import { notesSaid } from "./projectNotes";
import { createLeadLanes } from "../jobs/leadLanes";
import { createHelperLandings } from "../jobs/helperLanding";
import { restoreRounds, saveRounds, type SavedRounds } from "../jobs/helperRestore";
import { createHelperRuns, type StartHelper } from "../jobs/helperRuns";
import type { LaneMade } from "../code/laneBranch";
import { createReach, type OpenLane } from "../jobs/reachChats";
import { createShare } from "../jobs/shareChats";
import { artifactSettings, onArtifactSettings } from "../lib/artifactLinks";
import { runtimeKind } from "../runtime";
import { appReader } from "../chat/box/contextReader";
import { chatScope } from "../chat/box/scope";
import type { ThreadRef } from "../chat/box/threadContext";
import { windowWatched, type SessionNote } from "../lib/notify";
import { secondaryWatchingTerminal } from "../windows/holder";
import { sessionAway } from "../windows/termPlacement";
import { createCloseGrace, graceMs, restoreSplitIn, type SplitWas } from "./closeGrace";
import { watchOpenFolder } from "./revealOpen";
import { getSplit, groupOf, leaveIn, setSplit } from "./splitState";
import { folderGroups, getFolderPrefs, orderFolders, pathKey } from "./folders";
import { broughtBackNote, REWINDS, rewoundNote, TurnBook, turnTitle } from "./rewind";
import { NO_RULES, signedOutSaid, errText } from "./sessionErrors";
import { isPlanLimit, planLimitSaid } from "./planLimit";
import { clock as clockWords } from "../sidebar/usageFormat";
import { reportSignin, reportTurnSignin } from "./providerSignins";
import { accountFor, SWITCH_KEEPS, TERM_REOPENS, termComesBack } from "./sessionPure";
export { ACCOUNT_CLI, accountFor } from "./sessionPure";
import { readRecent, readTitles, titleKey, TITLED, readOpens } from "./sessionBooks";
import "./sessionErrors";
import type { ModelOption, SessionsState, AgentLive, Term, ChatProc } from "./sessionTypes";
import type { WorkflowLevel } from "../workflows/level";
export type { ModelOption, SessionsState, AgentLive } from "./sessionTypes";

/** The agents whose chats a page that loads takes up again (item 213): those whose adapter in the shell says every request its agent
 *  waits on (`Adapter::adoptable`), so a replay puts the page exactly the asks that wait. Every other agent's chat stops on a load,
 *  as before. */
const TAKES_UP: readonly string[] = ["claude", "codex"];

/** The time and a repeating timer, as the sessions store reads them: helper lanes' budgets (item 102h) run on it, and a test passes a
 *  stand-in clock. */
export interface SessionClock {
  now(): number;
  every(ms: number, fn: () => void): () => void;
}
const realClock: SessionClock = {
  now: () => Date.now(),
  every: (ms, fn) => {
    const t = setInterval(fn, ms);
    return () => clearInterval(t);
  },
};

/** One targeted change to the sessions list, sent immediately to the core (item 218b). */
export type SessionMutation =
  | { kind: "upsert"; id: string }
  | { kind: "remove"; id: string }
  | { kind: "move"; id: string; to: string; after: boolean };

/** Payload carried in a `workflow_step` outbox effect (item 219a). */
export interface WorkflowStepPayload {
  run: string;
  file: string;
  step: number;
  text: string;
}

/** Workflow runner hooks driven by `sessions.ts` from the core outbox (item 219a). */
export interface WorkflowOutboxHandler {
  runStep(effect: OutboxEffect): Promise<boolean>;
  uncertainStep(effect: OutboxEffect): Promise<boolean>;
  turnEnded(session: string, turn: number, outcome: string, answer: string): Promise<void>;
}

/** How many times a failed outbox take is tried again, and the first wait in ms (doubling each time). */
const OUTBOX_RETRIES = 5;
const OUTBOX_RETRY_MS = 500;

/** The chat's line for each note the shell sends that names MCP servers a chat did not start or was not handed. A `Map`, so a
 *  kind that is a name every object has (`constructor`) finds nothing. */
const SERVERS_NOTES = new Map<string, Key>([
  ["mcp_differs", "ss.mcpDiffers"],
  ["mcp_lane_files", "ss.mcpLaneFiles"],
  ["mcp_app_left", "ss.mcpAppLeft"],
  ["mcp_app_unwritten", "ss.mcpAppUnwritten"],
]);

/** `pulls`: the Tasks host a chat's own pull request is read through (item 100, code/chatPull.ts); none reads nothing. `clock`: the
 *  time helper lanes' budgets count by (item 102h). */
/** A phone's file refused after the rewind snapshot because its grant went meanwhile: carries the reason `routeFile` answers with. */
class RefusedSend extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export function createSessions(host: SessionHost, store: () => Store = getStore, accounts: () => AccountGroup[] | null = () => null, pulls: () => Pick<TaskHost, "remote" | "view"> | null = () => null, clock: SessionClock = realClock) {
  let state: SessionsState = { agents: null, home: null, scratch: null, list: [], recent: readRecent(), opens: readOpens(), models: {}, notes: {}, live: {}, unseen: {} };
  const listeners = new Set<() => void>();
  const mutationListeners = new Set<(m: SessionMutation) => void>();
  let restoring = false;
  let explicitMove: { id: string; to: string; after: boolean } | null = null;
  const terms = new Map<string, Term>();
  const procs = new Map<string, ChatProc>();
  const daemonAsks = new DaemonLaneAsks();
  const daemonEventHigh = new Map<string, number>();
  const daemonReplayStarted = new Set<string>();
  const daemonSavedMessages = new Map<string, Msg[]>();
  /** app-store chat key per session id */
  const keys = new Map<string, string>();
  /** How many turns each session has started in this page. A turn end's outbox work reads it before its take and again after, so a
   *  finished mark taken for an earlier turn is not set once a newer one is running. */
  const turnStarts = new Map<string, number>();
  /** Sessions whose outbox take failed and is waiting to be tried again (one timer each). */
  const outboxRetry = new Map<string, ReturnType<typeof setTimeout>>();
  /** Sessions whose initial post-adoption outbox take is still in flight (item 219a): workflow resume waits for it so an
   *  uncertain step or a turn end that completed during reload is applied before `resumePlan` decides. */
  const outboxSettlingSet = new Set<string>();
  /** Replayed turn answers keyed by session -> `chat_seq`, collected purely on replay so late workflow turns can branch `if` steps. */
  const replayedLastMsg = new Map<string, string>();
  const replayedAnswers = new Map<string, Map<number, string>>();
  /** Workflow runner callbacks registered via `onOutboxWorkflow`, plus effects/ends buffered if adoption completes before `startWorkflows`. */
  let workflowOutbox: WorkflowOutboxHandler | null = null;
  const pendingWorkflowEffects: OutboxEffect[] = [];
  const pendingWorkflowEnds: { session: string; turn: number; outcome: string; answer: string }[] = [];
  let seq = 0;
  let localSeq = 0;
  /** Counts the drains of events held through a reconnect, so a watcher can tell that two ends came out of one drain. */
  let drainSeq = 0;
  let resetDone: Promise<void> | null = null;
  let restored = false;
  /** The account a session starts with and its conversation is looked for in: the one it was made with or ran with
   *  (none = unknown: the shell uses the one picked for new sessions), so switching the account for new sessions
   *  does not start a kept conversation id in another account's home. */
  const accountOf = (r: SessionRec) => r.account;
  /** TERMINALS sessions put back after a restart whose agent continues its own conversation: their next start (once)
   *  continues it (`--resume`, `codex resume`) instead of starting a new one. */
  const termAgain = new Set<string>();
  /** TERMINALS sessions put back after a restart whose kept history goes into their terminal before their program's
   *  first output (once). */
  const histBack = new Set<string>();
  /** TERMINALS rows whose program the terminal helper keeps (item 153f): their terminal takes it up again instead of starting
   *  one, once; where the helper no longer has it the row does what a restart always did. */
  const adopts = new Map<string, Adoptable>();
  /** Each TERMINALS session's history keeping (term/history.ts). */
  const histOf = new Map<string, { touch: () => void; stop: () => void; flush: () => void }>();
  watchHistorySetting(host);
  /** drafts whose agent / folder the person picked: a late agent or home look-up no longer moves them */
  const picked = new Map<string, { agent?: boolean; cwd?: boolean }>();
  let notify: ((ev: BridgeEvent) => void) | null = null;
  let notifyState: ((id: string, n: SessionNote) => void) | null = null;

  const emitMutation = (m: SessionMutation) => {
    for (const fn of [...mutationListeners]) fn(m);
  };
  const set = (patch: Partial<SessionsState>) => {
    const prevList = state.list;
    state = { ...state, ...patch };
    if (patch.list) {
      const move = explicitMove;
      explicitMove = null;
      if (!restoring && mutationListeners.size > 0) {
        if (move) {
          emitMutation({ kind: "move", ...move });
        } else {
          const prevById = new Map(prevList.map((r) => [r.id, r]));
          const nextById = new Map(state.list.map((r) => [r.id, r]));
          for (const r of prevList) if (!nextById.has(r.id)) emitMutation({ kind: "remove", id: r.id });
          for (const r of state.list) if (prevById.get(r.id) !== r) emitMutation({ kind: "upsert", id: r.id });
        }
      }
    }
    for (const l of [...listeners]) l();
  };
  const rec = (id: string) => state.list.find((s) => s.id === id);
  /** Outbox bridge passed to `leadLanes` and `reachChats` so `sessions.ts` stays the sole caller of `host.outbox*` (settleOnce.test.ts). */
  const cardOutbox = (kind: "start_helpers" | "reach") => ({
    post: (session: string, turn: number, outcome: string, payload: unknown) =>
      host.outboxPost ? host.outboxPost(session, turn, kind, outcome, payload) : Promise.resolve(null),
    settle: (id: string, commandId: string, answer: string) =>
      host.outboxSettle ? host.outboxSettle(id, commandId, answer) : Promise.resolve(null),
    done: (ids: string[]) => (host.outboxDone ? host.outboxDone(ids) : Promise.resolve()),
  });

  /** Helper requests of lead lanes (item 102e, src/jobs/leadLanes.ts): the Helpers switch, the lead's note in front of each message
   *  while it is on, and the Start helpers card a turn's answer can ask for. It starts no agent. */
  const leads = createLeadLanes({
    rec,
    chatKey: (id) => keys.get(id),
    store: () => store(),
    agents: () => state.agents,
    models: (id) => state.models[id] ?? [],
    efforts: (id) => state.live[id]?.efforts ?? [],
    outbox: cardOutbox("start_helpers"),
  });
  /** Chats that reach other chats (item 102k, src/jobs/reachChats.ts): the "Kit may reach" list under a chat's box, the note naming it
   *  in front of each message, and the read, send and open cards a turn's answer can ask for. Nothing of another chat moves but from
   *  a card's press; a message into another chat goes through `route`, which sends text and nothing else. */
  const reach = createReach({
    rec,
    chatKey: (id) => keys.get(id),
    store: () => store(),
    agents: () => state.agents,
    models: (id) => state.models[id] ?? [],
    efforts: (id) => state.live[id]?.efforts ?? [],
    reader: () =>
      appReader({
        store: store(),
        sessions: { getState: () => state, chatKey: (id: string | null) => (id ? (keys.get(id) ?? null) : null), byKey: (key: string) => byKey(key) },
        host,
        groups: accounts,
      }),
    setList: (id, list) => patchRec(id, { reach: list.length ? [...list] : undefined }),
    sendTo: (id, text) => send(id, text, "queue", true),
    route: (id, text) => route(id, text),
    running: (id) => {
      const p = procs.get(id);
      return p?.kind === "agent" && p.hostId !== undefined && rec(id)?.status === "running";
    },
    openLane: (p) => startOpenedLane(p),
    laneScope: (agent) => chatScope("agent:", null, { agent: agent, status: "draft" }, accounts()),
    outbox: cardOutbox("reach"),
  });
  /** An agent asking to share a file of its lane as a public link (item 246, src/jobs/shareChats.ts): offered only while Settings ›
   *  Library › Allow publishing public links is on, on the Connected runtime, in a chat the app runs as its own. Its card
   *  is the Artifacts page's own ask, and nothing is published but by the person's yes on it. */
  const share = createShare({
    rec,
    chatKey: (id) => keys.get(id),
    store: () => store(),
    agents: () => state.agents,
    // read at the moment it is asked, never kept: turning the switch off stops the next note, card and press
    allowed: () => artifactSettings().publish,
    connected: () => runtimeKind() === "http",
    readFile: (dir, path) => (host.laneFile ? host.laneFile(dir, path) : Promise.reject(new Error("unread"))),
    list: () => store().actions.artifactsList(),
    publish: (ask) => store().actions.artifactsPublish(ask),
    // the answer goes at once only to an idle chat with nothing of the person's waiting; else it waits for the next message
    sendFromApp: (id, text) => {
      const key = keys.get(id);
      if (working(id) || (key && chatOf(key)?.queue?.length)) return Promise.resolve(false);
      return sendFromApp(id, text);
    },
  });
  // the switch turned off takes back every open share card at that moment, so turning it on again makes none answerable; it lives
  // as long as the store, as the bridge's listeners below do
  onArtifactSettings(() => share.switched());
  /** Helper lanes (item 102h, src/jobs/helperRuns.ts): each round the person approved with Start helpers starts its helper lanes as
   *  this Mac has room (`startHelperLane`), each in its agent's Ask mode, and runs their budgets, their Stop and their end. Nothing of
   *  it answers an ask: a helper's asks are its own cards. */
  const runs = createHelperRuns({
    rec,
    asks: (id) => {
      const key = keys.get(id);
      return key ? asksIn(store().getState(), key).map((a) => a.item.request_id) : [];
    },
    working: (id) => working(id),
    lastAnswer: (id) => {
      const key = keys.get(id);
      const items = key ? (store().getState().chats[key]?.items ?? []) : [];
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.kind === "assistant") return it.text;
      }
      return "";
    },
    title: (id) => {
      const r = rec(id);
      return r ? pickTitle(r, folderName(r.cwd)).title : "";
    },
    othersRunning: () => state.list.filter((r) => r.job && working(r.id)).length,
    rounds: (lead) => leads.roundsOf(lead),
    setRounds: (lead, r) => leads.setRounds(lead, r),
    memory: () => (host.machineMemory ? host.machineMemory() : Promise.resolve(null)),
    groups: () => accounts(),
    freshJob: () => `j${freshLinkId()}`,
    startLane: (p) => startHelperLane(p),
    interrupt: (id) => input(id, { kind: "interrupt" }),
    steer: (id, text) => input(id, { kind: "steer", id: `local-s${++localSeq}`, text }),
    // the budget's request for a report is the app's words to the helper, not the person's: the prompt history never learns it
    send: (id, text) => send(id, text, "queue", true),
    endIdle: (id) => stopIdle(id),
    note: (id, text) => {
      const key = keys.get(id);
      if (key) store().dispatch({ type: "system.note", bot: key, text, now: Date.now() });
    },
    now: () => clock.now(),
    every: (ms, fn) => clock.every(ms, fn),
  });
  leads.whenRoundApproved((r) => runs.approved(r));
  /** Landings and the hand-over (items 102i and 102j, src/jobs/helperLanding.ts): each helper lane that came back in its round has
   *  its work landed in its lead lane's folder by the shell, one at a time and only while the lead is idle, and once everything is
   *  settled the reports go to the lead in one message. Nothing of it answers an ask. */
  const landings = createHelperLandings({
    laneDir: (id) => {
      const lane = rec(id)?.lane;
      return lane?.worktree ?? lane?.dir ?? null;
    },
    working: (id) => working(id),
    ready: (id) => {
      const p = procs.get(id);
      return !!p && p.kind === "agent" && p.hostId !== undefined && rec(id)?.status === "running";
    },
    asks: (id) => {
      const key = keys.get(id);
      return key ? asksIn(store().getState(), key).map((a) => a.item.request_id) : [];
    },
    personWaiting: (id) => {
      const key = keys.get(id);
      return !!(key && chatOf(key)?.queue?.length);
    },
    rounds: (lead) => leads.roundsOf(lead),
    setRounds: (lead, r) => leads.setRounds(lead, r),
    helperSessions: (lead) => state.list.filter((r) => r.helperOf?.lead === lead).map((r) => r.id),
    land: (dir) => (host.laneLand ? host.laneLand(dir) : Promise.reject(new Error("no_shell"))),
    takeBack: (dir) => (host.laneTakeBack ? host.laneTakeBack(dir) : Promise.reject(new Error("no_shell"))),
    send: (id, text) => sendFromApp(id, text),
    note: (id, text, detail) => {
      const key = keys.get(id);
      if (key) store().dispatch({ type: "system.note", bot: key, text, now: Date.now(), ...(detail ? { detail } : {}) });
    },
    words: () => ({ reported: tr("helpers.reported"), failed: tr("helpers.reportFailed"), showSent: tr("helpers.showSent"), showUnsent: tr("helpers.showUnsent") }),
    every: (ms, fn) => clock.every(ms, fn),
  });
  runs.whenBack((b) => landings.back(b));
  /** The session whose chat has app-store key `key`. */
  const byKey = (key: string) => {
    for (const [id, k] of keys) if (k === key) return rec(id) ?? null;
    return null;
  };
  /** A link id no session in the list holds (termLink.ts). */
  const freshLinkId = (taken: ReadonlySet<string> = new Set(state.list.map((r) => r.linkId).filter((x): x is string => !!x))): string => {
    for (;;) {
      const id = newLinkId();
      if (!taken.has(id)) return id;
    }
  };

  // ---- what a session did while the person looked elsewhere --------------------------------

  /** The person sees session `id` right now: the window has focus and shows it. */
  const watching = (id: string) => {
    const ui = store().getState().ui;
    // a terminal in the second window is looked at while the person is in that window (item 266, as a lane there is, store.ts)
    return (windowWatched() && !sessionAway(id) && ui.view === "session" && ui.session === id) || secondaryWatchingTerminal(id);
  };
  /** A helper lane's name in Needs you and its notifications (item 102h): "Helper 1 of Add the PromptPay QR (Codex)", so an ask of
   *  it is never read as its lead's or another lane's. Null for any other session. */
  const helperName = (r: SessionRec): string | null => {
    if (!r.helperOf) return null;
    const lead = rec(r.helperOf.lead);
    const title = lead ? pickTitle(lead, folderName(lead.cwd)).title : tr("ss.session");
    return tr("helpers.run.askName", { n: r.helperOf.index + 1, lead: title, agent: agentLabel(r.agent, state.agents) });
  };
  /** `web-app · Claude Code`, as its notifications and its Needs-you row name it. */
  const nameOf = (r: SessionRec) => helperName(r) ?? `${r.cwd.split(/[\\/]/).filter(Boolean).pop() ?? r.cwd} · ${agentLabel(r.agent, state.agents)}`;
  /** Session `id` did something the person did not see: its row carries it until they open the session. True when
   *  this is news (they are not watching, and the row does not say it already). */
  const flag = (id: string, what: Unseen): boolean => {
    if (!rec(id) || watching(id) || state.unseen[id] === what) return false;
    set({ unseen: { ...state.unseen, [id]: what } });
    return true;
  };
  /** The person opened session `id`: what its row carried for them is seen. */
  const seen = (id: string) => {
    if (!(id in state.unseen)) return;
    const unseen = { ...state.unseen };
    delete unseen[id];
    set({ unseen });
  };
  /** Session `id`'s program ended or could not start while the person was elsewhere: its row says so and a
   *  notification goes out. */
  const tellEnd = (id: string, kind: "ended" | "failed", detail: { code?: number | null; error?: string }, told = false) => {
    const r = rec(id);
    if (!r || watching(id)) return;
    flag(id, "end");
    // `told`: the turn that failed with it said the same reason (a notification only with "Also notify on errors");
    // `ms`: a program that ends within its first seconds did not really run
    notifyState?.(id, { kind, name: nameOf(r), ...detail, ms: Date.now() - r.startedAt, told });
  };
  const patchRec = (id: string, p: Partial<SessionRec>) => {
    if (p.error) recordError("session", p.error);
    set({ list: state.list.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  };
  let titles = readTitles();
  const saveTitles = (next: Record<string, string>) => {
    titles = next;
    try {
      localStorage.setItem(TITLES_KEY, JSON.stringify(next));
    } catch {
      /* no storage */
    }
  };
  /** The agent's conversation id is known now: a name given before it was keeps under it, a saved one comes back. */
  const onAgentSession = (id: string) => {
    const r = rec(id);
    const k = r && titleKey(r);
    if (!r || !k) return;
    if (r.title && titles[k] !== r.title) saveTitles(putTitle(titles, k, r.title));
    else if (!r.title && titles[k]) patchRec(id, { title: titles[k] });
  };
  /** The title the agent wrote for this conversation in its own session files (Claude Code's title, a Codex thread
   *  name), read by the bridge. Quietly nothing when the bridge is older or the file is not there. */
  const readAgentTitle = async (id: string) => {
    const r = rec(id);
    if (!r?.agentSession || !TITLED.includes(r.agent)) return;
    try {
      // the agent keeps its conversation for the folder it ran in: a lane's own
      const res = await store().actions.cliTitle(r.agent as "claude" | "codex", r.agentSession, workDir(r));
      const t = typeof res?.title === "string" ? res.title.trim() : "";
      if (t && rec(id) && rec(id)!.agentTitle !== t) patchRec(id, { agentTitle: t });
    } catch {
      /* an older bridge, or no file yet */
    }
  };
  const patchLive = (id: string, p: Partial<AgentLive>) => set({ live: { ...state.live, [id]: { ...state.live[id], ...p } } });
  /** The branch of the folder the agent works in (a lane's own), read again when a turn ends (the agent may have switched it).
   *  Kit's dial reads a push that names no branch with none while a step that may have moved it has run since (item 120). */
  const readBranch = async (id: string) => {
    const r = rec(id);
    if (!r?.cwd) return;
    const key = keys.get(id) ?? "";
    const token = beforeBranchRead(key);
    try {
      const b = await host.branch(workDir(r));
      if (rec(id) && state.live[id]?.branch !== b) patchLive(id, { branch: b });
      afterBranchRead(key, token);
    } catch {
      /* an older shell */
    }
  };
  /** The branch checked out in `dir` as the disk says now, or undefined when it cannot be read in time (item 120). */
  const branchNow = async (dir: string): Promise<string | undefined> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), SAVED_READ_MS)));
    try {
      return await Promise.race([host.branch(dir).catch(() => undefined), late]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };
  /** What the person's git settings make a git step in `dir` do, as git reads them now (item 234b), or null when they cannot
   *  be read in time, or by a shell older than the read: every step they decide then asks. */
  const gitNow = async (dir: string): Promise<GitSettings | null> => {
    if (!host.gitSettings) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), SAVED_READ_MS)));
    try {
      return await Promise.race([host.gitSettings(dir).catch(() => null), late]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  /** A lane's own working folder (src/code/laneBranch.ts). As a chat session starts, Kit makes a branch of its own for it from
   *  the branch the developer's folder is on, checked out in a folder of its own (a git worktree under `~/.manut/lanes`), and
   *  the session's agent works there: several lanes work at once without touching each other's files, and the developer's
   *  folder (its branch, index, stash and HEAD) never changes because of a lane. Never fatal and never pushed: a lane with no
   *  folder (no repository, a shell older than lanes' folders, git refusing) works in the session's folder, and its row shows
   *  no branch. The chat says where the lane works and what did not come along. True when the lane has a folder of its own: a
   *  workflow's lane starts only then (item 91, `start`). */
  const startLane = async (id: string): Promise<boolean> => {
    const r = rec(id);
    if (!r?.cwd || !host.laneWorktree) return false;
    try {
      const current = await host.branch(r.cwd);
      // a workflow's run no longer wanted while the branch was read (item 109: its webhook's address was stopped): no folder
      if (!stillWanted(id)) {
        withdrawn.add(id);
        return false;
      }
      // the project's own choices where it set them (item 99), every project's elsewhere
      const ws = worktreeSettings(r.cwd);
      const title = r.title || r.promptTitle || "";
      const plan = planLaneBranch({ title, current, prefix: ws.prefix });
      // a workflow's lane is asked of the shell even when no branch could be read (item 235, CodeRabbit on #280): a project
      // swapped since its run checked it, for a link leading nowhere, has none either, and only the shell's own look tells that
      // from a folder that is no repository (`swapped`). No answer but a lane starts anything
      if (plan.kind === "none" && !r.workflow) return false;
      // a workflow's lane made with nobody there is the app's own doing (item 114): the shell reads the repository's config first.
      // And every workflow's lane is made only from the folder its run checked (item 235): its cwd is that folder's real path,
      // which the shell looks at again once git has made the lane's folder
      const start = {
        ...startOf(ws),
        ...(r.laneSource ? { source: r.laneSource } : {}),
        ...(unattended.has(id) ? { unattended: true } : {}),
        ...(r.workflow ? { checked: r.cwd } : {}),
      };
      if (machineStarts.get(id)?.()) return false;
      const made = await host.laneWorktree(r.cwd, plan.kind === "make" ? plan.names : laneBranchNames(title, 9, ws.prefix), start);
      if (!rec(id)) {
        // closed while its folder was made: the folder goes as a close takes it (nothing is in it yet)
        void letLaneGo({ name: made.branch, base: made.base, dir: made.dir, worktree: made.worktree }, r.cwd);
        return false;
      }
      patchRec(id, { lane: { name: made.branch, base: made.base, dir: made.dir, worktree: made.worktree, ...(made.sparse_error ? { sparseError: made.sparse_error } : {}) } });
      const key = keys.get(id);
      if (key) {
        // A branch the person chose and the lane took itself (item 147) was not made from the developer's: its commits go on it, and
        // what stayed behind is measured against its own last commit. One a folder held was copied, and reads as any lane made from a branch.
        const own = !!r.laneSource && made.local !== "branch_taken";
        const from = own ? made.branch : made.base;
        const said = [own ? tr("lane.from.made", { branch: made.branch, folder: made.dir }) : tr("lane.note.made", { branch: made.branch, base: made.base, folder: made.dir })];
        if (made.left > 0) said.push(made.left === 1 ? tr("lane.note.leftOne", { base: from }) : tr("lane.note.leftMany", { n: made.left, base: from }));
        // the one exception: the project's own agent settings git does not hold, kept out of git in the lane
        if (made.config > 0) said.push(made.config === 1 ? tr("lane.note.configOne") : tr("lane.note.configMany", { n: made.config }));
        if (made.stayed > 0) said.push(made.stayed === 1 ? tr("lane.note.stayedOne") : tr("lane.note.stayedMany", { n: made.stayed }));
        // where it started, said whenever the person asked for the remote: from it, or why from the local branch
        if (made.local === "branch_taken") said.push(tr("lane.from.copied", { base: made.base, branch: made.branch }));
        else if (made.from) said.push(tr("lane.note.fromRemote", { remote: made.from }));
        else if (ws.remote && made.local) said.push(tr(`lane.note.local.${made.local}` as Key, { base: made.base }));
        said.push(tr("lane.note.install"));
        store().dispatch({ type: "system.note", bot: key, text: said.join(" "), now: Date.now() });
      }
      await requestLaneScripts(made.worktree, "setup");
      return !!rec(id);
    } catch (e) {
      /* no folder of its own. A folder the person chose that cannot be used now is said: the lane then works in the session's
         folder, not where they asked, and nothing is made anywhere else. */
      const code = e instanceof Error ? e.message : String(e);
      if (r.laneSource) patchRec(id, { error: tr("lane.from.failed", { error: code }) });
      // the repository's own config names a program or another address, and nobody is there (item 114): the run says which
      if (unattended.has(id) && code.startsWith("config:")) laneConfig.set(id, code.slice("config:".length));
      // the project's folder was swapped for a link as the lane was made (item 235): the run says so
      if (r.workflow && code === "swapped") laneSwapped.add(id);
      const key = keys.get(id);
      if (key && /^root_|^bad_root$/.test(code)) {
        store().dispatch({ type: "system.note", bot: key, text: `${tr("worktrees.root.chat")} ${tr(`worktrees.root.${code}` as Key)}`, now: Date.now() });
      }
      return false;
    }
  };

  /** A closed session's lane folder goes when nothing in it would be lost: the shell keeps it when git says a file in it is
   *  changed or new (the Code page then lists it with Remove, which asks first), and the branch always stays. */
  const letLaneGo = async (lane: LaneBranch | undefined, project?: string) => {
    if (!lane?.worktree || !host.laneRemove) return;
    // Settings › Worktrees (the project's own choice, item 99): off keeps every folder of a deleted chat, listed with the kept ones
    if (!worktreeSettings(project).cleanDeleted) return;
    try {
      // the shell's clean-up also leaves a folder whose branch has commits on no remote; an older shell only knows Remove
      if (host.laneRelease) {
        const got = await host.laneRelease(lane.worktree);
        // the folder stays: say so now, since the kept list on the Code page is where it shows later (item 256)
        if (!got.removed) noteKeptAtClose({ branch: lane.name, kept: got.kept, changed: got.changed, unpushed: got.unpushed });
      }
      else await host.laneRemove(lane.worktree, { changed: 0, branch: false, ahead: null });
    } catch {
      /* kept: the Code page lists it */
    } finally {
      keptLanesChanged();
    }
  };

  /** Where session `id`'s lane runs its tests (lane.ts): a run its words send to another folder is not the lane's. */
  const laneWhere = (id: string): { root: string; home: string | null } | undefined => {
    const r = rec(id);
    return r?.cwd ? { root: workDir(r), home: state.home } : undefined;
  };

  const note = (id: string, text: string | null) => {
    const notes = { ...state.notes };
    if (text) notes[id] = text;
    else delete notes[id];
    set({ notes });
  };

  /** The sessions whose chats this page takes up from the app's process instead of stopping them (item 213), set by `restore` before
   *  the first `ready()`. */
  let adoptKeep: string[] = [];
  /** The names of the app's own terminals this page takes up from the app's process (item 214), set beside `adoptKeep`. */
  let adoptTerms: string[] = [];
  /** The lane folders whose live previews this page keeps across a webview reload to re-adopt (item 269b). */
  let adoptPreviewDirs: string[] = [];
  const ready = () =>
    (resetDone ??= (
      adoptPreviewDirs.length
        ? host.reset(adoptKeep, adoptTerms, adoptPreviewDirs)
        : adoptTerms.length
          ? host.reset(adoptKeep, adoptTerms)
          : adoptKeep.length
            ? host.reset(adoptKeep)
            : host.reset()
    ).catch(() => undefined));

  const loadAgents = async () => {
    try {
      const [agents, home, scratch] = await Promise.all([host.agents(), state.home ? Promise.resolve(state.home) : host.home(), state.scratch ? Promise.resolve(state.scratch) : (host.scratchFolder?.() ?? Promise.resolve(null)).catch(() => null)]);
      // the generic ACP agents are rows the shell sends with the look-up: learn them before anything names one
      registerAcp(agents);
      set({ agents, home, scratch });
      refreshDrafts();
    } catch {
      set({ agents: state.agents ?? [] });
    }
  };

  /** Drafts the person has not set yet follow what is now known: the installed agents, the home folder. */
  const refreshDrafts = () => {
    for (const r of state.list) {
      // a workflow's lane is a draft only while it starts, on the agent and folder its file names
      if (r.status !== "draft" || r.workflow || r.job || r.helperOf || r.continuedFrom) continue;
      const p = picked.get(r.id) ?? {};
      const patch: Partial<SessionRec> = {};
      if (!p.agent) {
        const agent = draftAgent(state.recent, state.agents);
        if (agent !== r.agent) patch.agent = agent;
      }
      if (!p.cwd && !r.cwd) {
        const cwd = draftFolder(state.recent, state.scratch);
        if (cwd) patch.cwd = cwd;
      }
      if (Object.keys(patch).length) patchRec(r.id, patch);
    }
  };

  // ---- chat plumbing ------------------------------------------------------------------------

  /** Apply one event from a session's chat to the app store, under the session's chat key. `quiet`: an ask the app
   *  answers by itself as it arrives (Kit's dial), which no notification announces. */
  const dispatchChat = (id: string, ev: ChatEvent, quiet = false) => {
    const key = keys.get(id);
    if (!key) return;
    // the agent's predicted next message (item 76) is the composer's, not the timeline's: it is kept apart, and a new turn drops it
    if (ev.event === "suggestion") {
      noteSuggestion(key, typeof ev.text === "string" ? ev.text : "");
      return;
    }
    if (ev.event === "turn.start") clearSuggestion(key);
    // an ask the core decided whose answer did not reach the agent (item 216): over, in the card's own words, and never sent again
    const said = ev.event === "prompt.expired" && ev.undelivered === true ? { ...ev, note: tr("card.notDelivered") } : ev;
    const full = { ...said, bot: key } as unknown as BridgeEvent;
    store().dispatch({ type: "event", ev: full, now: Date.now() });
    // a message or turn end the core numbered is told once, at its turn's end, from the core's notice (item 216b, `takeNotice`)
    if (!quiet && !heldByCore(ev, !!host.chatNotice)) notify?.(full);
  };

  /** Where an ask of chat `id` is asked, as Kit's dial reads it: null for what the dial does not read (not an ask, not a coding
   *  chat, a chat with no folder). Shared by the dial and by item 212's count of asks that reached a person without it. */
  const askContext = (id: string, ev: ChatEvent) => {
    const key = keys.get(id);
    const r = rec(id);
    if (ev.event !== "approval.request" || !key?.startsWith("agent:") || !r?.cwd) return null;
    const ask = ev as unknown as EventOf<"approval.request">;
    // a lane's project is the session's folder, whose settings the dial keeps; what is inside it is the lane's own folder
    // a helper lane is read at its project's level, as any lane of the project, and never above its lead's: a lead read careful
    // would make its helper lanes careful too (item 102h; a workflow's lane offers no helpers today)
    const careful = !!r.workflow || (!!r.helperOf && !!rec(r.helperOf.lead)?.workflow);
    // item 273: a workflow's lane at its file's level, under the project's dial (kitAsks.ts `workflowLevel`); a helper of one at none
    const level = r.workflow ? r.workflowLevel : undefined;
    const ctx = { chat: key, root: workDir(r), project: r.cwd, home: state.home, branch: state.live[id]?.branch, ...(careful ? { careful: true } : {}), ...(level ? { level } : {}) };
    return { key, ask, ctx };
  };

  /** What Kit's dial does with an ask from a coding session as it arrives (src/code/kitAsks.ts): when the project's
   *  level, a kept rule or the project's edge settles it, the answer to send through the ask's own card. */
  const kitAsk = (id: string, ev: ChatEvent): (() => Promise<unknown>) | null => {
    const got = askContext(id, ev);
    if (!got) return null;
    const { key, ask, ctx } = got;
    // The verdict is stamped with the generation of the ask it evaluated: the core refuses a press as superseded only when the press
    // carries a stamp, so a replacement ask under the same request id is never settled by a verdict made about the one before it.
    const card = { id: `approval-${ask.request_id}`, request_id: ask.request_id, ...(typeof ev.ask_gen === "number" ? { ask_gen: ev.ask_gen } : {}) };
    // the ask was added quietly, as Kit means to answer it: one Kit leaves, or whose answer the runtime did not take, is the
    // person's again, and they are told of it as of any ask, so the agent never waits on a card nobody heard of
    const tellIfOpen = () => {
      const items = store().getState().chats[key]?.items ?? [];
      const item = items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === ask.request_id);
      if (item && askOpen(items, item)) notify?.({ ...ev, bot: key } as unknown as BridgeEvent);
    };
    const settle = async (choice: Parameters<typeof settleApproval>[3]) => {
      const why = await settleApproval(store(), key, card, choice).catch((e: unknown) => errText(e));
      if (why !== null) tellIfOpen();
      return why;
    };
    const saves = savesAlone(ask, ctx);
    if (saves || gitDecides(ask, ctx)) {
      // a commit or a push the dial would let go alone: what it saves is read first (item 117), and a key there, or a read not
      // made whole and in time, leaves it to the person, who is then told of it as of any ask. A git step the person's git
      // settings decide (a push, a diff, a log) waits for a read of them too (item 234b), and one not made in time asks.
      const dir = ctx.root;
      return async () => {
        // the branch is read again from disk as the step arrives (item 120): one a job left running or a project's own
        // code switched since the last read is the one a push that names no branch sends
        const [saved, branch, git] = await Promise.all([
          saves ? readSaved(() => (host.laneKeys ? host.laneKeys(dir) : Promise.resolve(null))) : Promise.resolve(undefined),
          saves ? branchNow(dir) : Promise.resolve(ctx.branch),
          gitNow(dir),
        ]);
        const a = kitAnswer(ask, { ...ctx, branch, git }, Date.now(), saved);
        if (a) return settle(a.choice);
        tellIfOpen();
      };
    }
    const a = kitAnswer(ask, ctx);
    return a ? () => settle(a.choice) : null;
  };

  /** The chat's program is gone (it exited, or manut stopped it): a turn the chat still shows ends with it. The
   *  shell sends the turn's end before the exit when its adapter knew of the turn; this covers the rest (manut
   *  stopped it, so its last events are dropped). */
  const endLiveTurn = (id: string, outcome: "interrupted" | "ended") => {
    // every way a chat's program ends or is stopped passes here (Stop, Stop for a missing history once its close went, a sign-in
    // that ended it, a refused copy, its own exit), so its open share cards are taken back here, at once: the agent that asked is
    // gone, and a yes must publish nothing for a chat that stopped (item 246). A stopped program's late exit does not come here,
    // so it cannot take back the cards of the program that replaced it.
    share.ended(id);
    const key = keys.get(id);
    if (!key) return;
    if (store().getState().chats[key]?.turn) store().dispatch({ type: "event", ev: { event: "turn.end", bot: key, outcome } as BridgeEvent, now: Date.now() });
    // nobody is left to take an answer: an ask still open (a background subagent's, which outlives its turn) reads
    // "Not answered"
    for (const a of asksIn(store().getState(), key))
      store().dispatch({ type: "event", ev: { event: "prompt.expired", bot: key, request_id: a.item.request_id, reason: "cancelled" } as BridgeEvent, now: Date.now() });
  };

  /** An agent that is not signed in: manut stops it and the session ends with that one line (`proc.noChat`), said once
   *  beside Restart; the turn it failed keeps no second copy. */
  const endSignedOut = (id: string, proc: ChatProc) => {
    if (procs.get(id) !== proc) return;
    const error = proc.noChat ?? "";
    proc.stopping = true;
    procs.delete(id);
    endLiveTurn(id, "ended");
    if (proc.hostId !== undefined) void host.chatClose(proc.hostId).catch(() => undefined);
    patchRec(id, { status: "exited", exitCode: null, error });
    const key = keys.get(id);
    if (key) store().dispatch({ type: "turn.reasonMoved", bot: key, error });
    tellEnd(id, "ended", { code: null, error });
  };

  /** Who hears a chat's events after the session has handled them (`onChatEvent`): a workflow's run (src/workflows/) moves to its
   *  next step when a turn ends. Only the session's own process is heard, never an old one's. */
  const chatWatchers = new Set<(id: string, ev: ChatEvent) => void>();
  /** The process and ordinal a `daemon_event` of the form `<process>:<n>` names, or null for an event without a valid one. */
  const daemonOrdinal = (ev: ChatEvent): { process: string; n: number } | null => {
    if (typeof ev.daemon_event !== "string") return null;
    const split = ev.daemon_event.lastIndexOf(":");
    const n = Number(ev.daemon_event.slice(split + 1));
    return split > 0 && Number.isSafeInteger(n) && n > 0 ? { process: ev.daemon_event.slice(0, split), n } : null;
  };
  /** A helper lane's budget, its Stop and its end read its events once the chat has them (item 102h), and so do the chat's watchers. */
  const deliverToConsumers = (id: string, ev: ChatEvent) => {
    runs.event(id, ev);
    for (const w of [...chatWatchers]) w(id, ev);
  };
  /** Whether a reconnect's replay is running, read from the events that mark it: one rule for the live path and the refused-close drain,
   *  since a reconnect can begin while a close waits (CodeRabbit on #726). */
  const trackReconnect = (proc: ChatProc, ev: ChatEvent) => {
    if (ev.event === "session.kept") proc.reconnectReplay = ev.reconnecting === true || (proc.reconnectReplay === true && ev.history_missing !== true);
    if (ev.event === "session.live") proc.reconnectReplay = false;
  };
  /** The one daemon ordinal rule for the live path and the refused-close drain: an event at or below the process's mark is "seen" and
   *  skipped, one above it advances the mark ("unseen"), and the first replayed event of a process puts the saved messages of a
   *  restored chat back before anything is applied, so a drain that records the ordinal cannot leave a later reconnect to skip the
   *  event that would have reset the chat (CodeRabbit on #726). An event with no valid ordinal is "none". */
  const admitDaemonEvent = (id: string, ev: ChatEvent): "seen" | "unseen" | "none" => {
    const ordinal = daemonOrdinal(ev);
    if (!ordinal) return "none";
    if (ordinal.n <= (daemonEventHigh.get(ordinal.process) ?? 0)) return "seen";
    daemonEventHigh.set(ordinal.process, ordinal.n);
    if (ev.replay === true && !daemonReplayStarted.has(ordinal.process)) {
      daemonReplayStarted.add(ordinal.process);
      const messages = daemonSavedMessages.get(id);
      if (messages) {
        // A kept process reuses its native message ids. Ordinary Resume still prefixes the saved ids because
        // its fresh process starts its counters again. Replaying cannot duplicate an already saved answer.
        const key = keys.get(id);
        if (key) {
          // `chat.forget` drops the whole record, the Land and Report to Kit card of a restored lead among it (CodeRabbit on #422)
          const restart = store().getState().chats[key]?.items.find((item) => item.kind === "helpersRestart");
          store().dispatch({ type: "chat.forget", bot: key });
          openChat(id, rec(id)?.model, messages);
          if (restart) store().dispatch({ type: "helpers.restart", bot: key, item: restart });
        }
        daemonSavedMessages.delete(id);
      }
    }
    return "unseen";
  };
  const onAgentEvent = (id: string, proc: ChatProc) => {
    const handle = handleAgentEvent(id, proc, new Map());
    return (ev: ChatEvent) => {
      const current = procs.get(id) === proc;
      // A reconnect (item 267) begins with `session.kept` saying `reconnecting`, its replay's own `session.kept` keeps it, and it ends at
      // `session.live` or at a `session.kept` that says the reconnect failed.
      if (current) trackReconnect(proc, ev);
      let unseen = false;
      if (current) {
        const admitted = admitDaemonEvent(id, ev);
        if (admitted === "seen") return;
        unseen = admitted === "unseen";
      }
      handle(ev);
      // A replayed event is history, except in a reconnect's replay one this page never saw: a turn that ended or an ask that came
      // while the connection was down, in this very run, which a workflow step (its item 272 `asked` marker) or a helper run's end
      // and budget still wait for (267b review). Its notification stays the replay's to skip, as `handleAgentEvent` decides.
      const gap = ev.replay === true && proc.reconnectReplay === true && unseen;
      const deliver = (one: ChatEvent) => deliverToConsumers(id, one);
      if (current && ev.event === "session.live") {
        // The lane takes input now (`handle` cleared `replaying`), so what the replay held may send its next step or interrupt.
        const held = proc.gapHeld ?? [];
        proc.gapHeld = undefined;
        // Every event of one drain is history from before anything a watcher sends while the drain runs, so each carries the
        // drain's number: a workflow takes only the first turn end of a drain as its step's (CodeRabbit on #600).
        const drain = ++drainSeq;
        for (const one of held) {
          // A watcher that closes the session on the first event leaves the rest with no process to hear them (CodeRabbit on #600).
          if (procs.get(id) !== proc) break;
          deliver({ ...one, held_drain: drain });
        }
        return;
      }
      // A reconnect that failed ends the replay without a `session.live`, but what was held stays: its ordinal is already recorded, so
      // the retry's replay of it is skipped as seen and only this list can still deliver it, at the next `session.live` (CodeRabbit on #600).
      if (!current || (ev.replay === true && !gap) || ev.event === "session.kept") return;
      // `input` refuses everything until `session.live`, so an event that would act now (a workflow's next `say`, a budget's
      // interrupt) waits for it, in order.
      if (gap && proc.replaying) {
        // A turn end carries the answer it completed with: by the drain a later turn of the outage may have replaced the chat's last
        // answer, and a workflow's `if` step must branch on this turn's (CodeRabbit on #600).
        (proc.gapHeld ??= []).push(withHeldAnswer(id, ev));
        return;
      }
      deliver(ev);
    };
  };

  /** `ev` with the chat's last assistant answer as it stands now, for a turn end: held for a later delivery, it must carry the answer it
   *  completed with, since a later turn may replace the chat's last one by then (CodeRabbit on #600, #726). */
  const withHeldAnswer = (id: string, ev: ChatEvent): ChatEvent => {
    if (ev.event !== "turn.end") return ev;
    const key = keys.get(id);
    const msgs = key ? (store().getState().chats[key]?.messages ?? []) : [];
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "assistant") return { ...ev, held_answer: msgs[i].text };
    return ev;
  };

  const handleAgentEvent = (id: string, proc: ChatProc, replayVerdicts: Map<string, DialVerdict>) => (ev: ChatEvent) => {
    if (procs.get(id) !== proc && ev.event !== "exit") {
      // an old process of this session (Terminal toggle); one whose close is pending keeps what it says in case the close is refused
      proc.closeBuffer?.push(ev);
      return;
    }
    // A lane the terminal helper keeps says so before anything else (`session.kept`, item 153h), so a process whose first event is
    // another runs in the app and the session is kept no longer. This is where its flag goes after a start: until then it stays,
    // through any failure, so a Resume never runs a second agent beside a lane the helper may keep (train 18 review).
    if (!proc.spoke && procs.get(id) === proc) {
      proc.spoke = true;
      // item 212: a chat that continued by itself at this start has spoken (src/measures/start.ts)
      chatSpoke(id);
      if (ev.event !== "session.kept" && rec(id)?.daemonKept) {
        patchRec(id, { daemonKept: undefined });
        // The shell asks the helper first, and starts the agent itself only when the helper keeps no running lane of the session
        // (`try_attach_lane`): the agent a place was held for is gone, as the `KEPT_GONE` of an adoption says at boot. This one has no first
        // turn to end, so nothing else would give that place back, whether the row was paused or a failed Resume had left it failed (item 259b)
        giveBack(id);
      }
    }
    if (ev.event === "exit") replayVerdicts.clear();
    if (ev.event === "session.kept") {
      proc.kept = true;
      proc.adopted = ev.adopted !== false;
      proc.replaying = ev.history_missing !== true;
      proc.keptIdle = ev.idle === true;
      // A chat of the app's own process taken up after a reload (item 213) replays as a kept lane does, but the terminal helper
      // keeps nothing of it: the row is not flagged kept, so a later Resume starts it as any chat, and it is never idle-resumed.
      if (ev.local === true) {
        proc.local = true;
        proc.keptIdle = false;
        patchRec(id, { historyMissing: ev.history_missing === true || undefined, paused: undefined });
        return;
      }
      // A reconnect (item 267) says so first, and its replay's own `session.kept` then clears it, or a plain one if it failed.
      // A replay that follows a reconnect keeps the row offline until its `session.live`: between the two the chat box would take a
      // message that `input` refuses and marks as not sent. A reconnect that failed says history_missing again, which ends it here.
      const holding = rec(id)?.reconnecting === true && ev.history_missing !== true;
      const reconnecting = (ev.history_missing === true && ev.reconnecting === true) || holding;
      patchRec(id, { daemonKept: true, historyMissing: ev.history_missing === true || holding || undefined, reconnecting: reconnecting || undefined, paused: undefined });
      // an issue lane taken up again that the helper says is idle has no first turn to end: its place is back (item 259)
      if (ev.idle === true) giveBack(id);
      return;
    }
    if (ev.event === "session.live") {
      proc.replaying = false;
      // the replay of a reconnect is over: the row is live again and takes input (item 267)
      if (rec(id)?.reconnecting) patchRec(id, { historyMissing: undefined, reconnecting: undefined });
      // Only asks that survived the replay belong in the bounded table. Historical asks must never evict a waiting ask.
      const key = keys.get(id);
      if (key) {
        const pending = new Set(asksIn(store().getState(), key).flatMap(({ item }) => item.kind === "approval" ? [item.request_id] : []));
        replayEnded(key, (requestId) => !pending.has(requestId));
        for (const [requestId, verdict] of replayVerdicts) {
          if (pending.has(requestId)) askReachedWithoutDial(key, requestId, verdict);
        }
      }
      replayVerdicts.clear();
      // what the helper replayed may have ended the turn: nothing is left to end it, so its place is back (item 259)
      if (!working(id)) giveBack(id);
      // a chat of the app's own process taken up: the work of each turn that ended while no page listened, or whose page went
      // before it was done, waits in the core's outbox, and is taken once here, now that the replay has drawn the chat (item 219)
      if (proc.local) void workOutbox(id, true);
      return;
    }
    if (proc.kept || ev.replay === true || typeof ev.daemon_event === "string") daemonAsks.observe(id, ev);
    if (ev.replay === true) {
      // Replay rebuilds state only. In particular, it never runs Kit's dial, helper/reach requests, a title run,
      // a watcher, a notification or a queued message left behind by a historical turn's end.
      if (ev.event === "session.info") {
        const patch: Partial<SessionRec> = {};
        if (typeof ev.agent_session === "string" && ev.agent_session) patch.agentSession = ev.agent_session;
        if (typeof ev.model === "string" && ev.model) patch.model = ev.model;
        if (typeof ev.title === "string" && ev.title) patch.agentTitle = ev.title;
        patchRec(id, patch);
        const live: Partial<AgentLive> = {};
        if (typeof ev.mode === "string") live.mode = ev.mode;
        if (typeof ev.approval === "string") live.approval = ev.approval;
        if (typeof ev.sandbox === "string") live.sandbox = ev.sandbox;
        if (typeof ev.effort === "string") live.effort = ev.effort;
        if (typeof ev.rewind === "boolean") live.rewind = ev.rewind;
        if (Object.keys(live).length) patchLive(id, live);
      } else if (ev.event === "session.models") {
        set({ models: { ...state.models, [id]: Array.isArray(ev.options) ? ev.options as ModelOption[] : [] } });
      } else if (ev.event === "session.efforts") {
        patchLive(id, { efforts: Array.isArray(ev.levels) ? ev.levels.filter((level): level is string => typeof level === "string" && !!level) : [] });
      } else if (ev.event === "session.commands") {
        patchLive(id, { commands: parseCommands(ev.commands) });
      } else if (ev.event === "session.usage" && typeof ev.used === "number" && typeof ev.max === "number" && ev.max > 0) {
        patchLive(id, { usage: { used: ev.used, max: ev.max } });
      } else if (ev.event === "user.message") {
        // Item 219b: a steer-queue message drained by the core while no page listened is recorded in the chat's
        // replay ring so the adopting page draws the user bubble once and strips it from the composer draft.
        const key = keys.get(id);
        const uid = typeof ev.id === "string" ? ev.id : "";
        const text = typeof ev.text === "string" ? ev.text : "";
        if (key && uid && text) {
          const n = /^local-[as](\d+)$/.exec(uid);
          if (n) localSeq = Math.max(localSeq, Number(n[1]));
          const existing = store().getState().chats[key]?.items.some((i) => i.kind === "user" && (i.id === uid || i.id === `r-${uid}`));
          if (!existing) store().dispatch({ type: "local.user", bot: key, id: uid, text, now: Date.now() });
          stripRestoredDraft(key, [text]);
        }
      } else if (!ev.event.startsWith("session.") && ev.event !== "exit") {
        const got = askContext(id, ev);
        if (got) {
          // Keep the reading from arrival, even though only the finished replay can say what still waits.
          replayVerdicts.delete(got.ask.request_id);
          replayVerdicts.set(got.ask.request_id, dialVerdict(got.ask, got.ctx));
        }
        ev = leads.replay(id, ev);
        ev = reach.replay(id, ev);
        if (ev.event === "turn.start") replayedLastMsg.delete(id);
        else if (ev.event === "message" && typeof ev.text === "string" && ev.text.trim()) replayedLastMsg.set(id, ev.text);
        else if (ev.event === "turn.end" && typeof ev.chat_seq === "number" && Number.isSafeInteger(ev.chat_seq) && ev.chat_seq > 0) {
          let byTurn = replayedAnswers.get(id);
          if (!byTurn) {
            byTurn = new Map();
            replayedAnswers.set(id, byTurn);
          }
          byTurn.set(ev.chat_seq, replayedLastMsg.get(id) ?? "");
          replayedLastMsg.delete(id);
        }
        dispatchChat(id, ev, true);
        // What the lane's work showed comes back with it (item 267): its test runs and whether a file changed since, read from the replayed
        // events as from live ones, so after a restart or a reconnect its Tests view has the last run again. The lane store only
        // reads; it runs nothing. Its time is not in the replay, so the run is marked as replayed and says so.
        noteLaneEvent(keys.get(id) ?? "", ev, Date.now(), laneWhere(id));
        // a turn end whose notification no page has given yet (item 216b): this page asks the core for it, which gives it once. Its
        // work waits in the outbox, which this page takes once the chat is live (item 219), so nothing else runs for it here.
        if (ev.event === "turn.end" && ev.notice === true && proc.local) takeNotice(id, proc, ev);
      }
      return;
    }
    switch (ev.event) {
      case "session.info": {
        const p: Partial<SessionRec> = {};
        const fresh = typeof ev.agent_session === "string" && !!ev.agent_session && ev.agent_session !== rec(id)?.agentSession;
        if (typeof ev.agent_session === "string" && ev.agent_session) {
          p.agentSession = ev.agent_session;
          p.forkFrom = undefined;
        }
        if (typeof ev.model === "string" && ev.model) p.model = ev.model;
        // a model picked mid-turn waits for the next turn ("" = it has taken effect, or was taken back)
        if (typeof ev.model_next === "string") p.modelNext = ev.model_next || undefined;
        // the agent named the conversation (Claude Code's session title, a Codex thread name)
        if (typeof ev.title === "string" && ev.title.trim()) p.agentTitle = ev.title.trim();
        if (typeof ev.background === "number") p.background = ev.background;
        // which MCP servers the agent connected, for Settings › MCP and Skills (names and a status word only)
        if (Array.isArray(ev.mcp)) noteMcpSeen(rec(id)?.agent ?? "", ev.mcp);
        patchRec(id, p);
        const l: Partial<AgentLive> = {};
        if (typeof ev.rewind === "boolean") l.rewind = ev.rewind;
        if (typeof ev.mode === "string") l.mode = ev.mode;
        if (typeof ev.approval === "string") l.approval = ev.approval;
        if (typeof ev.sandbox === "string") l.sandbox = ev.sandbox;
        if (typeof ev.effort === "string" && ev.effort) l.effort = ev.effort;
        if (Object.keys(l).length) patchLive(id, l);
        if (fresh) {
          onAgentSession(id);
          void readAgentTitle(id);
        }
        return;
      }
      case "session.models": {
        const options = Array.isArray(ev.options) ? (ev.options as ModelOption[]) : [];
        set({ models: { ...state.models, [id]: options } });
        // what the agent listed is kept for the Ask several panel, which offers it before any lane of the agent runs (item 102a)
        const who = rec(id)?.agent;
        if (who && options.length) noteChoices(who, { models: options.map((o) => ({ id: o.id, label: o.label })) });
        return;
      }
      case "session.efforts": {
        const levels = Array.isArray(ev.levels) ? ev.levels.filter((x): x is string => typeof x === "string" && !!x) : [];
        patchLive(id, { efforts: levels });
        const who = rec(id)?.agent;
        if (who && levels.length) noteChoices(who, { efforts: levels });
        return;
      }
      case "session.commands": {
        // an agent may send its list in parts (Codex: skills after start-up): keep each entry once
        const next = parseCommands(ev.commands);
        const had = state.live[id]?.commands ?? [];
        const key = (c: AgentCommand) => c.prefix + c.name;
        const seen = new Set(next.map(key));
        patchLive(id, { commands: [...had.filter((c) => !seen.has(key(c))), ...next] });
        return;
      }
      case "session.usage":
        if (typeof ev.used === "number" && typeof ev.max === "number" && ev.max > 0) patchLive(id, { usage: { used: ev.used, max: ev.max } });
        return;
      case "session.error":
        if (ev.kind === "fork_failed" && rec(id)?.forkFrom) {
          // A refused copy can be retried through Restart, always as a fork. Its idle process has no thread to use.
          const error = tr("lane.fork.failed", { why: errText(ev.message) });
          proc.stopping = true;
          procs.delete(id);
          endLiveTurn(id, "ended");
          patchRec(id, { status: "failed", error });
          if (proc.hostId !== undefined) void host.chatClose(proc.hostId).catch(() => undefined);
          return;
        }
        // a rewind to a turn that waits for the agent's answer: the agents' refusal ("Not taken back: …", agent_chat.rs),
        // or the agent ending, fails it (rewind.ts puts the files back); any other note leaves it waiting
        if (String(ev.message ?? "").startsWith("Not taken back") || ev.kind === "signed_out" || ev.kind === "no_chat_mode") rewinding.get(id)?.fail(String(ev.message ?? ev.kind));
        if (ev.kind === "signed_out") {
          // not signed in: one line in the person's words with the agent's own sign-in command (its row in
          // acp_chat.rs), then the session ends; a turn already started fails with it first
          const agent = rec(id)?.agent ?? "claude";
          const login = typeof ev.login === "string" ? ev.login : "";
          proc.noChat = tr("ss.signedOut", { agent: agentDef(agent).label, cmd: login });
          proc.signedOut = true;
          // the + menu and Settings › Providers say so for an agent with no status command of its own (item 260b)
          reportSignin(agent, false);
          patchLive(id, { signin: login });
          const key = keys.get(id);
          if (!key || !store().getState().chats[key]?.turn) endSignedOut(id, proc);
          return;
        }
        if (ev.kind === "no_chat_mode") {
          // the shell ends this session: say why in the person's words, with the line that updates the agent
          const agent = rec(id)?.agent ?? "claude";
          // (the App Store edition has no line to give, so it asks the person to update it themselves)
          const install = installLine(agent);
          proc.noChat = install ? tr("ss.noChatMode", { agent: agentDef(agent).label, install }) : tr("ss.noChatModeUpdate", { agent: agentDef(agent).label });
          return;
        }
        note(id, signedOutSaid(String(ev.message ?? "")));
        return;
      case "session.note":
        // something the agent's side did on its own that the person should know (Codex: a new conversation in place
        // of one that is gone)
        if (ev.kind === "new_conversation") {
          const key = keys.get(id);
          if (key) store().dispatch({ type: "system.note", bot: key, text: tr("ss.newConversation"), now: Date.now() });
        }
        // a lane's MCP server whose entry is not the one the person approved was not started (acp_mcp.rs, item 89): its names
        // and one that would run the lane's own files, which the lane's agent can change (acp_mcp.rs, item 114); and Manut AI's
        // own servers the chat had no room for (`left_note` in agent_chat/live.rs), or whose file could not be written (`unwritten_note`)
        const serversWord = typeof ev.kind === "string" ? SERVERS_NOTES.get(ev.kind) : undefined;
        if (serversWord && Array.isArray(ev.names)) {
          const key = keys.get(id);
          const names = ev.names.filter((n): n is string => typeof n === "string").join(", ");
          if (key && names) store().dispatch({ type: "system.note", bot: key, text: tr(serversWord, { names }), now: Date.now() });
        }
        // the project's own instructions the shell read and handed to the agent as text (item 93, projectNotes.ts): said
        // once in the chat, so a restart that hands over the same files adds nothing
        // an agent held to its asking modes reported another (acp_chat.rs, item 101a): what the shell set it back to, or
        // that it would not go back and gets nothing more
        if (ev.kind === "asks_mode") {
          const key = keys.get(id);
          const agent = typeof ev.agent === "string" ? ev.agent : agentDef(rec(id)?.agent ?? "claude").label;
          const mode = typeof ev.mode === "string" ? ev.mode : "";
          const to = typeof ev.to === "string" ? ev.to : "";
          const said = ev.ok === true ? tr("ss.asksModeSet", { agent, mode, to }) : tr("ss.asksModeKept", { agent, mode });
          if (key && mode) store().dispatch({ type: "system.note", bot: key, text: said, now: Date.now() });
        }
        if (ev.kind === "instructions") {
          const key = keys.get(id);
          const text = notesSaid(ev);
          const said = key ? (store().getState().chats[key]?.items ?? []).some((i) => i.kind === "system" && i.text === text) : true;
          if (key && text && !said) store().dispatch({ type: "system.note", bot: key, text, now: Date.now() });
        }
        return;
      case "exit": {
        if (procs.get(id) === proc) procs.delete(id);
        rewinding.get(id)?.fail(tr("ss.agentNotRunning", { agent: agentDef(rec(id)?.agent ?? "claude").label }));
        // a stopped program's share cards went when it was stopped (`endLiveTurn`); its exit may come after a new program of the
        // session's has opened cards of its own, which stay
        if (proc.stopping) return;
        endLiveTurn(id, "ended");
        const code = typeof ev.code === "number" ? ev.code : null;
        // code 0 is an orderly close: whatever the program printed (a start-up warning) is not why it ended
        const error = proc.noChat ?? (code !== 0 && typeof ev.error === "string" ? signedOutSaid(ev.error.trim()) : "");
        // a kept lane that ended (while the app was away, or since) is simply ended: no Stop or Resume of a history
        patchRec(id, { status: "exited", exitCode: code, historyMissing: undefined, reconnecting: undefined, daemonKept: undefined, ...(error ? { error } : {}) });
        // the turn the exit failed says "Failed after 0s"; its reason is the Ended line's, said once beside Restart
        const key = keys.get(id);
        if (key && error) store().dispatch({ type: "turn.reasonMoved", bot: key, error });
        const last = key ? store().getState().chats[key]?.lastTurn : null;
        tellEnd(id, "ended", { code, error }, !!last && last.outcome === "error" && Date.now() - (last.endedAt ?? 0) < 3000);
        return;
      }
      case "rewound": {
        // the agent took the person's last message back, or (a rewind to a turn) the message it names with everything
        // after it: the chat drops them, and the box offers that message's text again (the text the person typed; the
        // agent's own copy when manut has none)
        const key = keys.get(id);
        const items = key ? (store().getState().chats[key]?.items ?? []) : [];
        const named = typeof ev.id === "string" && ev.id ? items.find((i) => i.kind === "user" && i.id === ev.id) : undefined;
        const last = named ?? [...items].reverse().find((i) => i.kind === "user");
        const text = last && last.kind === "user" ? last.text : typeof ev.text === "string" ? ev.text : "";
        // the lane's turn is taken back: it reads Reverted, and what its tests said is of work that is gone
        noteLaneEvent(key ?? "", ev, Date.now(), laneWhere(id));
        dispatchChat(id, ev);
        if (key && text) store().dispatch({ type: "ui.draft", bot: key, text });
        rewinding.get(id)?.done();
        return;
      }
      default:
        if (ev.event === "message.send_failed" && typeof ev.id === "string") {
          steerQueue.onCoreFailed(id, ev.id, typeof ev.error === "string" ? ev.error : "");
          return;
        }
        if (ev.event === "message.taken" && ev.handover === true && typeof ev.id === "string") {
          steerQueue.onCoreTaken(id, ev.id);
        }
        if (ev.event === "message.dropped" && typeof ev.id === "string") {
          steerQueue.onCoreDropped(id, ev.id);
        }
        // a turn that failed because the agent is not signed in (a model that needs its account): the shell's
        // sentence, said in the person's language
        if (ev.event === "turn.end" && typeof ev.error === "string") ev = { ...ev, error: signedOutSaid(ev.error) };
        // a turn that failed because the person's own plan is at its limit (item 293): the job stops there and nothing moves it
        // to the AI budget. The chat says so in the app's words, and the mark tells the lane to say it stopped at the limit.
        if (ev.event === "turn.end" && ev.outcome === "error" && typeof ev.error === "string" && isPlanLimit(ev.error)) {
          const now = Math.floor(Date.now() / 1000);
          ev = { ...ev, error: planLimitSaid(ev.error, (ms) => clockWords(Math.floor(ms / 1000), now)), planLimit: true };
        }
        if (ev.event === "turn.end" && proc.noChat && ev.outcome === "error") ev = { ...ev, error: proc.noChat };
        // a lead lane with Helpers on: its turn is marked so the chat hides its helper blocks, and what it writes is kept for its
        // end to read (item 102e)
        ev = leads.before(id, ev);
        // a chat with chats on its "Kit may reach" list: its turn is marked so the chat hides its reach blocks, and what it writes is
        // kept for its end to read (item 102k)
        ev = reach.before(id, ev);
        // a chat where sharing a file is offered: its turn is marked so the chat hides its share block, and what it writes is kept
        // for its end to read (item 246)
        ev = share.before(id, ev);
        // Kit's dial: the card is added either way, so the chat says what was done; its answer goes through the card
        const kit = kitAsk(id, ev);
        dispatchChat(id, ev, !!kit);
        if (kit) void kit();
        // the turn's end: a helper request becomes the Start helpers card under the answer, or a line saying why not
        void leads.after(id, ev);
        // and a reach block becomes its card, or a line saying why not (item 102k)
        void reach.after(id, ev);
        // and a share block becomes its card, or a line saying why not (item 246)
        void share.after(id, ev);
        if (ev.event === "tool.diff" && Array.isArray(ev.files)) noteChange(keys.get(id) ?? "", ev.files as DiffFile[]);
        // what the lane's work has shown: its test runs read from their output, and the files that changed
        noteLaneEvent(keys.get(id) ?? "", ev, Date.now(), laneWhere(id));
        // a pull request the chat opened itself, by a command that printed its address: linked once checked (item 100)
        if (ev.event === "tool.end" && typeof ev.command === "string") void linkPull(id, ev);
        if (ev.event === "turn.end") afterTurn(id, ev.outcome === "interrupted");
        // a turn the agent answered says it is signed in, for the agents the app has no other way to ask (item 260b)
        if (ev.event === "turn.end") reportTurnSignin(rec(id)?.agent ?? "", ev, proc.signedOut === true);
        // the end's work is in the core's outbox (item 219): the core kept the Rewind point itself, and the page takes the rest
        const worked = ev.event === "turn.end" && Array.isArray(ev.outbox) && !!host.outboxTake;
        // the files as the turn left them: what changes before the next turn reads as changed by hand (rewind.ts)
        if (ev.event === "turn.end" && !worked) turns.afterTurn(id);
        // a turn began, the person's or the agent's own: the rewind before it can no longer be brought back
        if (ev.event === "turn.start") {
          turns.turnStarted(id);
          turnStarts.set(id, (turnStarts.get(id) ?? 0) + 1);
        }
        if (ev.event === "turn.end" && proc.signedOut) {
          endSignedOut(id, proc);
          return;
        }
        // the agent may have titled the conversation during the turn
        // a new turn: the finished one its row still showed is behind it
        if (ev.event === "turn.start" && state.unseen[id] === "end") seen(id);
        if (worked) void workOutbox(id, false);
        else if (ev.event === "turn.end") {
          // an answer the person did not watch arrive: the row says it finished until they open it
          if (ev.outcome === "done") flag(id, "end");
          void readAgentTitle(id);
          void readBranch(id);
          if (ev.outcome === "done") void writeTitle(id);
        }
        // its notification, from the core's notice (item 216b), whether its work came from the outbox or ran here
        if (ev.event === "turn.end") takeNotice(id, proc, ev);
    }
  };

  /** The notices met before the shell gave this process's id (an adoption's replay comes first), taken once it has (item 216b). */
  const flushNotices = (proc: ChatProc, id: string) => {
    const notices = proc.notices;
    proc.notices = undefined;
    if (proc.hostId !== undefined) for (const seq of notices ?? []) void showNotice(id, proc.hostId, seq);
  };

  /** Turn end `ev` of a chat whose notification the core holds (item 216b): the notice is taken from the core, which gives it to one
   *  page once, and said in this page's words, at once or as soon as the shell has given the process's id. Taken before it is shown:
   *  a page that goes in between loses that one notification rather than a later page showing it again. */
  const takeNotice = (id: string, proc: ChatProc, ev: ChatEvent) => {
    const seq = ev.chat_seq;
    if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq <= 0 || !host.chatNotice) return;
    if (proc.hostId === undefined) (proc.notices ??= []).push(seq);
    else void showNotice(id, proc.hostId, seq);
  };
  const showNotice = async (id: string, hostId: number, seq: number) => {
    const notice = await host.chatNotice?.(hostId, seq).catch(() => null);
    const key = keys.get(id);
    const said = notice && key ? noticeEvent(notice, notifyErrorsEnabled()) : null;
    if (said && key) notify?.({ ...said, bot: key } as unknown as BridgeEvent);
  };

  /** A command's end `ev` of session `id` that may have opened a pull request: the chat is linked to it once checked (item 100,
   *  `chatPull.ts`). Linking records the same request again, so a command heard live and again from the outbox links it once. */
  const linkPull = async (id: string, ev: ChatEvent): Promise<void> => {
    const tasks = pulls();
    const w = laneWhere(id);
    // the chat's own branch: a lane's own, else the one its folder had when it was read (item 120)
    const own = rec(id)?.lane?.name ?? state.live[id]?.branch;
    if (tasks && w) await noteChatPull(tasks, keys.get(id) ?? "", ev, { cwd: w.root, root: w.root, ...(w.home ? { home: w.home } : {}), ...(own ? { branch: own } : {}) }).catch(() => undefined);
  };

  /** The commands a `pull_link` effect carries (item 218b, `session_core/turn_end.rs`): each a `tool.end` with its command and the end
   *  of its output. Anything else in the payload is passed over. */
  const pullCommands = (payload: unknown): ChatEvent[] => {
    const commands = payload && typeof payload === "object" ? (payload as { commands?: unknown }).commands : undefined;
    return Array.isArray(commands)
      ? commands.filter((c): c is ChatEvent => !!c && typeof c === "object" && (c as ChatEvent).event === "tool.end" && typeof (c as ChatEvent).command === "string")
      : [];
  };

  /** The events a `test_lines` effect carries (item 219a, `session_core/turn_end.rs`): each a `tool.end` test command or a
   *  trailing `tool.diff` marker so stale status stays accurate past the 16 MiB replay bound. */
  const testEvents = (payload: unknown): ChatEvent[] => {
    const events = payload && typeof payload === "object" ? (payload as { events?: unknown }).events : undefined;
    return Array.isArray(events)
      ? events.filter(
          (c): c is ChatEvent =>
            !!c &&
            typeof c === "object" &&
            (((c as ChatEvent).event === "tool.end" && typeof (c as ChatEvent).command === "string") || (c as ChatEvent).event === "tool.diff"),
        )
      : [];
  };

  /** Take session `id`'s turn-end work from the core's outbox and run it (items 219 and 219a, `session_core/outbox.rs`): each effect
   *  is marked taken by this page before it is handed over, and done once it has run, so a page that goes in between leaves the core
   *  to say what happens to it. Reading effects (`finished`, `agent_title`, `branch`, `title_run`, `pull_link`, `test_lines`) run
   *  again if interrupted; cards (`start_helpers`, `reach`) stay open until the person settles them once in the core (or show settled
   *  without repeating if uncertain); acting effects (`workflow_step`) run once when `taken` and are offered via `resume_unsure`,
   *  never re-sent by themselves, when `uncertain`. With every turn-end follow-up in the outbox, the temporary reload caveat line is
   *  gone. */
  const workOutbox = async (id: string, late: boolean, attempt = 0, again = false): Promise<void> => {
    if (!host.outboxTake) return;
    const startedThen = turnStarts.get(id) ?? 0;
    if (late) outboxSettlingSet.add(id);
    try {
      let effects: OutboxEffect[];
      try {
        effects = await host.outboxTake(id, again);
      } catch {
        // A failed take is not an empty one: the work stays in the core and is asked for again. The core may have marked effects taken
        // before its reply was lost, so the retry says so (`again`) and is handed the reading work this page already holds. A newer
        // turn end that takes meanwhile makes the retry unnecessary, and one timer per session keeps retries from piling up.
        if (attempt < OUTBOX_RETRIES && !outboxRetry.has(id)) {
          outboxRetry.set(id, setTimeout(() => {
            outboxRetry.delete(id);
            // The row decides, not the process: an agent that exited before the timer ran has no process, but its row and its outbox
            // effects remain, and the final title and branch reads still wait on them. A closed chat has no row (CodeRabbit, PR 428).
            if (rec(id)) void workOutbox(id, late, attempt + 1, true);
          }, OUTBOX_RETRY_MS * 2 ** attempt));
        }
        return;
      }
      const key = keys.get(id);
      const done: string[] = [];
      const runs: Promise<unknown>[] = [];
      const ended = new Map<number, string>();
      // Restore outbox cards first so `evaluatedTurns` records turns that already posted a card before `finished` runs `fromTurnEnd`.
      for (const e of effects) {
        if (e.kind === "start_helpers") {
          runs.push(leads.fromOutbox(e).then((shouldDone) => { if (shouldDone) done.push(e.id); }));
        } else if (e.kind === "reach") {
          runs.push(reach.fromOutbox(e).then((shouldDone) => { if (shouldDone) done.push(e.id); }));
        }
      }
      for (const e of effects) {
        if (e.kind === "start_helpers" || e.kind === "reach") continue;
        if (e.kind === "workflow_step") {
          const handler = workflowOutbox;
          if (!handler) {
            pendingWorkflowEffects.push(e);
            continue;
          }
          const run = e.state === "uncertain" ? handler.uncertainStep(e) : handler.runStep(e);
          runs.push(run.then((shouldDone) => { if (shouldDone) done.push(e.id); }));
          continue;
        }
        if (e.state !== "taken" || e.class !== "reads") continue;
        ended.set(e.turn, e.outcome);
        // a turn that started while the take was on its way has cleared the finished mark, and this end is behind it
        if (e.kind === "finished") {
          if (e.outcome === "done" && (turnStarts.get(id) ?? 0) === startedThen) flag(id, "end");
          if (late) {
            runs.push(leads.fromTurnEnd(id, e.turn, e.outcome));
            runs.push(reach.fromTurnEnd(id, e.turn, e.outcome));
            const answer = replayedAnswers.get(id)?.get(e.turn) ?? "";
            if (workflowOutbox) runs.push(workflowOutbox.turnEnded(id, e.turn, e.outcome, answer));
            else pendingWorkflowEnds.push({ session: id, turn: e.turn, outcome: e.outcome, answer });
          }
        } else if (e.kind === "agent_title") runs.push(readAgentTitle(id));
        else if (e.kind === "branch") runs.push(readBranch(id));
        else if (e.kind === "title_run") runs.push(writeTitle(id));
        // a pull request the turn's commands opened (item 218b): linked from what the core kept of them, so a request opened while no
        // page heard the command is linked too; one this page already linked live is linked again, which changes nothing
        else if (e.kind === "pull_link") for (const c of pullCommands(e.payload)) runs.push(linkPull(id, c));
        // lane test lines from the outbox (item 219a): replay already reads them within 16 MiB, so apply here when history is missing
        // or the lane has no run yet so a trailing file edit from live/replay is never clobbered
        else if (e.kind === "test_lines" && key && (rec(id)?.historyMissing === true || !laneOf(key).run)) {
          for (const c of testEvents(e.payload)) noteLaneEvent(key, { ...c, replay: true }, Date.now(), laneWhere(id));
        }
        done.push(e.id);
      }
      if (late && key) {
        for (const outcome of ended.values()) {
          // a host that keeps no notices (item 216b) has none to give for it, so the end is told from here, as before
          if (!host.chatNotice) notify?.({ event: "turn.end", outcome, bot: key } as unknown as BridgeEvent);
        }
      }
      // done once each has run: a page that goes first leaves them to the next page, which reads the same things again
      await Promise.allSettled(runs);
      if (done.length) await host.outboxDone?.(done).catch(() => undefined);
    } finally {
      if (late) {
        leads.clearReplay(id);
        reach.clearReplay(id);
        replayedLastMsg.delete(id);
        replayedAnswers.delete(id);
        if (outboxSettlingSet.delete(id)) set({});
      }
    }
  };

  /** Mark the session's chat loaded in the store (empty, or with the messages saved before a restart), so the
   *  timeline says hi instead of loading. */
  const openChat = (id: string, model = "", messages: Msg[] = []) => {
    const key = keys.get(id)!;
    if (store().getState().chats[key]?.loaded) return;
    store().dispatch({
      type: "chat.opened",
      bot: key,
      res: { session_id: key, messages, running: false, model, provider: "", reasoning: "" },
      now: Date.now(),
    });
  };

  /** `skip`: the one start in a mode that skips every ask (item 355, `enterBypass`), on the conversation `resume` names. Every other
   *  start names the mode the lane was in, except those two (`startAgain`), so none of them carries Bypass or Full access over. */
  const startAgentChat = async (id: string, resume?: string, adoptOnly = false, skip?: string) => {
    const r = rec(id)!;
    // A session saved as kept in the terminal helper (item 153h): any start of it asks the helper for its lane first, and the shell
    // starts nothing beside a kept agent when the helper cannot be asked (153h review, blocker). The flag stays through the start:
    // the process's first event says whether the helper keeps it (`handleAgentEvent`), and a start that fails, partway through the
    // helper's list or an attach included, leaves it for the next Resume to ask again (train 18 review).
    const kept = r.daemonKept === true;
    const proc: ChatProc = { kind: "agent" };
    procs.set(id, proc);
    if (!adoptOnly) patchRec(id, { historyMissing: undefined, reconnecting: undefined });
    // a new process can take back only what it was sent itself (its own rewind)
    if (state.live[id]?.rewind) patchLive(id, { rewind: false });
    // and so no turn kept before it can be rewound: their snapshots go
    turns.forget(id);
    try {
      const machineDenied = machineUpdateHeld() ? "updating" : machineStarts.get(id)?.();
      if (machineDenied) throw new Error(tr("rm.work.notStarted"));
      // a lane's agent works in the lane's own folder, and starts in the mode the person picked (a restart, a Restart, a
      // workflow's Ask): named at the start (item 89), so it holds from the first turn; none, and the shell picks the careful one
      const again = startAgain(r.agent, r.mode);
      const mode = skip ?? (machineStarts.has(id) ? undefined : r.forkFrom ? ASK_MODE[r.agent] : again && modesOf(r.agent).includes(again) ? again : undefined);
      // the adoption flag is named only when set, so every other start calls the host exactly as before (item 153h)
      const tail: [fork?: boolean, adoptOnly?: boolean, kept?: boolean] = kept
        ? [r.forkFrom ? true : undefined, adoptOnly ? true : undefined, true]
        : adoptOnly
          ? [r.forkFrom ? true : undefined, true]
          : r.forkFrom
            ? [true]
            : [];
      proc.hostId = await host.chatStart(r.agent, workDir(r), onAgentEvent(id, proc), r.forkFrom ?? resume, accountOf(r), id, suggestOn() && suggestWorks(r.agent), mode, ...tail);
      flushNotices(proc, id);
      // it said it is not signed in before manut knew its id: it is ended already, so only the process goes
      if (proc.signedOut) {
        void host.chatClose(proc.hostId).catch(() => undefined);
        return;
      }
      if (procs.get(id) !== proc) {
        // closed while starting
        void host.chatClose(proc.hostId).catch(() => undefined);
        return;
      }
      patchRec(id, { status: "running" });
      if ((proc.kept && proc.adopted) || adoptOnly) {
        if (proc.keptIdle && rec(id)?.historyMissing && continues(r.agent) && rec(id)?.agentSession) await resumeHistory(id);
        return;
      }
      // the effort the person picked before (a restart, a Restart) is set again; the mode went with the start
      const now = rec(id);
      if (now?.effort) await host.chatInput(proc.hostId, { kind: "effort", effort: now.effort }).catch(() => undefined);
      void readBranch(id);
    } catch (e) {
      if (procs.get(id) === proc) procs.delete(id);
      // the helper that may keep this session's agent cannot be asked: nothing was started beside it, and the row waits with its
      // flag, saying why, for a Resume that asks again
      if (errText(e) === KEPT_UNREACHABLE) {
        // a place held for this issue lane stays held, as its flag does: nothing proves its agent ended (item 259)
        patchRec(id, { status: "exited", paused: true, daemonKept: true, historyMissing: undefined, reconnecting: undefined, error: tr("daemon.kept.unreachable") });
        return;
      }
      if (adoptOnly) {
        // only a helper that was asked and keeps no lane of it lets the flag go; a list or an attach that failed partway proves
        // nothing of the agent it may still keep, and the shell's connection may be dead for the rest of this launch
        const gone = errText(e) === KEPT_GONE;
        patchRec(id, { status: "exited", paused: true, historyMissing: undefined, reconnecting: undefined, ...(gone ? { daemonKept: undefined } : {}) });
        // a place held for an issue lane goes back on the same word and on no other: with the flag kept the agent may still be working, so
        // the place waits for its turn to end, for the person to close the row, or for a Resume that asks the helper again (item 259)
        if (gone) giveBack(id);
        return;
      }
      // the shell's refusal to start an agent whose ask rules it could not prove (acp_chat.rs NO_RULES), translated
      const why = errText(e);
      const label = agentDef(r.agent).label;
      const error = why === NO_RULES ? tr("ss.noRules") : why === NO_RULES.replaceAll("OpenCode", label) ? tr("ss.noRulesAgent", { agent: label }) : why;
      patchRec(id, { status: "failed", error });
      tellEnd(id, "failed", { error });
    }
  };

  /** Item 217: put above session `id`'s chat the messages its journal holds from before the first one the chat shows, so a chat the
   *  app started again draws the whole conversation and not only the snapshot's last 40 messages. The journal is the app's process's
   *  (`session_core/journal.rs`), folded by the store's own reducer on a chat of its own (`journalFold.ts`); what goes above is
   *  messages only, through `chat.older`, so nothing automatic runs. Ids keep the `r-` of a restored message, which a new run of the
   *  agent never gives. A host with no journal, a read that fails, or a journal with nothing older changes nothing. */
  const JOURNAL_PAGES = 50;
  /** The restored chats whose opening reads their sent files first (`openWithFiles`), by session id. */
  const opening = new Map<string, Promise<void>>();
  /** The journal recoveries of paused chats still running, by session id. */
  const journalTail = new Map<string, Promise<void>>();
  const fillFromJournal = async (id: string, tail = false) => {
    if (!host.journalRead) return;
    const got = await host.journalRead(id).catch(() => null);
    if (!got?.entries.length) return;
    // a journal larger than one page is read back page by page, each ending where the one after it begins, until it says there is no
    // more or a page does not reach further back than the last (CodeRabbit on #422)
    const entries = [...got.entries];
    let more = got.more;
    for (let pages = 0; more && pages < JOURNAL_PAGES; pages++) {
      const first = entries[0].seq;
      const page = await host.journalRead(id, first).catch(() => null);
      if (!page?.entries.length || page.entries[page.entries.length - 1].seq >= first) break;
      entries.unshift(...page.entries);
      more = page.more;
    }
    // a chat restored with its files opens only once they are read back; the fill waits for that, so the journal is not dropped for
    // want of a chat to put it above (CodeRabbit on #422)
    await opening.get(id)?.catch(() => undefined);
    const key = keys.get(id);
    const chat = key ? store().getState().chats[key] : undefined;
    if (!key || !chat) return;
    // every restore's prefix goes, however many restarts the message has been through (a restore keeps one, see `restore`)
    const held = journalHeldIds(chat.messages.map((m) => m.id));
    const heldItemIds = chat.items.map((i) => i.id);
    const folded = foldJournal(entries);
    // ids the journal holds are taken, so the next send of this page never reuses one and two messages never restore under one id
    for (const m of folded) localSeq = Math.max(localSeq, Number(/^local-[sa](\d+)$/.exec(m.id)?.[1]) || 0);
    const older = olderThan(folded, held);
    if (older.length) store().dispatch({ type: "chat.older", bot: key, messages: older.map((m) => ({ ...m, id: `r-${m.id}` })), older: null });
    // Only where no live chat will bring the rest: what the agent kept after the snapshot was saved goes at the end, or the row
    // stays paused with an incomplete conversation.
    if (tail) {
      // the newest message the chat holds is the boundary: a journal whose appends failed holds only what is older than it
      const heldUntil = chat.messages.reduce((latest, m) => Math.max(latest, m.ts || 0), 0);
      const newer = newerThan(folded, held, heldUntil || undefined);
      // The page's own ids (`local-s1`) start over with each run, so the journal can hold one id twice, once above the chat's anchor and
      // once below it. Both are kept; a later one gets the time its entry was journalled as a suffix, which never changes, so a
      // quote's jump to it finds that row and not the older one (CodeRabbit, PR 428). `journalHeldIds` strips the suffix again.
      const taken = new Set(older.map((m) => `r-${m.id}`));
      const rows = newer.map((m) => {
        const id = taken.has(`r-${m.id}`) ? `r-${m.id}~${m.ts}` : `r-${m.id}`;
        taken.add(id);
        return { ...m, id };
      });
      if (rows.length) store().dispatch({ type: "chat.newer", bot: key, messages: rows, known: heldItemIds });
    }
  };

  /** Take up chat `hostChat` of the app's own process, which the page before this one started for session `id` (item 213): its record
   *  is replayed through 153h's markers, so the page rebuilds its state and runs nothing automatic, each ask its agent still waits on
   *  shows once and only a press answers it, and the chat goes on live here. False when the shell has no such chat any more; nothing
   *  was started then, and the caller does what a load did before. "superseded" when the shell refused because a newer page load began
   *  (`agent_chat/adopt.rs`): this page is the outgoing one, the chat is still kept, and the newer page takes it up from its own list, so
   *  the caller must not stop it. */
  const adoptLocalChat = async (id: string, hostChat: number): Promise<boolean | "superseded"> => {
    if (!host.chatAdopt || procs.has(id)) return false;
    const proc: ChatProc = { kind: "agent", local: true };
    procs.set(id, proc);
    try {
      proc.hostId = await host.chatAdopt(hostChat, id, onAgentEvent(id, proc));
    } catch (e) {
      if (procs.get(id) === proc) procs.delete(id);
      return /a newer page load began/.test(errText(e)) ? "superseded" : false;
    }
      flushNotices(proc, id);
    if (procs.get(id) !== proc) {
      // closed while it was being taken up: it stops, as a chat closed while starting does
      void host.chatClose(proc.hostId).catch(() => undefined);
      return true;
    }
    // an exit replayed in the adoption has ended the row already
    if (rec(id)?.status === "starting") patchRec(id, { status: "running", paused: undefined });
    // Restore waiting steer-queue messages still held by the core before taking window-held messages (item 219b).
    void steerQueue.restoreCore(id);
    // what the lane's own window sent while this page was away goes now, through this page's own send (item 221e)
    void windowHeld.take(id);
    return true;
  };

  const loadHermesModels = async (id: string, bot: string) => {
    const st = store();
    if (!st.getState().models[bot]) await st.actions.loadModels(bot);
    const opts = st.getState().models[bot];
    if (!opts) return;
    const list: ModelOption[] = opts.providers.flatMap((p) => p.models.map((m) => ({ id: m, label: m, detail: p.name, provider: p.slug })));
    set({ models: { ...state.models, [id]: list } });
  };

  const startFolderChat = async (id: string) => {
    if (machineUpdateHeld()) return tr("rm.work.notStarted");
    const r = rec(id)!;
    const bot = r.bot;
    const proc: ChatProc = { kind: "folder", bot };
    procs.set(id, proc);
    try {
      if (!bot) throw new Error(tr("ss.noBot"));
      const res = await store().actions.folderOpen(bot, r.cwd);
      proc.fid = res.session;
      if (procs.get(id) !== proc) {
        void store().actions.folderClose(bot, res.session).catch(() => undefined);
        return;
      }
      keys.set(id, folderKey(bot, res.session));
      registerRoute(id);
      openChat(id, res.model);
      // the row keeps Hermes' stored id (what `folder.resume` takes after a restart); the live bridge id is the proc's.
      // A chat the bridge could not record (`recorded: false`) would be refused after a restart: the row keeps no id,
      // so it comes back paused and Resume opens a new folder chat
      patchRec(id, { status: "running", model: res.model, agentSession: (res.recorded !== false && res.stored) || undefined });
      void loadHermesModels(id, bot);
    } catch (e) {
      if (procs.get(id) === proc) procs.delete(id);
      const error = errText(e);
      patchRec(id, { status: "failed", error });
      tellEnd(id, "failed", { error });
    }
  };

  /**
   * Attach again the Hermes folder chat session `id` held before manut restarted (`folder.resume` with the stored id
   * its row kept): the same conversation, its messages read back from Hermes, its waiting asks sent again. The bridge
   * takes only a folder chat it made for this folder (rule 3). Null when it is attached, else why not.
   */
  const reattachFolder = async (id: string): Promise<string | null> => {
    const r = rec(id);
    const bot = r?.bot;
    const stored = r?.agentSession;
    if (!r || !bot || !stored) return tr("ss.noBot");
    const proc: ChatProc = { kind: "folder", bot };
    procs.set(id, proc);
    try {
      const res = await store().actions.folderResume(bot, r.cwd, stored);
      proc.fid = res.session;
      if (procs.get(id) !== proc) {
        void store().actions.folderClose(bot, res.session).catch(() => undefined);
        return null;
      }
      // the chat restored from the snapshot gives way to the one Hermes holds (no await before this: the asks the
      // bridge sends after its reply find the chat open)
      const old = keys.get(id);
      const key = folderKey(bot, res.session);
      if (old && old !== key) {
        setChatRoute(old, null);
        store().dispatch({ type: "chat.forget", bot: old });
      }
      keys.set(id, key);
      registerRoute(id);
      store().dispatch({
        type: "chat.opened",
        bot: key,
        res: { session_id: key, messages: res.messages ?? [], running: !!res.running, model: res.model, provider: res.provider, reasoning: res.reasoning },
        now: Date.now(),
      });
      patchRec(id, { status: "running", model: res.model, agentSession: res.stored || stored, paused: undefined, error: undefined, exitCode: null });
      void loadHermesModels(id, bot);
      return null;
    } catch (e) {
      if (procs.get(id) === proc) procs.delete(id);
      return errText(e);
    }
  };

  /** The local ids of messages the app itself sends (the helpers' report, item 102j), which are not the person speaking. */
  const fromApp = new Set<string>();
  /** `by`: who decided an answer, for the core's record (item 216); a press on this Mac unless a paired phone's device id. */
  const input = async (id: string, i: ChatInput, by: string = LOCAL_OWNER, askGen?: number, still?: () => string | null) => {
    if (i.kind === "send" && machineUpdateHeld()) throw new Error(tr("rm.work.notStarted"));
    const proc = procs.get(id);
    const r = rec(id);
    if (!proc || !r) throw new Error(tr("ss.agentNotRunning", { agent: r ? agentDef(r.agent).label : tr("ss.theAgent") }));
    if (proc.kind === "agent") {
      if (proc.hostId === undefined) throw new Error(tr("ss.stillStarting"));
      // a kept lane whose history cannot be rebuilt takes nothing through its adapter, a Stop of its turn included:
      // only its own Stop and Resume buttons, which close the process, act on it (the shell refuses the same)
      // A chat of the app's own process taken up after a reload past its bound (item 213) is the one exception, for its asks only:
      // its adapter went on with it, so the answer to an ask it still holds reaches that ask exactly, through the same settle-once.
      const answer = i.kind === "approve" || i.kind === "clarify";
      if (proc.replaying || (r.historyMissing && !(proc.local && answer))) throw new Error(tr("resume.historyMissing"));
      // a message that starts a turn of a coding session: its files are kept first, so the turn can be rewound
      // (rewind.ts); a message that joins a running turn starts none
      const key = keys.get(id);
      if (i.kind === "send" && i.id && REWINDS.includes(r.agent) && !(key && store().getState().chats[key]?.turn)) await turns.beforeSend(id, workDir(r), i.id);
      // The snapshot above awaits the shell, and a paired phone's Work grant can be taken away meanwhile; `still` (a phone's file) is asked
      // again here, with nothing awaited between it and the hand-over, and a refusal sends nothing (CodeRabbit, PR 537).
      const stopped = i.kind === "send" ? still?.() : null;
      if (stopped) throw new RefusedSend(stopped);
      // Closing the chat while the snapshot awaited removed this process from `procs` and started its close, so a message must not
      // reach it: it is refused, as a lane gone to another owner is (CodeRabbit, PR 537).
      if (i.kind === "send" && procs.get(id) !== proc) throw new RefusedSend("not_taken");
      let shareMessage: ReturnType<typeof share.wire> | undefined;
      let release: (() => void) | null = null;
      try {
        if (i.kind === "send") {
          // a message of the person's reaches the agent: it gets its own rounds of helper lanes, and while Helpers is on the lead's
          // note goes in front of it, never into the bubble (item 102e). The app's own report (item 102j) is not the person's: it
          // gives no new rounds (R4), and carries the lead's note only while one more round is open.
          const app = !!i.id && fromApp.delete(i.id);
          if (!app) leads.personSpoke(id);
          // and while chats are on its "Kit may reach" list, the note naming them goes in front too (item 102k), and while sharing a
          // file is offered there, the note on how to ask, with what became of its earlier requests (item 246)
          shareMessage = share.wire(id, i.text);
          const reached = reach.wire(id, shareMessage.text);
          i = { ...i, text: !app || leads.roundsLeft(id) ? leads.wire(id, reached) : reached };
        }
        // Snapshotting before a send awaits the shell; the updater may have reserved the now-idle app while it waited.
        if (i.kind === "send" && machineUpdateHeld()) throw new Error(tr("rm.work.notStarted"));
        if (i.kind === "send" && key) release = beginMachineInput(store().actions, key, i.id);
        // A chat of the app's own process, a chat taken up after a reload included, has its asks in the core (item 216): the answer
        // is decided there once and only then delivered. A lane the terminal helper keeps is answered under the page's own record
        // of its asks, as before, since the core does not read the helper's lanes.
        if ((i.kind === "approve" || i.kind === "clarify") && host.coreAnswer && !(proc.kept && !proc.local)) {
          // The stamp is the one the answering surface showed, carried with the press. It is never read from the store here: a press
          // that arrives after the page's card was replaced would be stamped with the replacement's generation and settle the wrong ask.
          await answerInCore(host, proc.hostId, i, by, askGen);
        } else if (i.kind === "approve" && daemonAsks.has(id, i.request_id)) {
          const answer = i;
          await daemonAsks.settle(id, answer.request_id, answer.choice, () => host.chatInput(proc.hostId!, answer));
        } else if (i.kind === "clarify" && daemonAsks.has(id, i.request_id)) {
          const answer = i;
          await daemonAsks.settle(id, answer.request_id, "answer", () => host.chatInput(proc.hostId!, answer));
        } else await host.chatInput(proc.hostId, i);
      } catch (error) {
        shareMessage?.finish(false);
        release?.();
        throw error;
      }
      shareMessage?.finish(true);
      return;
    }
    const a = store().actions;
    const bot = proc.bot!;
    const fid = proc.fid;
    if (!fid) throw new Error(tr("ss.stillStarting"));
    if (i.kind === "send") await a.folderSend(bot, fid, i.text);
    else if (i.kind === "interrupt") await a.folderInterrupt(bot, fid);
    else if (i.kind === "approve") await a.folderApprove(bot, fid, i.request_id, i.choice);
    else if (i.kind === "clarify") await a.folderClarify(bot, fid, i.request_id, i.answer);
  };

  /** Stops turn `turn` of session `id` and no other (item 221f): a lane's own window's Stop names the turn the core numbered, and the core
   *  checks it is still the one running right before it interrupts (`chat_stop_turn`). Only an agent's chat is numbered by the core; any
   *  other has no such turn running. A kept lane whose history cannot be rebuilt takes no Stop this way, as `input` refuses one. */
  const stopTurn = async (id: string, turn: number): Promise<"stopped" | "ended" | "not_running"> => {
    const proc = procs.get(id);
    const r = rec(id);
    if (!proc || !r || proc.kind !== "agent" || proc.hostId === undefined) return "not_running";
    if (proc.replaying || r.historyMissing) throw new Error(tr("resume.historyMissing"));
    return host.chatStopTurn(proc.hostId, turn);
  };

  // ---- rewind to before a turn ----------------------------------------------------------------
  //
  // A coding session's files are kept as each turn begins and ends (rewind.ts, turnFiles.ts). Rewind to before a turn
  // puts them back, then takes the chat back with the agent's own rewind to that message (`rewind_to`), waited for here.

  /** A rewind to a turn waiting for the agent's answer, by session. */
  const rewinding = new Map<string, { done: () => void; fail: (why: string) => void }>();
  /** How long the agent may take to answer before the files go back as they were (it answers at once when it can). */
  const REWIND_WAIT_MS = 30_000;
  /** The agent's own rewind to before message `bubble`, waited for: its `rewound` event, or its refusal, its end, or no
   *  answer in time (the turn book then puts the files back). */
  const chatRewind = (sid: string, bubble: string) =>
    new Promise<void>((resolve, reject) => {
      const end = (ok: boolean, why = "") => {
        clearTimeout(timer);
        if (rewinding.get(sid) === waiter) rewinding.delete(sid);
        if (ok) resolve();
        else reject(new Error(why));
      };
      const waiter = { done: () => end(true), fail: (why: string) => end(false, why) };
      const timer = setTimeout(() => end(false, tr("rw.to.noAnswer", { agent: agentDef(rec(sid)?.agent ?? "claude").label })), REWIND_WAIT_MS);
      rewinding.set(sid, waiter);
      input(sid, { kind: "rewind_to", id: bubble }).catch((e) => end(false, errText(e)));
    });
  const turns = new TurnBook({ host: host.turnFiles, chatRewind });
  /** The lanes whose card for a mode that skips every ask the person confirmed, by workspace (item 355, skipAsk.ts). */
  const skips = skipConfirmations();
  /** The workspace a confirmation belongs to: the one every page shows now. */
  const workspaceNow = (): string | null => store().getState().shops?.current ?? null;

  // ---- steer queue sessions ------------------------------------------------------------------
  //
  // A message sent while an agent chat's turn runs waits in manut as a held row, which can still be sent now, steered in,
  // edited or deleted; the head goes out when the turn ends (steerQueue.ts).

  const chatOf = (key: string) => store().getState().chats[key];
  const stripRestoredDraft = (key: string, texts: readonly string[]) => {
    const cur = getDraft(key);
    if (!cur) return;
    let next = cur;
    for (const text of texts) {
      const trimmed = text.trim();
      if (trimmed) next = leftOfDraft(trimmed, next);
    }
    if (next !== cur) {
      setUnsent(key, next);
      store().dispatch({ type: "ui.draft", bot: key, text: next });
    }
  };
  const isCoreBacked = (id: string): boolean => {
    if (!host.queueHold || !host.queuePick || !host.queueList || !host.queueClear) return false;
    const p = procs.get(id);
    const r = rec(id);
    return !!p && p.kind === "agent" && p.hostId !== undefined && !!r && !r.daemonKept && (!p.kept || p.local === true) && !r.forkFrom && TAKES_UP.includes(r.agent);
  };
  const steerQueue = createSteerQueue({
    store: () => store(),
    keyOf: (id) => keys.get(id),
    isAgent: (id) => procs.get(id)?.kind === "agent",
    input: (id, i, still) => input(id, i, LOCAL_OWNER, undefined, still),
    dispatchChat: (id, ev) => dispatchChat(id, ev),
    note: (id, text) => note(id, text),
    steers: (id) => steersOf(rec(id)?.agent ?? ""),
    draftOf: (key) => getDraft(key),
    refused: (e) => e instanceof RefusedSend,
    core: {
      isCoreBacked,
      hold: (id, lid, text, images) => (host.queueHold ? host.queueHold(id, lid, text, images) : Promise.resolve({ status: "refused" as const, code: "unsupported" })),
      pick: (id, lid, choice, steers) => {
        const hostId = procs.get(id)?.hostId;
        if (hostId === undefined || !host.queuePick) return Promise.resolve({ status: "not_found" as const });
        return host.queuePick(hostId, id, lid, choice, steers);
      },
      list: (id) => (host.queueList ? host.queueList(id) : Promise.resolve([])),
      clear: () => (host.queueClear ? host.queueClear() : Promise.resolve()),
      noteId: (lid) => {
        const n = /^local-[as](\d+)$/.exec(lid);
        if (n) localSeq = Math.max(localSeq, Number(n[1]));
      },
      onRestored: (id, texts) => {
        const key = keys.get(id);
        if (key) stripRestoredDraft(key, texts);
      },
    },
  });
  const mustHoldHere = steerQueue.mustHold;
  const hold = steerQueue.hold;
  const afterTurn = steerQueue.afterTurn;
  const queuePick = steerQueue.pick;

  /** The app's own message to a session (the helpers' report, item 102j): it goes to the agent with no bubble (the chat shows a
   *  quiet line instead, `system.note`), and it is not the person speaking, so it gives the lead no new rounds (R4). Sent only
   *  when the session is idle and nothing of the person's waits (`takeHandOver`), so it never queues. False when it did not go. */
  const sendFromApp = async (id: string, text: string): Promise<boolean> => {
    const t = text.trim();
    if (!t || !keys.get(id) || waitsFor(id)) return false;
    const lid = `local-a${++localSeq}`;
    fromApp.add(lid);
    try {
      await input(id, { kind: "send", text: t, id: lid });
      return true;
    } catch {
      fromApp.delete(lid);
      return false;
    }
  };

  /** Send chat text: the bubble shows at once; a refusal marks it "Not sent". True when it went to the agent or waits for the
   *  running turn, false when nothing was sent. While a turn runs it waits (the steer queue); with `how` "steer" (the chat
   *  box's Cmd+Enter or Settings' choice, chat/box/keys.ts) it is handed to the running turn at once, as its ↵ does, when
   *  the agent takes a steer and nothing waits ahead of it. `posted`: a card put these words here, they are not the person's own
   *  typing, so the prompt history never learns the row (`local.user`'s `posted`). `gen`: the number of deliberate sign-outs the words
   *  belong to (app/draftScope.ts `draftGen`), for a message manut held and now sends on the person's behalf (a lane window's, windowHeld.ts):
   *  once a sign-out has moved it, the message is not handed over, even after the wait for the session's files, and its row goes at the
   *  sign-out (item 377). A message the person sends from main's own box has none: its Send was pressed, and it is on its way. */
  const send = async (id: string, text: string, how?: FollowUp, posted?: boolean, gen?: number): Promise<boolean> => {
    if (machineUpdateHeld()) return false;
    const t = text.trim();
    const key = keys.get(id);
    if (!t || !key) return false;
    const ended = () => gen !== undefined && draftGen() !== gen;
    if (ended()) return false;
    // one working agent in a lane: the box holds it while the chat it continues (or that continues it) works (item 97)
    if (waitsFor(id)) return false;
    const st = store();
    const lid = `local-s${++localSeq}`;
    if (mustHoldHere(id, key)) {
      hold(id, key, lid, { kind: "send", text: t, id: lid }, () => st.dispatch({ type: "local.user", bot: key, id: lid, text: t, now: Date.now(), held: true, ...(posted ? { posted } : {}) }));
      if ((how ?? savedFollowUp("code")) === "steer" && chatOf(key)?.turn && chatOf(key)?.queue?.[0] === lid) await queuePick(id, lid, "steer");
      return true;
    }
    // A message main sends for the person (`gen`) can still be stopped by a sign-out until it is handed over: its row is `leaving` until then,
    // which a sign-out's cleanup takes at once, rather than when the wait for the session's files ends (CodeRabbit on #1180).
    st.dispatch({ type: "local.user", bot: key, id: lid, text: t, now: Date.now(), ...(posted ? { posted } : {}), ...(gen !== undefined ? { leaving: true } : {}) });
    // The first message that says something names the session until the agent or the person does: what was typed names it, never the notes
    // or another chat's context in front (item 97). One from main's own box is on its way and names it at once; one main sends for the
    // person names it only as it is handed over, so a message a sign-out stops leaves none of its words in the session's record (CodeRabbit
    // on #1180).
    const name = () => {
      const r = rec(id);
      const pt = r && !r.promptTitle ? promptTitle(bareText(t)) : "";
      if (pt) patchRec(id, { promptTitle: pt });
    };
    if (gen === undefined) name();
    // Whether the hand-over began: from then on the message may have reached the agent.
    let handed = false;
    const handOver = () => {
      handed = true;
      if (gen === undefined) return;
      name();
      st.dispatch({ type: "local.handoff", bot: key, id: lid });
    };
    try {
      await input(id, { kind: "send", text: t, id: lid }, LOCAL_OWNER, undefined, () => {
        if (ended()) return SIGNED_OUT;
        // Nothing is awaited between this look and the hand-over.
        handOver();
        return null;
      });
      // and should the send have gone without asking `still`, it went all the same
      if (!handed) handOver();
      return true;
    } catch (e) {
      // Stopped by a sign-out before its hand-over (CodeRabbit on #1180): no row is left to send the signed-out person's words again. One
      // handed over before the sign-out may have reached the agent: its row stays, marked as any send that failed is, and nothing sends it
      // again by itself.
      if (ended() && !handed) st.dispatch({ type: "queue.unsent", bot: key, id: lid });
      else st.dispatch({ type: "send.failed", bot: key, id: lid, error: errText(e) });
      return false;
    }
  };

  /** The messages a lane's own window held for main while this page was away (item 221e, windowHeld.ts): taken once and sent through
   *  `send`, queued behind a running turn and never steered in, so each gets the notes, title and snapshot every message of the person's
   *  gets here. */
  const windowHeld = createWindowHeld({
    host,
    page: pageName(),
    send: (id, text, gen) => send(id, text, "queue", undefined, gen),
    ready: (id) => {
      const p = procs.get(id);
      return p?.kind === "agent" && p.hostId !== undefined && keys.has(id);
    },
  });
  // a window that holds a message while this page answers tells it at once; it lives as long as the store, as the bridge's listeners do
  host.onLaneHeld?.((session) => void windowHeld.take(session));

  /**
   * A message from another chat into session `id`'s chat (item 102k, after Send there on that chat's card): marked by the caller as
   * from that chat. It is only ever sent as text, so it has no way to answer, allow, deny or dismiss an ask, whatever its words. It
   * waits as a held row while a turn runs, while messages wait ahead of it, or while an ask or a question of this chat waits on the
   * person, and goes when the turn ends or when the person presses Send now on it; it is never steered into a running turn, whatever
   * the person's Return does. False when nothing could be sent (no agent of the app's running there).
   */
  const route = async (id: string, text: string): Promise<boolean> => {
    const key = keys.get(id);
    const t = text.trim();
    if (!key || !t || procs.get(id)?.kind !== "agent") return false;
    const asks = asksIn(store().getState(), key).length > 0;
    if (mustHoldHere(id, key) || asks) {
      const lid = `local-s${++localSeq}`;
      hold(id, key, lid, { kind: "send", text: t, id: lid }, () => store().dispatch({ type: "local.user", bot: key, id: lid, text: t, now: Date.now(), held: true, posted: true }));
      return true;
    }
    return send(id, t, "queue", true);
  };

  // ---- files --------------------------------------------------------------------------------

  /** The files messages carried: saved before they go, kept for a restart, their previews let go on close (sentFiles.ts). */
  const sentFiles = createSentFiles({ saveFile: (sid, name, bytes) => host.saveFile(sid, name, bytes), readFile: (path) => host.readFile(path) });
  const prepare = sentFiles.prepare;

  /** The bubble for a message with files, kept on this computer so it shows them again after a restart. */
  const showWithFiles = (id: string, key: string, text: string, p: Prepared) => {
    const t = text.trim();
    const now = Date.now();
    const lid = `local-s${++localSeq}`;
    store().dispatch({ type: "local.user", bot: key, id: lid, text: t, now, files: p.shown });
    sentFiles.keep(id, t, p.saved, now);
    const r = rec(id);
    const pt = t ? promptTitle(bareText(t)) : "";
    if (r && !r.promptTitle && pt) patchRec(id, { promptTitle: pt });
    return lid;
  };

  /**
   * Send a message with files from a running chat. The files are saved first; if one cannot be, nothing is sent
   * and the error goes back to the composer (its chips stay).
   */
  const sendFiles = async (id: string, text: string, files: OutFile[], how?: FollowUp): Promise<void> => {
    if (!files.length) {
      await send(id, text, how);
      return;
    }
    const key = keys.get(id);
    if (!key) return;
    if (procs.get(id)?.kind !== "agent") throw new Error(tr("ss.agentNotRunning", { agent: agentDef(rec(id)?.agent ?? "claude").label }));
    const busy = waitsFor(id);
    if (busy) throw new Error(tr("cont.wait", { agent: agentLabel(busy.agent, state.agents) }));
    const p = await prepare(id, text, files);
    if (mustHoldHere(id, key)) {
      // held with its saved files: they go with it when it goes out
      const lid = `local-s${++localSeq}`;
      hold(
        id,
        key,
        lid,
        { ...p.input, id: lid },
        () => store().dispatch({ type: "local.user", bot: key, id: lid, text: text.trim(), now: Date.now(), files: p.shown, held: true }),
        // kept for a restart only once it went out (as showWithFiles does for a message sent at once), and taken back when it is refused
        // before the hand-over (a deliberate sign-out meanwhile among the reasons)
        () => {
          const mid = sentFiles.keep(id, text.trim(), p.saved);
          return () => sentFiles.drop(id, mid);
        },
      );
      return;
    }
    const lid = showWithFiles(id, key, text, p);
    try {
      await input(id, { ...p.input, id: lid });
    } catch (e) {
      store().dispatch({ type: "send.failed", bot: key, id: lid, error: errText(e) });
    }
  };

  /**
   * Words and one text file from a paired phone into session `id`'s chat (item 343b, serve.ts `send_file`), already checked and
   * masked. The file is saved under the session's own folder and named in the text, as the composer's own attach does
   * (`sendFiles`, `sentFiles.prepare`), and the message is held as `route` holds one: while a turn runs, while messages wait ahead
   * of it, or while an ask or a question of this chat waits on the person, and never steered in, so it answers nothing. Null when
   * it was sent or held; otherwise the reason it was not: `not_taken` (no agent of the app's running there, the lane waits for
   * another, or the copy could not be saved), or whatever `may` refused with. `may` is asked again after the copy is saved, since
   * saving awaits the disk and the phone's Work grant can be taken away meanwhile; the copy then stays in the session's own folder,
   * unnamed to the agent, as a copy of a message the person pressed Send on and then withdrew would (CodeRabbit, PR 537).
   */
  const routeFile = async (id: string, text: string, file: { readonly name: string; readonly text: string }, may: () => string | null = () => null): Promise<string | null> => {
    const key = keys.get(id);
    if (machineUpdateHeld() || !key || procs.get(id)?.kind !== "agent" || waitsFor(id)) return "not_taken";
    const bytes = new TextEncoder().encode(file.text);
    let b64 = "";
    for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const out: OutFile = { name: file.name, size: bytes.length, kind: "file", url: null, attach: "file", read: async () => btoa(b64) };
    let p: Prepared;
    try {
      p = await prepare(id, text, [out]);
    } catch {
      return "not_taken";
    }
    // Everything above this line was checked before the copy was saved. The lane can have gained a turn, a linked chat's turn or a
    // new owner, and the grant can have gone, while the disk was written, so each is looked at again, with nothing awaited between
    // here and the hand-over below.
    const denied = may();
    if (denied) return denied;
    // A session switched to its agent's terminal view takes no chat message from afar, though its chat agent and key go on (fromMachine
    // refuses a new send there), so an attachment already saving is refused the same way (CodeRabbit, PR 537).
    const gone = () => machineUpdateHeld() || keys.get(id) !== key || procs.get(id)?.kind !== "agent" || waitsFor(id) || rec(id)?.view === "terminal";
    if (gone()) return "not_taken";
    const t = text.trim();
    const lid = `local-s${++localSeq}`;
    if (mustHoldHere(id, key) || asksIn(store().getState(), key).length > 0) {
      hold(
        id,
        key,
        lid,
        { ...p.input, id: lid },
        () => store().dispatch({ type: "local.user", bot: key, id: lid, text: t, now: Date.now(), files: p.shown, held: true, posted: true }),
        () => {
          const mid = sentFiles.keep(id, t, p.saved);
          return () => sentFiles.drop(id, mid);
        },
      );
      return null;
    }
    const now = Date.now();
    // The row is `preparing` until the hand-over: the rewind snapshot inside `input` awaits, and a turn that starts for another message
    // meanwhile must not mark this row as read, since a refusal would leave that other message without its mark (CodeRabbit, PR 537).
    store().dispatch({ type: "local.user", bot: key, id: lid, text: t, now, files: p.shown, posted: true, preparing: true });
    const mid = sentFiles.keep(id, t, p.saved, now);
    try {
      // The rewind snapshot inside `input` awaits too, so a second file that passed the checks above beside the first can find the lane
      // busy by now: a turn running, or an ask waiting, would let this message join it, which a file never does (CodeRabbit, PR 537).
      await input(id, { ...p.input, id: lid }, LOCAL_OWNER, undefined, () => {
        const refused = may() ?? (rec(id)?.view === "terminal" || waitsFor(id) || mustHoldHere(id, key) || asksIn(store().getState(), key).length > 0 ? "not_taken" : null);
        // Nothing is awaited between this look and the hand-over, so a turn that starts from here on starts with this message.
        if (!refused) store().dispatch({ type: "local.handoff", bot: key, id: lid });
        return refused;
      });
      return null;
    } catch (e) {
      store().dispatch({ type: "send.failed", bot: key, id: lid, error: errText(e) });
      // A message refused before the hand-over was never sent, so its book entry goes too and a restart does not show it as sent.
      if (e instanceof RefusedSend) sentFiles.drop(id, mid);
      return e instanceof RefusedSend ? e.reason : "not_taken";
    }
  };

  /** Open a restored chat with its sent files back in their bubbles: each sent message's bubble is put down first
   *  with the files (read back from the saved copies), and the restored message with the same text and time takes
   *  them over; one sent with files and no text stays as it is. */
  const openWithFiles = async (id: string, model: string, msgs: Msg[]) => {
    const key = keys.get(id)!;
    for await (const e of sentFiles.shownBack(id, msgs.length ? msgs[0].ts : -Infinity)) {
      if (store().getState().chats[key]?.loaded) return;
      store().dispatch({ type: "local.user", bot: key, id: `local-f${e.mid}`, text: e.text, now: e.ts * 1000, files: e.files, replay: true });
    }
    openChat(id, model, msgs);
  };

  const registerRoute = (id: string) => {
    const key = keys.get(id)!;
    const r = rec(id);
    setChatRoute(key, {
      // folder first: it tells sessions apart, and a narrow Needs-you row keeps it when the name is cut
      // a helper lane names its place and its lead (item 102h): its asks in Needs you are never read as another lane's
      label: r ? nameOf(r) : tr("ss.session"),
      open: () => store().actions.openSession(id),
      send: async (text) => {
        await send(id, text);
      },
      interrupt: () => input(id, { kind: "interrupt" }),
      stopTurn: (turn: number) => stopTurn(id, turn),
      approve: (request_id: string, choice: ApprovalChoice, by?: string, askGen?: number) => input(id, { kind: "approve", request_id, choice }, by, askGen),
      clarify: (request_id: string, answer: string | ClarifyAnswers, askGen?: number) => input(id, { kind: "clarify", request_id, answer }, undefined, askGen),
    });
  };

  // Hermes titles a folder chat on its own (instant title, then its titler): the session takes that name.
  onBridgeEvent((ev) => {
    if (ev.event !== "session.title" || !ev.session || !ev.title.trim()) return;
    for (const [id, p] of procs) if (p.kind === "folder" && p.bot === ev.bot && p.fid === ev.session) patchRec(id, { agentTitle: ev.title.trim() });
  });

  // A Hermes folder chat ends when the bridge says so (its gateway went away).
  onBridgeEvent((ev) => {
    if (ev.event !== "folder.closed" || !ev.session) return;
    for (const [id, p] of procs) {
      if (p.kind === "folder" && p.bot === ev.bot && p.fid === ev.session) {
        procs.delete(id);
        const error = ev.reason || tr("ss.hermesClosed");
        patchRec(id, { status: "exited", exitCode: null, error });
        tellEnd(id, "ended", { code: null, error });
      }
    }
  });

  // A Hermes folder chat's turns come over the bridge: an answer the person did not watch arrive marks its row, and
  // the next turn puts it behind.
  onBridgeEvent((ev) => {
    if (!ev.session || (ev.event !== "turn.start" && !(ev.event === "turn.end" && ev.outcome === "done"))) return;
    for (const [id, p] of procs) {
      if (p.kind !== "folder" || p.bot !== ev.bot || p.fid !== ev.session) continue;
      if (ev.event === "turn.end") flag(id, "end");
      else if (state.unseen[id] === "end") seen(id);
    }
  });

  // ---- sessions -----------------------------------------------------------------------------

  /**
   * Open a New session chat: a draft on `agent` (the one picked in the SESSIONS + menu; none = the last agent
   * used, else the first installed) in the last folder used (else home). An open draft is reused rather than
   * stacking a second one, and takes the agent picked. Nothing starts here.
   */
  const draft = (want?: AgentId, fresh = false): string => {
    // pi and OmO are never a draft's agent (item 170): the usual agent instead, as for one the person did not name
    const agent = want && asksFirst(want) ? want : undefined;
    // a workflow's lane, a draft only while it starts, is never the person's
    // nor a chat Continue with made (item 97): it is tied to its lane and the chat it continues
    const open = !fresh && state.list.find((r) => r.status === "draft" && !r.workflow && !r.job && !r.helperOf && !r.continuedFrom && !runs.taskQueued(r.id));
    if (open) {
      if (agent) setDraft(open.id, { agent });
      store().actions.openSession(open.id);
      return open.id;
    }
    const id = `s${++seq}`;
    if (agent) picked.set(id, { agent: true });
    const r: SessionRec = {
      id,
      linkId: freshLinkId(),
      agent: agent ?? draftAgent(state.recent, state.agents),
      cwd: draftFolder(state.recent, state.scratch),
      startedAt: Date.now(),
      status: "draft",
      view: "chat",
    };
    set({ list: [r, ...state.list] });
    store().actions.openSession(id);
    if (state.agents === null || state.home === null || state.scratch === null) void loadAgents();
    return id;
  };

  /**
   * The + menu's Chat with Kit: a New session chat on `agent` in `cwd` (none: the last folder used, else home), opened
   * as the app's chat whatever way was picked for the agent before, so its first message starts a lane (`startLane`: a
   * branch and a folder of its own) that the Code page's Lanes band lists. Nothing starts until that message: the lane's
   * branch is named from it. An open draft is reused, as `draft` does. The draft carries the agent's Ask mode, so the lane's agent
   * starts in it whatever mode the person used last (item 167g); the empty Code page's box starts its lanes through here too.
   */
  const draftChat = (agent: AgentId, cwd?: string, fresh = false, source?: LaneSource): string => {
    const id = draft(agent, fresh);
    if (cwd) setDraft(id, { cwd });
    // kept for the agent on this computer, as the draft's own Chat or Terminal choice is (an agent with no chat keeps none)
    setOpen(id, "chat");
    // named on its command line when it starts (item 89), as every other lane's Ask mode is; an agent with no modes here starts in
    // the careful one the shell picks
    const ask = ASK_MODE[agent];
    if (rec(id)?.status === "draft") patchRec(id, { mode: ask && modesOf(agent).includes(ask) ? ask : undefined, laneSource: source });
    return id;
  };

  /**
   * A lane a workflow starts (src/workflows/): a New session chat on `agent` in `cwd`, started with `first` as the person's own
   * first message starts a lane (`start`: a branch and a folder of its own, listed in the Lanes band). It is made beside the person's
   * drafts, never in place of one, is not opened in front of them, and changes neither how they last opened the agent nor their
   * last folder. It is named after the workflow, marked `workflow` (Kit's dial asks before every change in it, whatever the
   * project's dial says) and starts in its agent's Ask mode. `made` hears its id before anything runs, so no event of its first
   * turn is missed. `failed` when it did not start; `no_lane` when no branch and folder of its own could be made (item 91): then
   * no agent was started and the session is gone, since a lane working in the project's own folder is not one a workflow may
   * have. `unattended` (item 114): nobody is there, so the shell reads the repository's own config before it makes anything;
   * when that names a program or another address the answer is `{ why: "config", setting }`, with nothing started either.
   * `still` (item 109) is asked after the branch is read and again before the agent starts: once it says no, no folder is
   * made, or no agent starts in the one made, the session goes, and the answer is `withdrawn`. `cwd` is the project's real
   * path as the run checked it, and the shell makes the lane only from that folder as it still is (item 235): when it was
   * swapped for a link meanwhile, nothing is made or started and the answer is `swapped`.
   */
  const startWorkflowLane = async (p: {
    agent: AgentId;
    cwd: string;
    workflow: string;
    first: string;
    /** item 273: the level its file names, read under the project's dial */
    level?: WorkflowLevel;
    unattended?: boolean;
    made?: (id: string) => void;
    still?: () => boolean;
  }): Promise<"started" | "failed" | "no_lane" | "withdrawn" | "swapped" | { why: "config"; setting: string }> => {
    // an agent that cannot ask before a tool runs has no lane of the app's (item 139); the runner offers none, so this only holds
    if (!asksFirst(p.agent)) return "failed";
    const id = `s${++seq}`;
    if (p.unattended) unattended.add(id);
    const ask = ASK_MODE[p.agent];
    const r: SessionRec = {
      id,
      linkId: freshLinkId(),
      agent: p.agent,
      cwd: p.cwd,
      startedAt: Date.now(),
      status: "draft",
      view: "chat",
      title: p.workflow.replace(/\s+/g, " ").trim().slice(0, NAME_MAX),
      workflow: p.workflow,
      ...(p.level ? { workflowLevel: p.level } : {}),
      ...(ask && modesOf(p.agent).includes(ask) ? { mode: ask } : {}),
    };
    set({ list: [r, ...state.list] });
    if (p.still) workflowStill.set(id, p.still);
    p.made?.(id);
    // the app sends a saved workflow's first step, with nobody at the box when it runs unattended: the prompt history never learns its row
    const started = await start(id, p.first, undefined, [], undefined, true).finally(() => {
      unattended.delete(id);
      workflowStill.delete(id);
    });
    const setting = laneConfig.get(id);
    laneConfig.delete(id);
    const swapped = laneSwapped.delete(id);
    if (withdrawn.delete(id)) {
      laneless.delete(id);
      return "withdrawn";
    }
    if (laneless.delete(id)) return setting !== undefined ? { why: "config", setting } : swapped ? "swapped" : "no_lane";
    const key = keys.get(id);
    if (started && key) store().dispatch({ type: "system.note", bot: key, text: tr("wf.lane.note", { name: p.workflow }), now: Date.now() });
    return started ? "started" : "failed";
  };


  // ---- Ask several agents (item 102a) ---------------------------------------------------------------------------------------

  /**
   * Ask several agents: one message sent to up to three agents, each as an ordinary lane (`start`: a branch and a folder of its own,
   * listed in the Lanes band) started in its agent's Ask mode and grouped as one job (`SessionRec.job`). Nothing is sent until the
   * person pressed Send in the panel, which is the only caller, and nothing here starts an agent for another agent: every lane's
   * own asks are its own cards. The send is refused whole, with nothing started, when any row is refused (`askRefusal`: a limited
   * account's row cannot be sent). The lanes start one after the other, so two lanes never ask the shell for the same branch name
   * at once; a lane that fails to start leaves the others as they are. A folder that is not a repository makes no lane, and no
   * agent starts in it (rule R1): the answer then says `no_lane`.
   */
  const startJob = async (p: {
    cwd: string;
    text: string;
    files?: OutFile[];
    picks: readonly AskPick[];
  }): Promise<{ ok: true; job: string; ids: string[]; failed: number } | { ok: false; refused: AskRefusal; ids: string[] } | { ok: false; refused: { why: "no_lane" }; ids: string[] }> => {
    if (state.agents === null) await loadAgents();
    const text = p.text.trim();
    const files = p.files ?? [];
    const refused = askRefusal({ cwd: p.cwd, hasMessage: !!text || files.length > 0, picks: p.picks, agents: state.agents ?? [], groups: accounts() });
    if (refused) return { ok: false, refused, ids: [] };
    const job = `j${freshLinkId()}`;
    const ids: string[] = [];
    let failed = 0;
    for (const pick of p.picks) {
      const id = `s${++seq}`;
      const ask = ASK_MODE[pick.agent];
      const r: SessionRec = {
        id,
        linkId: freshLinkId(),
        agent: pick.agent,
        cwd: p.cwd,
        startedAt: Date.now(),
        status: "draft",
        view: "chat",
        job,
        // the agent's own Ask mode, named on its command line whatever mode the person last used (item 89)
        ...(ask && modesOf(pick.agent).includes(ask) ? { mode: ask } : {}),
        ...(pick.model ? { modelWant: pick.model } : {}),
        ...(pick.effort ? { effort: pick.effort } : {}),
      };
      set({ list: [r, ...state.list] });
      const started = await start(id, text, undefined, files).catch(() => false);
      if (laneless.delete(id)) return { ok: false, refused: { why: "no_lane" }, ids };
      if (!started) {
        failed++;
        continue;
      }
      ids.push(id);
      const key = keys.get(id);
      if (key) store().dispatch({ type: "system.note", bot: key, text: tr("several.lane.note", { n: p.picks.length }), now: Date.now() });
    }
    return { ok: true, job, ids, failed };
  };

  // ---- a lane another chat's card opened (item 102k) -------------------------------------------------------------------------

  /**
   * Start lane on another chat's open card: an ordinary lane on `agent` in the developer's folder `cwd` (`start`: a branch and a folder
   * of its own, listed in the Lanes band), started in its agent's Ask mode with `first` (the card's brief, marked as from the asking
   * chat) as its first message, named with the card's title. Made beside the person's drafts and never opened in front of them, as a
   * workflow's lane is, and it changes neither how they last opened the agent nor their last folder. The card's press is the only
   * caller. A folder that is not a repository makes no lane, and no agent starts in it (rule R1): the answer then says why.
   */
  const machineStarts = new Map<string, () => string | null>();
  const startOpenedLane = async (p: OpenLane, machineMay?: () => string | null): Promise<{ ok: true; id: string } | { ok: false; why: string }> => {
    if (state.agents === null) await loadAgents();
    const denied = machineMay?.();
    if (denied) return { ok: false, why: denied };
    const agent = p.agent;
    // pi and OmO cannot ask before a tool runs, so no card opens a lane on them, whoever asked (item 139): nothing is made
    if (!asksFirst(agent)) return { ok: false, why: tr("ss.noAskPath", { agent: agentLabel(agent, state.agents) }) };
    const id = `s${++seq}`;
    const ask = ASK_MODE[agent];
    const r: SessionRec = {
      id,
      linkId: freshLinkId(),
      agent,
      cwd: p.cwd,
      startedAt: Date.now(),
      status: "draft",
      view: "chat",
      title: p.title.replace(/\s+/g, " ").trim().slice(0, NAME_MAX),
      ...(p.from ? { openedBy: p.from } : {}),
      // the agent's own Ask mode, named on its command line whatever mode the person last used (item 89)
      ...(ask && modesOf(agent).includes(ask) ? { mode: ask } : {}),
      ...(p.model ? { modelWant: p.model } : {}),
      ...(p.effort ? { effort: p.effort } : {}),
    };
    set({ list: [r, ...state.list] });
    if (machineMay) {
      // Remote work shares 102h's reservations with helpers and issue lanes. Authority is checked when its turn comes too.
      machineStarts.set(id, machineMay);
      runs.enqueueTask(id, async () => {
        try {
          const why = machineMay();
          if (why) { patchRec(id, { status: "failed", error: tr("rm.work.notStarted") }); return false; }
          const started = await start(id, p.first, undefined, [], taskStart, true);
          return started && rec(id)?.status === "running";
        } catch {
          patchRec(id, { status: "failed", error: tr("rm.work.notStarted") });
          return false;
        } finally { machineStarts.delete(id); laneless.delete(id); }
      });
      return { ok: true, id };
    }
    const started = await start(id, p.first, undefined, [], undefined, true).catch(() => false);
    if (laneless.delete(id)) return { ok: false, why: tr("reach.noLane") };
    if (!started) return { ok: false, why: tr("reach.notStarted") };
    const key = keys.get(id);
    const from = rec(p.from);
    const note = p.program ? tr("tm.opened.note", { name: p.program }) : tr("reach.opened.note", { title: from ? pickTitle(from, folderName(from.cwd)).title : tr("ss.session") });
    if (key) store().dispatch({ type: "system.note", bot: key, text: note, now: Date.now() });
    return { ok: true, id };
  };

  // ---- helper lanes (item 102h) ---------------------------------------------------------------------------------------------

  /** The model a helper lane starts on: the one its block named, unless the card said the lead's agent does not list it; none named
   *  on the lead's own agent is the lead's model, as the card said, found among what the lead's agent listed. */
  const helperModel = (row: StartHelper["row"], lead: SessionRec): string | undefined => {
    if (row.model) return row.modelUnlisted ? undefined : row.model;
    if (!row.own || !lead.model) return undefined;
    const listed = (state.models[lead.id] ?? []).find((m) => m.id === lead.model || m.label === lead.model);
    return listed?.id;
  };

  /**
   * One helper lane of a round the person approved with Start helpers (src/jobs/helperRuns.ts is the only caller): its folder made by
   * the shell from a snapshot of the lead lane's folder as it is now (`laneHelperWorktree`, item 102f), then an ordinary lane on the
   * row's agent in that folder (`start`), started in its agent's Ask mode whatever mode the lead runs in (rule R3) with `first` (the
   * brief with its mark) as its first message, named with the card's title and marked `helperOf`. Made beside the person's drafts and
   * never opened in front of them, as a workflow's lane is. Its project is the lead's, the developer's folder, so Kit's dial reads its
   * asks at that project's level, as for any lane of it. `made` hears its id before its agent starts. `ok: false` says, in the
   * person's words, why its folder or its agent did not start.
   */
  const startHelperLane = async (p: StartHelper): Promise<{ ok: true; id: string } | { ok: false; why: string }> => {
    if (state.agents === null) await loadAgents();
    // a helper on an agent that cannot ask before a tool runs never starts, and no folder is made for it (item 139)
    if (!asksFirst(p.row.agent)) return { ok: false, why: tr("ss.noAskPath", { agent: agentLabel(p.row.agent, state.agents) }) };
    const lead = rec(p.lead);
    if (!lead?.lane?.worktree) return { ok: false, why: tr("helpers.run.why.noLead") };
    if (!host.laneHelperWorktree) return { ok: false, why: tr("helpers.run.why.noShell") };
    let made: LaneMade;
    try {
      made = await host.laneHelperWorktree(lead.lane.worktree, p.job);
    } catch (e) {
      return { ok: false, why: tr("helpers.run.why.folder", { why: errText(e) }) };
    }
    const lane = { name: made.branch, base: made.base, dir: made.dir, worktree: made.worktree };
    await requestLaneScripts(made.worktree, "setup");
    if (!rec(p.lead)) {
      // the lead was closed while the folder was made: nothing is in it yet, so it goes as a close takes it
      void letLaneGo(lane, lead.cwd);
      return { ok: false, why: tr("helpers.run.why.noLead") };
    }
    const agent = p.row.agent;
    const ask = ASK_MODE[agent];
    const model = helperModel(p.row, lead);
    const effort = p.row.effort && !p.row.effortUnlisted ? p.row.effort : p.row.own ? lead.effort : undefined;
    const id = `s${++seq}`;
    const r: SessionRec = {
      id,
      linkId: freshLinkId(),
      agent,
      cwd: lead.cwd,
      startedAt: Date.now(),
      status: "draft",
      view: "chat",
      title: p.row.title.replace(/\s+/g, " ").trim().slice(0, NAME_MAX),
      lane,
      helperOf: { lead: p.lead, job: p.job, round: p.round, index: p.index },
      // the agent's own Ask mode, named on its command line whatever mode the lead or the person last used (item 89, rule R3); an
      // agent with no modes here starts in the careful one the shell picks
      ...(ask && modesOf(agent).includes(ask) ? { mode: ask } : {}),
      // on the lead's own agent it runs as the lead's account, so it reads the same sign-in the lead does
      ...(agent === lead.agent && lead.account ? { account: lead.account } : {}),
      ...(model ? { modelWant: model } : {}),
      ...(effort ? { effort } : {}),
    };
    set({ list: [r, ...state.list] });
    p.made(id);
    // the chat says first where the helper lane works and what it is, so the brief below reads as what it was sent
    keys.set(id, `agent:${id}`);
    registerRoute(id);
    openChat(id);
    const title = pickTitle(lead, folderName(lead.cwd)).title;
    store().dispatch({ type: "system.note", bot: `agent:${id}`, text: tr("helpers.run.laneNote", { n: p.index + 1, lead: title, branch: made.branch, folder: made.dir }), now: Date.now() });
    // the brief is the lead's, wrapped as "not the person speaking" (helperBrief.ts): the prompt history never learns its row
    const started = await start(id, p.first, undefined, [], undefined, true).catch(() => false);
    const now = rec(id);
    if (!started || !now) return { ok: false, why: tr("helpers.run.why.notStarted") };
    // the shell refused to start its agent (one whose own settings would skip asks, items 101a and 101b): its row says why
    if (now.status === "failed") return { ok: false, why: now.error || tr("helpers.run.why.notStarted") };
    return { ok: true, id };
  };

  /** Only a chat lane with a known forkable conversation can offer a copy. */
  const canForkLane = (id: string): boolean => {
    const r = rec(id);
    return !!(host.laneForkWorktree && r && r.status !== "draft" && r.view !== "terminal" && r.lane?.worktree && !r.forkFrom && ["claude", "codex"].includes(r.agent) && r.agentSession?.trim());
  };

  /** Copy the current files and conversation into an independent lane. The original record is never patched. */
  const forkLane = async (source: string): Promise<string | null> => {
    if (!canForkLane(source)) return null;
    const old = rec(source)!;
    const prefix = old.lane!.name.slice(0, old.lane!.name.lastIndexOf("/") + 1);
    const title = pickTitle(old, folderName(old.cwd)).title;
    const sourceKey = keys.get(source);
    const history = structuredClone(sourceKey ? store().getState().chats[sourceKey]?.messages ?? [] : []);
    const made = await host.laneForkWorktree!(old.lane!.worktree!, laneBranchNames(title, 20, prefix));
    const id = `s${++seq}`;
    const r: SessionRec = {
      id, linkId: freshLinkId(), agent: old.agent, cwd: old.cwd, startedAt: Date.now(), status: "starting", view: "chat",
      title, account: old.account, mode: ASK_MODE[old.agent], forkFrom: old.agentSession,
      lane: { name: made.branch, base: made.base, dir: made.dir, worktree: made.worktree },
    };
    picked.set(id, { agent: true, cwd: true });
    set({ list: [r, ...state.list] });
    keys.set(id, `agent:${id}`);
    registerRoute(id);
    openChat(id, "", history);
    store().dispatch({ type: "system.note", bot: `agent:${id}`, text: tr("lane.fork.note", { branch: made.branch, folder: made.dir }), now: Date.now() });
    store().actions.openSession(id);
    // The project's setup commands (item 145) are asked for every new lane before its agent starts, and a copy is a new lane: its
    // folder is a snapshot, so nothing git ignores (installed packages, built files) came along. Not now, a failed command or
    // closing the lane (`withdrawLaneSetup`) still lets the copy start, or not, as for any other lane.
    await requestLaneScripts(made.worktree, "setup");
    // Start the ordinary chat path with its copy request, without calling start/send or copying the old box.
    await ready();
    if (rec(id)) await startAgentChat(id);
    return id;
  };

  // ---- Continue with (item 97) ----------------------------------------------------------------------------------------

  /** Whether session `id`'s turn runs (an ask of it waits inside its turn). */
  const working = (sid: string) => {
    const k = keys.get(sid);
    return !!k && !!store().getState().chats[k]?.turn;
  };
  /** The chat linked to `id` by Continue with that works in its lane or folder now: `id` waits for it (continueWith.ts). */
  const waitsFor = (id: string): SessionRec | null => {
    const r = rec(id);
    return r ? busyMate(state.list, r, working) : null;
  };

  /** A continued chat's model, picked in Continue with: set once its agent runs, before its first message goes. */
  const setWanted = async (id: string) => {
    const want = rec(id)?.modelWant;
    if (!want) return;
    patchRec(id, { modelWant: undefined });
    if (procs.get(id)?.kind !== "agent") return;
    try {
      await input(id, { kind: "model", model: want });
    } catch (e) {
      note(id, errText(e));
    }
  };

  /**
   * Continue chat `id` with another agent or model: a NEW chat in the same folder and, for a lane, the same lane, linked from
   * `id` both ways, with `id`'s context above its box as one chip (`context`, built by the caller with no model), unsent. It is
   * opened; nothing starts until the person sends. `id` is left as it is. Null when `id` is not a started chat.
   */
  const continueWith = (id: string, pick: ContinuePick, context?: { title: string; text: string; ref: string; scope: Scope }): string | null => {
    const old = rec(id);
    if (!old || old.status === "draft" || !keys.get(id)) return null;
    // the menu offers only agents that ask before they act; pi and OmO are refused here too, whoever asks (items 139 and 170)
    if (!asksFirst(pick.agent)) return null;
    const linkId = old.linkId ?? freshLinkId();
    if (!old.linkId) patchRec(id, { linkId });
    const r = continuedDraft({ ...old, linkId }, pick, { id: `s${++seq}`, linkId: freshLinkId(), now: Date.now() });
    picked.set(r.id, { agent: true, cwd: true });
    set({ list: [r, ...state.list] });
    patchRec(id, { continuedIn: r.linkId });
    // a chat, whatever way the agent was last opened, as Chat with Kit opens one
    setOpen(r.id, "chat");
    if (context) carry(`agent:${r.id}`, { kind: "thread", id: `x${r.id}`, ref: context.ref, title: context.title, text: context.text, scope: context.scope });
    store().actions.openSession(r.id);
    return r.id;
  };

  /** Stop chat `id`'s agent, only while it is idle (no turn runs): the person said so after Continue with. Its chat stays and can be
   *  opened; Restart starts it again. False when it works or is not running. */
  const stopIdle = async (id: string): Promise<boolean> => {
    const r = rec(id);
    if (!r || r.status !== "running" || working(id)) return false;
    await stopChat(id);
    patchRec(id, { status: "exited", exitCode: null });
    return true;
  };

  /** New session here: a draft with session `id`'s agent and folder (an open draft takes them instead). */
  const draftHere = (id: string): string | null => {
    const r = rec(id);
    if (!r) return null;
    // an agent manut no longer offers, or one it starts nowhere (pi and OmO, item 170): a New session on the usual agent, in
    // the same folder
    if (isGone(r.agent) || !asksFirst(r.agent)) {
      const d = draft();
      if (r.cwd) setDraft(d, { cwd: r.cwd });
      return d;
    }
    const d = draft(r.agent);
    if (r.cwd) setDraft(d, { agent: r.agent, cwd: r.cwd });
    return d;
  };

  /**
   * TERMINALS +: start `agent` (or the Shell, `SHELL`) in a terminal in `cwd` (none: the last folder used, else home)
   * at once, and open it. Never a chat: an agent that usually opens as manut's chat is opened as its own terminal.
   * A Shell runs `shell` (an id from the shell's list; none: Settings › Terminal › Default shell, else the login shell).
   * `as`: the account the terminal runs as, instead of the one picked for new sessions (Settings › Accounts opened pi's
   * terminal this way, items 101d to 170). pi and OmO get no terminal at all (item 170): null, and nothing is made.
   */
  const startTerminal = (agent: AgentId, cwd?: string, shell?: string, as?: string): string | null => {
    if (machineUpdateHeld()) return null;
    // pi and OmO cannot ask before a tool runs, so no terminal of theirs is made or started, whoever asked (item 170)
    if (!asksFirst(agent)) return null;
    const at = cwd || draftFolder(state.recent, state.scratch);
    if (!at) return null;
    const id = `s${++seq}`;
    const startedAt = Date.now();
    const asTerminal = !isShell(agent) && sessionMode(state.agents, { agent }) !== "terminal";
    const account = isShell(agent) ? undefined : as ?? accountFor(accounts(), agent);
    const shellId = isShell(agent) ? shell || readTermSettings().defaultShell || undefined : undefined;
    const r: SessionRec = {
      id,
      linkId: freshLinkId(),
      agent,
      cwd: at,
      startedAt,
      status: "starting",
      view: "terminal",
      ...(asTerminal ? { open: "terminal" as const } : {}),
      ...(account ? { account } : {}),
      ...(shellId ? { shell: shellId } : {}),
      fgAgent: null,
    };
    const recent = pushRecent(state.recent, { agent, cwd: at, at: startedAt });
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      /* no storage */
    }
    set({ list: [r, ...state.list], recent });
    store().actions.openSession(id);
    return id;
  };

  // ---- kept terminals the page does not have a row for (item 153f) --------------------------------------------------------

  /** Kept programs a press of Stop has ended, by the helper's name, and when: one may still be in its hang-up, when the helper refuses to
   *  attach it and a refusal it cannot attribute ends the shell's connection to it, so it is neither offered nor opened again for a while. */
  const closingKept = new Map<string, number>();
  const CLOSING_MS = 30_000;
  /** The helper's names of the programs this page has a row for (taken up or about to be), and of those it is stopping, so what else it
   *  keeps can be offered. */
  const keptIds = (): Set<string> => {
    const now = Date.now();
    for (const [id, at] of closingKept) if (now - at > CLOSING_MS) closingKept.delete(id);
    return new Set([...state.list.flatMap((r) => (r.daemon ? [r.daemon] : [])), ...[...adopts.values()].map((a) => a.daemon), ...closingKept.keys()]);
  };

  /** Open a kept program the page has no row for (its record was cleared) as a TERMINALS row: the row's terminal takes the
   *  program up, with its screen as it stands. Null when the program is not one the page can show (an agent it does not know). */
  const openKept = (held: DaemonHeld): string | null => {
    // never a program some app holds now (a row's terminal, the bottom panel's shell): taking it would leave that terminal with nothing
    if (!held.running || held.attached || held.local !== null || !isDaemonId(held.id) || keptIds().has(held.id)) return null;
    // only the person's shell or an agent the page offers: a name it does not know is left to the list's Stop
    const agent: AgentId | null = held.label === "shell" ? SHELL : isAgentId(held.label) && (isBuiltin(held.label) || !!acpRow(held.label)) && asksFirst(held.label) ? held.label : null;
    if (!agent || !host.daemonAdopt) return null;
    const id = `s${++seq}`;
    const asTerminal = !isShell(agent) && sessionMode(state.agents, { agent }) !== "terminal";
    const r: SessionRec = { id, linkId: freshLinkId(), agent, cwd: held.folder, startedAt: held.startedAtMs, status: "starting", view: "terminal", ...(asTerminal ? { open: "terminal" as const } : {}), fgAgent: null };
    adopts.set(id, { daemon: held.id, auto: false });
    set({ list: [r, ...state.list] });
    store().actions.openSession(id);
    return id;
  };

  /** Stop a kept terminal whose row or panel tab was closed before this page adopted it (item 214b). Waiting for `ready()`
   *  first ensures `session_close_all` has detached the terminal before we adopt and close it, avoiding a race with reload. */
  const stopPendingKept = (daemonId: string): void => {
    if (!host.daemonAdopt) return;
    const isLocal = daemonId.startsWith("local-");
    if (!resetDone && isLocal) {
      adoptTerms = adoptTerms.filter((name) => name !== daemonId);
      return;
    }
    if (!isLocal) closingKept.set(daemonId, Date.now());
    void ready().then(async () => {
      let adopted = false;
      try {
        const a = await host.daemonAdopt!(daemonId, () => undefined, () => undefined);
        adopted = true;
        await host.close(a.id);
      } catch {
        // If adopting a helper-kept terminal failed before `close` ran, clear `closingKept` so it stays visible for recovery.
        if (!isLocal && !adopted) closingKept.delete(daemonId);
      }
    });
  };

  /** Stop a kept program the page has no row for: only ever a press. It is taken up for a moment and then closed, as any
   *  terminal is, so the helper hangs it up and then kills it after a grace period. False when the helper no longer has it. */
  const stopKept = async (held: DaemonHeld): Promise<boolean> => {
    // never a program some app holds now: Stop must not end a shell someone is typing in
    if (!host.daemonAdopt || held.attached || held.local !== null || keptIds().has(held.id)) return false;
    closingKept.set(held.id, Date.now());
    try {
      const a = await host.daemonAdopt(held.id, () => undefined, () => undefined);
      await host.close(a.id);
      return true;
    } catch {
      return false;
    }
  };

  /** The CLI running in the foreground of session `id`'s terminal (the shell's foreground-process event), or null. */
  const setSessionFg = (id: string, agent: string | null) => {
    const r = rec(id);
    if (!r || (r.fgAgent ?? null) === agent) return;
    patchRec(id, { fgAgent: agent });
  };

  /**
   * Continue a conversation Claude Code or Codex keeps for a folder (made in its CLI, or anywhere else): a session in
   * that folder whose chat shows the conversation's last messages, and whose agent continues it (Claude Code
   * `--resume`, Codex `thread/resume`). A session that already runs that conversation is opened instead.
   */
  const continuePast = async (chat: PastChat): Promise<string> => {
    const there = state.list.find((r) => r.agent === chat.agent && r.agentSession === chat.id && r.status !== "draft");
    if (there) {
      store().actions.openSession(there.id);
      if (there.status === "exited" || there.status === "failed") void restart(there.id);
      return there.id;
    }
    const id = `s${++seq}`;
    const startedAt = Date.now();
    const r: SessionRec = {
      id,
      linkId: freshLinkId(),
      agent: chat.agent,
      cwd: chat.cwd,
      startedAt,
      status: "starting",
      view: "chat",
      agentSession: chat.id,
      ...(chat.named ? { agentTitle: chat.title } : { promptTitle: chat.title }),
    };
    const recent = pushRecent(state.recent, { agent: chat.agent, cwd: chat.cwd, at: startedAt });
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      /* no storage */
    }
    set({ list: [r, ...state.list], recent });
    keys.set(id, `agent:${id}`);
    registerRoute(id);
    store().actions.openSession(id);
    await ready();
    let msgs: Msg[] = [];
    try {
      msgs = (await host.pastMessages(chat.agent, chat.id, chat.cwd)).map((m, i) => ({ id: `p-${i}`, role: m.role, text: m.text, ts: m.ts }));
    } catch {
      /* the conversation continues all the same; only its earlier messages are not shown */
    }
    if (!rec(id)) return id; // closed meanwhile
    openChat(id, "", msgs);
    onAgentSession(id);
    await startAgentChat(id, chat.id);
    return id;
  };

  /** Show session `id`'s folder in the file manager; a failure is said under its chat. */
  const revealFolder = async (id: string) => {
    const r = rec(id);
    if (!r?.cwd) return;
    try {
      await host.reveal(workDir(r));
    } catch (e) {
      note(id, errText(e));
    }
  };

  /** Open the person's own system terminal in session `id`'s folder; a failure is said under its chat. */
  const openTerminal = async (id: string) => {
    const r = rec(id);
    if (!r?.cwd) return;
    try {
      await host.openTerminal(workDir(r));
    } catch (e) {
      note(id, errText(e));
    }
  };

  /** Open session `id`'s folder in the person's editor, through the host this store was built with. A lane's own folder when it has
   *  one (`workDir`), else the session's; a failure is said under its chat in the app's own words (code/editor.ts) and
   *  returned, for a row that has no chat to say it under. */
  const openInEditor = async (id: string): Promise<string | null> => {
    const r = rec(id);
    if (!r?.cwd) return null;
    try {
      await openFolderInEditor(host, workDir(r));
      return null;
    } catch (e) {
      const why = errText(e);
      note(id, why);
      return why;
    }
  };

  /** Change a draft's agent or folder (refused once it has started). pi and OmO are never a draft's agent (item 170). */
  const setDraft = (id: string, p: { agent?: AgentId; cwd?: string }) => {
    const r = rec(id);
    if (!r || r.status !== "draft" || runs.taskQueued(id)) return;
    if (p.agent && !asksFirst(p.agent)) p = { cwd: p.cwd };
    const patch: Partial<SessionRec> = {};
    if (p.agent) patch.agent = p.agent;
    if (p.cwd) { patch.cwd = p.cwd; if (p.cwd !== r.cwd) patch.laneSource = undefined; }
    picked.set(id, { ...picked.get(id), ...(p.agent ? { agent: true } : {}), ...(p.cwd ? { cwd: true } : {}) });
    patchRec(id, patch);
  };

  /** The native folder dialog for a draft, opening at its folder; cancelling it changes nothing. */
  const chooseFolder = async (id: string): Promise<string | null> => {
    const r = rec(id);
    if (!r || r.status !== "draft") return null;
    const folder = await host.pickFolder(r.cwd || state.home || "");
    if (folder) setDraft(id, { cwd: folder });
    return folder;
  };

  /** Pick how a draft opens, Chat or Terminal (one the agent has; remembered for the agent on this computer). */
  const setOpen = (id: string, way: OpenAs) => {
    const r = rec(id);
    if (!r || r.status !== "draft" || !opensAs(r.agent, state.agents)[way]) return;
    const opens = { ...state.opens, [r.agent]: way };
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(opens));
    } catch {
      /* no storage */
    }
    set({ opens });
  };

  /**
   * Start a draft: its agent in its folder, `first` as the agent's first prompt (a chat agent; the bubble shows at
   * once). A draft opened as a terminal (the agent's own, or the person's pick) starts the program in the folder and
   * is sent nothing. From here the agent, folder and way of opening are fixed.
   */
  /** Workflow lanes `start` closed before their agent started, because no lane of their own could be made (item 91). */
  const laneless = new Set<string>();
  /** Workflow lanes being made with nobody there (item 114), and, for those the shell refused, the setting it named. */
  const unattended = new Set<string>();
  const laneConfig = new Map<string, string>();
  /** Item 235: workflow lanes the shell refused because their project's folder was not the one their run checked. */
  const laneSwapped = new Set<string>();
  /** Item 109: workflow lanes whose run is asked at each wait of its start whether it is still wanted (a webhook's delivery whose
   *  address the person may stop meanwhile), and those it no longer was: they made no lane folder, or started no agent in the one
   *  made, and are gone. A lane with no such question starts as it always did. */
  const workflowStill = new Map<string, () => boolean>();
  const withdrawn = new Set<string>();
  const stillWanted = (id: string): boolean => workflowStill.get(id)?.() !== false;
  /** A workflow's lane no longer wanted before its agent started: it goes (`close` lets a lane folder with nothing in it go). */
  const withdraw = (id: string): false => {
    withdrawn.add(id);
    close(id);
    return false;
  };
  /** Only the scheduler's invocation may start a queued draft. The permit is checked before start first awaits. */
  const taskStart = Symbol("taskStart");
  /** A workflow's lane with no branch and folder of its own: it never starts its agent, and goes (`close`, nothing is in it). */
  const refuseLaneless = (id: string): false => {
    if (rec(id)?.laneSource) {
      patchRec(id, { status: "failed", error: rec(id)?.error ?? tr("lane.from.failed", { error: "no_folder" }) });
      return false;
    }
    laneless.add(id);
    close(id);
    return false;
  };

  /** Starts session `id`'s agent, with `first` as its first message. `posted`: a card or another computer wrote that message, not the
   *  person at this box, so the prompt history never learns its row (`local.user`'s `posted`). */
  const start = async (id: string, first?: string, startedAs?: string, files: OutFile[] = [], admission?: symbol, posted?: boolean): Promise<boolean> => {
    if (machineUpdateHeld()) return false;
    if (runs.taskQueued(id) && admission !== taskStart) return false;
    const r0 = rec(id);
    if (!r0 || r0.status !== "draft" || !r0.cwd) return false;
    // a continued chat starts its agent in the shared lane only while the other chat there does not work (item 97)
    if (waitsFor(id)) return false;
    await ready();
    const r = rec(id);
    if (!r || r.status !== "draft") return false; // closed or started meanwhile
    // a workflow's lane and a job's lane (Ask several, item 102a) are chats whatever way the person last opened the agent, and run
    // only in a lane of their own: a folder that is not a repository gets no agent (rule R1 of docs/several-agents.md)
    const own = !!(r.workflow || r.job || r.openedBy || r.helperOf || runs.taskQueued(id));
    const open = own || r.laneSource ? "chat" : draftOpen(r.agent, state.agents, state.opens);
    const mode = sessionMode(state.agents, { agent: r.agent, open });
    // such a lane runs only in a lane of its own, which only a chat has
    if (own && mode !== "chat") return refuseLaneless(id);
    const text = first?.trim() ?? "";
    // the first message's files are saved before anything starts: one that cannot be leaves the draft as it was
    // (its chips stay)
    let withFiles: Prepared | null = null;
    if (files.length && mode === "chat") {
      try {
        withFiles = await prepare(id, text, files);
      } catch (e) {
        void host.removeFiles(id).catch(() => undefined);
        throw e;
      }
      if (rec(id)?.status !== "draft") return false; // closed meanwhile
    }
    picked.delete(id);
    const app = store().getState();
    const startedAt = Date.now();
    // the account it runs as is the one picked for new sessions now (recorded so a restart continues as it)
    // a chat continued on the same agent keeps the account it ran as (item 97)
    const account = r.account ?? accountFor(accounts(), r.agent);
    // a workflow's folder is not the person's last one: their next New session opens where they last worked, and a job's
    // lanes leave the last agent used as it was
    if (!own) {
      const recent = pushRecent(state.recent, { agent: r.agent, cwd: r.cwd, at: startedAt });
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
      } catch {
        /* no storage */
      }
      set({ recent });
    }
    patchRec(id, {
      startedAt,
      status: "starting",
      view: mode === "terminal" ? "terminal" : "chat",
      // only a way the agent does not open by itself is kept on the session
      ...(open === "terminal" && sessionMode(state.agents, { agent: r.agent }) !== "terminal" ? { open } : {}),
      ...(account ? { account } : {}),
      ...(r.startedAs || startedAs ? { startedAs: r.startedAs ?? startedAs } : {}),
      // oh-my-hermes runs on the bot you were looking at (else the first bot)
      // a folder chat runs on this computer: a bot on another one (`<peer>:<name>`) is never its engine
      ...(mode === "hermes" ? { bot: localBot(app.selectedBot, app.bots) } : {}),
    });
    // the message is sent: the draft view goes before its composer clears its own unsent text, so clear it here
    // (a terminal starts without the text and files the draft held)
    if (text || files.length || mode === "terminal") setUnsent(`agent:${id}`, "");
    // the first message names the session (as a later one would in send) until the agent or the person does
    const pt = text ? promptTitle(bareText(text)) : "";
    if (pt) patchRec(id, { promptTitle: pt });
    if (mode === "chat") {
      keys.set(id, `agent:${id}`);
      registerRoute(id);
      openChat(id);
      if (!text && !withFiles) {
        if (!r.lane && !(await startLane(id)) && (own || r.laneSource)) return refuseLaneless(id);
        if (!stillWanted(id)) return withdraw(id);
        await startAgentChat(id);
        await setWanted(id);
        return true;
      }
      // the first prompt shows at once (with its files) and goes to the agent as soon as it runs
      const st = store();
      const key = keys.get(id)!;
      const lid = withFiles ? showWithFiles(id, key, text, withFiles) : `local-s${++localSeq}`;
      if (!withFiles) st.dispatch({ type: "local.user", bot: key, id: lid, text, now: Date.now(), ...(posted ? { posted } : {}) });
      // the lane's own branch is there before the agent has a chance to change a file; a workflow's agent starts only in one. A
      // chat made by Continue with already has the lane it shares (item 97): no second folder or branch is made
      if (!r.lane && !(await startLane(id)) && (own || r.laneSource)) return refuseLaneless(id);
      // the lane's folder took a while to make: a workflow's run no longer wanted meanwhile starts no agent (item 109)
      if (!stillWanted(id)) return withdraw(id);
      await startAgentChat(id);
      await setWanted(id);
      try {
        await input(id, withFiles ? { ...withFiles.input, id: lid } : { kind: "send", text, id: lid });
      } catch (e) {
        st.dispatch({ type: "send.failed", bot: key, id: lid, error: errText(e) });
      }
    } else if (mode === "hermes") {
      await startFolderChat(id);
      if (text && rec(id)?.status === "running") await send(id, text);
    }
    return true;
  };

  /** The message and the name of each issue lane waiting for its place, kept beside the queue's own entry (which holds only how to start
   *  it) so the snapshot can save them and a restart can queue the lane again (item 259). An entry goes once the lane starts, is
   *  refused or is closed. */
  const queuedTasks = new Map<string, { first: string; title: string }>();

  /** The issue lanes still holding the place they held before the restart, while the terminal helper keeps their agent (item 259). A
   *  place goes back only on proof that the agent is not working: its turn ends (which the queue sees by itself), or the helper says the
   *  lane is idle, has replayed a finished turn or no longer has it, or the person stops the lane (here) or closes it (the queue's own
   *  rule). A helper that is off or cannot be reached, or an attach that failed partway, proves nothing, so the place stays held. */
  const holding = new Set<string>();
  const giveBack = (id: string) => {
    if (holding.delete(id)) runs.placeReturned(id);
  };

  /** Put issue lane `id`, a draft the Tasks page made, in 102h's queue: when this Mac has a place it starts in its agent's Ask mode with
   *  `first` as its first message and takes `title` as its name. The Tasks actions and a restart both queue through here, so a lane that
   *  waited before the app closed starts exactly as one just made does. `first` was masked before it got here. */
  const queueTask = (id: string, first: string, title: string) => {
    queuedTasks.set(id, { first, title });
    runs.enqueueTask(id, async () => {
      // its turn has come: the snapshot stops calling it waiting, and is written before its agent exists, so a crash in the short delay
      // before the next write cannot bring it back to be started a second time (item 259)
      queuedTasks.delete(id);
      flushResume();
      try {
        // a restart queues the lane again at boot, which can be before the agents are listed
        if (state.agents === null) await loadAgents();
        // an issue's message holds its writer's words, which the prompt history must not carry into another chat's box
        const ok = await start(id, first, undefined, [], taskStart, true);
        rename(id, title);
        return ok && rec(id)?.status === "running";
      } catch (e) {
        patchRec(id, { status: "failed", error: errText(e) });
        note(id, errText(e));
        return false;
      }
    });
  };

  /** What a restart needs to put issue lane `id`'s wait back (item 259), or null when it is not waiting for a place: its message, its name
   *  and its place among the issue lanes still to start (0 starts first). A lane that has started, was refused or is closed is not
   *  waiting. One whose message is more than the snapshot keeps is not saved as waiting, rather than cut: its agent would be sent less
   *  than the template said. */
  const savedTaskLane = (id: string): SavedQueued | null => {
    const q = queuedTasks.get(id);
    if (!q || rec(id)?.status !== "draft" || q.first.length > MAX_QUEUED_FIRST) return null;
    const order = runs.taskOrder().filter((x) => queuedTasks.has(x) && rec(x)?.status === "draft");
    const place = order.indexOf(id);
    if (place < 0) return null;
    // the snapshot is one write shared with every session: the messages and names of the waits ahead of this one and of its own may come
    // to only so much, and the lanes past that come back as plain drafts (a prefix of the queue is kept, so what is kept stays in order)
    const upTo = order.slice(0, place + 1).reduce((n, x) => {
      const w = queuedTasks.get(x);
      return n + (w ? w.first.length + Math.min(w.title.length, NAME_MAX) : 0);
    }, 0);
    return upTo > MAX_QUEUED_TOTAL ? null : { first: q.first, title: q.title.slice(0, NAME_MAX), place };
  };

  /** Whether issue lane `id` is in its first turn, holding a place of 102h's queue, and the terminal helper keeps its agent (item 259):
   *  the snapshot says so, so a restart that takes the lane up again holds the place and the waiting issues do not start over the cap. */
  const savedPlaceHeld = (id: string): boolean => {
    const r = rec(id);
    // a chat the app's own process keeps for a reload (item 213) is held too: nothing else counts it until its adoption replays its turn
    return !!r && r.status !== "draft" && (r.daemonKept === true || procs.get(id)?.local === true) && runs.holdsPlace(id);
  };

  // ---- terminals (terminals.ts) ------------------------------------------------------------------------------------------
  const terminals = createTerminals({
    host,
    rec,
    patchRec,
    agents: () => state.agents,
    accountOf,
    nameOf,
    flag,
    seen,
    notifyState: () => notifyState,
    tellEnd: (id, kind, detail) => tellEnd(id, kind, detail),
    setSessionFg: (id, agent) => setSessionFg(id, agent),
    ready,
    close: (id) => close(id),
    graceFinish: (id) => grace.finish(id),
    terms,
    histOf,
    termAgain,
    histBack,
    adopts,
    onPtyChange: () => {
      for (const l of [...listeners]) l();
    },
  });
  const { termRuns, disposeTerm, closeTermChecked, attach, mount, previewHistory, typeAllowed, dropOnTerminal, setLook } = terminals;

  /** The close of each chat's process that is pending (`closeChatChecked`), so closing the row meanwhile waits for it. */
  const closingChat = new Map<string, Promise<boolean>>();

  const stopChat = async (id: string) => {
    const p = procs.get(id);
    if (!p) {
      // A process that is out of `procs` because its close is pending is still running until that settles: the row's closing waits for it
      // and the close ends it, or ends it again if it was refused (CodeRabbit on #526).
      await closingChat.get(id);
      return;
    }
    p.stopping = true;
    procs.delete(id);
    endLiveTurn(id, "interrupted");
    if (p.kind === "agent" && p.hostId !== undefined) await host.chatClose(p.hostId).catch(() => undefined);
    if (p.kind === "folder" && p.bot && p.fid) await store().actions.folderClose(p.bot, p.fid).catch(() => undefined);
  };

  /** Close chat `id`'s process and say whether it is closed. A refused close (macOS refuses one it cannot confirm) puts the process back
   *  and returns false: that chat still records, so a second process must not be started on its conversation. */
  const closeChatChecked = (id: string): Promise<boolean> => {
    const pending = closeChatNow(id);
    closingChat.set(id, pending);
    void pending.finally(() => { if (closingChat.get(id) === pending) closingChat.delete(id); });
    return pending;
  };
  const closeChatNow = async (id: string): Promise<boolean> => {
    const p = procs.get(id);
    if (!p || p.kind !== "agent" || p.hostId === undefined) {
      await stopChat(id);
      return true;
    }
    // The shell ends a mid-turn program's turn as "ended" before its exit, and that would reach the chat ahead of our own
    // "interrupted": the person switched views, nothing failed. So the process is out of `procs` while it closes (the page hears
    // nothing from an old process, as after Stop), and a refused close puts it back.
    p.stopping = true;
    p.closeBuffer = [];
    procs.delete(id);
    try {
      await host.chatClose(p.hostId);
    } catch (error) {
      if (!rec(id)) {
        // the row was closed while this waited: nothing is left to own the process, so it is closed again instead of put back, and a
        // second refusal leaves nothing the page could stop (CodeRabbit on #526)
        p.closeBuffer = undefined;
        await host.chatClose(p.hostId).catch(() => undefined);
        return false;
      }
      p.stopping = false;
      const held = p.closeBuffer ?? [];
      p.closeBuffer = undefined;
      procs.set(id, p);
      note(id, errText(error));
      // what the process said while the close waited reaches the page now: a `session.kept` that says its history is missing is what
      // shows Stop and Resume, and the close that was refused leaves the process running to need them
      const handle = handleAgentEvent(id, p, new Map());
      // Every event this drain delivers is history from before anything a watcher sends while it runs, so each carries one drain number:
      // a workflow takes only the first turn end of a drain as its step's, as after a reconnect (CodeRabbit on #726).
      const drain = ++drainSeq;
      for (const ev of held) {
        // A watcher that closes the session on the first event leaves the rest with no process to hear them (CodeRabbit on #726).
        if (procs.get(id) !== p) break;
        // The same ordinal rule as `onAgentEvent`: a reconnect's replay can hand back events the page has just applied from this list, and
        // an event at or below the process's high-water mark is one it has seen (CodeRabbit on #615).
        const admitted = admitDaemonEvent(id, ev);
        if (admitted === "seen") continue;
        const ordinal = admitted === "unseen";
        trackReconnect(p, ev);
        handle(ev);
        // Recording the ordinal makes a later replay of this event skip as seen, so this drain is the only chance the consumers (a
        // helper run, a workflow step) have of it: a turn end that came during the refused close must still end the step. A replayed
        // event waits for `session.live` like `onAgentEvent`'s, and one of an old history is not delivered (CodeRabbit on #726).
        if (ev.event === "session.live") {
          // The reconnect went live while the close waited (`handle` cleared `replaying`), so what it held may act now, as `onAgentEvent` does.
          const waiting = p.gapHeld ?? [];
          p.gapHeld = undefined;
          for (const one of waiting) {
            if (procs.get(id) !== p) break;
            deliverToConsumers(id, { ...one, held_drain: drain });
          }
        } else if (ev.replay === true) {
          // The answer is the one this end completed with, as `onAgentEvent` holds it: a later turn in the same replay must not be read.
          if (p.reconnectReplay === true && p.replaying && ordinal) (p.gapHeld ??= []).push(withHeldAnswer(id, ev));
        } else if (ev.event !== "session.kept") deliverToConsumers(id, { ...withHeldAnswer(id, ev), held_drain: drain });
      }
      return false;
    }
    // closed: it was forgotten as stopChat does, without a second close
    p.closeBuffer = undefined;
    endLiveTurn(id, "interrupted");
    return true;
  };

  /**
   * Switch a chat session between its chat and its agent's terminal. Claude Code, Codex, OpenCode, Grok and Gemini CLI
   * continue the same conversation in terminal view (`--resume`, `codex resume`, `--session`), and coming back continues
   * it in the chat; every other agent's terminal starts its TUI fresh while its chat stays as it was (items 258, 258d).
   */
  const switching = new Set<string>();
  const setView = async (id: string, view: "chat" | "terminal") => {
    // One switch per session at a time: a second click while the first still awaits the chat's close would otherwise finish after a
    // replacement chat was started and delete it, then switch the view back (CodeRabbit on #526).
    if (switching.has(id)) return;
    switching.add(id);
    try {
      await switchView(id, view);
    } finally {
      switching.delete(id);
    }
  };
  const switchView = async (id: string, view: "chat" | "terminal") => {
    if (rec(id)?.forkFrom) return;
    const r = rec(id);
    if (!r || r.view === view || sessionMode(state.agents, r) === "terminal") return;
    // a Hermes chat without oh-my-hermes has no terminal view: that view would start `omh`
    if (view === "terminal" && r.agent === "omh" && hermesOnly(state.agents)) return;
    if (SWITCH_KEEPS.includes(r.agent) && r.agentSession) {
      if (view === "terminal") {
        // a refused close leaves the chat running, so the view stays on the chat: two writers must never share one conversation
        if (!(await closeChatChecked(id))) return;
        if (!rec(id)) return; // the row was closed while the close waited
        // the chat's process is closed, so the place an issue lane held for its first turn is free: its exit never reaches the queue
        giveBack(id);
        disposeTerm(id); // a fresh terminal each time, resuming the conversation as it is now
        // a refusal from an earlier try is not about this terminal (CodeRabbit on #726)
        note(id, null);
        patchRec(id, { view });
      } else {
        // If the chat never stopped (the switch to Terminal happened before the conversation id arrived, so the terminal
        // started fresh), return to the already-running chat instead of spawning a duplicate writer on the same id.
        if (procs.has(id)) {
          patchRec(id, { view });
          return;
        }
        // The terminal's program must be closed before the chat resumes its conversation, or both write to it. A refused close keeps
        // the view on the terminal, as the chat's refused close keeps it on the chat (CodeRabbit on #526).
        if (!(await closeTermChecked(id))) {
          note(id, tr("ss.termCloseRefused"));
          return;
        }
        if (!rec(id)) return;
        disposeTerm(id);
        note(id, null);
        patchRec(id, { view, status: "starting" });
        await startAgentChat(id, r.agentSession);
        // Claude Code's own terminal titles the conversation; the chat continues it under that title
        if (r.agent === "claude") void readAgentTitle(id);
      }
      return;
    }
    patchRec(id, { view });
  };

  /** A session opened as a terminal whose agent has no terminal on this computer any more (oh-my-hermes was removed
   *  and only Hermes is left) goes on as its agent opens by itself, instead of starting a program that is not there. */
  const lostTerminal = (id: string) => {
    const r = rec(id);
    if (!r || r.open !== "terminal" || state.agents === null || opensAs(r.agent, state.agents).terminal) return;
    const t = terms.get(id);
    if (t && !t.closed) return; // its program still runs: leave it be
    disposeTerm(id);
    // a Hermes chat runs on a bot: the one in view (else the first), as a New session picks it
    const app = store().getState();
    const bot = agentDef(r.agent).mode === "hermes" && !r.bot ? localBot(app.selectedBot, app.bots) : undefined;
    patchRec(id, { open: undefined, view: "chat", ...(bot ? { bot } : {}) });
  };

  /**
   * Start an ended session's agent again: a chat agent in the same chat, a terminal agent in a fresh terminal, in
   * the same folder and account. Agents in `CONTINUES` continue their conversation (Claude Code `--resume`, Codex
   * `thread/resume`, DSH `--session-id`); the others (oh-my-pi, Grok's terminal) start a new one. pi and OmO never start
   * again (item 170).
   */
  const restart = async (id: string) => {
    // a chat whose journal is still being put back takes no new message first, or the recovered exchange would land under it
    const recovering = journalTail.get(id);
    if (recovering) await recovering;
    // pi and OmO never start again (item 170): their row says why and offers no Restart
    const was = rec(id);
    if (was && !asksFirst(was.agent)) return;
    lostTerminal(id);
    const r = rec(id);
    if (!r || (r.status !== "exited" && r.status !== "failed") || isGone(r.agent)) return;
    if (sessionMode(state.agents, r) === "terminal") {
      // a fresh terminal: the view mounts it and starts the program (continuing the conversation, as startTerm says)
      const t = terms.get(id);
      if (t && !t.closed) return;
      disposeTerm(id);
      termRuns.set(id, (termRuns.get(id) ?? 0) + 1);
      patchRec(id, { status: "starting", error: undefined, exitCode: null, view: "terminal", paused: undefined, resumeFailed: undefined });
      return;
    }
    if (procs.has(id) || sessionMode(state.agents, r) !== "chat") return;
    const resume = continues(r.agent) && r.agentSession ? r.agentSession : undefined;
    patchRec(id, { status: "starting", error: undefined, exitCode: null, view: "chat", paused: undefined });
    patchLive(id, { signin: undefined });
    note(id, null);
    await startAgentChat(id, resume);
  };

  /** Start an ended TERMINALS session whose CLI could not continue its conversation (the conversation or its account
   *  folder is gone) as a new conversation, in the same folder and account: the old id and the agent's title for it
   *  go first. */
  const startFresh = async (id: string) => {
    if (!rec(id)?.resumeFailed) return;
    patchRec(id, { agentSession: undefined, agentTitle: undefined, resumeFailed: undefined, used: undefined });
    await restart(id);
  };

  /** Missing history never justifies ending a running turn. These calls belong only to its explicit buttons, or
   * to an adopted adapter that proved it was idle with no pending request. A refused close starts no replacement. */
  const stopHistory = async (id: string): Promise<boolean> => {
    const proc = procs.get(id);
    if (!rec(id)?.historyMissing || !proc || proc.stopping || proc.hostId === undefined) return false;
    proc.stopping = true;
    try { await host.chatClose(proc.hostId); }
    catch (error) { proc.stopping = false; note(id, errText(error)); return false; }
    if (procs.get(id) === proc) procs.delete(id);
    endLiveTurn(id, "interrupted");
    patchRec(id, { status: "exited", historyMissing: undefined, reconnecting: undefined, daemonKept: undefined, exitCode: null });
    // the process is closed, so the place an issue lane held for its first turn is free: the exit that would have returned it arrives
    // after the lane has stopped being current, and the queue is told of no exit that is not current (item 259)
    giveBack(id);
    return true;
  };

  const resumeHistory = async (id: string) => {
    if (await stopHistory(id)) await restart(id);
  };

  /**
   * Start a session that was running when manut closed and did not continue by itself (oh-my-pi, Grok, oh-my-hermes, a
   * chat whose conversation id was never reported), in the same folder and account. Once only. Never pi or OmO (item 170).
   */
  const resume = async (id: string) => {
    const recovering = journalTail.get(id);
    if (recovering) await recovering;
    // pi and OmO never come back paused (item 170), and are never started here either
    const was = rec(id);
    if (was && !asksFirst(was.agent)) return;
    lostTerminal(id);
    const r = rec(id);
    if (!r?.paused || procs.has(id) || terms.has(id)) return;
    const mode = sessionMode(state.agents, r);
    if (mode === "chat") return restart(id);
    if (mode === "terminal") {
      // the terminal view starts the program when it mounts
      patchRec(id, { paused: undefined, status: "starting", error: undefined, exitCode: null });
      return;
    }
    patchRec(id, { paused: undefined, status: "starting", error: undefined, exitCode: null });
    // oh-my-hermes: the same Hermes chat when the bridge still has it (`folder.resume`, by the stored id the row kept)
    if (r.agentSession && r.bot && !(await reattachFolder(id))) return;
    // else a new Hermes chat in the folder; the saved one was only a picture of the old chat
    const old = keys.get(id);
    if (old) {
      keys.delete(id);
      setChatRoute(old, null);
      store().dispatch({ type: "chat.forget", bot: old });
    }
    await startFolderChat(id);
  };

  /**
   * Put back the sessions saved before manut restarted (once per page load; a second call does nothing, so no
   * program starts twice). Each keeps its id, folder, account and chat. A chat that was running and continues a
   * conversation (Claude Code, Codex, OmO) continues it; a TERMINALS Claude Code or Codex terminal continues its
   * conversation and an oh-my-hermes terminal starts again (`omh` reopens the session it dropped there); an
   * oh-my-hermes folder chat is attached again (`folder.resume`), paused with the reason when the bridge refuses; any
   * other running one comes back paused; ended ones stay ended (with Restart).
   */
  const restore = (saved: SavedSession[], manual = false, closedAt?: number, listKnown = true) => {
    if (restored || state.list.length > 0) return;
    restored = true;
    // Bottom panel shells kept locally across a page load are named to `session_close_all` even when SESSIONS has no rows (item 214b).
    const panelKeep = manual ? [] : savedPanelDaemons();
    if (!saved.length) {
      adoptTerms = panelKeep;
      // The core's list could not be read, so an empty one is not known to be empty: what its sessions saved stays until a boot that
      // reads the list can say which are gone (CodeRabbit on #422).
      if (!listKnown) return;
      // the drafts kept on Home keep their files' folders (app/stash.ts)
      void ready().then(() => host.pruneFiles(draftFolders()).catch(() => undefined));
      // a list known to be empty leaves no journal worth keeping, and the next row would start numbering at s1 again over the old one
      void ready().then(() => host.journalPrune?.([]).catch(() => undefined));
      void ready().then(() => turns.prune([]));
      void ready().then(() => pruneHistory(host, savedPanelKeys()));
      sentFiles.keepOnly([]);
      return;
    }
    const list: SessionRec[] = [];
    const again: { id: string; resume: string }[] = [];
    // chats the app's process still runs from the page before this one, taken up again (item 213)
    const takeUps: string[] = [];
    // chats drawn again from the journal once the shell answers (item 217): every chat row but those taken up or kept, whose replay
    // brings their history itself
    const fills: string[] = [];
    // issue lanes that were waiting for a place when the app closed: they wait again, in their saved order (item 259)
    const waiting: (SavedQueued & { id: string })[] = [];
    // generic ACP agents the shell has not described yet (it answers after this): whether they continue by themselves
    // is known once it has
    const later: string[] = [];
    // oh-my-hermes terminals: started once the agents are known (an `omh` gone from this computer comes back paused)
    const omhLater: string[] = [];
    // oh-my-hermes folder chats to attach again once the bridge is up, each saved chat (bot and stored id) once: a
    // second row holding the same one comes back paused, so one Hermes session is never attached for two rows
    const folderAgain: string[] = [];
    const folderTaken = new Set<string>();
    for (const kept of saved) {
      // a Grok session saved while Grok was a terminal only is that terminal (item 101b)
      const s = savedOpen(kept);
      if ((isGone(s.agent) || (!asksFirst(s.agent) && !s.job && !s.helperOf)) && s.draft) {
        // a New session never started on an agent manut no longer offers, or on pi or OmO (item 170): a draft again, on the
        // usual agent
        list.push({ id: s.id, agent: draftAgent(state.recent, state.agents), cwd: s.cwd, startedAt: s.startedAt, view: "chat", status: "draft" });
        picked.set(s.id, { cwd: true });
        seq = Math.max(seq, Number(s.id.slice(1)) || 0);
        continue;
      }
      if (isGone(s.agent)) {
        // an agent manut no longer offers (Kilo Code): ended, with its chat as it was, one plain line and no Restart
        // (SessionView's Ended); nothing is started, now or on Resume
        list.push({ id: s.id, agent: s.agent, cwd: s.cwd, startedAt: s.startedAt, view: "chat", status: "exited", exitCode: null, ...(s.title ? { title: s.title } : {}), ...(s.modelTitle ? { modelTitle: s.modelTitle } : {}), ...(s.agentTitle ? { agentTitle: s.agentTitle } : {}), ...(s.promptTitle ? { promptTitle: s.promptTitle } : {}) });
        seq = Math.max(seq, Number(s.id.slice(1)) || 0);
        keys.set(s.id, `agent:${s.id}`);
        openChat(s.id, s.model ?? "", (s.messages ?? []).map((m) => ({ id: `r-${m.id}`, role: m.role, text: m.text, ts: m.ts })));
        continue;
      }
      if (!asksFirst(s.agent) && !s.draft) {
        // pi or OmO, saved before item 170 (a terminal, or a chat from before item 139): ended, with its name, one plain line
        // saying why and no Restart or Resume (SessionView's Ended). Nothing is started, now or later: the app starts them
        // nowhere, since neither can ask before a tool runs
        list.push({ id: s.id, agent: s.agent, cwd: s.cwd, startedAt: s.startedAt, view: "terminal", status: "exited", exitCode: null, ...(s.title ? { title: s.title } : {}), ...(s.modelTitle ? { modelTitle: s.modelTitle } : {}), ...(s.agentTitle ? { agentTitle: s.agentTitle } : {}), ...(s.promptTitle ? { promptTitle: s.promptTitle } : {}) });
        seq = Math.max(seq, Number(s.id.slice(1)) || 0);
        continue;
      }
      // a job's lane that was still starting when the app closed: it never ran, and a draft of the person's it is not
      if (s.draft && (s.job || s.helperOf)) {
        seq = Math.max(seq, Number(s.id.slice(1)) || 0);
        continue;
      }
      if (s.draft) {
        // an issue lane that was waiting for a place waits again, unless a restart that starts nothing by itself (the remote updater's)
        // brought it back: it is then the draft it was before item 259. It is made as `draftChat` makes one, with its agent's Ask mode.
        const waits = !manual && !s.continuedFrom ? s.queued : undefined;
        const ask = ASK_MODE[s.agent];
        // a New session chat that never started: a draft again, with its agent and folder fixed by the person
        list.push({
          id: s.id,
          agent: s.agent,
          cwd: s.cwd,
          startedAt: s.startedAt,
          view: "chat",
          status: "draft",
          ...(waits && ask && modesOf(s.agent).includes(ask) ? { mode: ask } : {}),
          // a chat made by Continue with keeps the lane it shares, its link and the account it continues under (item 97)
          ...(s.continuedFrom ? { continuedFrom: s.continuedFrom, ...(s.lane ? { lane: s.lane } : {}), ...(s.account ? { account: s.account } : {}), ...(s.modelWant ? { modelWant: s.modelWant } : {}) } : {}),
        });
        if (waits) waiting.push({ id: s.id, ...waits });
        picked.set(s.id, { agent: true, cwd: true });
        seq = Math.max(seq, Number(s.id.slice(1)) || 0);
        continue;
      }
      const mode = sessionMode(state.agents, s);
      if (s.agent === "dsh" && s.view === "terminal") {
        // manut 0.2.4's DSH ran deepseek-bot's terminal (its id is a deepseek-bot conversation): it comes back ended
        // with a plain line and never starts deepseek-bot; Restart starts DeepSeek Harness in the folder
        list.push({ id: s.id, agent: s.agent, cwd: s.cwd, startedAt: s.startedAt, view: "chat", status: "exited", exitCode: null, error: tr("ss.dshOld"), ...(s.title ? { title: s.title } : {}) });
        seq = Math.max(seq, Number(s.id.slice(1)) || 0);
        keys.set(s.id, `agent:${s.id}`);
        openChat(s.id);
        continue;
      }
      // TERMINALS lists terminal sessions only: a saved chat-mode session is kept as it was (its files and messages
      // stay) but is not listed and never starts again
      const terminalOnly = !isTerminalRec(state.agents, { agent: s.agent, open: s.open, status: "exited" });
      // a helper lane is not started again by itself: it comes back paused, and its round, saved with its lead, comes back held
      // for the person's Land what they did and Report to Kit (items 102h and 102j-2)
      const auto = !manual && !terminalOnly && s.running && mode === "chat" && continuesItself(s) && !s.helperOf;
      // a Claude Code or Codex chat the page before this one ran in the app's own process goes on there, and this page takes it up
      // (item 213) rather than stopping it and leaving the row paused, as a kept lane is taken up (`keptLane` below, which a chat-mode
      // row passes although `terminalOnly` keeps it from starting again by itself). Not a helper lane, which comes back paused with
      // its round held, nor a lane the terminal helper keeps, which is taken up below as before.
      const takeUp = !manual && s.running && mode === "chat" && !s.helperOf && !s.daemonKept && !s.forkFrom && TAKES_UP.includes(s.agent) && !!host.chatAdopt;
      // a TERMINALS Claude Code or Codex session that was running continues its own conversation in a fresh terminal;
      // an oh-my-hermes one starts again, and `omh` reopens what it dropped there
      const termAuto = !manual && !terminalOnly && s.running && mode === "terminal" && termComesBack(s);
      // a terminal the helper kept through the restart is taken up again, whatever it would have done without the helper (item
      // 153f): the row starts, and its terminal adopts the program. Nothing starts if the helper no longer has it.
      const adoptable = !terminalOnly && s.running && mode === "terminal" && !!s.daemon && !!host.daemonAdopt && !s.helperOf;
      // an oh-my-hermes folder chat that was running is attached again (rule 3: only one the bridge made)
      const folderAuto = !manual && s.running && mode === "hermes" && !!s.agentSession && !!s.bot && !folderTaken.has(`${s.bot}\0${s.agentSession}`);
      if (folderAuto) folderTaken.add(`${s.bot}\0${s.agentSession}`);
      const r: SessionRec = {
        id: s.id,
        agent: s.agent,
        cwd: s.cwd,
        startedAt: s.startedAt,
        // a chat agent comes back as its chat (its terminal view would start the program on sight)
        view: mode === "terminal" ? "terminal" : "chat",
        ...(s.open === "terminal" ? { open: s.open } : {}),
        status: auto || takeUp || termAuto || folderAuto || adoptable ? "starting" : s.failed ? "failed" : "exited",
        exitCode: s.running ? null : (s.exitCode ?? null),
        ...(s.error && !s.running ? { error: s.error } : {}),
        ...(s.agentSession ? { agentSession: s.agentSession } : {}),
        ...(s.daemonKept ? { daemonKept: true } : {}),
        ...(s.forkFrom ? { forkFrom: s.forkFrom } : {}),
        ...(s.resumeFailed && s.agentSession && !s.running ? { resumeFailed: true } : {}),
        ...(s.used && s.agentSession ? { used: true } : {}),
        ...(s.account ? { account: s.account } : {}),
        ...(s.bot ? { bot: s.bot } : {}),
        ...(s.model ? { model: s.model } : {}),
        // its name comes back with it
        ...(s.title ? { title: s.title } : {}),
        ...(s.modelTitle ? { modelTitle: s.modelTitle } : {}), ...(s.agentTitle ? { agentTitle: s.agentTitle } : {}),
        ...(s.promptTitle ? { promptTitle: s.promptTitle } : {}),
        // a lane that comes back after the app restarts comes back in Ask from Bypass or Full access (item 355); any other mode stays
        ...(startAgain(s.agent, s.mode) ? { mode: s.mode } : {}),
        ...(s.effort ? { effort: s.effort } : {}),
        ...(s.shell && isShell(s.agent) ? { shell: s.shell } : {}),
        // a lane keeps its branch and its own folder: Resume and Restart start its agent there, never in the developer's
        ...(s.lane ? { lane: s.lane } : {}),
        ...(s.workflow ? { workflow: s.workflow } : {}),
        ...(s.workflow && s.workflowLevel ? { workflowLevel: s.workflowLevel } : {}),
        ...(s.helpers ? { helpers: true as const } : {}),
        ...(s.reach?.length ? { reach: s.reach } : {}),
        ...(s.continuedFrom ? { continuedFrom: s.continuedFrom } : {}),
        ...(s.continuedIn ? { continuedIn: s.continuedIn } : {}),
        ...(s.job ? { job: s.job } : {}),
        ...(s.helperOf ? { helperOf: s.helperOf } : {}),
        ...(s.running && !auto && !takeUp && !termAuto && !folderAuto && !adoptable ? { paused: true } : {}),
        // The name stays on the row while its adoption is pending: a snapshot saved before the terminal mounts is written from the row, and
        // without the name the next load would leave a still-running terminal out of its keep list and stop it. Its cleanup on `gone` and on
        // the program's exit is unchanged.
        ...(adoptable ? { daemon: s.daemon! } : {}),
      };
      list.push(r);
      if (adoptable) adopts.set(s.id, { daemon: s.daemon!, auto: termAuto, ...(closedAt !== undefined ? { closedAt } : {}) });
      seq = Math.max(seq, Number(s.id.slice(1)) || 0);
      // A taken-up chat keeps its saved user-message ids so replay can match them; this page's own ids must start past
      // them, or the first send would share an id with an old message and its send.ok or send.failed would reach both.
      for (const m of s.messages ?? []) {
        const n = /^(?:r-)*local-[sa](\d+)$/.exec(m.id);
        if (n) localSeq = Math.max(localSeq, Number(n[1]));
      }
      if (mode !== "terminal") {
        keys.set(s.id, `agent:${s.id}`);
        // a chat taken up from the app's process is the same process too, with its own message ids (item 213)
        if (s.daemonKept || takeUp) daemonSavedMessages.set(s.id, (s.messages ?? []).map((message) => ({ ...message })));
        // the new page's counter starts at 0, and the kept process still holds its `local-s<n>` messages: a new id must be none of them,
        // since the reducer updates every user message with the id an event names, and a restored row keeps its saved id, so a
        // failed send would mark both
        for (const m of s.messages ?? []) {
          const n = /^local-[as](\d+)$/.exec(m.id);
          if (n) localSeq = Math.max(localSeq, Number(n[1]));
        }
        // fresh ids: the agent's own message ids start over in its new process
        // one `r-` however many restarts: a message already restored once keeps the prefix it has, so its id still matches the journal's
        const msgs: Msg[] = (s.messages ?? []).map((m) => ({ id: `r-${m.id.replace(/^(?:r-)+/, "")}`, role: m.role, text: m.text, ts: m.ts }));
        // its journal fill waits for the chat to be opened (`opening`), since it finds the chat in the store only then; a chat's fill
        // never waits for another's files
        if (sentFiles.has(s.id)) {
          const open = openWithFiles(s.id, s.model ?? "", msgs);
          opening.set(s.id, open);
          void open.catch(() => undefined);
        }
        else openChat(s.id, s.model ?? "", msgs);
      }
      if (mode !== "terminal" && !takeUp && !s.daemonKept) fills.push(s.id);
      if (takeUp) takeUps.push(s.id);
      else if (auto) again.push({ id: s.id, resume: (s.forkFrom ?? s.agentSession)! });
      if (termAuto) termAgain.add(s.id);
      if (termAuto && TERM_REOPENS.includes(s.agent)) omhLater.push(s.id);
      if (folderAuto) folderAgain.push(s.id);
      if (!terminalOnly && mode === "terminal") histBack.add(s.id);
      else if (!manual && s.running && s.agentSession && !isBuiltin(s.agent) && !acpRow(s.agent) && !terminalOnly) later.push(s.id);
    }
    // named before the first `ready()` below, so the reset that runs then stops every chat but these
    adoptKeep = [...takeUps];
    // the app's own terminals the rows and bottom panel below will take up (`local-...`); the helper's names are not named here
    adoptTerms = [...new Set([...[...adopts.values()].map((a) => a.daemon).filter((name) => name.startsWith("local-")), ...panelKeep])];
    // Lane folders of restored sessions whose live previews survive a reload and are re-adopted once reset settles (item 269b).
    adoptPreviewDirs = [...new Set(list.map((r) => r.lane?.dir).filter((d): d is string => !!d))];
    // each keeps its link (a session saved before links existed, or a clash, gets a fresh one)
    const taken = new Set(state.list.map((r) => r.linkId).filter((x): x is string => !!x));
    for (const [i, r] of list.entries()) {
      const was = saved.find((x) => x.id === r.id)?.linkId;
      const linkId = was && !taken.has(was) ? was : freshLinkId(taken);
      taken.add(linkId);
      list[i] = { ...r, linkId };
    }
    restoring = true;
    try {
      set({ list: [...list, ...state.list] });
    } finally {
      restoring = false;
    }
    for (const r of list) if (keys.has(r.id)) registerRoute(r.id);
    // chat lanes the terminal helper kept running through the restart are taken up again below, once the helper is asked
    const keptLane = (s: SavedSession) => !manual && s.daemonKept && !s.forkFrom && asksFirst(s.agent) && sessionMode(state.agents, s) === "chat";
    const kept = saved.filter((s) => s.running && keptLane(s));
    // an issue lane among them that was still in its first turn holds the place it held, until the helper says otherwise or its turn ends,
    // so the waiting lanes below do not start over the cap beside it (item 259). So does one whose Resume failed partway before the app
    // closed: its row is failed and keeps the helper's flag, so its agent may still be working. It is not taken up here, since a failed
    // row never starts by itself, but its place is held until the person's Restart or close, or the helper's word, gives it back (item 259b)
    for (const s of saved) {
      if (!s.placeHeld || !(keptLane(s) || takeUps.includes(s.id))) continue;
      holding.add(s.id);
      runs.holdPlace(s.id);
    }
    // the waiting issue lanes join the queue in the order they had, ahead of anything queued since: with no lane running (they come back
    // paused) the first of them start as soon as this Mac's cap is read, and the rest as those end (item 259)
    for (const w of [...waiting].sort((a, b) => a.place - b.place)) queueTask(w.id, w.first, w.title);
    // the saved copies of sessions that are gone go; the ones kept show again in their bubbles
    const ids = list.map((r) => r.id);
    void ready().then(() => host.pruneFiles([...ids, ...draftFolders()]).catch(() => undefined));
    // and the journals of sessions that are gone, then each chat kept is filled in from its own (item 217)
    void ready().then(async () => {
      await host.journalPrune?.(ids).catch(() => undefined);
      await Promise.all(fills.map((id) => fillFromJournal(id)));
    });
    // and the kept turns of sessions that are gone
    void ready().then(() => turns.prune(ids));
    // the kept history of terminals that are gone goes (the bottom panel's tabs keep theirs)
    void ready().then(() => pruneHistory(host, [...ids, ...savedPanelKeys()]));
    // Re-adopt any live or detached-exited previews kept by the shell for restored lanes (item 269b).
    if (adoptPreviewDirs.length) {
      // Held now, before the shell is ready, so a Start pressed in the meantime waits for the adoption instead of replacing the
      // retained preview (previewStore.ts `holdPreviewAdoption`).
      holdPreviewAdoption();
      void ready()
        .then(() =>
          adoptRunningPreviews(() =>
            state.list.flatMap((r) => (r.lane?.dir ? [{ key: previewKeyFor(r.id, keys.get(r.id) ?? null), dir: r.lane.dir }] : [])),
          ),
        )
        .catch(() => releasePreviewAdoptionHold());
    }
    sentFiles.keepOnly(ids);
    // a lead's helper rounds open when the app closed come back held, with their card (item 102j-2)
    for (const s of saved) if (s.helperRounds && rec(s.id) && keys.has(s.id)) restoreHelperRounds(s.id, s.helperRounds, saved);

    // the home folder (for `~/…` paths) and each agent's mode, as a first launch would read them; then the generic ACP
    // agents' chats whose row says they continue go on by themselves, as the others did
    void loadAgents().then(() => {
      for (const id of later) {
        const r = rec(id);
        if (r?.paused && continues(r.agent) && sessionMode(state.agents, r) === "chat") {
          void resume(id);
        }
      }
      // an oh-my-hermes terminal whose `omh` is no longer here (only Hermes is) comes back paused, as it did before
      const gone = omhLater.filter((id) => {
        const r = rec(id);
        return !!r && r.status === "starting" && !terms.has(id) && !opensAs(r.agent, state.agents).terminal;
      });
      for (const id of gone) {
        termAgain.delete(id);
        patchRec(id, { status: "exited", exitCode: null, paused: true });
      }
      const go = omhLater.filter((id) => termAgain.has(id));
      if (go.length && typeof document !== "undefined") void loadXterm().then((m) => go.forEach((id) => startOffPage(m, id)));
    });
    if (again.length) void ready().then(() => Promise.all(again.filter(({ id }) => !procs.has(id)).map(({ id, resume: rid }) => startAgentChat(id, rid))));
    if (takeUps.length) void ready().then(async () => {
      const held = (await host.chatList?.().catch(() => [])) ?? [];
      // The reset above kept each of these chats running in the shell before anything proved it would be taken up. One that is not
      // (the list failed, the adoption was refused, or the row was closed or started otherwise meanwhile) is closed in the shell, so
      // the paused row is the only life it has and a Resume never starts a second agent on the same conversation. It is looked up by
      // session in the list, and a list that failed, or one that no longer names it, is asked once more for all of them together:
      // a chat the shell still keeps for this session is this page's to close, whatever its agent, unless this page itself started it
      // since its load (a chat the list names is any the shell records, this page's own among them).
      let relisted: Promise<HeldChat[]> | undefined;
      const closeKept = async (id: string) => {
        const mine = (h: HeldChat) => h.session === id && ![...procs.values()].some((p) => p.hostId === h.id);
        let chat = held.find(mine);
        if (!chat) {
          relisted ??= host.chatList?.().catch(() => []) ?? Promise.resolve([]);
          chat = (await relisted).find(mine);
        }
        if (chat) await host.chatClose(chat.id).catch(() => undefined);
      };
      await Promise.all(takeUps.map(async (id) => {
        const r = rec(id);
        if (!r || procs.has(id) || r.status !== "starting") return closeKept(id);
        // item 212: a chat taken up goes on by itself at this load, and its first event is timed
        chatContinues(id);
        const chat = held.find((h) => h.session === id && h.agent === r.agent);
        const taken = chat ? await adoptLocalChat(id, chat.id) : false;
        // A load that began since this one is the page that owns the chat now: stopping it here would leave that page nothing to take up.
        if (taken) return;
        // the shell no longer has it (the app's process started again, or it ended and went), or it could not be taken up: the row waits
        // for Resume, as every chat's did after a load before, and what the shell may still keep of it stops
        if (rec(id)?.status === "starting" && !procs.has(id)) patchRec(id, { status: "exited", exitCode: null, paused: true });
        // its agent is closed below, so the place it held waits for nothing
        giveBack(id);
        chatNotContinuing(id);
        // its history then comes from the journal, as for any chat the app started again (item 217)
        // a Resume waits for it (`restart`, `resume`), so what it recovers is above whatever the person sends next
        const filling = fillFromJournal(id, true).finally(() => { if (journalTail.get(id) === filling) journalTail.delete(id); });
        journalTail.set(id, filling);
        void filling;
        await closeKept(id);
      }));
    });
    if (kept.length) void ready().then(async () => {
      // with the helper off, what it keeps runs on: a place held for such an issue lane stays held, as its row keeps its flag, until
      // its row is closed or a Resume reaches the helper (item 259)
      if (!(await host.daemonEnabled?.().catch(() => false))) return;
      await Promise.all(kept.map(async (s) => {
        // taken up or closed meanwhile: its own events, or its close, give a held place back
        if (procs.has(s.id) || !rec(s.id)?.paused) return;
        patchRec(s.id, { status: "starting" });
        // item 212: a chat the terminal helper kept goes on by itself at this start, and its first event is timed (src/measures/start.ts).
        // It is the one kind that does: a saved chat-mode session is never started again otherwise (`terminalOnly` above).
        chatContinues(s.id);
        await startAgentChat(s.id, s.agentSession, true);
        // a start that failed leaves no process and the chat paused with its reason: what it says after a Resume the person presses
        // is not this start's
        if (!procs.has(s.id)) chatNotContinuing(s.id);
      }));
    });
    // their terminals are made and started now, off the page (a view that opens one later takes it as it is)
    const now = [...new Set([...termAgain, ...adopts.keys()])].filter((id) => !omhLater.includes(id));
    if (now.length && typeof document !== "undefined") void loadXterm().then((m) => now.forEach((id) => startOffPage(m, id)));
    // the folder chats once the bridge has put back the bots: refused or failed, a row is paused with the reason
    if (folderAgain.length)
      void store().resumed.then(() =>
        Promise.all(
          folderAgain.map(async (id) => {
            if (procs.has(id) || rec(id)?.status !== "starting") return;
            const why = await reattachFolder(id);
            if (why !== null && rec(id)?.status === "starting" && !procs.has(id)) patchRec(id, { status: "exited", exitCode: null, paused: true, error: why });
          }),
        ),
      );
  };

  /** A lead's rounds put back after a restart (item 102j-2, `src/jobs/helperRestore.ts`): every round back and held, a helper
   *  that was still out reporting its last saved answer, and the Land what they did / Report to Kit card at the end of the lead's
   *  chat. Nothing lands, starts or is sent here. */
  const restoreHelperRounds = (lead: string, savedRounds: SavedRounds, saved: readonly SavedSession[]) => {
    const helperOf = (round: string, index: number) => saved.find((x) => x.helperOf?.lead === lead && x.helperOf.round === round && x.helperOf.index === index);
    const lastAnswer = (round: string, index: number) => [...(helperOf(round, index)?.messages ?? [])].reverse().find((m) => m.role === "assistant")?.text ?? "";
    const rounds = restoreRounds(savedRounds, lastAnswer);
    leads.setRounds(lead, rounds);
    landings.restore(
      lead,
      rounds.rounds.flatMap((x) =>
        x.reports.map((report) => {
          const h = helperOf(x.id, report.index);
          return { round: x.id, index: report.index, title: report.title, session: h && rec(h.id) ? h.id : null, report };
        }),
      ),
    );
    const key = keys.get(lead);
    if (key) store().dispatch({ type: "helpers.restart", bot: key, item: { kind: "helpersRestart", id: `helpers-restart-${lead}`, ts: Date.now() / 1000, lead } });
  };

  /** What the resume snapshot keeps of lead `id`'s open helper rounds (item 102j-2), or null when it has none. */
  const savedHelperRounds = (id: string): SavedRounds | null =>
    saveRounds(leads.roundsOf(id), (round, index) => {
      const h = state.list.find((r) => r.helperOf?.lead === id && r.helperOf.round === round && r.helperOf.index === index);
      return h ? pickTitle(h, folderName(h.cwd)).title : `Helper ${index + 1}`;
    });

  /** Make session `id`'s terminal and start its program without showing it: measured in a box off the page, then
   *  taken off it, as a terminal whose view the person left. Nothing happens when its view already made it. */
  const startOffPage = (m: Xterm, id: string) => {
    if (terms.has(id) || !rec(id)) return;
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:-10000px;top:0;width:960px;height:600px;visibility:hidden";
    document.body.appendChild(box);
    try {
      mount(m, id, box, true)();
    } finally {
      box.remove();
    }
  };

  /** What a closed row needs to come back: itself, where it stood in the list, and the split it was in. */
  type Held = { rec: SessionRec; index: number; split: SplitWas | null };
  /** Closed TERMINALS rows whose program still runs for the undo window; at its end the old close runs, once. */
  const grace = createCloseGrace<Held>({ expire: (g) => close(g.id) });
  /** The rows of closes waiting out their window (no longer listed): what `close` reads when the window ends. */
  const heldRecs = new Map<string, SessionRec>();
  if (typeof document !== "undefined") {
    // a hidden window may hold timers back: whatever passed its deadline closes when the window shows again
    document.addEventListener("visibilitychange", () => grace.sweep());
    window.addEventListener("focus", () => grace.sweep());
  }
  /** The undo window now, in ms (0: Off). The mock host takes `window.__manutCloseGraceMs` for a window that is on;
   *  a browser driven by a test (`navigator.webdriver`) that set none closes at once, as specs written before the
   *  undo window expect (term-close-undo.spec.ts sets it). */
  const graceNow = () => {
    let w: unknown;
    if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
      w = (window as unknown as { __manutCloseGraceMs?: unknown }).__manutCloseGraceMs;
      if (w === undefined && typeof navigator !== "undefined" && navigator.webdriver) w = 0;
    }
    return graceMs(readTermSettings().undoClose, w);
  };

  /** Close TERMINALS row `id` so it can be undone: it leaves the list (and its split) now, its terminal takes no
   *  input, its program runs on hidden. False when it closes as before: the setting is Off, it is not a TERMINALS row,
   *  or its program is not running (ended, or still starting with nothing yet). */
  const holdable = (id: string): boolean => {
    const r = rec(id);
    const t = terms.get(id);
    return !!r && !!t && !t.closed && !t.held && t.hostId !== null && isTerminalRec(state.agents, r) && graceNow() > 0;
  };
  /** What opens when `id`, the session in view, goes away (its program ended, or it was closed): the pane of its
   *  split that takes its place; else the row below it in the sidebar (the folder groups as shown, as ⌘⇧] steps),
   *  or the nearest above when it was the last. `was` still holds `id`, `list` no longer does. */
  const successor = (id: string, was: SessionRec[], list: SessionRec[]): string | null => {
    const left = new Set(list.map((s) => s.id));
    const heir = leaveIn(getSplit().groups, id).heir;
    if (heir && left.has(heir)) return heir;
    const order = orderFolders(folderGroups(was.filter((r) => isTerminalRec(state.agents, r))), getFolderPrefs().order).flatMap((g) => g.rows.map((r) => r.id));
    const at = order.indexOf(id);
    const near = at < 0 ? undefined : [...order.slice(at + 1), ...order.slice(0, at).reverse()].find((x) => left.has(x));
    if (near) return near;
    const index = was.findIndex((s) => s.id === id);
    return list[Math.min(index, list.length - 1)]?.id ?? null;
  };

  const holdClosed = (id: string): boolean => {
    const r = rec(id);
    const t = terms.get(id);
    if (!r || !t || !holdable(id)) return false;
    const ms = graceNow();
    const g = groupOf(getSplit().groups, id);
    const index = state.list.findIndex((s) => s.id === id);
    const split: SplitWas | null = g ? { layout: g.layout, ...(g.zoom ? { zoom: true as const } : {}) } : null;
    if (!grace.begin(id, r.title || nameOf(r), ms, { rec: r, index, split })) return false;
    heldRecs.set(id, r);
    t.held = true;
    const was = state.list;
    const list = was.filter((s) => s.id !== id);
    set({ list });
    const ui = store().getState().ui;
    // main's own move to the next row after the one in view closed: no person asked for that session, so it moves no window (item 163l)
    if (ui.view === "session" && ui.session === id) store().actions.openSession(successor(id, was, list), { automatic: true });
    return true;
  };

  /** Undo the close of row `id` (the newest when none is named): the same row, terminal and program back where it
   *  was, in its split when that is still there. False when there is nothing to undo. */
  const undoClose = (id?: string): boolean => {
    const which = id ?? grace.list()[0]?.id;
    const g = which ? grace.undo(which) : null;
    if (!g) return false;
    heldRecs.delete(g.id);
    const t = terms.get(g.id);
    if (t) t.held = false;
    const list = [...state.list];
    list.splice(Math.max(0, Math.min(g.data.index, list.length)), 0, g.data.rec);
    set({ list });
    if (g.data.split) {
      const groups = restoreSplitIn(getSplit().groups, g.id, g.data.split, new Set(list.map((r) => r.id)));
      if (groups !== getSplit().groups) setSplit({ groups });
    }
    store().actions.openSession(g.id);
    return true;
  };

  /** The person closes session `id` (row x, its menu, ⌘W): a running TERMINALS row waits out the undo window first
   *  (Settings › Terminal), anything else closes at once. A shell that ended by itself closes through `close`. */
  const closeRow = (id: string) => {
    if (holdClosed(id)) return;
    if (grace.finish(id)) return;
    close(id);
  };

  /** Stop the program(s) and remove the session. A row that waited out its undo window is no longer listed: its
   *  kept row says what it was. */
  const close = (id: string) => {
    const r = rec(id) ?? heldRecs.get(id);
    if (r?.lane?.worktree) withdrawLaneSetup(r.lane.worktree);
    heldRecs.delete(id);
    picked.delete(id);
    histOf.get(id)?.stop();
    histOf.delete(id);
    histBack.delete(id);
    termAgain.delete(id);
    // A kept terminal whose row closes before adoption finishes must end on this page instead of waiting for the next load (item 214b).
    const pending = adopts.get(id);
    if (pending) {
      adopts.delete(id);
      stopPendingKept(pending.daemon);
    }
    if (r && isTerminalRec(state.agents, { ...r, status: "exited" })) forgetHistory(host, id);
    disposeTerm(id);
    // the lane's folder goes once its agent has stopped, when nothing in it would be lost
    // a lane two chats share (Continue with, item 97) keeps its folder until the last of them is closed
    const free = !r || laneFree(state.list, r);
    void stopChat(id).then(() => Promise.all([host.removeFiles(id).catch(() => undefined), free ? letLaneGo(r?.lane, r?.cwd) : undefined]));
    turns.forget(id);
    sentFiles.forget(id);
    // a helper lane that had not reported is back as stopped by the person; a lead's helper lanes stop and land nothing (item 102h)
    runs.closed(id);
    const wasWaiting = queuedTasks.delete(id);
    holding.delete(id);
    leads.forget(id);
    reach.forget(id);
    skips.forget(id);
    // its share cards' asks are taken back with it, so nothing of them can be published (item 246)
    share.forget(id);
    const retryTimer = outboxRetry.get(id);
    if (retryTimer) {
      clearTimeout(retryTimer);
      outboxRetry.delete(id);
    }
    replayedLastMsg.delete(id);
    replayedAnswers.delete(id);
    outboxSettlingSet.delete(id);
    for (let i = pendingWorkflowEffects.length - 1; i >= 0; i--) {
      if (pendingWorkflowEffects[i].session === id) pendingWorkflowEffects.splice(i, 1);
    }
    for (let i = pendingWorkflowEnds.length - 1; i >= 0; i--) {
      if (pendingWorkflowEnds[i].session === id) pendingWorkflowEnds.splice(i, 1);
    }
    const key = keys.get(id);
    if (key) {
      // a title being written for it stops with it (item 96): nobody is left to read it, and it is the person's own use
      if (writingTitle.has(id)) void host.titleCancel?.(key).catch(() => undefined);
      setChatRoute(key, null);
      store().dispatch({ type: "chat.forget", bot: key }); // its asks leave the Needs-you strip with it
      forgetLane(key);
      forgetChatPull(key);
      // the lane's preview stops with its session, so no dev server of a closed lane runs on unseen
      forgetPreview(key);
      forgetTermPreview(key);
      forgetOwnerPreview(key);
    } else {
      // A lane that ran without a chat key still stops its preview and drops its toggle preference on close.
      const termKey = previewKeyFor(id, null);
      forgetPreview(termKey);
      forgetTermPreview(termKey);
      forgetOwnerPreview(termKey);
    }
    keys.delete(id);
    const was = state.list;
    const list = was.filter((s) => s.id !== id);
    const models = { ...state.models };
    delete models[id];
    const notes = { ...state.notes };
    delete notes[id];
    const live = { ...state.live };
    delete live[id];
    const unseen = { ...state.unseen };
    delete unseen[id];
    set({ list, models, notes, live, unseen });
    const ui = store().getState().ui;
    // main's own move to the next row after the one in view closed: no person asked for that session, so it moves no window (item 163l)
    if (ui.view === "session" && ui.session === id) store().actions.openSession(successor(id, was, list), { automatic: true });
    // a lane closed while it waited is out of the snapshot before a crash in its short delay could bring it back to be started (item 259)
    if (wasWaiting) flushResume();
  };

  /** A person's own agent was removed on Settings › Agents: each open session of it ends cleanly (its program is
   *  stopped, its chat stays as it was, it says it ended), its drafts move to the usual agent, and the + menu forgets it. */
  const endAgent = async (agent: AgentId) => {
    for (const r of state.list.filter((x) => x.agent === agent)) {
      if (r.status === "draft") {
        picked.delete(r.id);
        patchRec(r.id, { agent: draftAgent(state.recent, (state.agents ?? []).filter((a) => a.id !== agent)) });
        continue;
      }
      const pending = adopts.get(r.id);
      if (pending) {
        adopts.delete(r.id);
        stopPendingKept(pending.daemon);
      }
      disposeTerm(r.id);
      if (procs.has(r.id)) await stopChat(r.id);
      if (r.status === "running" || r.status === "starting" || r.paused) patchRec(r.id, { status: "exited", exitCode: null, paused: undefined });
    }
    const recent = state.recent.filter((x) => x.agent !== agent);
    set({ recent });
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      // storage refused: the recents are only this page's until it loads again
    }
    await loadAgents();
  };

  /** Name a session (Rename). Empty or null = back to the automatic name. Kept on this computer under the agent's
   *  own conversation id, so the name follows the conversation when it is resumed. */
  /** Row `id` dragged in TERMINALS to just before (or after) row `to` of the same folder: the list keeps that order,
   *  and so does the saved list (`manut.resume`). Rows of another folder, or the same place, change nothing. */
  const moveRow = (id: string, to: string, after: boolean) => {
    if (id === to) return;
    const r = rec(id);
    const at = rec(to);
    if (!r || !at || pathKey(r.cwd) !== pathKey(at.cwd)) return;
    const rest = state.list.filter((x) => x.id !== id);
    const i = rest.findIndex((x) => x.id === to);
    const list = [...rest.slice(0, after ? i + 1 : i), r, ...rest.slice(after ? i + 1 : i)];
    if (list.every((x, k) => x === state.list[k])) return;
    explicitMove = { id, to, after };
    set({ list });
  };

  const rename = (id: string, title: string | null) => {
    const r = rec(id);
    if (!r || r.status === "draft") return; // a draft is named once it starts
    const t = (title ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
    patchRec(id, { title: t || undefined });
    const k = titleKey(r);
    if (k) saveTitles(putTitle(titles, k, t || null));
  };

  /** Chats whose title a model is writing now: one run at a time for a chat. */
  const writingTitle = new Set<string>();
  /** The title the person's chosen model writes for chat session `id` (item 96): off unless Settings › Titles and words is on. It is
   *  asked after a first answer, from the first message and that answer. The words go in as `modelTitle`, which ranks below a name
   *  the person gave; a name given while it ran is kept and the words dropped. `again` is "Write the title again". Quietly nothing
   *  when the host cannot, and `note`s why when the person asked and it failed. */
  const writeTitle = async (id: string, again = false) => {
    const r = rec(id);
    const settings = titleModel();
    const key = keys.get(id);
    if (!r || !key || !host.titleRun || writingTitle.has(id) || !wantsTitle(r, settings, again)) return;
    const material = chatMaterial(chatOf(key)?.messages ?? []);
    if (!material) return;
    writingTitle.add(id);
    try {
      const words = await host.titleRun(titleRequest(r.agent, settings, key, material));
      const patch = acceptTitle(rec(id), words);
      if (patch) patchRec(id, patch);
    } catch (e) {
      // an automatic run fails quietly (the title stays what it was); the person's own ask says why
      if (again) note(id, tr(`titles.why.${whyKey(e)}` as Key));
    } finally {
      writingTitle.delete(id);
    }
  };
  /** "Write the title again": for a chat the person has not named. */
  const rewriteTitle = (id: string) => writeTitle(id, true);

  /** Change a chat session's model (Claude Code `set_model`, Codex per turn, pi `set_model`, Hermes). */
  const setModel = async (id: string, option: ModelOption) => {
    const p = procs.get(id);
    if (!rec(id) || !p) return;
    note(id, null);
    try {
      if (p.kind === "folder") {
        const cur = await store().actions.folderSetModel(p.bot!, p.fid!, { model: option.id, ...(option.provider ? { provider: option.provider } : {}) });
        patchRec(id, { model: cur.model || option.label });
      } else {
        await input(id, { kind: "model", model: option.id });
      }
    } catch (e) {
      note(id, tr("ss.modelNotChanged", { error: errText(e) }));
    }
  };

  /** The Helpers switch in a lane's box (item 102e): on, the lane's agent is told how to ask for helper lanes with each message and
   *  its requests become Start helpers cards; off, a card still open is taken back. Kept with the session. Refused (false) where it
   *  is not offered: a chat with no lane of its own, a workflow's lane, an agent that does not run as a chat. */
  const setHelpers = (id: string, on: boolean): boolean => {
    if (!leads.offered(id)) return false;
    patchRec(id, { helpers: on ? true : undefined });
    if (!on) leads.switchedOff(id);
    return true;
  };

  /** The modes session `id`'s approval menu lists: its agent's, but none that skips every ask on a workflow's lane, which asks
   *  before every change whatever the project's dial says (item 355). A helper lane lists none (item 102h). */
  const modesFor = (id: string): readonly string[] => {
    const r = rec(id);
    if (!r || r.helperOf) return [];
    return r.workflow ? modesOf(r.agent).filter((m) => !skipsEveryAsk(r.agent, m)) : modesOf(r.agent);
  };

  /** Whether the person confirmed a mode that skips every ask for lane `id` in the workspace shown now (the card, once per lane). */
  const skipConfirmed = (id: string): boolean => skips.has(workspaceNow(), id);
  /** The card's Turn on: remembered for lane `id` in this workspace, then the mode is set through `setMode` as any pick is. */
  const confirmSkip = async (id: string, mode: string) => {
    const r = rec(id);
    if (!r || !skipsEveryAsk(r.agent, mode) || !modesFor(id).includes(mode)) return;
    skips.add(workspaceNow(), id);
    await setMode(id, mode);
  };

  /** Change a chat session's permission mode (Claude Code's own switch; Codex from its next turn). Kept with the
   *  session, so a restart sets it again, except a mode that skips every ask (`startAgain`). Only the modes controls.ts offers
   *  for the agent. One that skips every ask (item 355) is refused until its card was confirmed for this lane in this workspace,
   *  and Claude Code's Bypass starts the lane again (`enterBypass`). */
  const setMode = async (id: string, mode: string) => {
    const r = rec(id);
    // a helper lane runs in its agent's Ask mode, set by the job, whatever the person or its lead would pick (item 102h, rule R3)
    if (!r || !modesFor(id).includes(mode)) return;
    const skip = skipsEveryAsk(r.agent, mode);
    if (skip && !skipConfirmed(id)) return;
    note(id, null);
    if (skip && r.agent === "claude") return enterBypass(id, mode);
    try {
      await input(id, { kind: "mode", mode });
      patchRec(id, { mode });
    } catch (e) {
      note(id, tr("ss.modelNotChanged", { error: errText(e) }));
    }
  };

  /** Bypass on a Claude Code lane (item 355, call 6): Claude Code takes `bypassPermissions` only on a process started with
   *  `--allow-dangerously-skip-permissions`, which no other start has, so the lane's process is closed and started again on its own
   *  conversation in Bypass (`chat_start` checks it came from the main window). Only between turns, never on a lane the terminal
   *  helper keeps, and only once the lane has a conversation. A start the shell refuses puts the lane back on its conversation in
   *  the mode it was in, with the reason. Leaving Bypass is Claude Code's own switch on the new process. */
  const enterBypass = async (id: string, mode: string) => {
    const r = rec(id);
    const proc = procs.get(id);
    if (!r || !proc || proc.kind !== "agent" || proc.hostId === undefined || proc.stopping) return;
    if (r.daemonKept || proc.kept) return note(id, tr("ctl.skip.kept"));
    if (working(id)) return note(id, tr("ctl.skip.busy"));
    const conversation = r.agentSession;
    if (!conversation) return note(id, tr("ctl.skip.fresh"));
    const before = r.mode;
    proc.stopping = true;
    try {
      await host.chatClose(proc.hostId);
    } catch (e) {
      // the old process may still run: nothing is started beside it, and the lane stays as it was
      proc.stopping = false;
      return note(id, tr("ctl.skip.notStarted", { error: errText(e) }));
    }
    if (procs.get(id) === proc) procs.delete(id);
    // the row was closed while its process closed: nothing starts for it
    if (!rec(id)) return;
    patchRec(id, { status: "starting", mode });
    await startAgentChat(id, conversation, false, mode);
    if (procs.get(id)?.hostId !== undefined && rec(id)?.status === "running") return;
    // refused before anything ran (the shell said why): back on the same conversation in the mode it was in
    const why = rec(id)?.error ?? "";
    if (!rec(id)) return;
    patchRec(id, { status: "starting", mode: before, error: undefined });
    await startAgentChat(id, conversation);
    note(id, tr("ctl.skip.notStarted", { error: why }));
  };

  /** Change a chat session's reasoning effort, one of the levels its agent reported. */
  const setEffort = async (id: string, effort: string) => {
    const r = rec(id);
    if (!r || !(state.live[id]?.efforts ?? []).includes(effort)) return;
    note(id, null);
    try {
      await input(id, { kind: "effort", effort });
      patchRec(id, { effort });
    } catch (e) {
      note(id, tr("ss.modelNotChanged", { error: errText(e) }));
    }
  };

  return {
    getState: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Stop whatever an earlier load of this page left running (called once at startup). The stop waits for `restore`, which names the
     *  chats this page takes up first: a reset that ran before it would stop those chats too, and their adoption would find them gone.
     *  `restore` always runs right after, and everything it starts goes through `ready`. */
    reset: () => (restored ? ready() : Promise.resolve()),
    loadAgents,
    endAgent,
    draft,
    draftChat,
    /** The Tasks actions enter 102h's shared scheduler and use the draft's existing start path. */
    queueTaskLane: queueTask,
    /** What a restart keeps of issue lane `id`'s wait for a place (item 259), or null. */
    savedTaskLane,
    /** Whether a restart should hold the place issue lane `id` holds in its first turn, if the terminal helper keeps it (item 259). */
    savedPlaceHeld,
    taskLaneWaiting: (id: string) => runs.taskQueued(id) && rec(id)?.status === "draft",
    taskLaneCounts: (n: number) => runs.taskCounts(n),
    /** Suggestions count ordinary working lanes too; unstarted personal drafts take no room. */
    machineLoad: () => {
      const load = runs.load();
      return { working: load.working + state.list.filter((r) => !r.job && !r.helperOf && !runs.taskQueued(r.id) && (r.status === "starting" || !!chatOf(keys.get(r.id) ?? "")?.turn)).length, waiting: load.waiting };
    },
    startWorkflowLane,
    startJob,
    /** Hear every chat's events after the session handled them (a workflow's run); the returned function stops it. */
    onChatEvent(fn: (id: string, ev: ChatEvent) => void) {
      chatWatchers.add(fn);
      return () => {
        chatWatchers.delete(fn);
      };
    },
    /** Register the workflow runner's outbox callbacks (item 219a) and drain any effects/turn-ends taken before workflows started. */
    onOutboxWorkflow(h: WorkflowOutboxHandler) {
      workflowOutbox = h;
      const effects = pendingWorkflowEffects.splice(0);
      const ends = pendingWorkflowEnds.splice(0);
      if (effects.length || ends.length) {
        const settling = new Set<string>([...effects.map((e) => e.session), ...ends.map((e) => e.session)]);
        for (const s of settling) outboxSettlingSet.add(s);
        void (async () => {
          try {
            const done: string[] = [];
            for (const e of effects) {
              const ok = await (e.state === "uncertain" ? h.uncertainStep(e) : h.runStep(e)).catch(() => false);
              if (ok) done.push(e.id);
            }
            if (done.length) await host.outboxDone?.(done).catch(() => undefined);
            for (const end of ends) {
              await h.turnEnded(end.session, end.turn, end.outcome, end.answer).catch(() => undefined);
            }
          } finally {
            let changed = false;
            for (const s of settling) if (outboxSettlingSet.delete(s)) changed = true;
            if (changed) set({});
          }
        })();
      }
      return () => {
        if (workflowOutbox === h) workflowOutbox = null;
      };
    },
    /** Post a workflow's next step to the core's outbox and run it through `workOutbox` (item 219a). Returns false when this host
     *  has no outbox, so the workflow falls back to sending directly. */
    async postWorkflowStep(session: string, turn: number, outcome: string, payload: WorkflowStepPayload): Promise<boolean> {
      if (!host.outboxPost || !host.outboxTake) return false;
      await host.outboxPost(session, turn, "workflow_step", outcome, payload);
      await workOutbox(session, false);
      return true;
    },
    /** Mark a deferred `workflow_step` outbox effect done after a resumed run settles or sends it (item 219a). */
    doneWorkflowStep(id: string): Promise<void> {
      return host.outboxDone ? host.outboxDone([id]).catch(() => undefined) : Promise.resolve();
    },
    /** True while session `id`'s initial post-adoption outbox take is still in flight (item 219a). */
    outboxSettling: (id: string): boolean => outboxSettlingSet.has(id),
    draftHere,
    canForkLane,
    forkLane,
    continueWith,
    stopIdle,
    /** The chat linked by Continue with that works in session `id`'s lane now, so `id` waits (null: none). */
    waitsFor,
    startTerminal,
    keptIds,
    openKept,
    stopKept,
    /** Stop a kept terminal whose row or bottom panel tab closed before adoption ran (item 214b). */
    stopPendingKept,
    /** Resolves once the page-load reset (`session_close_all`) has detached kept terminals. */
    whenReady: ready,
    setSessionFg,
    /** The pty id session `id`'s terminal runs on (the `session-fg` event's id), null before it started. */
    ptyOf: (id: string): number | null => terms.get(id)?.hostId ?? null,
    /** The id the shell gave session `id`'s chat (what `chat_start` answered), null before it started or for a session that is no
     *  coding chat of the shell's: what keeps running names its commands by it, as `ptyOf` names a terminal's. */
    chatIdOf: (id: string): number | null => procs.get(id)?.hostId ?? null,
    /** The native folder dialog (TERMINALS + menu's "Choose folder…"); null when cancelled. */
    pickFolder: (at: string) => host.pickFolder(at),
    continuePast,
    revealFolder,
    openTerminal,
    openInEditor,
    setDraft,
    setOpen,
    chooseFolder,
    start,
    attach,
    close: closeRow,
    /** Closing row `id` now could be undone (its row then closes without asking: the toast's Undo is the way back). */
    closeUndoable: holdable,
    undoClose,
    /** Closed rows waiting out their undo window, newest first (the toasts). */
    closing: grace.list,
    onClosing: grace.subscribe,
    setLook,
    setView,
    setModel,
    setMode,
    modesFor,
    skipConfirmed,
    confirmSkip,
    setEffort,
    setHelpers,
    /** Session `id` shows the "Kit may reach" list under its box (item 102k). */
    reachOffered: (id: string): boolean => reach.offered(id),
    /** Adds chat `ref` to session `id`'s "Kit may reach" list, at the person's press: null when added, else the line to show. */
    addReach: (id: string, ref: ThreadRef): string | null => reach.add(id, ref),
    /** Takes listed chat `n` off session `id`'s list; a card still open that names it is taken back. */
    removeReach: (id: string, n: number): void => reach.remove(id, n),
    /** Puts `text` in session `id`'s chat as a message from elsewhere, held while its turn runs, while messages wait ahead of it or
     *  while any ask or question of it waits, and never steered in, so its words never answer anything. For a message the person
     *  sent on from a card that showed it whole (item 102k's Send there, item 103c's); false when the chat's agent cannot take it. */
    route: (id: string, text: string): Promise<boolean> => route(id, text),
    /** Words and one text file from a paired phone, held as `route` holds a message, the file saved and named as the composer's
     *  attach does (item 343b). */
    routeFile: (id: string, text: string, file: { readonly name: string; readonly text: string }, may?: () => string | null): Promise<string | null> => routeFile(id, text, file, may),
    /** Starts an ordinary lane at the person's Start lane on a card that showed its title, agent and brief whole (item 102k's, item
     *  103d's): in its agent's Ask mode, beside the person's drafts, not opened in front of them, the brief its first message. */
    openLane: (p: OpenLane, machineMay?: () => string | null): Promise<{ ok: true; id: string } | { ok: false; why: string }> => startOpenedLane(p, machineMay),
    /** The person's yes (`yes`) or no on reach card `askId` of session `id`: checked again, settled once in approval-core, and only
     *  then read, sent or opened (item 102k). */
    answerReach: (id: string, askId: string, yes: boolean) => reach.answer(id, askId, yes),
    /** Sharing a file of its lane as a public link is offered in session `id`'s chat now (item 246): its agent is told how to ask. */
    shareOffered: (id: string): boolean => share.offered(id),
    /** The person's Publish (`yes`) or Don't publish on share card `askId` of session `id`: the switch read again, the card's ask
     *  settled once in approval-core, and only after a yes published by the runtime, by the ask's id alone (item 246). */
    answerShare: (id: string, askId: string, yes: boolean) => share.answer(id, askId, yes),
    /** Session `id` may show the Helpers switch (item 102e). */
    helpersOffered: (id: string): boolean => leads.offered(id),
    /** The person's Start helpers (`start`) or Not now on the card `askId` of session `id`: settled once in approval-core; no agent
     *  starts (item 102h listens on `whenHelperRoundApproved`). */
    answerHelpers: (id: string, askId: string, start: boolean) => leads.answer(id, askId, start),
    /** Item 102e's hand-off: each round the person approved with Start helpers (item 102h's runs listen and start its lanes). */
    whenHelperRoundApproved: (fn: Parameters<typeof leads.whenRoundApproved>[0]) => leads.whenRoundApproved(fn),
    /** Session `id`'s rounds of helper lanes, as item 102d's rules keep them. */
    helperRounds: (id: string) => leads.roundsOf(id),
    savedHelperRounds,
    /** The restart card's presses (item 102j-2): Land what they did, and Report to Kit, each once. */
    landRestored: (lead: string) => landings.landRestored(lead),
    reportRestored: (lead: string) => {
      if (!landings.reportRestored(lead)) return false;
      // the press asks for the reports to reach Kit: a lead the restart left paused, or one that ended, starts again for them
      const r = rec(lead);
      if (r?.paused) void resume(lead);
      else if (r && !procs.has(lead) && (r.status === "exited" || r.status === "failed")) void restart(lead);
      return true;
    },
    restartOf: (lead: string) => landings.restartOf(lead),
    restartSnapshot: () => landings.restartSnapshot(),
    /** The helper lanes of round `round` (the Card's rows, item 102h), and how to hear them change. */
    helperRuns: (round: string) => runs.roundRuns(round),
    onHelperRuns: (fn: () => void) => runs.subscribe(fn),
    /** How many helper lanes run at once on this Mac, once its memory was read (null before), and the read itself. */
    helpersAtOnce: () => runs.atOnce(),
    readHelpersAtOnce: () => runs.readCap(),
    /** The person's Stop on one helper lane of a round, or on all of them: only ever a press (item 102h, rule R5). */
    stopHelper: (round: string, index: number) => runs.stop(round, index),
    stopHelpers: (round: string) => runs.stopAll(round),
    /** Item 102h's hand-off to 102i and 102j: each helper lane that comes back, with its report bound to its round. */
    whenHelperBack: (fn: Parameters<typeof runs.whenBack>[0]) => runs.whenBack(fn),
    /** Helper `index` of round `round`'s landing, as its row on the Helpers card shows it (item 102i). */
    helperLanding: (round: string, index: number) => landings.viewOf(round, index),
    /** Take back this landing (item 102i): the lead's folder as it was before it. */
    takeBackLanding: (round: string, index: number) => landings.takeBack(round, index),
    subscribeLandings: (fn: () => void) => landings.subscribe(fn),
    /** Every helper's landing, by `round:index`: the same value until one changes (the Helpers card). */
    landingSnapshot: () => landings.snapshot(),
    /** The budget's clock, read now (tests drive it with their own clock). */
    helperTick: () => runs.tick(),
    /** Helper session `id`'s budget as it stands (tests). */
    helperBudget: (id: string) => runs.budgetOf(id),
    rename,
    rewriteTitle,
    moveRow,
    restart,
    startFresh,
    stopHistory,
    resumeHistory,
    resume,
    restore,
    send,
    sendFiles,
    dropOnTerminal,
    typeAllowed,
    /** Session `id`'s terminal program runs and takes input now (what `typeAllowed` needs). */
    canType: (id: string): boolean => {
      const t = terms.get(id);
      return !!t && t.hostId !== null && !t.closed && !t.held;
    },
    /** The ↵ ↓ × buttons of a waiting message (steer queue sessions): Send now or Steer, Edit, Delete. */
    queuePick,
    /** Esc / Stop: the agent's own interrupt. */
    interrupt: (id: string) => input(id, { kind: "interrupt" }).catch(() => undefined),
    /** Rewind to before a turn: each coding session's kept turns and their snapshots (rewind.ts). */
    turns,
    /** Rewind session `id` to before turn `turn` (the id of the message that began it): the files, every file in `keep`
     *  left as it is, then the chat; the chat then says what went back. Throws a RewindError when it did not happen. */
    rewindTo: async (id: string, turn: string, keep: string[]) => {
      const key = keys.get(id);
      const item = key ? store().getState().chats[key]?.items.find((i) => i.kind === "user" && i.id === turn) : undefined;
      const title = item && item.kind === "user" ? turnTitle(item.text) : "";
      const done = await turns.rewind(id, turn, keep);
      if (key) store().dispatch({ type: "system.note", bot: key, text: rewoundNote(title, done.changed), now: Date.now() });
      return done;
    },
    /** Bring it back (the lane's Reverted state): put session `id`'s files back as they were just before its last rewind. Every
     *  file changed since the rewind stays as it is unless it is in `overwrite` (the ones the person saw listed and unticked).
     *  The chat stays where the rewind left it, since neither Claude Code nor Codex has a message that brings a rewound chat
     *  back; the chat says what came back, and the lane reads by its tests again. Throws when the files could not be put back
     *  (they are as they were) or are no longer kept. */
    bringBack: async (id: string, overwrite: string[]) => {
      const key = keys.get(id);
      const done = await turns.bringBack(id, overwrite);
      if (key) {
        store().dispatch({ type: "system.note", bot: key, text: broughtBackNote(done.changed), now: Date.now() });
        noteLaneEvent(key, { event: "files.back" });
      }
      return done;
    },
    /** Edit and resend: the agent takes back the last message (its own rewind), then the box holds its text. */
    rewind: async (id: string) => {
      try {
        await input(id, { kind: "rewind" });
      } catch (e) {
        note(id, errText(e));
      }
    },
    /** The session whose link id is `linkId`, if it is in the list. */
    byLink: (linkId: string): SessionRec | null => state.list.find((r) => r.linkId === linkId) ?? null,
    /** Session `id`'s link (`manut://terminal/<id>`), null when it has none. */
    linkOf: (id: string): string | null => {
      const l = rec(id)?.linkId;
      return l ? termLinkUrl(l) : null;
    },
    /** Copy session `id`'s link to the clipboard; false when it has none or the clipboard refused. */
    copyLink: async (id: string): Promise<boolean> => {
      const l = rec(id)?.linkId;
      if (!l) return false;
      try {
        await navigator.clipboard.writeText(termLinkUrl(l));
        window.dispatchEvent(new CustomEvent<string>(LINK_COPIED_EVENT, { detail: id }));
        return true;
      } catch {
        return false;
      }
    },
    /** Session `id` has a terminal in this page load (an ended one keeps its output until it is closed). */
    hasTerm: (id: string) => terms.has(id),
    /** Session `id`'s terminal owner, null while it has no terminal in this page load: what a display of it in another window is
     *  carried through (item 163j; windows/owner.ts). */
    terminalOwner: (id: string): TermOwner | null => terminals.ownerFor(id),
    previewHistory,
    /** Changes each time Restart starts session `id`'s terminal program again. */
    termRun: (id: string) => termRuns.get(id) ?? 0,
    /** The session whose chat has app-store key `key`. */
    byKey,
    /** The app-store chat key of session `id`'s chat, if it has one. */
    chatKey: (id: string | null) => (id ? (keys.get(id) ?? null) : null),
    /** Hook for system notifications of session chats (the app sets it). */
    setNotify(fn: ((ev: BridgeEvent) => void) | null) {
      notify = fn;
    },
    /** The person opened session `id`: what its row carried for them is seen. */
    seen,
    /** Hook for system notifications of what a session did outside its chat (the app sets it). */
    setNotifyState(fn: ((id: string, n: SessionNote) => void) | null) {
      notifyState = fn;
    },
    /** Subscribe to immediate targeted session list mutations (item 218b). */
    onMutation(fn: (m: SessionMutation) => void): () => void {
      mutationListeners.add(fn);
      return () => {
        mutationListeners.delete(fn);
      };
    },
  };
}

export type SessionsStore = ReturnType<typeof createSessions>;

let singleton: SessionsStore | null = null;
export function getSessions(): SessionsStore {
  if (!singleton) {
    const s = createSessions(getHost(), getStore, accountGroups, taskHost);
    singleton = s;
    // e2e (mock host only): drive a terminal's foreground CLI the way the shell's event will
    if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) (window as unknown as { __manutSessions?: SessionsStore }).__manutSessions = s;
    setSessionKeyLookup((id) => s.chatKey(id));
    // a folder's project, for an editor chosen for one project (code/editor.ts)
    setFolderRows(() => s.getState().list);
    // the folder of the session in view opens in the Code page's list, wherever the person is (revealOpen.ts)
    watchOpenFolder(getStore(), s);
    s.setNotify((ev) => notifySessionEvent(ev, getStore().getState()));
    s.setNotifyState((id, n) => notifySessionNote(id, n, getStore().getState()));
    onPanelReady(() => s.whenReady());
    onPendingPanelClose((daemon) => s.stopPendingKept(daemon));
  }
  return singleton;
}

export function useSessions(): SessionsState {
  const s = getSessions();
  return useSyncExternalStore(s.subscribe, s.getState, s.getState);
}
