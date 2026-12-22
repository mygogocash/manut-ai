// Each lane's preview while the app runs, by the lane's preview key (`agent:<id>` for a chat lane, or `term:<id>` for a
// terminal-only lane): what its folder holds (read when its Preview is looked at, and again right before each Start, since
// Kit may have changed it), the command chosen from that, and its run (previewRun.ts). Live previews are owned by the Rust
// shell (`src-tauri/src/preview.rs`) across a webview reload and re-adopted here (`adoptPreviews`) into matching lanes;
// orphaned previews and previews whose session closes (`forgetPreview`) or when the app exits are stopped cleanly.
import { useSyncExternalStore } from "react";
import type { Need } from "./preview";
import { getPreviewHost, type ListedPreview, type PreviewEvent, type PreviewHost } from "./previewHost";
import {
  adoptedRun,
  exitRun,
  isLive,
  linesRun,
  NOT_STARTED,
  planOf,
  previewSecrets,
  printsAddress,
  refusedRun,
  startedRun,
  startingRun,
  stoppingRun,
  waitedRun,
  type PreviewPlan,
  type PreviewProject,
  type PreviewRun,
} from "./previewRun";
import { findDevUrl } from "@manut/dev-url";
import { createPortHintReader, portHints } from "../running/portHints";
import type { PortRow } from "../running/portTypes";
import { pathKey } from "../sessions/folders";
import { changes } from "../lib/changes";
import { observeLaneScripts, requestLaneScripts } from "./laneScripts";

export interface PreviewRecord {
  /** The lane's own folder it reads and runs in. */
  dir: string;
  /** The shell's canonicalized lane folder returned on adoption, used alongside `dir` for port matching when symlinked. */
  canonicalDir?: string | null;
  /** A read of the folder is under way. */
  reading: boolean;
  /** A Start click is awaiting adoption, fresh folder read, or script approval before `run.phase` flips to `starting`. */
  starting?: boolean;
  /** What the folder held when it was last read, and the command chosen from it. */
  project: PreviewProject | null;
  plan: PreviewPlan | null;
  /** Why the folder could not be read: the shell's word. */
  readWhy: string | null;
  run: PreviewRun;
  /** A loopback address inferred only from this preview's shell-owned listeners. */
  detectedUrl?: string | null;
  /** The secrets the Start that began the run (`since`) put on samples, taken from the fresh read that Start launched with. It lives
   *  here, not in a pane, so closing the pane or switching between Chat and Terminal view keeps it. A run adopted after a reload
   *  has none. */
  launchSamples?: { since: number; names: string[] } | null;
  /** Open was pressed and the browser could not be reached. */
  openFailed: boolean;
  /** Which Start the run is: an answer or a line of an earlier one (a run whose session closed, or one replaced) is not this run's. */
  token: number;
}

const EMPTY: PreviewRecord = Object.freeze({ dir: "", reading: false, project: null, plan: null, readWhy: null, run: NOT_STARTED, openFailed: false, token: 0 }) as PreviewRecord;

