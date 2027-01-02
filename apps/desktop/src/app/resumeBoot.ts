// Wires resume.ts into the running app: at boot, put back the drafts and the SESSIONS list saved before manut
// last closed (the store puts back the bot, panel and Plans view itself, once the bot list is known); after that,
// save a fresh snapshot a moment after anything it holds changes, when the page goes away, and right before an
// update restarts manut. Nothing is saved until the boot has put the old snapshot back, so a slow start never
// overwrites it with an empty one.
//
// Item 218: in the desktop app the SESSIONS list is held and saved by the app's process (`coreSessions.ts`). The boot reads it
// from there before it restores, and each snapshot then sends the list to the core and keeps only the view in this page's storage
// (`viewOnly`). A core that does not answer at boot, or refuses a save, leaves the list in the snapshot for the rest of the page's
// life, as before; the next boot restores from whichever of the two is newer (`joinResume`).
import { getStore, heldDrafts, type AppState, type PendingThreadRestore } from "../state/store";
import { getSessions, type SessionMutation, type SessionsStore } from "../sessions/sessions";
import type { SessionRec } from "../sessions/agents";
import type { SessionCommand } from "../sessions/sessionTable.gen";
import { ownOf } from "../lib/safeKey";
import { allDrafts, allUnsentWords, leftOutKeys, loadDrafts, onDraftChange, otherDrafts, type KeptBoxes } from "./drafts";
import { draftShop, shopOf } from "./draftScope";
import {
  canonicalizeChatCharacters,
  canonicalizeDraftMap,
  canonicalizeKeptBoxes,
  canonicalizeLeftOut,
  durableThreadId,
  isPreparedThreadId,
  onDurableThreadChange,
} from "./durableThreads";
import { clearChatCharacters, exportAllChatCharacters, loadAllChatCharacters, onChatCharacterChange } from "../runtime/characters";
import { buildResume, joinResume, leavesListToCore, onResumeFlush, parseResume, RESUME_KEY, viewOnly, type ResumeSnap, type SavedSession } from "./resume";
import { readCoreSessions, shellCoreSessions, type CoreSessionsPort } from "./coreSessions";

const DEBOUNCE_MS = 400;
/** Kept until the next boot has consumed it, which is when that boot's own snapshot is saved, including if the updater or app crashes
 *  during installation or that boot stops before it saves. */
export const MACHINE_UPDATE_HOLD = "manut.remote-update-hold";

/** The remote updater may restart only after this durable no-continuation marker is stored. */
export function holdResumeForMachineUpdate(): () => void {
  if (!live) throw new Error("resume_not_ready");
  localStorage.setItem(MACHINE_UPDATE_HOLD, "1");
  if (localStorage.getItem(MACHINE_UPDATE_HOLD) !== "1") throw new Error("resume_not_saved");
  if (core?.mutate) void toCoreCommand(core, { kind: "set_hold", hold: true });
  saveResumeNow();
  return () => {
    localStorage.removeItem(MACHINE_UPDATE_HOLD);
    if (core?.mutate) void toCoreCommand(core, { kind: "set_hold", hold: false });
  };
}


let booted = false;
let live = false;
let previous: ResumeSnap | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The core that holds the SESSIONS list (item 218), or null while the snapshot holds it (no shell, or the core failed). */
let core: CoreSessionsPort | null = null;
/** The core did not answer at boot and the snapshot says it leaves its list to the core: this page does not know the list, so it
 *  restores and saves the view alone and never writes a list of its own (CodeRabbit on #422). */
let listUnknown = false;
/** The list the core last confirmed, as JSON, so a snapshot whose list has not changed sends nothing. */
let confirmed: string | null = null;
/** The saves to the core, one at a time and in order, so an older list never lands after a newer one. */
let saving: Promise<boolean> = Promise.resolve(true);
/** The newest `at` this page has seen or made: the core's list, the stored snapshot, or the last snapshot built. The next `at` is
 *  past it, so the ordering the core keeps its list by advances across reloads and a clock that moved backward. */
let atFloor = 0;

function raw(): string | null {
  try {
    return localStorage.getItem(RESUME_KEY);
  } catch {
    return null;
  }
}

