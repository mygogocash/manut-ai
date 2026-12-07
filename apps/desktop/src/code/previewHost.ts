// Where a lane's preview is read, started, stopped and opened (previewRun.ts says what is decided, previewStore.ts keeps each
// lane's). In the desktop app: the shell's `preview_read`, `preview_start`, `preview_stop` and `preview_open`
// (src-tauri/src/preview.rs). In a plain browser (dev, e2e against the mock bridge, Practice) there is no shell, so a mock runs a
// fake preview: it prints a dev server's lines and its address, lists itself with what keeps running (running/host.ts's mock),
// and records every call in `window.__manutPreviewCalls`. A test says what a folder holds, how the run goes and the address it
// prints through `window.__manutMockPreview`. A test can also stand in for the shell itself (`window.__manutPreviewShell`, a
// stubbed shell): the page then runs the desktop's own host against it, as it runs against the real shell.
import { portHints } from "../running/portHints";
import { MockRunningHost, getRunningHost } from "../running/host";
import { readProject, START_WAIT_MS, TAIL, type PreviewExit, type PreviewProject } from "./previewRun";
import { inTauri } from "../lib/tauri";
import { getScriptHost } from "./laneScripts";

/** What a running preview says: lines it printed (stdout and stderr, as they arrived), and once, how it ended. */
export type PreviewEvent = { event: "lines"; lines: string[] } | { event: "exit"; code: number | null; stopped: boolean };

/** A running or recently exited preview the shell kept across a webview reload, returned by `preview_list`. Never carries
 *  environment variables or secrets. */
export interface ListedPreview {
  id: number;
  folder: string;
  /** Caller lane folder spelling that resolved through `lane_folder` to `folder` when paths were passed to `preview_list`. */
  matchedFolder?: string;
  label: string;
  since: number;
  sessionKey: string | null;
  exited: boolean;
}

/** What `preview_adopt` returns when a reloaded page reattaches to a shell-owned preview: its metadata, early URL-bearing lines,
 *  the bounded tail of output printed so far, and its exit status if it ended while no page listened. */
export interface AdoptedPreview {
  id: number;
  folder: string;
  label: string;
  since: number;
  sessionKey: string | null;
  urlLines: string[];
  lines: string[];
  exit: PreviewExit | null;
}

export interface PreviewHost {
  readonly kind: "tauri" | "mock";
  /** How long a preview may take to print its address before the view stops saying it is starting (a test's mock shortens it). */
  readonly startWait: number;
  /** What the lane's own folder `dir` holds. Rejects with the shell's word (`not_a_lane`, `unsupported`). */
  read(dir: string): Promise<PreviewProject>;
  /** Start `argv` in `dir`, chosen from the package.json text `packageJson`, with the secrets `env` over the few variables a dev
   *  server needs. Its id; rejects with the shell's word (`changed`, `running`, `missing:pnpm`, …). */
  start(dir: string, argv: string[], packageJson: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void, sessionKey?: string): Promise<number>;
  startScripts?(dir: string, hash: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void, sessionKey?: string): Promise<number>;
  /** Previews kept by the shell whose page detached on reload, ready to be adopted or reaped. */
  list?(folders?: readonly string[]): Promise<ListedPreview[]>;
  /** Reattach to shell-owned preview `id`, returning its buffered snapshot and streaming subsequent events to `onEvent`. */
  adopt?(id: number, onEvent: (ev: PreviewEvent) => void): Promise<AdoptedPreview>;
  /** `stopping`, or `gone` when it had ended already. */
  stop(id: number): Promise<"stopping" | "gone">;
  /** Its address in the person's browser: only an address of this computer, which the shell checks again. */
  open(url: string): Promise<void>;
}

/** Reads a `preview_list` answer field by field, dropping malformed items rather than trusting raw shell payloads. */
export function readListedPreviews(raw: unknown): ListedPreview[] {
  if (!Array.isArray(raw)) return [];
  const out: ListedPreview[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "number" || !Number.isInteger(o.id) || o.id <= 0) continue;
    if (typeof o.folder !== "string" || o.folder === "" || typeof o.label !== "string") continue;
    if (typeof o.since !== "number" || !Number.isFinite(o.since) || o.since < 0) continue;
    const matchedFolder = typeof o.matchedFolder === "string" && o.matchedFolder !== "" ? o.matchedFolder : undefined;
    out.push({
      id: o.id,
      folder: o.folder,
      ...(matchedFolder ? { matchedFolder } : {}),
      label: o.label,
      since: o.since,
      sessionKey: typeof o.sessionKey === "string" && o.sessionKey !== "" ? o.sessionKey : null,
      exited: o.exited === true,
    });
  }
  return out;
}