/** The clock the wait for an address runs on (a test moves it by hand). */
export interface PreviewClock {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
}
const realClock: PreviewClock = { now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/** The most live events buffered while an adoption call is in flight, before the snapshot lands. */
const MAX_BUFFERED_ADOPT_EVENTS = 500;

/** The preview store key for a session: its chat key (`agent:<id>`) when it has one, else `term:<id>` for a terminal-only lane. */
export const previewKeyFor = (sessionId: string, chatKey: string | null | undefined): string => chatKey || `term:${sessionId}`;

const records = new Map<string, PreviewRecord>();
const waits = new Map<string, unknown>();
/** Per-lane read number so closing or switching a pane cancels stale in-flight project reads. The numbers come from one counter
 *  that never repeats (not one per lane): `forgetPreview` and `resetPreviewRuns` delete a lane's entry, and a per-lane count
 *  would then give the next read the number an older, still-pending read holds, so the older answer would pass for the newer. */
const readSeq = new Map<string, number>();
let readCounter = 0;
/** The lane's Start read while it is in flight. A pane that opens meanwhile shares it instead of superseding it, so reopening
 *  the preview pane never makes a pressed Start return without launching or saying why. */
const pendingStart = new Map<string, { dir: string; promise: Promise<PreviewProject | null> }>();
/** Per-lane in-flight Start ticket so closing and reopening a preview pane while Start awaits read/approval preserves
 *  busy state and blocks a second concurrent launch. */
const startingKeys = new Map<string, number>();
let startCounter = 0;
/** Per-lane in-flight reload adoption promise so clicking Start while adopting waits instead of stopping the live preview. */
const adopting = new Map<string, Promise<void>>();
/** The whole reload adoption in flight (the listing included), so a Start pressed while the shell's list is still pending waits
 *  too: before the listing lands no lane is in `adopting` yet, and that Start would launch a run the retained preview then loses to. */
let adoptionRun: Promise<void> | null = null;
/** Lets go of the hold [`holdPreviewAdoption`] put on `adoptionRun`. */
let releaseHold: (() => void) | null = null;
/** A restored lane with a retained preview registers its adoption only once the shell is ready, which is after the page can be
 *  used. The session store holds the adoption here, synchronously as it restores the lanes, so a Start pressed in that gap waits
 *  for the adoption (and then finds the lane live) instead of marking the lane `starting`, which the adoption would read as live
 *  and so stop the retained preview as an orphan. [`adoptPreviews`] (or `releasePreviewAdoptionHold`) lets go of it. */
export function holdPreviewAdoption(): void {
  if (releaseHold) return;
  adoptionRun = new Promise<void>((resolve) => {
    releaseHold = resolve;
  });
}
/** Ends the hold without an adoption (the shell never became ready), so Start is not left waiting for one. */
export function releasePreviewAdoptionHold(): void {
  const release = releaseHold;
  releaseHold = null;
  if (release) release();
}
/** Waits for the reload adoption, and for this lane's own, to finish. */
async function adoptionsSettled(key: string): Promise<void> {
  if (adoptionRun) await adoptionRun.catch(() => undefined);
  const pending = adopting.get(key);
  if (pending) await pending.catch(() => undefined);
}
/** Per-lane lifetime counter: `forgetPreview` bumps it, so an operation that began before the session closed can tell. */
const lifetimes = new Map<string, number>();
let resetEpoch = 0;
const lifeOf = (key: string): string => `${resetEpoch}:${lifetimes.get(key) ?? 0}`;
const listeners = changes();
let version = 0;
let tokens = 0;
let adoptEpoch = 0;
let clock = realClock;
let hostOverride: PreviewHost | null = null;
const host = (): PreviewHost => hostOverride ?? getPreviewHost();

const changed = () => {
  version++;
  listeners.emit();
};
const patch = (key: string, next: Partial<PreviewRecord>) => {
  records.set(key, { ...(records.get(key) ?? EMPTY), ...next });
  changed();
};
const runOf = (key: string): PreviewRun => records.get(key)?.run ?? NOT_STARTED;
const current = (key: string, token: number) => records.get(key)?.token === token;
const word = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

function clearWait(key: string) {
  const t = waits.get(key);
  if (t !== undefined) clock.clearTimer(t);
  waits.delete(key);
}

/** The lane's run is now `run`; the wait for its address goes once it is over. */
function setRun(key: string, run: PreviewRun) {
  const r = records.get(key);
  if (!r || r.run === run) return;
  patch(key, { run });
  if (!isLive(run)) clearWait(key);
}

/** Invalidates any in-flight `readPreview` for `key` (called when a preview pane closes or switches lanes) so a stale
 *  response cannot overwrite a newer project read or hide a newly added dev script. */
export function cancelPreviewRead(key: string): void {
  readSeq.set(key, ++readCounter);
  const currentRec = records.get(key);
  if (currentRec?.reading) patch(key, { reading: false });
}

/** A display read whose own `signal` was aborted (its pane closed) is dropped, and only the busy flag it set is cleared: a Start's
 *  read or an adoption's refresh, which pass no signal, are never cancelled by a pane closing. */
function dropAborted(key: string): null {
  if (records.get(key)?.reading) patch(key, { reading: false });
  return null;
}

/** Read what the lane's own folder `dir` holds and choose the command from it. The project, or null when it could not be read
 *  (the record then says why), the read was cancelled/superseded, or the lane was forgotten meanwhile. */
export function readPreview(key: string, dir: string, signal?: AbortSignal, forStart = false): Promise<PreviewProject | null> {
  if (!forStart) {
    const pending = pendingStart.get(key);
    // The display shares a Start's read of the same folder; its own signal still drops its answer if its pane closed meanwhile.
    if (pending && pending.dir === dir) return pending.promise.then((project) => (signal?.aborted ? null : project));
  }
  const seq = ++readCounter;
  readSeq.set(key, seq);
  const promise = readOnce(key, dir, seq, signal);
  if (forStart) {
    const entry = { dir, promise };
    pendingStart.set(key, entry);
    void promise.finally(() => {
      if (pendingStart.get(key) === entry) pendingStart.delete(key);
    });
  }
  return promise;
}

async function readOnce(key: string, dir: string, seq: number, signal?: AbortSignal): Promise<PreviewProject | null> {
  const before = records.get(key);
  patch(key, { dir, reading: true, ...(before && before.dir !== dir ? { canonicalDir: null, project: null, plan: null, readWhy: null } : {}) });
  try {
    const project = await host().read(dir);
    if (readSeq.get(key) !== seq || records.get(key)?.dir !== dir) return null;
    if (signal?.aborted) return dropAborted(key);
    if (project.laneScripts) observeLaneScripts(project.laneScripts.worktree ?? dir, project.laneScripts);
    patch(key, { reading: false, project, plan: planOf(project), readWhy: null });
    return project;
  } catch (e) {
    if (readSeq.get(key) !== seq || records.get(key)?.dir !== dir) return null;
    if (signal?.aborted) return dropAborted(key);
    patch(key, { reading: false, project: null, plan: null, readWhy: word(e) });
    return null;
  }
}

/** Start the lane's preview in its own folder `dir`, at most one per lane: the folder is read again first and the command chosen
 *  from what it holds now (the shell runs it only while package.json is still that text), and it runs with `needs`, the secrets
 *  Kit's changes read, and the secrets the folder's `.env.example` names, each on its sample (`previewSecrets`). An optional `guard`
 *  rechecks caller scope (such as active workspace) after each await so a late completion after a switch changes nothing. */
export async function startPreview(
  key: string,
  dir: string,
  needs: readonly Need[],
  checked: { asked: readonly string[]; kept: readonly string[] } | null = null,
  guard?: () => boolean,
): Promise<void> {
  if (startingKeys.has(key) || isLive(runOf(key))) return;
  if (guard && !guard()) return;
  const startTicket = ++startCounter;
  startingKeys.set(key, startTicket);
  patch(key, { starting: true });
  try {
    // The lane's lifetime as of this press: if its session closes during any wait below, `forgetPreview` changes it and Start
    // returns before it can read the folder again (which would recreate the forgotten record) or start a server no session controls.
    const life = lifeOf(key);
    // A listing that failed before is asked again first, so a retained preview is found (and gets its Stop) instead of Start
    // reporting it as the run it just launched.
    if (unconfirmedLanes) await adoptPreviews(unconfirmedLanes);
    // Wait for the reload adoption (the listing too) so pressing Start never replaces and stops the live preview.
    await adoptionsSettled(key);
    if (lifeOf(key) !== life || isLive(runOf(key)) || (guard && !guard())) return;
    // The listing failed again: whether the shell retains a preview of this folder is unknown, so nothing is launched (it could
    // answer "running" and leave a preview with no Stop). The person is told and can press Start to ask again.
    if (unconfirmedLanes) {
      patch(key, { dir, run: refusedRun(runOf(key), "unconfirmed") });
      return;
    }
    const shown = records.get(key)?.plan;
    const project = await readPreview(key, dir, undefined, true);
    if (lifeOf(key) !== life || (guard && !guard())) return;
    await adoptionsSettled(key);
    if (lifeOf(key) !== life || (guard && !guard())) return;
    const plan = records.get(key)?.plan;
    if (!project || !plan || "none" in plan || (!plan.scriptHash && project.packageJson === null) || isLive(runOf(key))) return;
    if (plan.scriptHash && plan.scriptWorktree) {
      if (shown && (!("scriptHash" in shown) || shown.scriptHash !== plan.scriptHash)) return;
      if (!host().startScripts || !(await requestLaneScripts(plan.scriptWorktree, "run", plan.scriptHash))) return;
      // The approval is another wait: an adoption that began during it may have restored a live run, so wait for it and then
      // check the lane, the project the approval covered and the run again, right before launching.
      await adoptionsSettled(key);
      if (lifeOf(key) !== life || records.get(key)?.project !== project || isLive(runOf(key)) || (guard && !guard())) return;
    }
    const token = ++tokens;
    const since = clock.now();
    const wait = host().startWait;
    // Every secret goes on its sample from here: a value the project keeps in this Mac's keychain is put over its sample by the shell
    // as the process starts (item 293, preview_secrets.rs), so no real one passes through the page.
    const env = previewSecrets(needs, project.envExample, {});
    // `checked` null: the keychain read had not answered at the press, so nothing is claimed. The names come from `env`, the very list
    // this launch runs with after the fresh read, but only a name the keychain read covered can be called a sample: one the fresh
    // read added was never asked, and the shell may still put a saved real value over it.
    const launchSamples = {
      since,
      names: checked === null ? [] : env.map(([name]) => name).filter((name) => checked.asked.includes(name) && !checked.kept.includes(name)),
    };
    patch(key, { run: startingRun(plan.label, since), token, openFailed: false, detectedUrl: null, launchSamples });
    clearWait(key);
    waits.set(
      key,
      clock.setTimer(() => {
        if (current(key, token)) setRun(key, waitedRun(runOf(key), clock.now(), wait));
      }, wait),
    );
    const readHint = createPortHintReader(() => portHints.emit());
    const onEvent = (ev: PreviewEvent) => {
      if (!current(key, token) || (guard && !guard())) return;
      const run = runOf(key);
      setRun(key, ev.event === "lines" ? linesRun(run, ev.lines) : exitRun(run, ev.code, ev.stopped));
      if (ev.event === "lines") readHint(ev.lines.join("\n") + "\n");
    };
    try {
      const id = plan.scriptHash
        ? await host().startScripts!(dir, plan.scriptHash, env, onEvent, key)
        : await host().start(dir, plan.argv, project.packageJson!, env, onEvent, key);
      if (!current(key, token) || (guard && !guard())) {
        // its session closed, the lane was forgotten, or the caller switched scope while the shell started it: stop at once
        void host().stop(id).catch(() => undefined);
        if (current(key, token)) setRun(key, NOT_STARTED);
        return;
      }
      const before = runOf(key);
      setRun(key, waitedRun(startedRun(before, id), clock.now(), wait));
      portHints.emit();
      // Stop was pressed before the shell answered: it stops now
      if (before.phase === "stopping") void stopById(key, id, before);
    } catch (e) {
      if (!current(key, token)) return;
      if (guard && !guard()) {
        setRun(key, NOT_STARTED);
        return;
      }
      const why = word(e);
      setRun(key, refusedRun(runOf(key), why));
      // Kit changed package.json between the read and the start: the view shows the command chosen from what is there now
      if (why === "changed") void readPreview(key, dir);
    }
  } finally {
    if (startingKeys.get(key) === startTicket) {
      startingKeys.delete(key);
      if (records.has(key)) patch(key, { starting: false });
    }
  }
}

/** The shell stops run `id`. `gone`: it had ended, and its end is said here in case the shell's own word never comes. When the
 *  shell does not answer, the run goes back to how it was, so Stop can be pressed again. */
async function stopById(key: string, id: number, was: PreviewRun) {
  const token = records.get(key)?.token;
  try {
    const answer = await host().stop(id);
    if (answer === "gone" && records.get(key)?.token === token) setRun(key, exitRun(runOf(key), null, true));
  } catch {
    if (records.get(key)?.token === token && runOf(key).phase === "stopping") setRun(key, { ...runOf(key), phase: was.phase === "stopping" ? "starting" : was.phase });
  }
}

/** Stop the lane's preview. Its end then says it was stopped. */
export async function stopPreview(key: string): Promise<void> {
  const run = runOf(key);
  if (!isLive(run) || run.phase === "stopping") return;
  setRun(key, stoppingRun(run));
  if (run.id !== null) await stopById(key, run.id, run);
}

/** Open this preview's printed or discovered address in the person's browser. */
export async function openPreview(key: string): Promise<void> {
  const run = previewDisplayRun(records.get(key) ?? EMPTY);
  if (run.phase !== "running" || !run.url) return;
  try {
    await host().open(run.url);
    patch(key, { openFailed: false });
  } catch {
    patch(key, { openFailed: true });
  }
}

/** Discovery supplies only an address-free preview's own listener, never a substitute for refused output. */
export function previewDisplayRun(record: PreviewRecord): PreviewRun {
  const run = record.run;
  return record.detectedUrl && !run.url && !run.printedAddress && (run.phase === "starting" || run.phase === "quiet")
    ? { ...run, phase: "running", url: record.detectedUrl } : run;
}

/** Session kind, shell id and folder must all match. Another lane or a terminal supplies no frame address. */
export function applyPreviewPorts(rows: readonly PortRow[]): void {
  for (const [key, record] of records) {
    const dirKey = pathKey(record.dir);
    const canonKey = record.canonicalDir ? pathKey(record.canonicalDir) : null;
    const row = isLive(record.run) && record.run.id !== null
      ? rows.find(
          (r) =>
            r.kind === "preview" &&
            r.session === record.run.id &&
            (pathKey(r.folder) === dirKey || (canonKey !== null && pathKey(r.folder) === canonKey)),
        )
      : null;
    const detectedUrl = row?.url ?? null;
    if (record.detectedUrl !== detectedUrl) patch(key, { detectedUrl });
  }
}

/** A lane currently open in the page that can adopt a shell-owned preview across a webview reload. */
export interface AdoptableLane {
  key: string;
  dir: string;
}

/** Re-adopts live or recently exited previews kept by the shell across a webview reload into their matching open lanes.
 *  Orphaned previews that match no open lane are stopped so nothing runs unseen; a stale adoption (`stale`, when a newer
 *  webview reload has already begun) leaves the preview untouched for the newer page. */
export function adoptPreviews(lanes: () => readonly AdoptableLane[]): Promise<void> {
  const held = releaseHold;
  releaseHold = null;
  const run: Promise<void> = adoptAll(lanes).finally(() => {
    if (adoptionRun === run) adoptionRun = null;
    // The Starts that waited on the hold go on only now, after the adoption has settled.
    held?.();
  });
  adoptionRun = run;
  return run;
}

/** How many times one adoption asks the shell for its retained previews before it calls the answer unknown. */
const MAX_LIST_ATTEMPTS = 3;
/** The lanes of an adoption whose listing failed every attempt, so the next Start can ask again. */
let unconfirmedLanes: (() => readonly AdoptableLane[]) | null = null;

async function adoptAll(lanes: () => readonly AdoptableLane[]): Promise<void> {
  const h = host();
  if (!h.list || !h.adopt) return;
  const epoch = ++adoptEpoch;
  const initialLanes = lanes();
  let listed: ListedPreview[] | null = null;
  for (let attempt = 0; attempt < MAX_LIST_ATTEMPTS && listed === null; attempt++) {
    listed = await h.list(initialLanes.map((l) => l.dir)).catch(() => null);
    if (epoch !== adoptEpoch) return;
  }
  if (listed === null) {
    // The shell never answered: that is not "nothing is kept". The next Start asks again before it launches anything.
    unconfirmedLanes = lanes;
    return;
  }
  unconfirmedLanes = null;
  if (listed.length === 0) return;

  const open = lanes();
  const claimed = new Set<string>();
  const sameFolder = (item: ListedPreview, dir: string): boolean => {
    const candidate = pathKey(dir);
    return candidate === pathKey(item.folder) || (!!item.matchedFolder && candidate === pathKey(item.matchedFolder));
  };
  const matchFor = (item: ListedPreview): AdoptableLane | null => {
    if (item.sessionKey) {
      const exact = open.find((l) => l.key === item.sessionKey && sameFolder(item, l.dir) && !claimed.has(l.key) && !isLive(runOf(l.key)));
      if (exact) return exact;
    }
    return open.find((l) => sameFolder(item, l.dir) && !claimed.has(l.key) && !isLive(runOf(l.key))) ?? null;
  };

  await Promise.all(
    listed.map((item) => {
      const lane = matchFor(item);
      if (!lane) {
        // No open lane owns this preview any longer: stop it if still running so it never leaks unseen. A stop whose answer is
        // lost leaves the outcome unknown, so the listing is marked unconfirmed: the next Start lists again (and so checks the
        // preview is still unowned) before it stops this one again or launches anything.
        if (item.exited) return Promise.resolve();
        return h.stop(item.id).then(
          () => undefined,
          () => {
            if (epoch === adoptEpoch) unconfirmedLanes = lanes;
          },
        );
      }
      claimed.add(lane.key);
      const { key, dir } = lane;
      const runAdopt = (async () => {
        const token = ++tokens;
        patch(key, { dir, canonicalDir: item.folder, token, openFailed: false, detectedUrl: null });
        clearWait(key);

        const bufferedLines: Extract<PreviewEvent, { event: "lines" }>[] = [];
        // The first event that printed an address, kept apart from the bounded tail so a flood of later lines cannot hide it.
        let bufferedAddress: Extract<PreviewEvent, { event: "lines" }> | null = null;
        // The first event holding an address of this computer, kept apart from the one above: a remote address printed first must
        // not hide the loopback one printed after it, and a remote-only server must still block the listener fallback.
        let bufferedUrl: Extract<PreviewEvent, { event: "lines" }> | null = null;
        let bufferedExit: Extract<PreviewEvent, { event: "exit" }> | null = null;
        let attached = false;
        const readHint = createPortHintReader(() => portHints.emit());
        const deliver = (ev: PreviewEvent) => {
          if (!current(key, token)) return;
          const run = runOf(key);
          setRun(key, ev.event === "lines" ? linesRun(run, ev.lines) : exitRun(run, ev.code, ev.stopped));
          if (ev.event === "lines") readHint(ev.lines.join("\n") + "\n");
        };
        const onEvent = (ev: PreviewEvent) => {
          if (!current(key, token)) return;
          if (!attached) {
            // Preserve any exit event independently of the bounded line buffer so a flood of lines never hides process exit.
            if (ev.event === "exit") bufferedExit = ev;
            else {
              if (!bufferedAddress && printsAddress(ev.lines)) bufferedAddress = ev;
              if (!bufferedUrl && findDevUrl(ev.lines)) bufferedUrl = ev;
              // At the limit the oldest event goes and the newest stays, so the log's tail is the latest output.
              if (bufferedLines.length >= MAX_BUFFERED_ADOPT_EVENTS) bufferedLines.shift();
              bufferedLines.push(ev);
            }
            return;
          }
          deliver(ev);
        };

        try {
          const adopted = await h.adopt!(item.id, onEvent);
          const stillOpen = epoch === adoptEpoch && current(key, token) && lanes().some((l) => l.key === key && sameFolder(item, l.dir));
          if (!stillOpen) {
            if (!adopted.exit) void h.stop(adopted.id).catch(() => undefined);
            return;
          }
          const wait = h.startWait;
          const rebuilt = adoptedRun({
            id: adopted.id,
            label: adopted.label,
            since: adopted.since,
            urlLines: adopted.urlLines,
            lines: adopted.lines,
            exit: adopted.exit,
            now: clock.now(),
            wait,
          });
          patch(key, { dir, canonicalDir: adopted.folder, run: rebuilt, openFailed: false, detectedUrl: null });
          attached = true;
          // The kept address event first (unless the tail still holds it), then the tail in order.
          if (bufferedAddress && !bufferedLines.includes(bufferedAddress)) deliver(bufferedAddress);
          if (bufferedUrl && bufferedUrl !== bufferedAddress && !bufferedLines.includes(bufferedUrl)) deliver(bufferedUrl);
          for (const ev of bufferedLines) deliver(ev);
          if (bufferedExit) deliver(bufferedExit);
          const after = runOf(key);
          if (after.phase === "starting" && after.id !== null) {
            const remaining = Math.max(0, wait - (clock.now() - after.since));
            waits.set(
              key,
              clock.setTimer(() => {
                if (current(key, token)) setRun(key, waitedRun(runOf(key), clock.now(), wait));
              }, remaining),
            );
          }
          portHints.emit();
          // Refresh package.json and .env.example in the background so sample secret names and Start again stay accurate.
          void readPreview(key, dir);
        } catch (e) {
          const why = word(e);
          // A stale adoption belongs to a newer page load; attached already has a listener; gone is already ended.
          if (why === "stale" || why === "attached" || why === "gone") return;
          // Any other refusal (such as not_a_lane after worktree removal) leaves the preview unadoptable: stop it now.
          if (!item.exited) void h.stop(item.id).catch(() => undefined);
        }
      })();
      adopting.set(key, runAdopt);
      return runAdopt.finally(() => {
        if (adopting.get(key) === runAdopt) adopting.delete(key);
      });
    }),
  );
}

/** The lane's session closed: its preview stops, and what was kept of it goes. */
export function forgetPreview(key: string): void {
  lifetimes.set(key, (lifetimes.get(key) ?? 0) + 1);
  readSeq.delete(key);
  pendingStart.delete(key);
  startingKeys.delete(key);
  adopting.delete(key);
  const r = records.get(key);
  if (!r) return;
  clearWait(key);
  records.delete(key);
  changed();
  if (r.run.id !== null && isLive(r.run)) void host().stop(r.run.id).catch(() => undefined);
}

/** The lane whose preview the shell knows as `id`, by its chat key: what keeps running names a preview's lane by it. */
export function chatOfPreview(id: number): string | null {
  for (const [key, r] of records) if (r.run.id === id) return key;
  return null;
}

const subscribe = (l: () => void) => {
  return listeners.subscribe(l);
};

/** `wake` is called when any lane's preview changes (the lane's window reads the preview again, item 163h); returns how to stop. */
export const onPreviewChange = (wake: () => void): (() => void) => subscribe(wake);

/** The lane's preview, drawn again as it changes. */
export function usePreviewRecord(key: string): PreviewRecord {
  return useSyncExternalStore(
    subscribe,
    () => records.get(key) ?? EMPTY,
    () => records.get(key) ?? EMPTY,
  );
}

/** Changes whenever any lane's preview does (what keeps running names a preview's lane by it). */
export function usePreviewsVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

/** The lane's preview as it is now (tests, and what keeps running). */
export const previewRecord = (key: string): PreviewRecord => records.get(key) ?? EMPTY;

/** Tests: a host and a clock of their own, and nothing kept. */
export function setPreviewTestHooks(o: { host?: PreviewHost | null; clock?: PreviewClock | null }): void {
  if (o.host !== undefined) hostOverride = o.host;
  if (o.clock !== undefined) clock = o.clock ?? realClock;
}
export function resetPreviewRuns(): void {
  adoptEpoch++;
  resetEpoch++;
  lifetimes.clear();
  readSeq.clear();
  pendingStart.clear();
  startingKeys.clear();
  adopting.clear();
  adoptionRun = null;
  unconfirmedLanes = null;
  releasePreviewAdoptionHold();
  for (const k of [...waits.keys()]) clearWait(k);
  records.clear();
  changed();
}