function read(): ResumeSnap | null {
  return parseResume(raw());
}

/** The core refused a save, or could not be reached: the snapshot keeps the whole list again, from now on in this page. */
function fallBack(): void {
  core = null;
  confirmed = null;
  try {
    if (previous) localStorage.setItem(RESUME_KEY, JSON.stringify(previous));
  } catch {
    /* the next change tries again */
  }
}

/** Send `snap`'s sessions to the core after any save still on its way. Resolves true once the core holds them. */
function toCore(port: CoreSessionsPort, snap: ResumeSnap): Promise<boolean> {
  const list = JSON.stringify(snap.sessions);
  saving = saving.then(async () => {
    if (core !== port) return false;
    if (list === confirmed) return true;
    try {
      await port.save(snap.at, snap.sessions);
      confirmed = list;
      return true;
    } catch {
      if (core === port) fallBack();
      return false;
    }
  });
  return saving;
}

/** Keep `snap`: its sessions in the core when the core holds the list, and the rest (or all of it) in this page's storage. Returns
 *  the text stored and, when the core holds the list, whether the core took it; null when the storage refused. */
function put(snap: ResumeSnap): { text: string; saved: Promise<boolean> | null } | null {
  const port = core;
  let saved: Promise<boolean> | null = null;
  if (port) {
    const whole = toCore(port, snap);
    // The whole snapshot stays in storage while the core's save is on its way, so a page that goes before the core has the list loses
    // nothing; the view alone replaces it once the core holds this very list and no newer snapshot has been kept since.
    saved = whole.then((ok) => {
      if (ok && previous === snap) {
        try {
          if (localStorage.getItem(RESUME_KEY) === JSON.stringify(snap)) localStorage.setItem(RESUME_KEY, JSON.stringify(viewOnly(snap)));
        } catch {
          /* the whole snapshot stays, which the next boot reads as newer than the core's list */
        }
      }
      return ok;
    });
  }
  try {
    localStorage.setItem(RESUME_KEY, JSON.stringify(port ? snap : listUnknown ? viewOnly(snap) : snap));
    previous = snap;
    return { text: JSON.stringify(port ? viewOnly(snap) : listUnknown ? viewOnly(snap) : snap), saved };
  } catch {
    return null;
  }
}

/** Send one targeted mutation to the core immediately (item 218b), serialized with snapshot saves so commands and snapshots
 *  never land out of order and the 400 ms debounce loss window is closed. */
function toCoreCommand(port: CoreSessionsPort, command: SessionCommand): Promise<boolean> {
  if (!port.mutate) return Promise.resolve(false);
  const mutate = port.mutate;
  const at = (atFloor = Math.max(Date.now(), atFloor + 1));
  saving = saving.then(async () => {
    if (core !== port) return false;
    try {
      await mutate(at, command);
      confirmed = null;
      return true;
    } catch {
      if (core === port) fallBack();
      return false;
    }
  });
  return saving;
}

/** Serialize one `SessionRec` into the saved record shape kept by the core (`sessions.json`) and snapshots. */
function savedSessionOf(r: SessionRec, ss: SnapshotSessions): SavedSession {
  return {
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
    // and at its workflow's own level, under the project's dial (item 273)
    ...(r.workflow && r.workflowLevel ? { workflowLevel: r.workflowLevel } : {}),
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
  };
}

/** Handle one immediate session mutation emitted by `sessions.ts` (item 218b). */
function onSessionMutation(m: SessionMutation): void {
  const port = core;
  if (!port?.mutate) return;
  if (m.kind === "remove") {
    void toCoreCommand(port, { kind: "remove", id: m.id });
    return;
  }
  if (m.kind === "move") {
    void toCoreCommand(port, { kind: "move", id: m.id, to: m.to, after: m.after });
    return;
  }
  const ss = getSessions();
  const r = ss.getState().list.find((x) => x.id === m.id);
  if (!r) return;
  const base = savedSessionOf(r, ss);
  const key = ss.chatKey(r.id);
  const msgs = key ? getStore().getState().chats[key]?.messages : undefined;
  const record: SavedSession = msgs?.length
    ? { ...base, messages: msgs.slice(-40).map((msg) => ({ id: msg.id, role: msg.role, text: msg.text.slice(0, 4_000), ts: msg.ts })) }
    : base;
  void toCoreCommand(port, { kind: "upsert", record: record as unknown as Record<string, unknown> });
}

