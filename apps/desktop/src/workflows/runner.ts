// Workflows at work (item 77b): the folder read, the runs started and walked step by step, their history kept, and the clock that
// starts a workflow at its time.
//
// A run is a lane. It starts the way a person's own lane starts (`startWorkflowLane` in sessions.ts: the same draft and first
// message, so it has a branch and a folder of its own and shows in the Lanes band), with step 1 as its first message. When that
// step's turn ends done, the next step goes, as the person's own next message would (`send`), to the end. It never answers an
// ask: an ask in any step is the person's, on its card and in Needs you as always, and the run waits there, because the turn has
// not ended. A turn that fails, one the person stops, the agent ending and the lane being closed each end the run. One run of a
// workflow at a time. While Settings › Workflows is off nothing runs, nothing is scheduled, and a run going when it is turned off
// finishes its turn and stops.
//
// Item 91: a run starts only from what the person allowed (allow.ts). Every way a run starts (the clock, Run now, the palette,
// which presses Run now) goes through `begin`, which reads the folder's file as it is now and starts nothing unless its exact
// text is the one the person allowed. The steps the run sends are the ones parsed from that same text. When it is not, the run
// is kept as skipped with why, and the card says it. The project is asked of the shell at Allow and again before every run
// (host.ts `project`): the top folder of a git repository, written as its real path, never the home folder, a disk's top or a
// folder that holds them or the app's own. The lane is started in that real path, and a run whose lane could not have a branch
// and folder of its own does not start (`startWorkflowLane` answers `no_lane`, having started no agent).
//
// Item 114: a run the clock starts makes its lane with nobody there, as the app's own doing. The shell then reads the project's
// own git config first, as the automatic pull does (src-tauri/src/lane.rs `make_with`, `unattended`), and makes nothing while it
// names a program git would run or another address to fetch from: the run is kept as skipped (`config`, the setting as its
// detail) and the card says it. Run now is the person's own press, and its lane is made as one they start from the chat box.
//
// Item 109: a webhook's delivery (hooks.ts) starts a run through the same `begin`, as `by: "webhook"`: nobody pressed anything,
// so its lane is made as the app's own doing, and only while the file is exactly the text allowed and names that delivery's
// event as its `webhook`. Nothing of the delivery reaches the agent: the steps sent are the allowed ones. A delivery is taken at
// most once (`noteDelivery` before anything starts), and one that comes while the workflow runs is kept as skipped, "Its last
// run was still going", as a time that comes then is.
//
// Item 273: a step may wait for the person (`ask`), wait a while (`wait`) or choose the next step from the agent's last answer
// (`if`, file.ts). `advance` walks from a finished step to the next message, ask or wait, passing each `if` on the way; every
// jump goes forward, so it sees each step at most once. While a run waits it has no turn going: a turn the person starts in its
// lane meanwhile is theirs, and its end does not move the run. An ask is never answered by the app: only the person's Go on
// (`answerAsk`) sends the next step, and End the run ends it. A wait ends at the clock's next look after its time, only while the
// app is open (item 272 keeps a run across a restart). Stop after this step, and Workflows turned off, end a waiting run at once,
// since there is no turn to finish.
// Item 235: the allowances are the shell's (allow.ts): `begin` asks the shell for them each time, after the run holds its place,
// and Allow and Stop allowing ask the shell to change them. Those the page kept in its web storage before are dropped unread, and
// the page says once that the workflows allowed before must be allowed again. A workflow's lane is made only from the folder
// its run checked: the shell looks again once git has made the lane's folder, and a folder swapped for a link meanwhile makes no
// lane (`swapped`, kept as skipped with why).
import { readStorage as read } from "../lib/storage";
import { useSyncExternalStore } from "react";
import { chatAgents, offeredAgents, type AgentId } from "../sessions/agents";
import { getSessions, type SessionsStore } from "../sessions/sessions";
import type { ChatEvent } from "../sessions/host";
import { getStore, type Store } from "../state/store";
import { t as tr } from "../i18n";
import { readFolder, type Step, type Workflow, type WorkflowFile } from "./file";
import { clockStep, TICK_MS } from "./schedule";
import { allowancesOf, askAgain, clearAskAgain, dropWebAllowances, standingOf, type Allowances } from "./allow";
import { detailOf, keepRuns, parseRuns, settleLeftovers, type BlockWhy, type EndWhy, type RunRec, type RunState } from "./history";
import { setWorkflowSettings, workflowSettings } from "./settings";
import { getWorkflowsHost, readProjectCheck, type AllowAnswer, type AllowWhy, type FolderState, type ProjectCheck, type WorkflowsHost } from "./host";
import {
  bindingOf,
  hookKind,
  HOOKS_MAX,
  markListed,
  newGitHubSecret,
  newHookAsk,
  newHookId,
  noteDelivery,
  provideHookDesk,
  readHookBindings,
  saveHookBindings,
  stripeSecretOk,
  type HookAnswer,
  type HookBindings,
  type HookDelivery,
  type HookDesk,
  type HookEvent,
  type HookRoad,
} from "./hooks";