/** Reads a `preview_adopt` answer field by field, returning null when the payload is malformed. */
export function readAdoptedPreview(raw: unknown): AdoptedPreview | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "number" || !Number.isInteger(o.id) || o.id <= 0) return null;
  if (typeof o.folder !== "string" || o.folder === "" || typeof o.label !== "string") return null;
  if (typeof o.since !== "number" || !Number.isFinite(o.since) || o.since < 0) return null;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
  let exit: PreviewExit | null = null;
  if (o.exit && typeof o.exit === "object") {
    const e = o.exit as Record<string, unknown>;
    exit = { code: typeof e.code === "number" && Number.isInteger(e.code) ? e.code : null, stopped: e.stopped === true };
  }
  return {
    id: o.id,
    folder: o.folder,
    label: o.label,
    since: o.since,
    sessionKey: typeof o.sessionKey === "string" && o.sessionKey !== "" ? o.sessionKey : null,
    urlLines: strings(o.urlLines),
    lines: strings(o.lines),
    exit,
  };
}


/** An event as the shell sent it, or null when it is not one: a line that is not text is dropped rather than shown wrong. */
export function readEvent(v: unknown): PreviewEvent | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.event === "lines" && Array.isArray(o.lines)) return { event: "lines", lines: o.lines.filter((l): l is string => typeof l === "string") };
  if (o.event === "exit") return { event: "exit", code: typeof o.code === "number" && Number.isInteger(o.code) ? o.code : null, stopped: o.stopped === true };
  return null;
}

/** The shell's refusal as its word. */
const word = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

// ---- Tauri ----------------------------------------------------------------------------------

export class TauriPreviewHost implements PreviewHost {
  readonly kind = "tauri" as const;
  readonly startWait = START_WAIT_MS;
  /** The shell's command bridge (a test stands in for it by overriding this). */
  protected async core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke" | "Channel">> {
    return import("@tauri-apps/api/core");
  }
  async read(dir: string) {
    const { invoke } = await this.core();
    let raw: unknown;
    try {
      raw = await invoke<unknown>("preview_read", { cwd: dir });
    } catch (e) {
      // a shell older than the preview has no such command: it cannot run one
      throw new Error(/not found/i.test(word(e)) ? "unsupported" : word(e), { cause: e });
    }
    const p = readProject(raw);
    if (!p) throw new Error("unsupported");
    const scripts = await getScriptHost().read(dir);
    return scripts.source || scripts.unreadable || scripts.run ? { ...p, laneScripts: scripts } : p;
  }
  async start(dir: string, argv: string[], packageJson: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void, sessionKey?: string) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<unknown>();
    ch.onmessage = (raw) => {
      const ev = readEvent(raw);
      if (ev) onEvent(ev);
    };
    try {
      return await invoke<number>("preview_start", {
        cwd: dir,
        argv,
        package: packageJson,
        env,
        ...(sessionKey ? { sessionKey } : {}),
        onEvent: ch,
      });
    } catch (e) {
      throw new Error(word(e), { cause: e });
    }
  }
  async list(folders?: readonly string[]) {
    const { invoke } = await this.core();
    try {
      const raw = folders?.length ? await invoke<unknown>("preview_list", { folders: [...folders] }) : await invoke<unknown>("preview_list");
      return readListedPreviews(raw);
    } catch (e) {
      // A shell older than item 269b has no preview_list command, so nothing detached can be adopted: that is an answer, an empty
      // list. Any other failure is not one, so it is thrown and the store retries instead of reading "nothing kept".
      if (/not found|unknown command|not allowed/i.test(word(e))) return [];
      throw new Error(word(e), { cause: e });
    }
  }
  async adopt(id: number, onEvent: (ev: PreviewEvent) => void) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<unknown>();
    ch.onmessage = (raw) => {
      const ev = readEvent(raw);
      if (ev) onEvent(ev);
    };
    try {
      const got = readAdoptedPreview(await invoke<unknown>("preview_adopt", { id, onEvent: ch }));
      if (!got) throw new Error("unreadable");
      return got;
    } catch (e) {
      throw new Error(word(e), { cause: e });
    }
  }
  async stop(id: number) {
    const { invoke } = await this.core();
    return (await invoke<unknown>("preview_stop", { id })) === "gone" ? ("gone" as const) : ("stopping" as const);
  }
  async startScripts(dir: string, hash: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void, sessionKey?: string) {
    const { invoke, Channel } = await this.core();
    const ch = new Channel<unknown>();
    ch.onmessage = (raw) => { const ev = readEvent(raw); if (ev) onEvent(ev); };
    return invoke<number>("lane_scripts_preview_start", { cwd: dir, hash, env, ...(sessionKey ? { sessionKey } : {}), onEvent: ch });
  }
  async open(url: string) {
    const { invoke } = await this.core();
    await invoke("preview_open", { url });
  }
}

