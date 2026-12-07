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
  refusedRun,
  startedRun,
  startingRun,
  stoppingRun,
  waitedRun,
  type PreviewPlan,
  type PreviewProject,
  type PreviewRun,
} from "./previewRun";
import { createPortHintReader, portHints } from "../running/portHints";
import type { PortRow } from "../running/portTypes";
import { pathKey } from "../sessions/folders";
import { changes } from "../lib/changes";
import { observeLaneScripts, requestLaneScripts } from "./laneScripts";

export interface PreviewRecord {
  /** The lane's own folder it reads and runs in. */
  dir: string;
  /** A read of the folder is under way. */
  reading: boolean;
  /** What the folder held when it was last read, and the command chosen from it. */
  project: PreviewProject | null;
  plan: PreviewPlan | null;
  /** Why the folder could not be read: the shell's word. */
  readWhy: string | null;
  run: PreviewRun;
  /** A loopback address inferred only from this preview's shell-owned listeners. */
  detectedUrl?: string | null;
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

/** Read what the lane's own folder `dir` holds and choose the command from it. The project, or null when it could not be read
 *  (the record then says why) or the lane was forgotten meanwhile. */
export async function readPreview(key: string, dir: string): Promise<PreviewProject | null> {
  const before = records.get(key);
  patch(key, { dir, reading: true, ...(before && before.dir !== dir ? { project: null, plan: null, readWhy: null } : {}) });
  try {
    const project = await host().read(dir);
    if (records.get(key)?.dir !== dir) return null;
    if (project.laneScripts) observeLaneScripts(project.laneScripts.worktree ?? dir, project.laneScripts);
    patch(key, { reading: false, project, plan: planOf(project), readWhy: null });
    return project;
  } catch (e) {
    if (records.get(key)?.dir !== dir) return null;
    patch(key, { reading: false, project: null, plan: null, readWhy: word(e) });
    return null;
  }
}

/** Start the lane's preview in its own folder `dir`, at most one per lane: the folder is read again first and the command chosen
 *  from what it holds now (the shell runs it only while package.json is still that text), and it runs with `needs`, the secrets
 *  Kit's changes read, and the secrets the folder's `.env.example` names, each on its sample (`previewSecrets`). */
export async function startPreview(key: string, dir: string, needs: readonly Need[]): Promise<void> {
  if (isLive(runOf(key))) return;
  const shown = records.get(key)?.plan;
  const project = await readPreview(key, dir);
  const plan = records.get(key)?.plan;
  if (!project || !plan || "none" in plan || (!plan.scriptHash && project.packageJson === null) || isLive(runOf(key))) return;
  if (plan.scriptHash && plan.scriptWorktree) {
    if (shown && (!("scriptHash" in shown) || shown.scriptHash !== plan.scriptHash)) return;
    if (!host().startScripts || !(await requestLaneScripts(plan.scriptWorktree, "run", plan.scriptHash))) return;
    if (records.get(key)?.project !== project || isLive(runOf(key))) return;
  }
  const token = ++tokens;
  const since = clock.now();
  const wait = host().startWait;
  patch(key, { run: startingRun(plan.label, since), token, openFailed: false, detectedUrl: null });
  clearWait(key);
  waits.set(
    key,
    clock.setTimer(() => {
      if (current(key, token)) setRun(key, waitedRun(runOf(key), clock.now(), wait));
    }, wait),
  );
  // Every secret goes on its sample from here: a value the project keeps in this Mac's keychain is put over its sample by the shell
  // as the process starts (item 293, preview_secrets.rs), so no real one passes through the page.
  const env = previewSecrets(needs, project.envExample, {});
  const readHint = createPortHintReader(() => portHints.emit());
  const onEvent = (ev: PreviewEvent) => {
    if (!current(key, token)) return;
    const run = runOf(key);
    setRun(key, ev.event === "lines" ? linesRun(run, ev.lines) : exitRun(run, ev.code, ev.stopped));
    if (ev.event === "lines") readHint(ev.lines.join("\n") + "\n");
  };
  try {
    const id = plan.scriptHash
      ? await host().startScripts!(dir, plan.scriptHash, env, onEvent, key)
      : await host().start(dir, plan.argv, project.packageJson!, env, onEvent, key);
    if (!current(key, token)) {
      // its session closed, or the lane was forgotten, while the shell started it: it stops at once, so nothing runs unseen
      void host().stop(id).catch(() => undefined);
      return;
    }
    const before = runOf(key);
    setRun(key, waitedRun(startedRun(before, id), clock.now(), wait));
    portHints.emit();
    // Stop was pressed before the shell answered: it stops now
    if (before.phase === "stopping") void stopById(key, id, before);
  } catch (e) {
    if (!current(key, token)) return;
    const why = word(e);
    setRun(key, refusedRun(runOf(key), why));
    // Kit changed package.json between the read and the start: the view shows the command chosen from what is there now
    if (why === "changed") void readPreview(key, dir);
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
    const row = isLive(record.run) && record.run.id !== null
      ? rows.find(r => r.kind === "preview" && r.session === record.run.id && pathKey(r.folder) === pathKey(record.dir)) : null;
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
export async function adoptPreviews(lanes: () => readonly AdoptableLane[]): Promise<void> {
  const h = host();
  if (!h.list || !h.adopt) return;
  const epoch = ++adoptEpoch;
  const listed = await h.list().catch(() => [] as ListedPreview[]);
  if (epoch !== adoptEpoch || listed.length === 0) return;

  const open = lanes();
  const claimed = new Set<string>();
  const matchFor = (item: ListedPreview): AdoptableLane | null => {
    const folder = pathKey(item.folder);
    if (item.sessionKey) {
      const exact = open.find((l) => l.key === item.sessionKey && pathKey(l.dir) === folder && !claimed.has(l.key) && !isLive(runOf(l.key)));
      if (exact) return exact;
    }
    return open.find((l) => pathKey(l.dir) === folder && !claimed.has(l.key) && !isLive(runOf(l.key))) ?? null;
  };

  await Promise.all(
    listed.map(async (item) => {
      const lane = matchFor(item);
      if (!lane) {
        // No open lane owns this preview any longer: stop it if still running so it never leaks unseen.
        if (!item.exited) void h.stop(item.id).catch(() => undefined);
        return;
      }
      claimed.add(lane.key);
      const { key, dir } = lane;
      const token = ++tokens;
      patch(key, { dir, token, openFailed: false, detectedUrl: null });
      clearWait(key);

      const buffered: PreviewEvent[] = [];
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
          if (buffered.length < MAX_BUFFERED_ADOPT_EVENTS) buffered.push(ev);
          return;
        }
        deliver(ev);
      };

      try {
        const adopted = await h.adopt!(item.id, onEvent);
        const stillOpen = epoch === adoptEpoch && current(key, token) && lanes().some((l) => l.key === key && pathKey(l.dir) === pathKey(dir));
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
        patch(key, { dir, run: rebuilt, openFailed: false, detectedUrl: null });
        attached = true;
        for (const ev of buffered) deliver(ev);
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
        // A stale adoption belongs to a newer page load; an attached preview already has a live listener.
        if (why === "stale" || why === "attached") return;
        if (!item.exited && !lanes().some((l) => l.key === key && pathKey(l.dir) === pathKey(dir))) {
          void h.stop(item.id).catch(() => undefined);
        }
      }
    }),
  );
}

/** The lane's session closed: its preview stops, and what was kept of it goes. */
export function forgetPreview(key: string): void {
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
  for (const k of [...waits.keys()]) clearWait(k);
  records.clear();
  changed();
}