/** What a run needs of the sessions store: the very calls a person's own lane goes through. */
type WorkflowSessions = Pick<SessionsStore, "getState" | "subscribe" | "loadAgents" | "startWorkflowLane" | "send" | "chatKey" | "onChatEvent">;

/** A run going now. `steps` are the workflow's as it started, so a file changed meanwhile does not change a run half done. */
export interface LiveRun {
  run: string;
  /** the lane's session, once made */
  session: string | null;
  /** the step being worked on, 0-based; -1 before the lane starts */
  step: number;
  steps: Step[];
  /** item 273: the run is on an `ask` step, waiting for the person's Go on, or on a `wait` step until `until` */
  waiting?: { kind: "ask" } | { kind: "wait"; until: number };
  /** stop when this step's turn ends: the person asked, or Workflows was turned off */
  stopAfter?: "person" | "off";
  /** its project is being checked or its lane made: a session that goes meanwhile is the start's to settle, not a closed lane */
  starting?: boolean;
}

export interface WorkflowsState {
  folder: { path: string; state: FolderState | "loading"; more: number };
  files: WorkflowFile[];
  /** every workflow's kept runs, newest first */
  runs: RunRec[];
  /** the run going now, by workflow file */
  live: Record<string, LiveRun>;
  /** what the person allowed, by workflow file, as the shell keeps it (allow.ts) */
  allowed: Allowances;
  /** why the last run asked for did not start, by workflow file, whichever way it was asked for; cleared when one starts */
  refused: Record<string, RunRefusal>;
  /** item 109: which webhook address starts which workflow file (hooks.ts) */
  hooks: HookBindings;
  /** item 235: allowances the page kept in its web storage were dropped, and the person is still to be told why the workflows
   *  they allowed wait to be allowed again */
  askAgain: boolean;
}

/** Why a run did not start. `off`, `running` and `unreadable` are Run now's own, and `unkept` Allow's and Stop allowing's (the
 *  shell could not change its record); the rest are kept in the history too. */
export type RunRefusal = "off" | "running" | "unreadable" | "unkept" | BlockWhy;

/** Why Allow did not record an allowance: the file is not the text the page showed, its project is not one a run may start in,
 *  or the shell could not keep it. */
export type AllowRefusal = AllowWhy;

/** Why the card could not make or change a webhook address (item 109): the relay's answer, or the page's own reason. */
export type HookRefusal = Exclude<HookAnswer, "kept"> | "not_allowed" | "no_webhook" | "exists" | "bad_secret" | "gone" | "binding_save_failed";

/** What making an address, or a new secret for one, came to. `secret` is GitHub's, to show once; a Stripe address has none
 *  yet, and waits for the person to paste Stripe's. `ask`, for a new secret only, is the version it was kept under, which
 *  the page that shows it confirms (item 109b). */
export type HookMade = { ok: true; id: string; secret: string | null; ask?: string } | { ok: false; why: HookRefusal };

const RUNS_KEY = "manut.workflows.runs";
const CLOCK_KEY = "manut.workflows.clock";
const SEEN_KEY = "manut.workflows.seen";

function write(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* no storage: the history holds for this run of the app */
  }
}
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface WorkflowDeps {
  sessions: () => WorkflowSessions;
  store: () => Pick<Store, "getState" | "dispatch">;
  host?: WorkflowsHost;
  now?: () => number;
  /** How long a run waits for the shell's record and its project check, in ms (`SHELL_WAIT_MS`; tests shorten it). */
  shellWait?: number;
}

/** Item 235: the longest a run waits for the shell to answer `allowed` or `project`. The shell takes its record's lock for at
 *  most 5 seconds and its project check runs one short git read, so an answer later than this is a shell that will not answer:
 *  the run is then refused as if the shell had said no, rather than holding its place, and saying `running`, until the app is
 *  started again. */
export const SHELL_WAIT_MS = 15_000;