// ---- Mock -----------------------------------------------------------------------------------

/** How a fake preview goes: `serve` prints its lines and then its address; `quiet` prints lines and never an address; `crash`
 *  prints an error (with a key in it, which the view must hide) and ends by itself with exit 1; `refuse:<word>` is a start the
 *  shell refuses with that word (`refuse:missing:pnpm`, `refuse:changed`). */
export type MockPreviewMode = "serve" | "quiet" | "crash" | `refuse:${string}`;

/** What `window.__manutMockPreview` gives a test (mock host only). */
export interface MockPreviewControl {
  /** What a folder holds, by folder; a folder left out holds `MOCK_PROJECT`. */
  projects: Record<string, PreviewProject>;
  mode: MockPreviewMode;
  /** How long a fake run takes to print its address, or to crash (ms). */
  delay: number;
  /** The read rejects with this word (`not_a_lane`, `unsupported`). */
  readError: string | null;
  /** How long the view waits for an address before it stops saying it is starting (ms): a test need not wait a minute. */
  startWait: number;
  /** The address the fake dev server prints as where it runs (`MOCK_URL` when not given): a spec points it at a stand-in page of
   *  its own, so the frame beside the lane shows a page. */
  url?: string;
  /** Detached previews seeded by a test to exercise reload adoption against the browser mock host. */
  held?: AdoptedPreview[];
}

/** Where the fake dev server says it runs, unless a test says otherwise: Vite's own default. */
export const MOCK_URL = "http://localhost:5173/";

export type MockPreviewCall =
  | { op: "read"; dir: string }
  | { op: "start"; dir: string; argv: string[]; env: [string, string][]; id?: number }
  | { op: "list" }
  | { op: "adopt"; id: number }
  | { op: "stop"; id: number }
  | { op: "open"; url: string };

type MockGlobals = { __manutMockPreview?: MockPreviewControl; __manutPreviewCalls?: MockPreviewCall[] };

/** The canvas's project: a Vite app with a `dev` script and pnpm's lockfile, whose `.env.example` names the shop ID and a Stripe
 *  key (with a sample that looks like a real key, so it is a secret by its value too). */
export const MOCK_PROJECT: PreviewProject = {
  packageJson: JSON.stringify({ name: "northlight-portal", private: true, scripts: { dev: "vite", build: "vite build", deploy: "wrangler deploy" } }, null, 2),
  files: [".env.example", "index.html", "package.json", "pnpm-lock.yaml", "src", "vite.config.ts"],
  envExample: "# PromptPay ID the QR code pays to\nPROMPTPAY_ID=\n\n# Stripe, for cards\nSTRIPE_SECRET_KEY=sk_test_replace_me\nVITE_STUDIO_NAME=Northlight Studio\n",
};

const ESC = "\u001b";

/** An address as Vite prints it, its port in bold (`http://localhost:\x1b[1m5173\x1b[22m/`), so the app reads it through the
 *  escapes as it reads a real one. */
const banner = (url: string) => url.replace(/:(\d+)\/$/, `:${ESC}[1m$1${ESC}[22m/`);
/** The port an address names, for what keeps running. */
const portOf = (url: string): number[] => {
  const port = /:(\d+)\/$/.exec(url);
  return port ? [Number(port[1])] : [];
};

interface FakeRun {
  dir: string;
  label: string;
  sessionKey: string | null;
  emit: ((ev: PreviewEvent) => void) | null;
  timers: ReturnType<typeof setTimeout>[];
  pid: number;
  started: number;
  argv: string[];
  urlLines: string[];
  lines: string[];
  exit: PreviewExit | null;
}