/** What the snapshot reads of the sessions store. */
type SnapshotSessions = Pick<SessionsStore, "getState" | "chatKey" | "savedHelperRounds" | "savedTaskLane" | "savedPlaceHeld">;

/** The snapshot of the app as it is now. The restart tests hand it a store and sessions of their own, as the page hands it the app's. */
export function snapshot(
  st: AppState = getStore().getState(),
  ss: SnapshotSessions = getSessions(),
  deferred: PendingThreadRestore | null = getStore().pendingThreadRestore?.() ?? null,
): ResumeSnap {
  const list = ss.getState().list;
  // Settings is a window over the app (item 326b), so restarting from inside it returns to the place behind the window
  // using the same rule App.tsx uses to keep that place mounted behind the dialog.
  const view =
    st.ui.view === "settings"
      ? (st.ui.under ?? (st.ui.back === "session" && !st.ui.session ? "chat" : st.ui.back))
      : st.ui.view;
  const shop = draftShop();
  const resolvedThread = durableThreadId(shop, st.selectedBot, st.ui.thread);
  // a held message (steer queue) lives only in memory: it comes back in its chat's box, never lost
  const drafts = canonicalizeDraftMap(shop, heldDrafts(st, allDrafts()));
  const leftOut = canonicalizeLeftOut(shop, leftOutKeys()).filter((k) => Object.hasOwn(drafts, k));
  const unsent = canonicalizeDraftMap(shop, allUnsentWords());
  const rawOthers = otherDrafts();
  const others = Object.fromEntries(
    Object.entries(rawOthers).map(([otherShop, boxes]) => [otherShop, canonicalizeKeptBoxes(otherShop, boxes)]),
  );
  const rawChatChars = exportAllChatCharacters();
  const chatCharacters = Object.fromEntries(
    Object.entries(rawChatChars)
      .map(([charShop, bindings]) => [charShop, canonicalizeChatCharacters(charShop, bindings)] as const)
      .filter(([, bindings]) => Object.keys(bindings).length > 0),
  );
  const snap = buildResume(
    {
      bot: st.selectedBot,
      bots: st.bots.map((b) => b.name),
      view,
      thread: resolvedThread,
      session: st.ui.session,
      panelOpen: st.ui.panelOpen,
      panelTab: st.ui.panelTab,
      runsFull: st.ui.panelMax, // the maximised panel (the key predates it)
      runId: st.ui.runId,
      drafts,
      leftOut,
      unsent,
      // the drafts above are the open workspace's, and the other workspaces keep theirs apart (item 361)
      shop,
      others,
      ...(Object.keys(chatCharacters).length ? { chatCharacters } : {}),
      sessions: list.map((r) => savedSessionOf(r, ss)),
      messages: (id) => {
        const key = ss.chatKey(id);
        const chat = key ? st.chats[key] : undefined;
        return chat?.messages;
      },
    },
    (atFloor = Math.max(Date.now(), atFloor + 1)),
  );
  // no bot list (the bridge is not up): keep the bot, own chat, panel and drafts the last snapshot had
  if (st.bots.length === 0 && previous) {
    const { bot, thread, panelOpen, panelTab, runsFull, runId } = previous;
    // With no team to filter by, `buildResume` has left every member's words out (its `keep`), and `otherDrafts` does not write the open
    // workspace's, so what the last snapshot kept for this workspace is the only copy to write. It kept them under `drafts` when it was
    // written with this workspace open, or with none known (what is filed under none goes to the first workspace shown), and in its box
    // among the `others` when another was open. The last workspace's words are never this one's: a team that is empty because another
    // workspace was just opened must not take them (item 361). What a snapshot kept under none belongs to the first workspace shown, which
    // the draft store has taken it into (`shopOf("")`): once the person has moved on from that workspace, within the 400 ms this write waits,
    // those words are still its, and the store lists them among the others. Until a workspace is known they are written as they were.
    const adopter = shopOf("");
    // The saved own chat belongs to `previous.shop`, or to the first workspace that adopts an unfiled snapshot; another workspace must not inherit it.
    const sameShopForThread = previous.shop ? previous.shop === snap.shop : adopter === "" || adopter === snap.shop;
    const prevThread = durableThreadId(previous.shop ?? snap.shop, bot, thread);
    const own: KeptBoxes | undefined = previous.shop
      ? previous.shop === snap.shop
        ? previous
        : snap.shop
          ? ownOf(previous.others ?? {}, snap.shop)
          : undefined
      : adopter === "" || adopter === snap.shop
        ? previous
        : undefined;
    const mergedDrafts = { ...own?.drafts, ...snap.drafts };
    // a mark means something only beside its draft
    const mergedLeftOut = [...new Set([...(own?.leftOut ?? []), ...(snap.leftOut ?? [])])].filter((k) => Object.hasOwn(mergedDrafts, k));
    const mergedUnsent = { ...own?.unsent, ...snap.unsent };
    return {
      ...snap,
      bot,
      ...(snap.view === "chat" && bot && prevThread && sameShopForThread ? { thread: prevThread } : {}),
      panelOpen,
      panelTab,
      runsFull,
      runId,
      drafts: mergedDrafts,
      ...(mergedLeftOut.length ? { leftOut: mergedLeftOut } : {}),
      ...(Object.keys(mergedUnsent).length ? { unsent: mergedUnsent } : {}),
    };
  }
  // If startup could not verify the saved own chat due to a transient shops.list or thread.list error, keep Home visible
  // in UI while preserving the saved selection in the snapshot until the person navigates away or a later read confirms absence.
  if (
    st.bots.length > 0 &&
    view === "home" &&
    deferred &&
    !isPreparedThreadId(deferred.thread) &&
    st.bots.some((b) => b.name === deferred.bot)
  ) {
    return {
      ...snap,
      view: "chat",
      bot: deferred.bot,
      thread: deferred.thread,
      ...(deferred.shop ? { shop: deferred.shop } : {}),
    };
  }
  return snap;
}

