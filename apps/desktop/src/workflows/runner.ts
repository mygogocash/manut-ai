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
//
// Item 272: a run survives a restart. Its record keeps the digest of the file it started from, how many steps ended done, and the
// step in which the agent first asked before doing something (written as the ask arrives; item 272c leaves out an ask Kit reads as a
// read inside the lane, which sends, posts and pays nothing, askVerdict.ts). When the app opens again, a run left going is held as
// live, checked again as a new run would be (Workflows on, the exact text allowed, the project the folder allowed), and waits for its
// lane, which the sessions' restore continues by itself. Once the lane runs, it goes on from its last finished step (history.ts
// `resumePlan`): a step that had asked is never sent again, since it may have sent, posted or paid.
// Item 235: the allowances are the shell's (allow.ts): `begin` asks the shell for them each time, after the run holds its place,
// and Allow and Stop allowing ask the shell to change them. Those the page kept in its web storage before are dropped unread, and
// the page says once that the workflows allowed before must be allowed again. A workflow's lane is made only from the folder
// its run checked: the shell looks again once git has made the lane's folder, and a folder swapped for a link meanwhile makes no
// lane (`swapped`, kept as skipped with why).
import { readStorage as read } from "../lib/storage";
import { useSyncExternalStore } from "react";
import { chatAgents, offeredAgents } from "../sessions/agents";
import { getSessions, type SessionsStore, type WorkflowOutboxHandler, type WorkflowStepPayload } from "../sessions/sessions";
import type { ChatEvent, OutboxEffect } from "../sessions/host";
import { getStore, type Store } from "../state/store";
import { workDir } from "../code/laneBranch";
import { t as tr } from "../i18n";
import { harmlessAsk, type AskLane } from "./askVerdict";
import { readFolder, type Step, type Workflow, type WorkflowFile } from "./file";
import { clockStep, TICK_MS } from "./schedule";
import { allowancesOf, askAgain, clearAskAgain, dropWebAllowances, standingOf, type Allowances } from "./allow";
import { canGoOn, detailOf, keepRuns, parseRuns, resumable, resumePlan, settleLeftovers, type BlockWhy, type EndWhy, type RunRec, type RunState } from "./history";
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
type WorkflowSessions = Pick<SessionsStore, "getState" | "subscribe" | "loadAgents" | "startWorkflowLane" | "send" | "chatKey" | "onChatEvent" | "resume"> &
  Partial<Pick<SessionsStore, "onOutboxWorkflow" | "postWorkflowStep" | "doneWorkflowStep" | "outboxSettling">>;