export class MockPreviewHost implements PreviewHost {
  readonly kind = "mock" as const;
  readonly control: MockPreviewControl;
  private next = 0;
  private runs = new Map<number, FakeRun>();
  constructor(private g: MockGlobals = globalThis as MockGlobals) {
    this.control = g.__manutMockPreview ?? { projects: {}, mode: "serve", delay: 400, readError: null, startWait: START_WAIT_MS };
    g.__manutMockPreview = this.control;
    // Seed any detached previews a browser test staged for reload adoption.
    for (const h of this.control.held ?? []) {
      this.next = Math.max(this.next, h.id);
      this.runs.set(h.id, {
        dir: h.folder,
        label: h.label,
        sessionKey: h.sessionKey,
        emit: null,
        timers: [],
        pid: 40_000 + h.id,
        started: h.since,
        argv: h.label.split(/\s+/),
        urlLines: [...h.urlLines],
        lines: [...h.lines].slice(-TAIL),
        exit: h.exit ? { ...h.exit } : null,
      });
    }
  }
  get startWait() {
    return this.control.startWait;
  }
  private log(c: MockPreviewCall) {
    (this.g.__manutPreviewCalls ??= []).push(c);
  }
  /** The mock list of what keeps running, when the page uses one. */
  private running(): MockRunningHost | null {
    const h = getRunningHost();
    return h instanceof MockRunningHost ? h : null;
  }
  /** Records output lines in the bounded buffer and delivers them when a page listener is attached. */
  private pushLines(run: FakeRun, batch: string[]) {
    for (const line of batch) {
      if (run.urlLines.length < 4 && line.includes("://")) run.urlLines.push(line);
      run.lines.push(line);
    }
    if (run.lines.length > TAIL) run.lines = run.lines.slice(-TAIL);
    run.emit?.({ event: "lines", lines: batch });
  }
  async read(dir: string) {
    this.log({ op: "read", dir });
    if (this.control.readError) throw new Error(this.control.readError);
    const p = this.control.projects[dir] ?? MOCK_PROJECT;
    const scripts = await getScriptHost().read(dir);
    return { packageJson: p.packageJson, files: [...p.files], envExample: p.envExample, ...(scripts.source || scripts.unreadable || scripts.run ? { laneScripts: scripts } : {}) };
  }
  async startScripts(dir: string, hash: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void, sessionKey?: string) {
    const scripts = await getScriptHost().read(dir);
    if (!scripts.run?.allowed || scripts.run.hash !== hash || scripts.run.refused) throw new Error("not_allowed");
    return this.start(dir, [], "", env, onEvent, sessionKey);
  }
  async start(dir: string, argv: string[], _packageJson: string, env: [string, string][], onEvent: (ev: PreviewEvent) => void, sessionKey?: string) {
    const call: MockPreviewCall = { op: "start", dir, argv: [...argv], env: env.map(([k, v]) => [k, v]) };
    this.log(call);
    const mode = this.control.mode;
    if (mode.startsWith("refuse:")) throw new Error(mode.slice("refuse:".length));
    if ([...this.runs.values()].some((r) => r.dir === dir && r.exit === null)) throw new Error("running");
    const id = ++this.next;
    call.id = id;
    const [manager, , script] = argv;
    const label = argv.length ? argv.join(" ") : "run";
    const run: FakeRun = {
      dir,
      label,
      sessionKey: sessionKey ?? null,
      emit: onEvent,
      timers: [],
      pid: 40_000 + id,
      started: Date.now(),
      argv: ["node", `/usr/local/lib/node_modules/${manager}/bin/${manager}.cjs`, "run", script],
      urlLines: [],
      lines: [],
      exit: null,
    };
    this.runs.set(id, run);
    const later = (ms: number, fn: () => void) => run.timers.push(setTimeout(fn, ms));
    later(0, () => this.pushLines(run, ["", `> northlight-portal@0.0.0 ${script} ${dir}`, "> vite", ""]));
    if (mode === "serve") {
      const url = this.control.url ?? MOCK_URL;
      later(this.control.delay, () => {
        this.pushLines(run, [`  ${ESC}[32m${ESC}[1mVITE${ESC}[22m v7.1.2${ESC}[39m  ready in 312 ms`, "", `  ${ESC}[32m➜${ESC}[39m  ${ESC}[1mLocal${ESC}[22m:   ${ESC}[36m${banner(url)}${ESC}[39m`, `  ${ESC}[2m➜  Network: use --host to expose${ESC}[22m`]);
        this.running()?.control.add({ kind: "preview", session: id, folder: dir, pid: run.pid, started: run.started, argv: run.argv, ports: portOf(url) });
        portHints.emit();
      });
    } else if (mode === "quiet") {
      later(this.control.delay, () => this.pushLines(run, ["Compiling the first build…", "Still compiling…"]));
      later(this.control.delay, () => this.running()?.control.add({ kind: "preview", session: id, folder: dir, pid: run.pid, started: run.started, argv: run.argv, ports: [] }));
    } else {
      later(this.control.delay, () => {
        this.pushLines(run, ["Error: Cannot find module 'vite'", "Require stack:", "- loaded with STRIPE_SECRET_KEY sk-FAKE0000000000000000TEST", "    at Module._resolveFilename (node:internal/modules/cjs/loader:1145:15)"]);
        this.end(id, 1, false);
      });
    }
    const control = this.running()?.control;
    if (control) control.stopPreview = (session) => void this.stop(session);
    return id;
  }
  async list() {
    this.log({ op: "list" });
    return [...this.runs.entries()]
      .filter(([, r]) => r.emit === null)
      .map(([id, r]) => ({ id, folder: r.dir, label: r.label, since: r.started, sessionKey: r.sessionKey, exited: r.exit !== null }));
  }
  async adopt(id: number, onEvent: (ev: PreviewEvent) => void) {
    this.log({ op: "adopt", id });
    const run = this.runs.get(id);
    if (!run) throw new Error("gone");
    if (run.emit !== null) throw new Error("attached");
    const snap: AdoptedPreview = {
      id,
      folder: run.dir,
      label: run.label,
      since: run.started,
      sessionKey: run.sessionKey,
      urlLines: [...run.urlLines],
      lines: [...run.lines],
      exit: run.exit ? { ...run.exit } : null,
    };
    if (run.exit) {
      this.runs.delete(id);
    } else {
      run.emit = onEvent;
      const control = this.running()?.control;
      if (control) control.stopPreview = (session) => void this.stop(session);
    }
    return snap;
  }
  /** The fake run `id` ends: its timers stop, its row leaves what keeps running, and its pane hears how it ended. */
  private end(id: number, code: number | null, stopped: boolean) {
    const run = this.runs.get(id);
    if (!run || run.exit !== null) return;
    run.timers.forEach(clearTimeout);
    run.timers = [];
    const running = this.running();
    if (running) running.control.set(running.control.rows.filter((r) => !(r.kind === "preview" && r.session === id)));
    if (run.emit) {
      this.runs.delete(id);
      run.emit({ event: "exit", code, stopped });
    } else {
      run.exit = { code, stopped };
    }
  }
  async stop(id: number) {
    this.log({ op: "stop", id });
    const run = this.runs.get(id);
    if (!run || run.exit !== null) {
      this.runs.delete(id);
      return "gone" as const;
    }
    // a hang-up a dev server ends on at once, as the shell's Stop gets from a real one
    setTimeout(() => this.end(id, null, true), 150);
    return "stopping" as const;
  }
  async open(url: string) {
    this.log({ op: "open", url });
  }
}