/** `p`, or a rejection once `ms` have passed without its answer. The timer is cleared either way, so none outlives the wait. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the shell did not answer in time")), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export function createWorkflows(deps: WorkflowDeps) {
  const now = deps.now ?? Date.now;
  const host = deps.host ?? getWorkflowsHost();
  const shellWait = deps.shellWait ?? SHELL_WAIT_MS;
  /** When this run of the app began: a time due before it was missed while the app was not open. */
  const loadedAt = now();
  const listeners = new Set<() => void>();
  // what an app from before item 235 kept in web storage allows nothing, and goes before anything is read
  dropWebAllowances();
  let state: WorkflowsState = {
    folder: { path: "", state: "loading", more: 0 },
    files: [],
    runs: settleLeftovers(parseRuns(read(RUNS_KEY)), loadedAt),
    live: {},
    // the shell's record is read with the folder (`refresh`); until then nothing is allowed
    allowed: {},
    refused: {},
    hooks: readHookBindings(),
    askAgain: askAgain(),
  };
  let seq = 0;
  const set = (patch: Partial<WorkflowsState>) => {
    state = { ...state, ...patch };
    for (const l of [...listeners]) l();
  };

  // ---- history ------------------------------------------------------------------------------

  const saveRuns = (runs: readonly RunRec[]) => {
    const kept = keepRuns(runs, workflowSettings().skippedKept);
    write(RUNS_KEY, JSON.stringify(kept));
    set({ runs: kept });
  };
  const addRun = (r: RunRec) => saveRuns([r, ...state.runs]);
  const patchRun = (id: string, p: Partial<RunRec>) => saveRuns(state.runs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const newId = () => `w${(++seq).toString(36)}-${now().toString(36)}`;

  // ---- the folder ---------------------------------------------------------------------------

  /** When the app first saw each file: a schedule's times before then were never that workflow's. */
  const readSeen = (): Record<string, number> => {
    try {
      const v: unknown = JSON.parse(read(SEEN_KEY) ?? "{}");
      return v && typeof v === "object" ? (v as Record<string, number>) : {};
    } catch {
      return {};
    }
  };
  const noteSeen = (files: readonly WorkflowFile[]) => {
    const was = readSeen();
    const next: Record<string, number> = {};
    for (const f of files) next[f.file] = typeof was[f.file] === "number" ? was[f.file] : now();
    write(SEEN_KEY, JSON.stringify(next));
    return next;
  };

  /** What the person allowed, as the shell keeps it now (item 235). A record the shell cannot read, or no answer within
   *  `shellWait`, allows nothing. */
  const readAllowed = async (): Promise<Allowances> => {
    try {
      return allowancesOf(await within(host.allowed(), shellWait));
    } catch {
      return {};
    }
  };

  /** Read the folder again, and the shell's allowances with it. A file that cannot be read is listed with why, and nothing is
   *  written there. Says whether the folder was read: when it was not, the files listed are the last read's. */
  const refresh = async (): Promise<boolean> => {
    try {
      const f = await host.read();
      const files = readFolder(f.files);
      noteSeen(files);
      // an allowance put in the page's web storage since is dropped unread too, and the person told (item 235)
      dropWebAllowances();
      const allowed = await readAllowed();
      set({ folder: { path: f.path, state: f.state, more: f.more }, files, allowed, hooks: readHookBindings(), askAgain: askAgain() });
      return true;
    } catch {
      set({ folder: { ...state.folder, state: "unreadable" } });
      return false;
    }
  };

  const workflowOf = (file: string): Workflow | null => {
    const f = state.files.find((x) => x.file === file);
    return f && "workflow" in f ? f.workflow : null;
  };

  // ---- a run --------------------------------------------------------------------------------

  /** Run `runId` ended (once: a later end of the same run changes nothing). Skipped: it started nothing after all. */
  const endRun = (runId: string, end: Exclude<RunState, "running">, why?: EndWhy | BlockWhy, detail?: string) => {
    const hit = Object.entries(state.live).find(([, l]) => l.run === runId);
    if (!hit) return;
    const live = { ...state.live };
    delete live[hit[0]];
    set({ live });
    patchRun(runId, { state: end, ...(why ? { why } : {}), ...(detail ? { detail: detailOf(detail) } : {}), ...(end === "skipped" ? { reached: 0 } : {}), ended: now() });
  };

  /** The shell's word on `project` now; no answer within `shellWait`, or one this page does not know, allows nothing. */
  const checkProject = async (project: string): Promise<ProjectCheck> => {
    try {
      return readProjectCheck(await within(host.project(project), shellWait));
    } catch {
      return { why: "unchecked" };
    }
  };

  const setLive = (file: string, l: LiveRun) => set({ live: { ...state.live, [file]: l } });

  /** Says on `file`'s card why the last run asked for did not start (null: it started, so nothing is said). */
  const setRefused = (file: string, why: RunRefusal | null) => {
    if ((state.refused[file] ?? null) === why) return;
    const refused = { ...state.refused };
    if (why) refused[file] = why;
    else delete refused[file];
    set({ refused });
  };

  /** A run of `wf` that did not start, kept as skipped with why and said on its card. `event`: the webhook's (item 109). */
  const skip = (wf: Workflow, by: RunRec["by"], why: BlockWhy | "off", due?: number, event?: HookEvent): RunRefusal => {
    addRun({ id: newId(), file: wf.file, name: wf.name, by, at: due ?? now(), ...(due !== undefined ? { due } : {}), ...(event ? { event } : {}), steps: wf.steps.length, reached: 0, state: "skipped", why });
    setRefused(wf.file, why);
    return why;
  };

  /** Start a run of `wf`: its lane, with step 1 as the first message. `wf` is the file as read just now. `event`: the webhook
   *  whose delivery started it (item 109), kept with the run. `still`: whether its address is still kept, asked again after
   *  each wait, so an address stopped while its delivery waited starts no lane. */
  const begin = async (wf: Workflow, by: RunRec["by"], due?: number, event?: HookEvent, still?: () => boolean): Promise<RunRefusal | null> => {
    if (!workflowSettings().on) return "off";
    const tag = event ? { event } : {};
    if (state.live[wf.file]) {
      // one run of a workflow at a time: a time or a webhook's delivery that comes while the last run still goes is skipped, and
      // says so; a person's press is told on the card instead
      if (by !== "person") addRun({ id: newId(), file: wf.file, name: wf.name, by, at: due ?? now(), ...(due !== undefined ? { due } : {}), ...tag, steps: wf.steps.length, reached: 0, state: "skipped", why: "busy" });
      return "running";
    }
    const id = newId();
    const free = () => {
      if (state.live[wf.file]?.run !== id) return;
      const live = { ...state.live };
      delete live[wf.file];
      set({ live });
    };
    // Every way out after the hold lets it go (the lead's review of #280): a run still `starting` is one `check` never settles,
    // so anything that threw before its lane's start was settled would hold the workflow's place, and say `running`, until the
    // app started again. Before the run is kept it is only let go; once kept, it ends as failed. The error still goes to the
    // caller, as it did. The hold is inside too: `set` changes the state before it tells the page, so a listener that throws
    // there has already left the place held.
    let kept = false;
    try {
      // the run holds its place before anything is awaited, so a second press or time meanwhile is "running", never a second run
      setLive(wf.file, { run: id, session: null, step: -1, steps: [...wf.steps], starting: true });
      // only the exact text the person allowed, as the shell keeps it now (item 235): never what the page's web storage holds, and
      // a record the shell cannot read allows nothing
      const allowances = await readAllowed();
      const standing = standingOf(wf, allowances);
      if (standing !== "allowed") {
        free();
        return skip(wf, by, standing, due, event);
      }
      const allowedProject = allowances[wf.file].project;
      // the project as the disk has it now: still a repository's own top folder, and the very folder allowed
      const project = await checkProject(wf.project);
      const block: BlockWhy | null = "why" in project ? project.why : project.real !== allowedProject ? "moved" : null;
      // Workflows turned off while the shell looked: nothing starts
      if (!workflowSettings().on) {
        free();
        return "off";
      }
      if (block || !("real" in project) || state.live[wf.file]?.run !== id) {
        free();
        return skip(wf, by, block ?? "unchecked", due, event);
      }
      if (still && !still()) {
        free();
        return skip(wf, by, "withdrawn", due, event);
      }
      setRefused(wf.file, null);
      // marked first: `endRun` lets the place go whether or not the record below was kept before a throw
      kept = true;
      addRun({ id, file: wf.file, name: wf.name, by, at: now(), ...(due !== undefined ? { due } : {}), ...tag, steps: wf.steps.length, reached: 0, state: "running" });
      const ss = deps.sessions();
      if (ss.getState().agents === null) await ss.loadAgents().catch(() => undefined);
      // the agent must be one a person could start a lane with now: installed, on in Settings › Providers, and a chat here
      if (!chatAgents(offeredAgents(ss.getState().agents ?? []), []).some((a) => a.id === wf.agent)) {
        endRun(id, "failed", "agent");
        return null;
      }
      // the agents may have been read just now: the address may have been stopped meanwhile
      if (still && !still()) {
        endRun(id, "skipped", "withdrawn");
        setRefused(wf.file, "withdrawn");
        return "withdrawn";
      }
      const made = (sid: string) => {
        const l = state.live[wf.file];
        if (l?.run !== id) return;
        setLive(wf.file, { ...l, session: sid, step: 0 });
        patchRun(id, { session: sid, reached: 1 });
      };
      let refusal: RunRefusal | null = null;
      try {
        // in the folder the shell just checked, by its real path. Only a person's press is someone there (item 114): any other
        // way a run starts (the clock, and whatever starts one later) makes its lane as the app's own doing, so the shell reads
        // the repository's own config first and makes nothing while it names a program or another address
        const unattended = by !== "person";
        // a webhook's run (item 109) is asked again inside the lane's own start, after its branch is read and before its agent
        // step 1 is always a message (file.ts); item 273: the lane carries the workflow's level, read under the project's dial
        const first = wf.steps[0].kind === "say" ? wf.steps[0].text : "";
        const started = await ss.startWorkflowLane({ agent: wf.agent as AgentId, cwd: project.real, workflow: wf.name, first, unattended, made, ...(wf.level ? { level: wf.level } : {}), ...(still ? { still } : {}) });
        if (started === "withdrawn") {
          endRun(id, "skipped", "withdrawn");
          setRefused(wf.file, "withdrawn");
          refusal = "withdrawn";
        } else if (started === "no_lane" || started === "swapped") {
          // `swapped` (item 235): the project's folder was not, once git had made the lane's folder, the one this run checked
          endRun(id, "skipped", started);
          setRefused(wf.file, started);
          refusal = started;
        } else if (typeof started === "object") {
          endRun(id, "skipped", "config", started.setting);
          setRefused(wf.file, "config");
          refusal = "config";
        } else if (started !== "started") endRun(id, "failed", "start");
      } catch (e) {
        endRun(id, "failed", "start", errText(e));
      }
      const l = state.live[wf.file];
      if (l?.run === id && l.starting) setLive(wf.file, { ...l, starting: false });
      check();
      return refusal;
    } catch (e) {
      const l = state.live[wf.file];
      if (l?.run === id && l.starting) {
        if (kept) endRun(id, "failed", "start", errText(e));
        else free();
      }
      throw e;
    }
  };

  /** A turn of a run's lane ended, or its agent did. */
  const onEvent = (sid: string, ev: ChatEvent) => {
    const hit = Object.entries(state.live).find(([, l]) => l.session === sid);
    if (!hit) return;
    const [file, l] = hit;
    const error = typeof ev.error === "string" && ev.error ? ev.error : undefined;
    if (ev.event === "exit") return endRun(l.run, "failed", "ended", error);
    if (ev.event !== "turn.end") return;
    // item 273: a run waiting on an ask or a wait has no turn of its own going; a turn the person started in its lane is theirs
    if (l.waiting) return;
    // a turn the agent began on its own while the step waited behind it is not the step's: the step goes when it ends
    const key = deps.sessions().chatKey(sid);
    if (key && deps.store().getState().chats[key]?.queue?.length) return;
    if (ev.outcome === "error") return endRun(l.run, "failed", "turn", error);
    if (ev.outcome === "interrupted") return endRun(l.run, "stopped", "interrupted");
    if (ev.outcome !== "done") return endRun(l.run, "failed", "ended", error);
    advance(file, l, l.step + 1);
  };

  /** The agent's last answer in `sid`'s chat, for an `if` step; empty when it has none. */
  const lastAnswer = (sid: string): string => {
    const key = deps.sessions().chatKey(sid);
    const msgs = key ? (deps.store().getState().chats[key]?.messages ?? []) : [];
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "assistant") return msgs[i].text;
    return "";
  };

  /** Whether `answer` holds `has`, ignoring case and how the spaces fall, so "All tests pass" finds "ALL  TESTS\nPASS". */
  const holds = (answer: string, has: string) => {
    const plain = (s: string) => s.replace(/\s+/g, " ").toLocaleLowerCase();
    return plain(answer).includes(plain(has));
  };

  /** A note in the lane's own chat, so a person looking at the lane reads why it waits. */
  const noteInLane = (sid: string, text: string) => {
    const key = deps.sessions().chatKey(sid);
    if (key) deps.store().dispatch({ type: "system.note", bot: key, text, now: now() });
  };

  /** Run `l` of `file` goes on from step `from` (0-based; "end" or past the last: done): each `if` on the way chooses the next
   *  step from the agent's last answer, and the walk stops at the first message (sent), ask or wait. Every jump goes forward
   *  (file.ts), so no step is seen twice and the walk ends. Stop after this step and Workflows turned off are heard first, as
   *  a step's end is where a run stops. */
  const advance = (file: string, l: LiveRun, from: number | "end") => {
    if (l.stopAfter) return endRun(l.run, "stopped", l.stopAfter);
    if (!workflowSettings().on) return endRun(l.run, "stopped", "off");
    const sid = l.session;
    if (!sid) return;
    let i = from;
    for (;;) {
      if (i === "end" || i >= l.steps.length) return endRun(l.run, "done");
      const s = l.steps[i];
      if (s.kind !== "if") break;
      const to = holds(lastAnswer(sid), s.has) ? s.yes : s.no;
      i = to === "end" ? "end" : to - 1;
    }
    const step = l.steps[i];
    patchRun(l.run, { reached: i + 1 });
    if (step.kind === "ask") {
      setLive(file, { ...l, step: i, waiting: { kind: "ask" } });
      noteInLane(sid, tr("wfstep.lane.ask", { step: i + 1, text: step.text }));
      return;
    }
    if (step.kind === "wait") {
      setLive(file, { ...l, step: i, waiting: { kind: "wait", until: now() + step.minutes * 60_000 } });
      return;
    }
    if (step.kind !== "say") return;
    setLive(file, { ...l, step: i, waiting: undefined });
    void deps
      .sessions()
      .send(sid, step.text)
      .then(
        (ok) => !ok && endRun(l.run, "failed", "send"),
        (e) => endRun(l.run, "failed", "send", errText(e)),
      );
  };

  /** Each run whose wait is over goes on to its next step. */
  const endWaits = () => {
    const t = now();
    for (const [file, l] of Object.entries(state.live)) if (l.waiting?.kind === "wait" && t >= l.waiting.until) advance(file, { ...l, waiting: undefined }, l.step + 1);
  };

  /** A run's lane closed, failed to start or ended, or the person turned it into its agent's terminal (which stops the chat's
   *  turn, so no step would ever end): its run ends with it. */
  const check = () => {
    const list = deps.sessions().getState().list;
    for (const l of Object.values(state.live)) {
      if (!l.session || l.starting) continue;
      const r = list.find((x) => x.id === l.session);
      if (!r) endRun(l.run, "stopped", "closed_lane");
      else if (r.status === "failed") endRun(l.run, "failed", "start", r.error);
      else if (r.status === "exited") endRun(l.run, "failed", "ended", r.error);
      else if (r.view === "terminal") endRun(l.run, "stopped", "interrupted");
    }
  };

  // ---- webhooks (item 109) -------------------------------------------------------------------

  const saveHooks = (bindings: HookBindings) => {
    saveHookBindings(bindings);
    // read back, so the page never shows an address the storage did not keep
    set({ hooks: readHookBindings() });
  };

  /** One delivery the relay held for this Mac. It starts the workflow its address is bound to only through `begin`, as nobody's
   *  press; every way it does not start is kept as skipped with why. Resolves once it is one or the other, so the relay can be
   *  told it was taken. */
  const deliver = async (d: HookDelivery): Promise<void> => {
    const binding = readHookBindings()[d.hook];
    // an address this Mac no longer keeps starts nothing; the relay lets it go at its next ready
    if (!binding) return;
    // taken at most once: noted before anything starts, so a delivery the relay sends again never starts a second run
    if (!noteDelivery(d, now())) return;
    // the folder as it is now: a read that failed leaves the last read's files listed, which are not what the file says now
    const read = await refresh();
    const wf = read ? workflowOf(binding.file) : null;
    if (!wf) {
      addRun({ id: newId(), file: binding.file, name: binding.file, by: "webhook", event: d.event, at: now(), steps: 0, reached: 0, state: "skipped", why: "unreadable" });
      return;
    }
    // the person may have stopped the address while the folder was read, and may still while the run is being started
    const still = () => readHookBindings()[d.hook]?.file === binding.file;
    if (!still()) {
      skip(wf, "webhook", "withdrawn", undefined, d.event);
      return;
    }
    if (!workflowSettings().on) {
      skip(wf, "webhook", "off", undefined, d.event);
      return;
    }
    // the allowed file must name this very event: a file that dropped or changed its webhook is not started by the old one
    if (wf.webhook !== d.event || binding.event !== d.event) {
      skip(wf, "webhook", "event", undefined, d.event);
      return;
    }
    await begin(wf, "webhook", undefined, d.event, still);
  };

  const hookDesk: HookDesk = {
    wanted: () => new Set(Object.keys(readHookBindings())),
    deliver,
    listed(ids) {
      // an address the relay lists is kept there, whether or not its answer reached the page
      if (ids && markListed(ids)) set({ hooks: readHookBindings() });
    },
  };

  // ---- the clock ----------------------------------------------------------------------------

  const readClock = (): number | null => {
    const n = Number(read(CLOCK_KEY));
    return read(CLOCK_KEY) !== null && Number.isFinite(n) ? n : null;
  };

  /** One look at the clock: the folder read again, what fell due run, what was missed kept as skipped. */
  const tick = async () => {
    if (!workflowSettings().on) return;
    endWaits();
    await refresh();
    const t = now();
    const last = readClock();
    write(CLOCK_KEY, String(t));
    const seen = readSeen();
    const list = state.files.flatMap((f) => ("workflow" in f && f.workflow.schedule ? [{ workflow: f.workflow, seenAt: seen[f.file] ?? t }] : []));
    const out = clockStep({ last, loadedAt, now: t, list });
    for (const s of out.skip) {
      const wf = workflowOf(s.file);
      if (wf) addRun({ id: newId(), file: s.file, name: wf.name, by: "schedule", at: s.due, due: s.due, steps: wf.steps.length, reached: 0, state: "skipped", why: s.why });
    }
    for (const r of out.run) {
      const wf = workflowOf(r.file);
      if (wf) await begin(wf, "schedule", r.due);
    }
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  const offs: (() => void)[] = [];

  return {
    getState: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    refresh,
    tick,
    /** Run now: the page's button and the palette's "Run workflow" press this. The file is read again first, so what runs is what is
     *  in the folder now, and only while that is what the person allowed. Why it did not start is said on the card. */
    async runNow(file: string): Promise<RunRefusal | null> {
      const why = await (async (): Promise<RunRefusal | null> => {
        if (!workflowSettings().on) return "off";
        await refresh();
        const wf = workflowOf(file);
        if (!wf) return "unreadable";
        return begin(wf, "person");
      })();
      setRefused(file, why);
      return why;
    },
    /** "Allow this workflow to run", pressed on the card that shows every step of the text whose digest is `digest`. What is
     *  allowed is that text: when the folder now holds anything else for `file`, nothing is recorded and the page shows the file
     *  as it is now. The shell keeps it (item 235), and only as it checks it itself: it reads the file again and hashes it, and
     *  checks the project and keeps its real path, so a page can ask for an allowance but cannot write one of its own making. */
    async allow(file: string, digest: string): Promise<AllowRefusal | null> {
      const wf = workflowOf(file);
      if (!wf || wf.digest !== digest) return "changed";
      let answer: AllowAnswer;
      try {
        answer = await host.allow(file, digest, wf.project);
      } catch {
        answer = { ok: false, why: "unkept" };
      }
      // read back, so the page never shows an allowance the shell did not keep
      set({ allowed: await readAllowed() });
      if (!answer.ok) {
        // the folder holds something else for it now: the card shows the file as it is, and its standing says the rest
        if (answer.why === "changed") await refresh();
        else setRefused(file, answer.why);
        return answer.why;
      }
      if (standingOf(workflowOf(file) ?? wf, state.allowed) === "allowed") setRefused(file, null);
      return null;
    },
    /** "Stop allowing": the file is not allowed again until the person allows it again. A run going finishes as it would. When
     *  the shell could not change its record the card says so, since the allowance may still be kept there. */
    async disallow(file: string): Promise<boolean> {
      let ok = true;
      try {
        await host.disallow(file);
      } catch {
        ok = false;
      }
      set({ allowed: await readAllowed() });
      if (!ok) setRefused(file, "unkept");
      else if (state.refused[file] === "unkept") setRefused(file, null);
      return ok;
    },
    /** The person read why the workflows they allowed before item 235 wait to be allowed again: it is not said again. */
    askedAgain() {
      clearAskAgain();
      set({ askAgain: false });
    },
    /** The run sends no further step: it stops when the step it is on ends. */
    stopAfterStep(file: string) {
      const l = state.live[file];
      if (!l) return;
      // item 273: a run waiting on an ask or a wait has no turn to finish, so it stops now
      if (l.waiting) return endRun(l.run, "stopped", "person");
      setLive(file, { ...l, stopAfter: "person" });
    },
    /** Item 273: the person's answer to the `ask` step run `file` waits on. Go on sends the next step; End the run ends it, as
     *  stopped. Nothing else answers an ask: no clock, no webhook and no agent's words reach this. */
    answerAsk(file: string, go: boolean) {
      const l = state.live[file];
      if (l?.waiting?.kind !== "ask") return;
      if (!go) return endRun(l.run, "stopped", "asked");
      advance(file, { ...l, waiting: undefined }, l.step + 1);
    },
    /** Settings › Workflows' switch. On: the clock starts from now, so nothing missed while off is run or listed. Off: each run going
     *  finishes its turn and stops. */
    setOn(on: boolean) {
      setWorkflowSettings({ on });
      if (on) {
        write(CLOCK_KEY, String(now()));
        void refresh();
      } else {
        for (const [file, l] of Object.entries(state.live)) {
          // item 273: a waiting run has no turn to finish, so it stops now
          if (l.waiting) endRun(l.run, "stopped", "off");
          else setLive(file, { ...l, stopAfter: l.stopAfter ?? "off" });
        }
      }
    },
    /** The relay link's side of webhooks (item 109, remote/host.ts). */
    hookDesk,
    /** "Make a webhook address" on an allowed workflow's card, for the event its file names. GitHub's address is kept by the relay
     *  with a secret made here, which the page shows once; a Stripe address waits for the secret Stripe makes. The binding is
     *  saved before the relay is asked, so a `ready` meanwhile does not let the new address go. */
    async makeHook(file: string, road: HookRoad): Promise<HookMade> {
      await refresh();
      const wf = workflowOf(file);
      if (!wf?.webhook) return { ok: false, why: "no_webhook" };
      if (standingOf(wf, await readAllowed()) !== "allowed") return { ok: false, why: "not_allowed" };
      const bindings = readHookBindings();
      if (bindingOf(bindings, file)) return { ok: false, why: "exists" };
      if (Object.keys(bindings).length >= HOOKS_MAX) return { ok: false, why: "hook_limit" };
      const id = newHookId();
      const event = wf.webhook;
      saveHooks({ ...bindings, [id]: { file, event, at: now(), kept: false } });
      // storage may refuse the write (full, or none): an address this Mac did not keep would start nothing, so none is made
      if (readHookBindings()[id]?.file !== file) return { ok: false, why: "binding_save_failed" };
      if (hookKind(event) === "stripe") return { ok: true, id, secret: null };
      const secret = newGitHubSecret();
      const answer = await road.keep(id, "github", secret);
      const after = readHookBindings();
      if (answer !== "kept") {
        delete after[id];
        saveHooks(after);
        return { ok: false, why: answer };
      }
      if (after[id]) saveHooks({ ...after, [id]: { ...after[id], kept: true } });
      return { ok: true, id, secret };
    },
    /** A GitHub address's new secret, made here and shown once. It is not confirmed here (item 109b): the old one stops working
     *  at the server only once the page that shows the new one has shown it (WorkflowsPage.tsx `askNewSecret`), since the
     *  page holds the secret, and a page that closed meanwhile shows nobody anything. An answer lost on the way, or one no
     *  page showed, leaves the address taking the secret GitHub has, and the Mac then reverts the new one, so the server
     *  goes back to that one alone (item 109c, remote/host.ts `keepHook`). */
    async newHookSecret(file: string, road: HookRoad): Promise<HookMade> {
      const hit = bindingOf(readHookBindings(), file);
      if (!hit || hookKind(hit.binding.event) !== "github") return { ok: false, why: "gone" };
      const secret = newGitHubSecret();
      // the version the page's confirm names, so it settles this secret and no later one (CodeRabbit on #161)
      const ask = newHookAsk();
      const answer = await road.keep(hit.id, "github", secret, ask);
      if (answer !== "kept") return { ok: false, why: answer };
      return { ok: true, id: hit.id, secret, ask };
    },
    /** The signing secret the person pasted from Stripe, for the Stripe address bound to `file`. Confirmed once kept in time,
     *  with no page to wait for: the person typed Stripe's new secret, so they hold it, and the one before it stops working
     *  at the server (item 109b). */
    async keepStripeSecret(file: string, secret: string, road: HookRoad): Promise<HookRefusal | null> {
      const hit = bindingOf(readHookBindings(), file);
      if (!hit || hookKind(hit.binding.event) !== "stripe") return "gone";
      if (!stripeSecretOk(secret)) return "bad_secret";
      const ask = newHookAsk();
      const answer = await road.keep(hit.id, "stripe", secret, ask);
      if (answer !== "kept") return answer;
      road.confirm(hit.id, ask);
      const after = readHookBindings();
      if (after[hit.id]) saveHooks({ ...after, [hit.id]: { ...after[hit.id], kept: true } });
      return null;
    },
    /** "Stop this address": forgotten here at once, and at the server now while the relay link is up, else at its next ready. */
    stopHook(id: string, road: HookRoad) {
      const bindings = readHookBindings();
      if (!bindings[id]) return;
      delete bindings[id];
      saveHooks(bindings);
      road.drop(id);
    },
    /** Settings › Workflows' "Skipped runs kept": the history is bounded again at once. */
    setSkippedKept(n: number) {
      setWorkflowSettings({ skippedKept: n });
      saveRuns(state.runs);
    },
    /** Begin: read the folder, hear the lanes and look at the clock every TICK_MS while the app is open. */
    start() {
      if (timer) return;
      saveRuns(state.runs);
      const ss = deps.sessions();
      offs.push(ss.onChatEvent(onEvent), ss.subscribe(check));
      timer = setInterval(() => void tick(), TICK_MS);
      void refresh().then(tick);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      for (const off of offs.splice(0)) off();
    },
  };
}

export type WorkflowsStore = ReturnType<typeof createWorkflows>;

let singleton: WorkflowsStore | null = null;
/** The app's one workflows store, on the app's sessions and store. */
export function getWorkflows(): WorkflowsStore {
  if (!singleton) {
    singleton = createWorkflows({ sessions: getSessions, store: getStore });
    // the relay link's deliveries come to this store (item 109, hooks.ts `appHookDesk`)
    provideHookDesk(singleton.hookDesk);
  }
  return singleton;
}

/** Called once as the app opens (App.tsx): the clock runs from then until the app closes. */
export function startWorkflows(): void {
  if (typeof window !== "undefined") getWorkflows().start();
}

export function useWorkflows(): WorkflowsState {
  const s = getWorkflows();
  return useSyncExternalStore(s.subscribe, s.getState, s.getState);
}
