// Wires resume.ts into the running app: at boot, put back the drafts and the SESSIONS list saved before manut
// last closed (the store puts back the bot, panel and Plans view itself, once the bot list is known); after that,
// save a fresh snapshot a moment after anything it holds changes, when the page goes away, and right before an
// update restarts manut. Nothing is saved until the boot has put the old snapshot back, so a slow start never
// overwrites it with an empty one.
import { getStore, heldDrafts, type AppState } from "../state/store";
import { getSessions, type SessionsStore } from "../sessions/sessions";
import { allDrafts, loadDrafts, onDraftChange } from "./drafts";
import { buildResume, onResumeFlush, parseResume, RESUME_KEY, type ResumeSnap, type SavedMsg } from "./resume";

const DEBOUNCE_MS = 400;
/** Kept until the next boot has consumed it, which is when that boot's own snapshot is saved, including if the updater or app crashes
 *  during installation or that boot stops before it saves. */
export const MACHINE_UPDATE_HOLD = "manut.remote-update-hold";

/** The remote updater may restart only after this durable no-continuation marker is stored. */
export function holdResumeForMachineUpdate(): () => void {
  if (!live) throw new Error("resume_not_ready");
  localStorage.setItem(MACHINE_UPDATE_HOLD, "1");
  if (localStorage.getItem(MACHINE_UPDATE_HOLD) !== "1") throw new Error("resume_not_saved");
  saveResumeNow();
  return () => { localStorage.removeItem(MACHINE_UPDATE_HOLD); };
}


let booted = false;
let live = false;
let previous: ResumeSnap | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function read(): ResumeSnap | null {
  try {
    return parseResume(localStorage.getItem(RESUME_KEY));
  } catch {
    return null;
  }
}

/** What the snapshot reads of the sessions store. */
type SnapshotSessions = Pick<SessionsStore, "getState" | "chatKey" | "savedHelperRounds" | "savedTaskLane" | "savedPlaceHeld">;

/** The snapshot of the app as it is now. The restart tests hand it a store and sessions of their own, as the page hands it the app's. */
export function snapshot(st: AppState = getStore().getState(), ss: SnapshotSessions = getSessions()): ResumeSnap {
  const list = ss.getState().list;
  const snap = buildResume(
    {
      bot: st.selectedBot,
      bots: st.bots.map((b) => b.name),
      // Settings is a window over the place it was opened from (item 326), and Settings › Updates restarts the app from inside it, so a
      // snapshot taken while it is open is of that place, which is still drawn behind it: what `back` holds, a session only while it is
      // still open, as closing the window lands (the reducer's `ui.closeSettings`, and `shown` in App.tsx).
      view: st.ui.view === "settings" ? (st.ui.back === "session" && !st.ui.session ? "chat" : st.ui.back) : st.ui.view,
      session: st.ui.session,
      panelOpen: st.ui.panelOpen,
      panelTab: st.ui.panelTab,
      runsFull: st.ui.panelMax, // the maximised panel (the key predates it)
      runId: st.ui.runId,
      // a held message (steer queue) lives only in memory: it comes back in its chat's box, never lost
      drafts: heldDrafts(st, allDrafts()),
      sessions: list.map((r) => ({
        id: r.id,
        ...(r.linkId ? { linkId: r.linkId } : {}),
        // the helper's name for the program it keeps for this row (a terminal that runs), so the next load takes it up again
        ...(r.daemon && r.view === "terminal" && (r.status === "running" || r.status === "starting") ? { daemon: r.daemon } : {}),
        agent: r.agent,
        cwd: r.cwd,
        startedAt: r.startedAt,
        view: r.view,
        ...(r.open ? { open: r.open } : {}),
        // a paused one was running before the last restart and still waits for Resume
        running: r.status === "running" || r.status === "starting" || !!r.paused,
        ...(r.daemonKept ? { daemonKept: true } : {}),
        ...(r.status === "draft" ? { draft: true } : {}),
        // an issue lane still waiting for its place keeps its message, its name and its place, so the restart puts the queue back (item 259)
        ...((q) => (q ? { queued: q } : {}))(ss.savedTaskLane(r.id)),
        // one the terminal helper keeps in its first turn holds its place again if the restart takes it up (item 259)
        ...(ss.savedPlaceHeld(r.id) ? { placeHeld: true as const } : {}),
        ...(r.status === "failed" ? { failed: true } : {}),
        ...(r.resumeFailed && r.status === "exited" ? { resumeFailed: true } : {}),
        ...(r.used ? { used: true } : {}),
        ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}),
        ...(r.error ? { error: r.error } : {}),
        ...(r.agentSession ? { agentSession: r.agentSession } : {}),
        ...(r.forkFrom ? { forkFrom: r.forkFrom } : {}),
        ...(r.account ? { account: r.account } : {}),
        ...(r.bot ? { bot: r.bot } : {}),
        ...(r.model ? { model: r.model } : {}),
        ...(r.title ? { title: r.title } : {}),
        ...(r.agentTitle ? { agentTitle: r.agentTitle } : {}),
        ...(r.modelTitle ? { modelTitle: r.modelTitle } : {}),
        ...(r.promptTitle ? { promptTitle: r.promptTitle } : {}),
        ...(r.mode ? { mode: r.mode } : {}),
        ...(r.effort ? { effort: r.effort } : {}),
        ...(r.shell ? { shell: r.shell } : {}),
        // a lane comes back in its own folder
        ...(r.lane ? { lane: r.lane } : {}),
        // a workflow's lane stays careful after a restart (src/workflows/)
        ...(r.workflow ? { workflow: r.workflow } : {}),
        // the Helpers switch stays as the person left it (item 102e)
        ...(r.helpers ? { helpers: true as const } : {}),
        // the "Kit may reach" list stays as the person left it (item 102k)
        ...(r.reach?.length ? { reach: r.reach } : {}),
        // Continue with's links both ways, and a continued chat's model still to set (item 97)
        ...(r.continuedFrom ? { continuedFrom: r.continuedFrom } : {}),
        ...(r.continuedIn ? { continuedIn: r.continuedIn } : {}),
        ...(r.modelWant ? { modelWant: r.modelWant } : {}),
        // the lanes one Ask several message started stay one job after a restart (item 102a)
        ...(r.job ? { job: r.job } : {}),
        // a helper lane stays under its lead after a restart (item 102h)
        ...(r.helperOf ? { helperOf: r.helperOf } : {}),
        // and a lead's rounds open when the app closed come back held, for the person's press (item 102j-2)
        ...((hr) => (hr ? { helperRounds: hr } : {}))(ss.savedHelperRounds(r.id)),
      })),
      messages: (id) => {
        const key = ss.chatKey(id);
        const chat = key ? st.chats[key] : undefined;
        return chat?.messages as SavedMsg[] | undefined;
      },
    },
    Date.now(),
  );
  // no bot list (the bridge is not up): keep the bot, panel and drafts the last snapshot had
  if (st.bots.length === 0 && previous) {
    const { bot, panelOpen, panelTab, runsFull, runId } = previous;
    return { ...snap, bot, panelOpen, panelTab, runsFull, runId, drafts: { ...previous.drafts, ...snap.drafts } };
  }
  return snap;
}