// ---- A stubbed shell -------------------------------------------------------------------------

/** What a test puts in `window.__manutPreviewShell` to stand in for the shell's preview commands in a plain browser: the shell's
 *  `invoke`, and its `Channel`, whose `onmessage` the stand-in calls with each event. */
export interface PreviewShellStub {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  Channel: new () => { onmessage: (message: unknown) => void };
}

/** The desktop's own host, against a test's stand-in for the shell: the commands it calls, their arguments and its reading of
 *  their answers and events are the ones the app runs. */
export class StubbedPreviewHost extends TauriPreviewHost {
  constructor(private stub: PreviewShellStub) {
    super();
  }
  protected override async core() {
    return { invoke: ((cmd: string, args?: Record<string, unknown>) => this.stub.invoke(cmd, args)) as never, Channel: this.stub.Channel as never };
  }
}

let host: PreviewHost | null = null;
export function getPreviewHost(): PreviewHost {
  if (host) return host;
  // Inside the desktop app the shell is real and nothing a page sets stands in for it.
  const stub = inTauri() ? undefined : (globalThis as { __manutPreviewShell?: PreviewShellStub }).__manutPreviewShell;
  return (host = inTauri() ? new TauriPreviewHost() : stub ? new StubbedPreviewHost(stub) : new MockPreviewHost());
}