/** Write the snapshot now and return the text written, with whether the core took the list when it holds it, or null when nothing
 *  was (not live yet, no storage, or full: the next change tries again). */
function writeSnapshot(): ReturnType<typeof put> {
  if (!live) return null;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  try {
    return put(snapshot());
  } catch {
    return null;
  }
}

/** Write the snapshot now (the update button calls this right before it restarts manut). */
export function saveResumeNow(): void {
  writeSnapshot();
}

/** `snap` with none of its draft parts: no drafts, no marks, no unsent files' words, no other workspace's boxes. The workspace it names
 *  stays, as it holds no words and says only which workspace was open. */
function withoutDrafts<T extends ResumeSnap>(snap: T): T {
  const { leftOut: _l, unsent: _u, others: _o, chatCharacters: _c, ...rest } = snap;
  return { ...rest, drafts: {} } as T;
}

/** A deliberate sign-out (item 377, app/signOutClear.ts): the restart snapshot keeps no draft from before it. The draft parts leave the copy
 *  kept here for a team that is empty (`previous`, which `snapshot` would otherwise write again) and the copy in storage, at once and before
 *  the page is live too, and a live page then writes a whole new snapshot, so a quit in the next moment brings none of them back. Every other
 *  field of the stored copy is left as it was: the sessions, the view, and the marker of a machine update. */
export function forgetResumeDrafts(): void {
  clearChatCharacters();
  if (previous) previous = withoutDrafts(previous);
  let stored: unknown = null;
  try {
    stored = JSON.parse(raw() ?? "null");
  } catch {
    // one that cannot be read is read as none by a boot too
  }
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    try {
      localStorage.setItem(RESUME_KEY, JSON.stringify(withoutDrafts(stored as ResumeSnap)));
    } catch {
      // A copy that takes less room than the one it replaces does not run out of room, so this storage refuses writes: the copy goes whole
      // rather than keep its drafts for the next boot. Refused as well, it stays as it was.
      try {
        localStorage.removeItem(RESUME_KEY);
      } catch {
        /* nothing more can be done with a storage that refuses both */
      }
    }
  }
  if (live) saveResumeNow();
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
  // a storage that refuses leaves it to the whole snapshot, once the store has resumed
  put({ ...old, sessions });
}