/** A run going now. `steps` are the workflow's as it started, so a file changed meanwhile does not change a run half done. */
export interface LiveRun {
  run: string;
  /** the lane's session, once made */
  session: string | null;
  /** the step being worked on, 0-based; -1 before the lane starts */
  step: number;
  steps: Step[];
  /** item 273: the run is on an `ask` step, waiting for the person's Go on, or on a `wait` step until `until` */
  waiting?: { kind: "ask"; at: number } | { kind: "wait"; until: number };
  /** stop when this step's turn ends: the person asked, or Workflows was turned off */
  stopAfter?: "person" | "off";
  /** its project is being checked or its lane made: a session that goes meanwhile is the start's to settle, not a closed lane */
  starting?: boolean;
  /** item 272: a run an earlier run of the app left going. `check`: its file and project are being checked again, and nothing of
   *  its lane moves it yet; `lane`: checked, and it goes on once its lane is running again (`resumePlan`); `woken`: its paused
   *  lane's Resume was pressed by the run, which happens once. */
  resuming?: "check" | "lane" | "woken";
  /** the drain of reconnect-held events whose first turn end this run already took as its step's */
  heldDrain?: number;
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
export type HookRefusal = Exclude<HookAnswer, "kept"> | "not_allowed" | "no_webhook" | "exists" | "bad_secret" | "gone" | "binding_save_failed" | "stop_unsaved";

/** What stopping an address came to (item 271d): it had none, the relay was told, or it was forgotten here and the relay
 *  could not be reached, so it lets the address go at its next ready (only while the relay's hooks are on). "unsaved": this
 *  Mac's storage did not keep the removal, so the address is still listed here and nobody was told it stopped. */
export type HookStopped = "none" | "stopped" | "relay_unreached" | "unsaved";

/** What making an address, or a new secret for one, came to. `secret` is GitHub's, to show once; a Stripe address has none
 *  yet, and waits for the person to paste Stripe's. `ask`, for a new secret only, is the version it was kept under, which
 *  the page that shows it confirms (item 109b). */
export type HookMade = { ok: true; id: string; secret: string | null; ask?: string } | { ok: false; why: HookRefusal };

const RUNS_KEY = "manut.workflows.runs";
const BARRED_KEY = "manut.workflows.barred";
const CLOCK_KEY ="manut.workflows.clock";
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
const SHELL_WAIT_MS = 15_000;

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
  // Item 272: a run an earlier run of the app left going is held as live, so no time or press starts a second run of its
  // workflow, until `resumeLeftovers` decides whether it goes on. One that cannot (Workflows off, a record from before item 272)
  // ends at once, as before.
  const barredIds = (): string[] => {
    try {
      const v: unknown = JSON.parse(read(BARRED_KEY) ?? "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  /** Marks a run never to be picked up again, in a key far smaller than the runs list so a full storage is likelier to keep it. */
  const bar = (id: string) => write(BARRED_KEY, JSON.stringify([...barredIds(), id].slice(-20)));
  const leftRuns = settleLeftovers(parseRuns(read(RUNS_KEY)), loadedAt, !workflowSettings().on, new Set(barredIds()));
  const leftLive: Record<string, LiveRun> = {};
  for (const r of leftRuns) if (r.state === "running" && resumable(r) && !leftLive[r.file]) leftLive[r.file] = { run: r.id, session: r.session!, step: r.reached - 1, steps: [], resuming: "check", ...(r.stop ? { stopAfter: r.stop } : {}) };
  // what an app from before item 235 kept in web storage allows nothing, and goes before anything is read
  dropWebAllowances();
  let state: WorkflowsState = {
    folder: { path: "", state: "loading", more: 0 },
    files: [],
    // a second record still going for one workflow cannot be: it ended with the app
    runs: leftRuns.map((r) => (r.state === "running" && leftLive[r.file]?.run !== r.id ? { ...r, state: "stopped", why: "app_closed", ended: loadedAt } : r)),
    live: leftLive,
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
  /** The run as storage holds it now, which is what a restart would read. */
  const storedRun = (id: string) => parseRuns(read(RUNS_KEY)).find((x) => x.id === id);
  const addRun = (r: RunRec) => saveRuns([r, ...state.runs]);
  const patchRun = (id: string, p: Partial<RunRec>) => saveRuns(state.runs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  /** Saves a stop request with its run. When storage did not keep it, the run's id goes into the small barred key, so a restart
   *  ends the run instead of replaying a step the person asked to stop after. */
  const keepStop = (id: string, stop: "person" | "off") => {
    // a run whose record does not exist yet carries the request in when it is made (`begin`)
    if (!state.runs.some((r) => r.id === id)) return;
    patchRun(id, { stop });
    if (storedRun(id)?.stop !== stop) {
      bar(id);
      // When neither the stop nor the barred id was kept, a restart would replay the step and send the next one against the
      // person's request, so the stored record is dropped; if either was kept, the other workflows' history is left alone.
      if (storedRun(id)?.state === "running" && !barredIds().includes(id)) {
        try {
          localStorage.removeItem(RUNS_KEY);
        } catch {
          /* storage refuses even a removal: nothing more can be kept */
        }
      }
    }
  };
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
    pendingOutboxEnd.delete(runId);
    const deferred = pendingOutboxStep.get(runId);
    if (deferred) {
      pendingOutboxStep.delete(runId);
      void deps.sessions().doneWorkflowStep?.(deferred.effect.id);
    }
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
      addRun({ id, file: wf.file, name: wf.name, by, at: now(), ...(due !== undefined ? { due } : {}), ...tag, steps: wf.steps.length, reached: 0, state: "running", digest: wf.digest, done: 0, ...(state.live[wf.file]?.stopAfter ? { stop: state.live[wf.file].stopAfter } : {}) });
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
        const started = await ss.startWorkflowLane({ agent: wf.agent, cwd: project.real, workflow: wf.name, first, unattended, made, ...(wf.level ? { level: wf.level } : {}), ...(still ? { still } : {}) });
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

  /** Session `sid`'s lane as Kit's dial reads its asks (sessions.ts `askContext`), or null when the session or its chat is not
   *  known. */
  const askLane = (sid: string): AskLane | null => {
    const ss = deps.sessions();
    const chat = ss.chatKey(sid);
    const rec = ss.getState().list.find((x) => x.id === sid);
    if (!chat || !rec?.cwd) return null;
    return { chat, root: workDir(rec), project: rec.cwd, home: ss.getState().home, ...(rec.workflowLevel ? { level: rec.workflowLevel } : {}) };
  };

  /** A turn of a run's lane ended, or its agent did. */
  const onEvent = (sid: string, ev: ChatEvent) => {
    const hit = Object.entries(state.live).find(([, l]) => l.session === sid);
    if (!hit) return;
    const [file] = hit;
    let l = hit[1];
    // item 272: the step asked before doing something, so after a restart it is not sent again. Written now, in the task the ask
    // arrives in and with nothing awaited, so it is stored before the person, or Kit's dial after it reads the saved changes or the
    // git settings, can answer it. An answer the dial gives at once goes to the shell a moment earlier in this same task, since
    // sessions.ts runs the dial before its watchers hear the ask (item 272c's decisions). A run still being picked up after a restart
    // counts its in-flight step's ask too.
    if (ev.event === "approval.request") {
      // An ask drained after a reconnect behind the drain's first turn end happened before the step that end installed, so it is not
      // that step's: recording it would make a restart stop the run as `resume_asked` for a step that never asked (CodeRabbit on #600).
      // One drained before that end still belongs to the step it ended.
      if (typeof ev.held_drain === "number" && l.heldDrain === ev.held_drain) return;
      // Item 272c: an ask Kit reads as a read inside the lane (askVerdict.ts) sends, posts and pays nothing, so it is not counted and a
      // restart in this step may send the step again, as for a step that never asked. It is decided here, with nothing awaited, so
      // every other ask is still marked in the task it arrives in, as above. An ask whose lane is not known counts, and so does one
      // whose lane cannot be read: a sessions store that throws has said nothing about the lane.
      let harmless = false;
      try {
        const lane = askLane(sid);
        harmless = lane !== null && harmlessAsk(ev, lane);
      } catch {
        harmless = false;
      }
      if (harmless) return;
      const reached = l.step + 1;
      const r = state.runs.find((x) => x.id === l.run);
      if (reached > 0 && r && r.asked !== reached) {
        patchRun(l.run, { asked: reached });
        // The marker is what keeps a restart from sending this step again. When storage did not keep it, the stored record would
        // read as a step that never asked, so the run ends here instead, and if even that is not kept the stored record is dropped:
        // a run that cannot be known to be safe to send again is never sent again. The run's id also goes into a small key of its
        // own first: a full storage refuses the big runs list but may keep this, and an earlier write may already have stored
        // the run as running, so the next start reads that key and ends the run whatever its record says.
        if (storedRun(l.run)?.asked !== reached) {
          bar(l.run);
          endRun(l.run, "stopped", "resume_asked");
          // a barred id that was kept already stops a restart from replaying this run, so the shared history of other workflows is
          // not thrown away with it
          if (storedRun(l.run)?.state === "running" && !barredIds().includes(l.run)) {
            try {
              localStorage.removeItem(RUNS_KEY);
            } catch {
              /* storage refuses even a removal: the barred id above is what stops a restart */
            }
          }
        }
      }
      return;
    }
    // a run being picked up after a restart is moved only by `resumeLeftovers` and `check`: an end heard meanwhile is the
    // kept lane's, and the plan then reads the lane as it is
    if (l.resuming) {
      // a step that really ended while the run was still being checked is kept as done, so the plan does not read its lane as an
      // unknown end; nothing is sent from here, `check` and `goOn` do that
      const queued = (() => {
        const k = deps.sessions().chatKey(sid);
        return !!(k && deps.store().getState().chats[k]?.queue?.length);
      })();
      if ((l.resuming === "check" || l.resuming === "lane") && ev.event === "turn.end" && ev.outcome === "done" && !queued && l.step >= 0) patchRun(l.run, { done: l.step + 1 });
      return;
    }
    const error = typeof ev.error === "string" && ev.error ? ev.error : undefined;
    if (ev.event === "exit") return endRun(l.run, "failed", "ended", error);
    if (ev.event !== "turn.end") return;
    // item 273: a run waiting on an ask or a wait has no turn of its own going; a turn the person started in its lane is theirs
    if (l.waiting) return;
    // a turn the agent began on its own while the step waited behind it is not the step's: the step goes when it ends
    const key = deps.sessions().chatKey(sid);
    if (key && deps.store().getState().chats[key]?.queue?.length) return;
    // Turn ends drained together after a reconnect all happened before any step this run sends while they drain: the first is the
    // step's, and a later one (a background turn of the same outage) must not complete the step it just installed (CodeRabbit on #600).
    if (typeof ev.held_drain === "number") {
      if (l.heldDrain === ev.held_drain) return;
      l = { ...l, heldDrain: ev.held_drain };
      setLive(file, l);
    }
    if (ev.outcome === "error") return endRun(l.run, "failed", "turn", error);
    if (ev.outcome === "interrupted") return endRun(l.run, "stopped", "interrupted");
    if (ev.outcome !== "done") return endRun(l.run, "failed", "ended", error);
    // a turn end held through a reconnect carries the answer it completed with (`held_answer`), so a later turn's answer from the
    // same outage never picks this step's branch (CodeRabbit on #600)
    const turnSeq = typeof ev.chat_seq === "number" && Number.isSafeInteger(ev.chat_seq) && ev.chat_seq > 0 && Array.isArray(ev.outbox) ? ev.chat_seq : undefined;
    finished(file, l, typeof ev.held_answer === "string" ? ev.held_answer : undefined, turnSeq);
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

  /** Late turn-end info delivered from the core outbox while a resumed run was still verifying its file and allowance (item 219a). */
  const pendingOutboxEnd = new Map<string, { turn: number; answer: string }>();
  /** A `taken` `workflow_step` delivered while a resumed run was still checking its file, allowance and project (item 219a): held
   *  until `goOn` sends it once verified, or `endRun` marks it done without sending. */
  const pendingOutboxStep = new Map<string, { effect: OutboxEffect; payload: WorkflowStepPayload }>();

  /** Send one `say` step to session `sid` and end the run if sending fails. */
  const sendStep = (runId: string, sid: string, text: string): Promise<void> =>
    deps
      .sessions()
      .send(sid, text)
      .then(
        (ok) => {
          if (!ok) endRun(runId, "failed", "send");
        },
        (e) => endRun(runId, "failed", "send", errText(e)),
      );

  /** Validate a `workflow_step` outbox payload. */
  const stepPayloadOf = (e: OutboxEffect): WorkflowStepPayload | null => {
    const p = e.payload;
    if (!p || typeof p !== "object") return null;
    const o = p as Partial<WorkflowStepPayload>;
    if (typeof o.run !== "string" || typeof o.file !== "string" || typeof o.step !== "number" || typeof o.text !== "string") return null;
    return o as WorkflowStepPayload;
  };

  /** Outbox handler registered with `sessions.ts` (item 219a): executes `taken` workflow steps once, turns `uncertain` steps into
   *  `resume_unsure` (never re-sending by itself), and records turns that ended while no page listened. */
  const outboxHandler: WorkflowOutboxHandler = {
    async runStep(e: OutboxEffect): Promise<boolean> {
      const payload = stepPayloadOf(e);
      if (!payload) return false;
      const l = state.live[payload.file];
      if (!l || l.run !== payload.run || l.session !== e.session) {
        return state.runs.some((r) => r.id === payload.run && r.state !== "running");
      }
      if (l.stopAfter) {
        endRun(l.run, "stopped", l.stopAfter);
        return true;
      }
      if (!workflowSettings().on) {
        endRun(l.run, "stopped", "off");
        return true;
      }
      if (l.resuming) {
        pendingOutboxStep.set(l.run, { effect: e, payload });
        return false;
      }
      patchRun(l.run, { reached: payload.step + 1 });
      setLive(payload.file, { ...l, step: payload.step, waiting: undefined });
      await sendStep(l.run, e.session, payload.text);
      return true;
    },
    async uncertainStep(e: OutboxEffect): Promise<boolean> {
      const payload = stepPayloadOf(e);
      if (!payload) return false;
      const l = state.live[payload.file];
      const rec = state.runs.find((r) => r.id === payload.run);
      if ((!l || l.run !== payload.run) && !rec) return false;
      if ((l && l.run === payload.run) || rec?.state === "running") {
        if (rec && rec.reached < payload.step + 1) patchRun(payload.run, { reached: payload.step + 1 });
        endRun(payload.run, "stopped", "resume_unsure");
        noteInLane(e.session, tr("wf.why.resume_unsure"));
      }
      return true;
    },
    async turnEnded(sid: string, turn: number, outcome: string, answer: string): Promise<void> {
      const hit = Object.entries(state.live).find(([, l]) => l.session === sid);
      if (!hit) return;
      const [file, l] = hit;
      if (l.waiting) return;
      if (l.resuming) {
        if (outcome === "done" && l.step >= 0) {
          patchRun(l.run, { done: l.step + 1 });
          pendingOutboxEnd.set(l.run, { turn, answer });
        } else if (outcome === "error") endRun(l.run, "failed", "turn");
        else if (outcome === "interrupted") endRun(l.run, "stopped", "interrupted");
        else endRun(l.run, "failed", "ended");
        return;
      }
      if (outcome === "error") return endRun(l.run, "failed", "turn");
      if (outcome === "interrupted") return endRun(l.run, "stopped", "interrupted");
      if (outcome !== "done") return endRun(l.run, "failed", "ended");
      finished(file, l, answer, turn);
    },
  };

  /** Step `l.step` ended done: that is kept first (item 272), so a restart from here goes on with the next step, and the run then
   *  goes on from the step after it. */
  const finished = (file: string, l: LiveRun, answer?: string, turnSeq?: number) => {
    if (l.step >= 0) patchRun(l.run, { done: l.step + 1 });
    advance(file, l, l.step + 1, answer, turnSeq);
  };

  /** Run `l` of `file` goes on from step `from` (0-based; "end" or past the last: done): each `if` on the way chooses the next
   *  step from the agent's last answer, and the walk stops at the first message (sent), ask or wait. Every jump goes forward
   *  (file.ts), so no step is seen twice and the walk ends. Stop after this step and Workflows turned off are heard first, as
   *  a step's end is where a run stops. */
  const advance = (file: string, l: LiveRun, from: number | "end", answer?: string, turnSeq?: number) => {
    if (l.stopAfter) return endRun(l.run, "stopped", l.stopAfter);
    if (!workflowSettings().on) return endRun(l.run, "stopped", "off");
    const sid = l.session;
    if (!sid) return;
    let i = from;
    for (;;) {
      if (i === "end" || i >= l.steps.length) return endRun(l.run, "done");
      const s = l.steps[i];
      if (s.kind !== "if") break;
      const to = holds(answer ?? lastAnswer(sid), s.has) ? s.yes : s.no;
      i = to === "end" ? "end" : to - 1;
    }
    const step = l.steps[i];
    if (step.kind === "ask") {
      patchRun(l.run, { reached: i + 1 });
      setLive(file, { ...l, step: i, waiting: { kind: "ask", at: now() } });
      noteInLane(sid, tr("wfstep.lane.ask", { step: i + 1, text: step.text }));
      return;
    }
    if (step.kind === "wait") {
      patchRun(l.run, { reached: i + 1 });
      setLive(file, { ...l, step: i, waiting: { kind: "wait", until: now() + step.minutes * 60_000 } });
      return;
    }
    if (step.kind !== "say") return;
    const ss = deps.sessions();
    if (turnSeq !== undefined && ss.postWorkflowStep) {
      // Keep `live` updated without bumping `reached` until the core outbox hands the step over as `taken` (item 219a).
      setLive(file, { ...l, step: i, waiting: undefined });
      void ss
        .postWorkflowStep(sid, turnSeq, "done", { run: l.run, file, step: i, text: step.text })
        .then((posted) => {
          if (!posted) {
            const cur = state.live[file];
            if (!cur || cur.run !== l.run) return;
            if (cur.stopAfter) return endRun(l.run, "stopped", cur.stopAfter);
            if (!workflowSettings().on) return endRun(l.run, "stopped", "off");
            patchRun(l.run, { reached: i + 1 });
            void sendStep(l.run, sid, step.text);
          }
        })
        .catch(() => endRun(l.run, "failed", "send"));
      return;
    }
    patchRun(l.run, { reached: i + 1 });
    setLive(file, { ...l, step: i, waiting: undefined });
    void sendStep(l.run, sid, step.text);
  };

  /** Each run whose wait is over goes on to its next step. */
  const endWaits = () => {
    const t = now();
    for (const [file, l] of Object.entries(state.live)) if (l.waiting?.kind === "wait" && t >= l.waiting.until) finished(file, { ...l, waiting: undefined });
  };

  // ---- after a restart (item 272) ------------------------------------------------------------

  /** The runs an earlier run of the app left going, checked again as a new run is: Workflows on, the file still the exact text the
   *  run started from and still allowed, its project still the folder allowed. One that passes waits for its lane (`check`). */
  const resumeLeftovers = async () => {
    for (const [file, l] of Object.entries(state.live)) {
      if (l.resuming !== "check") continue;
      const r = state.runs.find((x) => x.id === l.run);
      const wf = workflowOf(file);
      const allowances = await readAllowed();
      const standing = wf ? standingOf(wf, allowances) : null;
      let why: EndWhy | BlockWhy | null = !workflowSettings().on ? "app_closed" : !wf || !r ? "unreadable" : wf.digest !== r.digest ? "changed" : standing !== "allowed" ? (standing ?? "unreadable") : null;
      if (!why && wf) {
        // its agent must still be one a person could start a lane with, as `begin` asks
        const ss = deps.sessions();
        if (ss.getState().agents === null) await ss.loadAgents().catch(() => undefined);
        if (!chatAgents(offeredAgents(ss.getState().agents ?? []), []).some((a) => a.id === wf.agent)) why = "agent";
      }
      if (!why && wf) {
        const project = await checkProject(wf.project);
        // the allowance is read again after the wait: a Stop allowing pressed meanwhile must not be answered with the old one
        const now = await readAllowed();
        const standingNow = standingOf(wf, now);
        // the folder may have been read again while the shell looked: the run goes on only if the file is still the text it started from
        const current = workflowOf(file);
        why = current?.digest !== wf.digest ? "changed" : "why" in project ? project.why : standingNow !== "allowed" ? (standingNow ?? "unreadable") : project.real !== now[file]?.project ? "moved" : null;
      }
      // another scan (the start-up one and a Go on press) may have taken this run past `check` while this one waited: only one sends
      if (state.live[file]?.run !== l.run || state.live[file]?.resuming !== "check") continue;
      if (why || !wf) {
        endRun(l.run, "stopped", why ?? "unreadable");
        continue;
      }
      setLive(file, { ...state.live[file], steps: [...wf.steps], resuming: "lane" });
    }
    check();
  };

  /** A run being picked up whose lane is running again: where it goes on (`resumePlan`). */
  const goOn = (file: string, l: LiveRun, sid: string) => {
    const r = state.runs.find((x) => x.id === l.run);
    if (!r) return endRun(l.run, "stopped", "app_closed");
    const key = deps.sessions().chatKey(sid);
    const turn = !!(key && deps.store().getState().chats[key]?.turn);
    const finishPendingStep = (runId: string) => {
      const deferred = pendingOutboxStep.get(runId);
      if (!deferred) return;
      pendingOutboxStep.delete(runId);
      void deps.sessions().doneWorkflowStep?.(deferred.effect.id);
    };
    if (l.stopAfter) {
      // a turn still running keeps the workflow reserved: the run ends when that turn does, as any stop after a step
      if (turn) {
        finishPendingStep(l.run);
        return setLive(file, { run: l.run, session: sid, step: l.step, steps: l.steps, stopAfter: l.stopAfter });
      }
      return endRun(l.run, "stopped", l.stopAfter);
    }
    if (!workflowSettings().on) return endRun(l.run, "stopped", "off");
    const kept = deps.sessions().getState().list.find((x) => x.id === sid)?.daemonKept === true;
    const plan = resumePlan(r, { turn, kept });
    if (plan.go === "done") return endRun(l.run, "done");
    if (plan.go === "end") return endRun(l.run, "stopped", plan.why);
    patchRun(l.run, { resumed: (r.resumed ?? 0) + 1 });
    const next: LiveRun = { run: l.run, session: sid, step: plan.step, steps: l.steps, ...(l.stopAfter ? { stopAfter: l.stopAfter } : {}) };
    if (plan.go === "wait") {
      finishPendingStep(l.run);
      return setLive(file, next);
    }
    const deferred = pendingOutboxStep.get(l.run);
    if (deferred) {
      pendingOutboxStep.delete(l.run);
      if (deferred.payload.step === plan.step) {
        pendingOutboxEnd.delete(l.run);
        patchRun(l.run, { reached: deferred.payload.step + 1 });
        setLive(file, { ...next, step: deferred.payload.step, waiting: undefined });
        void sendStep(l.run, sid, deferred.payload.text).finally(() => {
          void deps.sessions().doneWorkflowStep?.(deferred.effect.id);
        });
        return;
      }
      void deps.sessions().doneWorkflowStep?.(deferred.effect.id);
    }
    const ended = pendingOutboxEnd.get(l.run);
    pendingOutboxEnd.delete(l.run);
    // item 273: the step to send may be an ask or a wait (or an `if`), which `advance` takes up again from the start of that step
    advance(file, next, plan.step, ended?.answer, ended?.turn);
  };

  /** A run's lane closed, failed to start or ended, or the person turned it into its agent's terminal (which stops the chat's
   *  turn, so no step would ever end): its run ends with it. */
  const check = () => {
    const list = deps.sessions().getState().list;
    for (const [file, l] of Object.entries(state.live)) {
      // A lane wake publishes synchronously and so re-enters this scan: a run the nested pass already changed is skipped, or its
      // next step would be sent twice from this pass's old snapshot.
      if (state.live[file] !== l) continue;
      if (!l.session || l.starting || l.resuming === "check") continue;
      const r = list.find((x) => x.id === l.session);
      if (l.resuming === "lane" || l.resuming === "woken") {
        // item 272: its lane came back as the sessions' restore put it. Running (the terminal helper kept it): the run goes on.
        // Paused, as a chat that was running comes back: the run presses its Resume, once, which continues the same conversation
        // in the same lane folder and Ask mode; the run was allowed and was checked again just now, as a new run is before its
        // lane starts. Ended by the person before the app closed, or a Resume that did not take: the run ends with it.
        if (!r) endRun(l.run, "stopped", "closed_lane");
        else if (r.status === "starting" || deps.sessions().outboxSettling?.(l.session)) continue;
        else if (r.status === "running") goOn(file, l, l.session);
        else if (l.resuming === "lane" && r.paused) {
          // a paused lane runs no turn: when the plan sends nothing, its agent is not started only to be left idle
          const rec = state.runs.find((x) => x.id === l.run);
          const plan = rec ? resumePlan(rec, { turn: false, kept: r.daemonKept === true }) : null;
          // a stop or Workflows turned off while the lane waited also ends the run in `goOn`, before any Resume
          if (l.stopAfter || !workflowSettings().on || !plan || plan.go === "done" || plan.go === "end") {
            goOn(file, l, l.session);
            continue;
          }
          setLive(file, { ...l, resuming: "woken" });
          const sid = l.session;
          void deps
            .sessions()
            .resume(sid)
            .catch(() => undefined)
            .finally(check);
        } else if (r.status === "failed") endRun(l.run, "failed", "start", r.error);
        else endRun(l.run, "stopped", "app_closed");
        continue;
      }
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

  /** Files a `makeHook` is in the middle of, each with whether a delete or a rename of that file finished meanwhile. A folder
   *  read cannot tell this: a read that began before the delete may publish the old list after it (CodeRabbit on #750), so the
   *  move itself is recorded here. Bounded by the calls in flight, and an entry is removed when its call ends. */
  const hooksInMaking = new Map<string, { moved: boolean }[]>();

  /** "Stop this address": forgotten here at once, and at the server now while the relay link is up, else at its next ready.
   *  Says which (item 271d), so a delete or a rename can say when the relay could not be reached. */
  const stopHook = (id: string, road: HookRoad): HookStopped => {
    const bindings = readHookBindings();
    if (!bindings[id]) return "none";
    delete bindings[id];
    saveHooks(bindings);
    // a write that failed leaves the old binding in storage, where `wanted()` would keep the address alive at every ready, so
    // neither "stopped" nor "relay_unreached" may be said, and the relay is not told to drop what this Mac still lists
    if (readHookBindings()[id]) return "unsaved";
    return road.drop(id) ? "stopped" : "relay_unreached";
  };

  /** The body of `makeHook`. `making.moved` turns true when the file is deleted or renamed meanwhile, which is checked after
   *  every wait, in both orders: before the binding is saved nothing is saved, and after it the address is stopped again. */
  const makeHookOf = async (file: string, road: HookRoad, making: { moved: boolean }): Promise<HookMade> => {
    await refresh();
    const wf = workflowOf(file);
    if (!wf?.webhook) return { ok: false, why: "no_webhook" };
    if (standingOf(wf, await readAllowed()) !== "allowed") return { ok: false, why: "not_allowed" };
    // The allowance was read after an await: a delete that finished meanwhile has already stopped this file's addresses, and
    // the shell may have kept the allowance, so a binding saved now would be one nothing ever stops (CodeRabbit on #750).
    await refresh();
    // the folder read above may be one that began before a delete, so the move itself is what is asked
    const current = workflowOf(file);
    if (making.moved || !current?.webhook) return { ok: false, why: "gone" };
    // a disallow that finished during that refresh may have left an empty allowance record, so the standing of the file as it
    // is now is read once more, and the move flag is checked again after that last wait (CodeRabbit on #750, "check again
    // after you wait")
    if (standingOf(current, await readAllowed()) !== "allowed") return { ok: false, why: "not_allowed" };
    if (making.moved) return { ok: false, why: "gone" };
    const bindings = readHookBindings();
    if (bindingOf(bindings, file)) return { ok: false, why: "exists" };
    if (Object.keys(bindings).length >= HOOKS_MAX) return { ok: false, why: "hook_limit" };
    const id = newHookId();
    const event = current.webhook;
    saveHooks({ ...bindings, [id]: { file, event, at: now(), kept: false } });
    // storage may refuse the write (full, or none): an address this Mac did not keep would start nothing, so none is made
    if (readHookBindings()[id]?.file !== file) return { ok: false, why: "binding_save_failed" };
    if (hookKind(event) === "stripe") return { ok: true, id, secret: null };
    const secret = newGitHubSecret();
    const answer = await road.keep(id, "github", secret);
    if (making.moved) {
      // the file moved while the relay was asked: its delete forgot the binding and told the relay before the relay had kept
      // this one, so the relay is told again to drop it, and no address is handed out for a file that is gone
      const left = readHookBindings();
      if (left[id]) {
        delete left[id];
        saveHooks(left);
      }
      // storage may refuse this removal too: the binding is then still listed, so the relay is not told to drop what this
      // Mac keeps, as `stopHook` does, and the leftover is not hidden behind "gone" (CodeRabbit on #750)
      if (readHookBindings()[id]) return { ok: false, why: "binding_save_failed" };
      if (answer === "kept") road.drop(id);
      return { ok: false, why: "gone" };
    }
    const after = readHookBindings();
    if (answer !== "kept") {
      delete after[id];
      saveHooks(after);
      return { ok: false, why: answer };
    }
    if (after[id]) saveHooks({ ...after, [id]: { ...after[id], kept: true } });
    return { ok: true, id, secret };
  };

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
    /** Item 272b: "Go on from the next step", pressed on a run that stopped because its step had asked (or whose end was not
     *  known). The person chooses; the step left is never sent again, so the run goes on from the one after it, in the same lane,
     *  and is checked again as a run picked up after a restart is (Workflows on, the exact text allowed, the project allowed).
     *  Returns whether the run went back to running; a run barred for a marker the storage did not keep never does. */
    /** Whether the run's marker was not kept, so it can never go on (the page hides its button). */
    isBarred: (runId: string) => barredIds().includes(runId),
    async goOnFrom(file: string, runId: string): Promise<boolean> {
      const r = state.runs.find((x) => x.id === runId);
      if (!r || r.file !== file || !canGoOn(r) || state.live[file] || workflowOf(file)?.digest !== r.digest || !workflowSettings().on || barredIds().includes(runId)) return false;
      // a folder that cannot be read says nothing about the file now: the record stays as it is for another try
      if (!(await refresh())) return false;
      // a time or a press may have started the workflow while the folder was read
      if (state.live[file]) return false;
      // two presses may both have passed the first guard: the run must still be the one chosen, in the same place, and the file the same
      const again = state.runs.find((x) => x.id === runId);
      if (!again || !canGoOn(again) || again.reached !== r.reached || again.why !== r.why || barredIds().includes(runId)) return false;
      if (state.runs.find((x) => x.file === file)?.id !== runId) return false;
      // The step left counts as settled by the person: `done` is where the run stood, so `resumePlan` sends the next step. Its end
      // and stop request are cleared; its `asked` marker stays, as the record of why it stopped.
      const before = state.runs;
      saveRuns(before.map((x) => (x.id === runId ? { ...x, state: "running", done: again.reached, ended: undefined, why: undefined, detail: undefined, stop: undefined } : x)));
      // Without the continuation on disk, a restart would offer Go on again and send the same step twice: nothing is sent, and
      // the stopped record stays as it was for another try.
      if (storedRun(runId)?.state !== "running" || storedRun(runId)?.done !== again.reached) {
        set({ runs: before });
        return false;
      }
      setLive(file, { run: runId, session: again.session!, step: again.reached - 1, steps: [], resuming: "check" });
      await resumeLeftovers();
      return true;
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
      // item 272: kept with the run, so closing the app during the step does not lose the request
      keepStop(l.run, "person");
    },
    /** Item 273: the person's answer to the `ask` step run `file` waits on. Go on sends the next step; End the run ends it, as
     *  stopped. Nothing else answers an ask: no clock, no webhook and no agent's words reach this. */
    answerAsk(file: string, go: boolean) {
      const l = state.live[file];
      if (l?.waiting?.kind !== "ask") return;
      if (!go) return endRun(l.run, "stopped", "asked");
      finished(file, { ...l, waiting: undefined });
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
          else {
            setLive(file, { ...l, stopAfter: l.stopAfter ?? "off" });
            // kept with the run too, so switching back on before the step ends does not let a restart send the next step
            keepStop(l.run, l.stopAfter ?? "off");
          }
        }
      }
    },
    /** The relay link's side of webhooks (item 109, remote/host.ts). */
    hookDesk,
    /** "Make a webhook address" on an allowed workflow's card, for the event its file names. GitHub's address is kept by the relay
     *  with a secret made here, which the page shows once; a Stripe address waits for the secret Stripe makes. The binding is
     *  saved before the relay is asked, so a `ready` meanwhile does not let the new address go. */
    async makeHook(file: string, road: HookRoad): Promise<HookMade> {
      const making = { moved: false };
      hooksInMaking.set(file, [...(hooksInMaking.get(file) ?? []), making]);
      try {
        return await makeHookOf(file, road, making);
      } finally {
        const left = (hooksInMaking.get(file) ?? []).filter((m) => m !== making);
        if (left.length) hooksInMaking.set(file, left);
        else hooksInMaking.delete(file);
      }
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
    stopHook,
    /** Item 271d: a workflow's file was deleted or renamed, so the address made for it is stopped through `stopHook`, the one
     *  road "Stop this address" takes. "none": it had no address. "relay_unreached": forgotten here, but the relay was not
     *  told now (the link is down), so it lets the address go at its next ready; the page says so. */
    stopHookOfFile(file: string, road: HookRoad): HookStopped {
      // a "Make a webhook address" for this file still waiting must not save, or keep, an address for what is now gone
      for (const making of hooksInMaking.get(file) ?? []) making.moved = true;
      const hit = bindingOf(readHookBindings(), file);
      return hit ? stopHook(hit.id, road) : "none";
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
      if (ss.onOutboxWorkflow) offs.push(ss.onOutboxWorkflow(outboxHandler));
      timer = setInterval(() => void tick(), TICK_MS);
      // the runs left going are picked up before the clock's first look, so a time due now finds their workflow still running
      void refresh()
        .then(resumeLeftovers)
        .then(tick);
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