/** Write the snapshot now and return the text written, or null when nothing was (not live yet, no storage, or full: the next change
 *  tries again). */
function writeSnapshot(): string | null {
  if (!live) return null;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  try {
    const snap = snapshot();
    const text = JSON.stringify(snap);
    localStorage.setItem(RESUME_KEY, text);
    previous = snap;
    return text;
  } catch {
    return null;
  }
}

/** Write the snapshot now (the update button calls this right before it restarts manut). */
export function saveResumeNow(): void {
  writeSnapshot();
}

function schedule(): void {
  if (!live || timer) return;
  timer = setTimeout(() => {
    timer = null;
    saveResumeNow();
  }, DEBOUNCE_MS);
}

/** Before the store has resumed the snapshot cannot be written whole (it would hold the store's empty start), but the issue lanes the
 *  restore put back may start in that time, and the old snapshot still calls them waiting: a crash then would start each a second time,
 *  or bring back a lane the person closed (item 259). So the lanes whose wait has ended leave the old snapshot's queue, and nothing else
 *  of it is rewritten. A lane that does not wait any more keeps its row as the plain draft it is when its turn comes, and a lane that is
 *  gone leaves altogether. */
function forgetEndedWaits(): void {
  const old = previous;
  if (!old) return;
  const ss = getSessions();
  const listed = new Set(ss.getState().list.map((r) => r.id));
  let ended = false;
  const sessions = old.sessions.flatMap((s) => {
    if (!s.queued || ss.savedTaskLane(s.id)) return [s];
    ended = true;
    if (!listed.has(s.id)) return [];
    const { queued: _, ...rest } = s;
    return [rest];
  });
  if (!ended) return;
  try {
    const next = { ...old, sessions };
    localStorage.setItem(RESUME_KEY, JSON.stringify(next));
    previous = next;
  } catch {
    /* the whole snapshot, once the store has resumed, says it */
  }
}

/** What the queue of issue lanes calls ahead of the snapshot's delay when a lane's wait ends (item 259). It is set right after the
 *  restore, not once the store has resumed: the first lanes start as soon as this Mac's limit is read, and the store waits for the bridge
 *  to connect and for every bot's chat, which can take long or not end, while a lane's start waits for neither. */
function flushNow(): void {
  if (live) saveResumeNow();
  else forgetEndedWaits();
}

/** Once per page load, before the app renders. */
export function bootResume(): void {
  if (booted) return;
  booted = true;
  previous = read();
  // whether the update marker made this boot start nothing, so that its removal is owed once this boot's own snapshot is saved
  let manual = false;
  if (previous) {
    loadDrafts(previous.drafts);
    // A remote restart restores each running row as paused; no agent, terminal or folder chat starts by itself.
    try { manual = localStorage.getItem(MACHINE_UPDATE_HOLD) === "1"; } catch { manual = true; }
    getSessions().restore(previous.sessions, manual, previous.at);
  } else {
    getSessions().restore([]);
  }
  // the lanes the restore put back may start from here on, and each asks for the snapshot when its wait ends
  onResumeFlush(flushNow);
  void getStore().resumed.then(() => {
    live = true;
    getStore().subscribe(schedule);
    getSessions().subscribe(schedule);
    onDraftChange(schedule);
    window.addEventListener("beforeunload", saveResumeNow);
    window.addEventListener("pagehide", saveResumeNow);
    const text = writeSnapshot();
    // The old snapshot still holds the waiting issue lanes' queue (item 259), which an ordinary boot starts by itself, and a manual
    // boot puts none of it back. The marker that made this boot start nothing goes only once this boot's own snapshot, which no longer
    // holds that queue, is in storage and read back: a boot that stops before that, or whose storage refuses the write, leaves the
    // marker for the next boot, which then starts nothing either.
    if (manual && text !== null) {
      try {
        if (localStorage.getItem(RESUME_KEY) === text) localStorage.removeItem(MACHINE_UPDATE_HOLD);
      } catch { /* A later boot stays conservative. */ }
    }
  });
}