/** What the queue of issue lanes calls ahead of the snapshot's delay when a lane's wait ends (item 259). It is set right after the
 *  restore, not once the store has resumed: the first lanes start as soon as this Mac's limit is read, and the store waits for the bridge
 *  to connect and for every bot's chat, which can take long or not end, while a lane's start waits for neither. */
function flushNow(): void {
  if (live) saveResumeNow();
  else forgetEndedWaits();
}

/** Once per page load, before the app renders. In the desktop app it first reads the core's list (item 218) and returns the
 *  promise of the restore, which the page waits for before it draws; with no core it restores at once and returns nothing. */
export function bootResume(port: CoreSessionsPort | null = shellCoreSessions()): Promise<void> | undefined {
  if (booted) return;
  booted = true;
  if (!port) {
    restoreFrom(read());
    return;
  }
  return readCoreSessions(port).then((got) => {
    // a core that answered holds the list from here on; one that did not leaves it in the snapshot, as before item 218
    if (got) {
      core = port;
      atFloor = Math.max(atFloor, got.at);
    }
    // a snapshot that leaves its list to a core that did not answer holds no sessions, which is not the same as none
    listUnknown = !got && leavesListToCore(raw());
    restoreFrom(got ? joinResume(raw(), got) : read());
  });
}

function restoreFrom(snap: ResumeSnap | null): void {
  previous = snap;
  if (snap) atFloor = Math.max(atFloor, snap.at);
  // whether the update marker made this boot start nothing, so that its removal is owed once this boot's own snapshot is saved
  let manual = false;
  if (previous) {
    // the workspace that was open, and what the others keep, come back with them: the list that says which workspace is open is read later
    loadDrafts(previous.drafts, previous.leftOut, previous.unsent, { shop: previous.shop, others: previous.others });
    if (previous.chatCharacters) loadAllChatCharacters(previous.chatCharacters);
    // A remote restart restores each running row as paused; no agent, terminal or folder chat starts by itself.
    try { manual = localStorage.getItem(MACHINE_UPDATE_HOLD) === "1"; } catch { manual = true; }
    if (listUnknown) getSessions().restore(previous.sessions, manual, previous.at, false);
    else getSessions().restore(previous.sessions, manual, previous.at);
  } else {
    if (listUnknown) getSessions().restore([], false, undefined, false);
    else getSessions().restore([]);
  }
  // item 218b: persist targeted session mutations immediately via `core_session_command`, closing the 400 ms debounce loss window
  getSessions().onMutation?.(onSessionMutation);
  // the lanes the restore put back may start from here on, and each asks for the snapshot when its wait ends
  onResumeFlush(flushNow);
  void getStore().resumed.then(() => {
    live = true;
    getStore().subscribe(schedule);
    getSessions().subscribe(schedule);
    onDraftChange(schedule);
    onDurableThreadChange(schedule);
    onChatCharacterChange(schedule);
    window.addEventListener("beforeunload", saveResumeNow);
    window.addEventListener("pagehide", saveResumeNow);
    const written = writeSnapshot();
    // The old snapshot still holds the waiting issue lanes' queue (item 259), which an ordinary boot starts by itself, and a manual
    // boot puts none of it back. The marker that made this boot start nothing goes only once this boot's own snapshot, which no longer
    // holds that queue, is in storage and read back: a boot that stops before that, or whose storage refuses the write, leaves the
    // marker for the next boot, which then starts nothing either. When the core holds the list (item 218), the core must have taken
    // this boot's list too: a save it refused writes the whole snapshot again, which is not the text read back, and the marker stays.
    if (manual && written) {
      const drop = () => {
        try {
          if (localStorage.getItem(RESUME_KEY) === written.text) {
            localStorage.removeItem(MACHINE_UPDATE_HOLD);
            if (core?.mutate) void toCoreCommand(core, { kind: "set_hold", hold: false });
          }
        } catch { /* A later boot stays conservative. */ }
      };
      if (written.saved) void written.saved.then((ok) => ok && drop());
      // a boot that never read the core's list wrote only the view, so the core still holds the old queue and the marker stays
      else if (!listUnknown) drop();
    }
  });
}
