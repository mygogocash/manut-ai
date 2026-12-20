#!/usr/bin/env node
// The automated part of the journey baseline of #1107. It starts the desktop app's browser build in Practice mode (no bridge, so
// nothing reaches a real account), drives the three paths of paths.mjs in a fresh Chromium context each run, and writes every run
// with every step to one folder: runs.csv (the columns of ../results-template.csv, with the rows nobody has observed yet marked
// UNMEASURED), runs.json (everything the runner saw) and summary.md (the tables ../README.md quotes). It reports what it saw and
// nothing else: a step the app cannot do is UNSUPPORTED, never skipped, and the times are this machine's under its load.
//
//   node docs/ux/m0/1107/baseline/run.mjs --runs 3 --out <folder>
//
// It follows docs/perf-baseline.md: tool versions, the load average and the revision go with every result, and output goes to a
// folder of its own. It is not part of `pnpm test` or CI: it needs a browser and a dev server, and it measures, it does not gate.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { arch, cpus, loadavg, platform, release, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  BASE_REVISION,
  NETWORK_KEPT,
  STEP_RESULTS,
  baseWords,
  checkoutWords,
  clip,
  countSwitches,
  newNetwork,
  noteSocket,
  parseArgs,
  runOutcome,
  stopAway,
  summaryMarkdown,
  toCsv,
  unmeasuredRows,
} from "./lib.mjs";
import { PATH_INFO, definePaths } from "./paths.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** How long one scripted action may take before it counts as failed. The slowest at the base is starting the preview, whose
 *  stand-in host answers in well under a second; the rest is room for a loaded machine. */
const STEP_TIMEOUT_MS = 15_000;
/** How long a path's setup, made before the clock starts, may wait for one thing: ten lanes and their scripted test runs. */
const SETUP_TIMEOUT_MS = 60_000;
/** How long the dev server may take to answer its first request. A cold start first bundles the app's dependencies. */
const SERVER_START_MS = 120_000;
/** How often the runner asks the dev server whether it is up, while it starts. */
const SERVER_POLL_MS = 250;
/** How long one of those questions may wait for its answer, so a server that takes the connection and never answers cannot hold
 *  the start: the start is refused at SERVER_START_MS, at most one question late. */
const SERVER_ASK_MS = 5_000;
/** How long the dev server may take to stop when asked, before it is killed. */
const SERVER_STOP_MS = 5_000;
/** The most app errors one run keeps word for word. The count is always complete. */
const ERRORS_KEPT = 50;
/** Every run's window, language and zone: a desktop window, and a Thai machine in Bangkok, as the first path's person has. */
const VIEWPORT = Object.freeze({ width: 1280, height: 820 });
const LOCALE = "th-TH";
const TIMEZONE = "Asia/Bangkok";
/** The parts of the checkout whose change changes the app under test. Anything else (these docs) leaves the app as it was. */
const APP_PATHS = ["apps", "packages", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "patches"];
/** The runner's own files, beside this folder: its scripts and the fixtures its paths load. A change to them changes what a run
 *  does, so the checkout names the runner only when these are committed in it. */
const RUNNER_PARTS = ["baseline", "fixtures"];
/** The dev server's own dependency cache, so a run never shares one with another checkout's server on this machine. */
const VITE_CACHE = "node_modules/.vite-baseline-1107";

const USAGE = `Usage: node docs/ux/m0/1107/baseline/run.mjs [--runs N] [--paths LIST] [--out DIR] [--port P] [--shots DIR]
       node docs/ux/m0/1107/baseline/run.mjs --hand PATH [--port P]

Starts the desktop app's browser build in Practice mode on 127.0.0.1:P (default 5391), runs each path N times (default 3, at
most 20) and writes runs.csv, runs.json and summary.md to DIR (default: a new folder in the system's temporary folder).
  --paths  some of first-reply,owner-engineer,parallel (default: all three)
  --shots  a folder for a screenshot after every action (not kept in the repository)
  --hand   opens one path's starting state in a visible window for a facilitator, and measures nothing
Needs \`pnpm install\` and Playwright's Chromium (\`pnpm -C apps/desktop exec playwright install chromium\`).
Exit status: 0 when every run reached its end, 1 when one did not, 2 for a usage or setup error.`;

function firstLine(error) {
  return clip(String(error?.message ?? error).split("\n")[0], 300);
}

function git(root, args) {
  try {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    throw new Error(`git ${args.join(" ")} failed: ${String(e.stderr ?? e.message).trim()}`);
  }
}

/** Which app code and runner this run uses: the checkout, whether its app code is the M0 base's, and whether the app code or the
 *  runner's own files have uncommitted changes. */
function revisionInfo(root) {
  const head = git(root, ["rev-parse", "HEAD"]);
  const haveBase = spawnSync("git", ["-C", root, "cat-file", "-e", `${BASE_REVISION}^{commit}`]).status === 0;
  let sameAsBase = null;
  if (haveBase) {
    const diff = spawnSync("git", ["-C", root, "diff", "--quiet", BASE_REVISION, "HEAD", "--", ...APP_PATHS], { encoding: "utf8" });
    if (diff.status === 0) sameAsBase = true;
    else if (diff.status === 1) sameAsBase = false;
    else throw new Error(`git diff against the base failed: ${String(diff.stderr).trim()}`);
  }
  const dirty = git(root, ["status", "--porcelain", "--", ...APP_PATHS]) !== "";
  // a row names the app code it measured: the base itself when the checkout's app code is the base's, else the checkout
  const revision = dirty ? `${head.slice(0, 9)}+uncommitted` : sameAsBase ? BASE_REVISION.slice(0, 9) : head.slice(0, 9);
  // asked from the runner's own folder, so the pathspecs match what git sees even when the checkout is reached through a symlink
  const runnerDirty = git(join(here, ".."), ["status", "--porcelain", "--", ...RUNNER_PARTS]) !== "";
  return { head, sameAsBase, dirty, runnerDirty, revision };
}

/** A folder the runner may write into: made when missing, and refused when it is a symlink, not a folder, or another user's. */
function ownFolder(path, what) {
  const abs = resolve(path.replace(/\/+$/, "") || "/");
  try {
    lstatSync(abs);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    mkdirSync(abs, { recursive: true });
  }
  const st = lstatSync(abs);
  if (st.isSymbolicLink()) throw new Error(`${what} ${abs} is a symlink; give the folder itself`);
  if (!st.isDirectory()) throw new Error(`${what} ${abs} is not a folder`);
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) throw new Error(`${what} ${abs} belongs to another user`);
  return abs;
}

/** Writes a kept file (text or bytes) whole or not at all: a temporary file in the same folder, then a rename over the old one.
 *  An old file that is a symlink, not a plain file, or another user's is refused, not replaced. */
function writeKept(dir, name, data) {
  const target = join(dir, name);
  let st = null;
  try {
    st = lstatSync(target);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (st?.isSymbolicLink()) throw new Error(`${target} is a symlink; not writing through it`);
  if (st && !st.isFile()) throw new Error(`${target} is not a plain file; not replacing it`);
  if (st && typeof process.getuid === "function" && st.uid !== process.getuid()) throw new Error(`${target} belongs to another user; not replacing it`);
  const tmp = join(dir, `.${name}.${process.pid}.tmp`);
  writeFileSync(tmp, data, { flag: "wx" });
  renameSync(tmp, target);
}

function portFree(port) {
  return new Promise((done) => {
    const s = createServer();
    s.once("error", () => done(false));
    s.listen(port, "127.0.0.1", () => s.close(() => done(true)));
  });
}

/** Starts the app's own dev server, as `pnpm -C apps/desktop exec vite` would, without the bridge address, so the app runs its
 *  Practice runtime (apps/desktop/src/runtime/index.ts). The runner always starts its own: a server started elsewhere could be
 *  serving another checkout. */
async function startServer(root, port, logPath) {
  const desktop = join(root, "apps", "desktop");
  const bin = join(desktop, "node_modules", ".bin", "vite");
  if (!existsSync(bin)) throw new Error("Vite is not installed in apps/desktop; run pnpm install first");
  if (!(await portFree(port))) throw new Error(`port ${port} on 127.0.0.1 is in use; stop what holds it or pass --port`);
  // empty, not removed: Vite keeps a variable the process already has over one from apps/desktop/.env or .env.local, and the app
  // reads an empty bridge address as none (apps/desktop/src/lib/bridge.ts:15), so a developer's local file cannot set a bridge
  const env = { ...process.env, MANUT_VITE_CACHE_DIR: VITE_CACHE, VITE_MANUT_BRIDGE: "" };
  const log = openSync(logPath, "w");
  let child;
  try {
    // its own process group, so stopping it stops whatever it started
    child = spawn(bin, ["--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: desktop, env, detached: true, stdio: ["ignore", log, log] });
  } finally {
    closeSync(log);
  }
  let exited = null;
  const gone = new Promise((done) => child.once("exit", (code, signal) => {
    exited = { code, signal };
    done();
  }));
  const stop = async () => {
    if (exited) return;
    const kill = (sig) => {
      try {
        process.kill(-child.pid, sig);
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
    };
    kill("SIGTERM");
    let timer;
    const late = new Promise((done) => (timer = setTimeout(done, SERVER_STOP_MS)));
    await Promise.race([gone, late]);
    clearTimeout(timer);
    if (!exited) kill("SIGKILL");
  };
  const url = `http://127.0.0.1:${port}`;
  const started = performance.now();
  for (;;) {
    if (exited) throw new Error(`the dev server stopped as it started (${exited.code ?? exited.signal}); its log: ${logPath}`);
    try {
      const r = await fetch(`${url}/`, { signal: AbortSignal.timeout(SERVER_ASK_MS) });
      await r.arrayBuffer();
      if (r.ok) break;
    } catch {
      // not listening yet
    }
    if (performance.now() - started > SERVER_START_MS) {
      await stop();
      throw new Error(`the dev server did not answer within ${SERVER_START_MS} ms; its log: ${logPath}`);
    }
    await new Promise((done) => setTimeout(done, SERVER_POLL_MS));
  }
  return { url, stop, startMs: performance.now() - started };
}

/** Where the person is, as script.md's context-switch rule reads it: the page (a first-run screen, an open lane, or a menu page),
 *  the panels over or beside it (a dialog, the lane's pane tab), the Code view's mode, and how many windows are open. */
async function signature(page, context) {
  const s = await page.evaluate(() => {
    const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    let where = "unknown";
    const frun = document.querySelector('[data-testid="first-run"]');
    const lane = document.querySelector('[data-testid="menu-lane"][aria-current="true"]')?.closest('[data-testid^="menu-lane-"]');
    const row = document.querySelector('nav [data-testid^="menu-"][aria-current="page"], [data-testid^="menu-"][aria-current="page"]');
    if (shown(frun)) where = `first-run:${frun.getAttribute("data-screen")}`;
    else if (lane) where = `lane:${lane.getAttribute("data-testid").slice("menu-lane-".length)}`;
    else if (row) where = row.getAttribute("data-testid").slice("menu-".length);
    else {
      const section = [...document.querySelectorAll('[data-testid^="page-"]')].find(shown);
      if (section) where = section.getAttribute("data-testid");
    }
    const panels = new Set();
    for (const el of document.querySelectorAll('[role="dialog"], [role="alertdialog"], [data-testid="gpt-offer"]')) {
      if (shown(el)) panels.add(el.getAttribute("data-testid") || el.getAttribute("aria-label") || el.getAttribute("role"));
    }
    for (const el of document.querySelectorAll('[data-testid^="lane-chip-"][aria-pressed="true"]')) if (shown(el)) panels.add(el.getAttribute("data-testid"));
    let mode = null;
    try {
      mode = localStorage.getItem("manut.code.view");
    } catch {
      mode = "unreadable";
    }
    return { page: where, panel: [...panels].sort().join("+") || "none", mode: mode ?? "unset" };
  });
  return { ...s, window: context.pages().length };
}

/** Records one run's steps. An action is timed from the runner's input to the signal that the app answered; a check reads the
 *  screen and is not part of the elapsed time. After an action fails, the steps after it are SKIPPED, not guessed. */
class Recorder {
  constructor({ page, context, shots, runId }) {
    this.page = page;
    this.context = context;
    this.shots = shots;
    this.runId = runId;
    this.steps = [];
    this.broken = null;
    this.prev = null;
  }

  async begin() {
    this.prev = await signature(this.page, this.context);
    this.startSignature = this.prev;
  }

  skip(id, kind, label, meta = {}) {
    this.steps.push({ id, kind, label, result: "SKIPPED", ms: null, observed: `Not tried: step ${this.broken} did not finish.`, switches: 0, switchKinds: [], ...pick(meta) });
  }

  /** Reads where the person is now and charges any change to the newest action, which caused it, even when it showed only after
   *  that action's own signal (an offer that opens a moment after Home). */
  async settle() {
    const sig = await signature(this.page, this.context).catch(() => this.prev);
    const sw = countSwitches(this.prev, sig);
    this.prev = sig;
    return { sig, sw };
  }

  async act(id, label, fn) {
    if (this.broken) return this.skip(id, "action", label);
    const t = performance.now();
    let result = "PASS";
    let observed = "";
    try {
      observed = (await fn()) ?? "";
    } catch (e) {
      result = "FAIL";
      observed = `The action did not finish: ${firstLine(e)}`;
      this.broken = id;
    }
    const ms = performance.now() - t;
    const { sig, sw } = await this.settle();
    this.steps.push({ id, kind: "action", label, result, ms, observed: String(observed), switches: sw.count, switchKinds: sw.kinds, signature: sig });
    // taken as bytes and written as every kept file is, so a planted link or another user's file in the folder is never written
    // through; a screenshot is a help, so one that cannot be kept is left out rather than stopping the run
    if (this.shots) {
      try {
        writeKept(this.shots, `${this.runId}-${id}.png`, await this.page.screenshot());
      } catch {
        // left out
      }
    }
  }

  async check(id, label, meta, fn) {
    if (this.broken) return this.skip(id, "check", label, meta);
    const t = performance.now();
    let out;
    try {
      out = await fn();
    } catch (e) {
      out = { result: "FAIL", observed: `The check could not read the screen: ${firstLine(e)}` };
    }
    if (!STEP_RESULTS.includes(out?.result)) throw new Error(`check ${id} gave no known result: ${out?.result}`);
    const ms = performance.now() - t;
    const { sw } = await this.settle();
    if (sw.count) {
      const last = [...this.steps].reverse().find((s) => s.kind === "action");
      if (last) {
        last.switches += sw.count;
        last.switchKinds = [...last.switchKinds, ...sw.kinds];
        last.lateSwitch = `${sw.kinds.join(" ")} changed after the action's signal, during ${id}`;
      }
    }
    this.steps.push({ id, kind: "check", label, result: out.result, ms, observed: out.observed, switches: 0, switchKinds: [], ...pick(meta) });
  }

  /** A step that was not needed this run (an offer that did not open), kept so every run lists the same steps. */
  note(id, kind, label, observed) {
    this.steps.push({ id, kind, label, result: "PASS", ms: 0, observed, switches: 0, switchKinds: [], notNeeded: true });
  }

  /** The path's script itself stopped (a mistake in it, not in the app): the run did not reach its end. */
  crash(error) {
    this.steps.push({ id: "runner", kind: "action", label: "The runner's script", result: "FAIL", ms: null, observed: `The script stopped: ${firstLine(error)}`, switches: 0, switchKinds: [] });
  }
}

function pick(meta) {
  const out = {};
  for (const k of ["expected", "evidence", "owner", "method"]) if (meta[k] !== undefined) out[k] = meta[k];
  if (out.method === undefined && meta.expected !== undefined) out.method = "automated";
  return out;
}

/** A fresh context as every run has it (window, language, zone, the path's stored data), held to Practice, with each request and
 *  socket off this computer stopped and counted. A hand-over gets exactly the same, so a facilitator's starting state is the
 *  runner's. */
async function openContext(browser, base, def) {
  const storageState = def.storage ? { cookies: [], origins: [{ origin: base, localStorage: def.storage }] } : undefined;
  const context = await browser.newContext({ viewport: VIEWPORT, locale: LOCALE, timezoneId: TIMEZONE, storageState });
  // the app's own switch for a page that walks Practice, read before the app starts (apps/desktop/src/lib/bridge.ts:17-20):
  // with it the app runs in process whatever bridge address is configured, a second hold beside the empty VITE_MANUT_BRIDGE
  await context.addInitScript(() => {
    if (window.top === window) window.__MANUT_IN_PROCESS__ = true;
  });
  const network = newNetwork();
  await stopAway(context, network);
  return { context, network };
}

async function runOnce({ browser, base, name, def, n, shots }) {
  const runId = `${name}-auto-${n}`;
  const { context, network } = await openContext(browser, base, def);
  const page = await context.newPage();
  const errors = [];
  let errorCount = 0;
  const keep = (text) => {
    errorCount++;
    if (errors.length < ERRORS_KEPT) errors.push(text);
  };
  page.on("pageerror", (e) => keep(`page error: ${firstLine(e)}`));
  page.on("console", (m) => {
    if (m.type() === "error") keep(`console error: ${clip(m.text(), 300)}`);
  });
  // the dev server's own socket carries a token in its query; only where a socket went is kept, never its query
  page.on("websocket", (ws) => noteSocket(network, ws.url()));
  const startedAt = new Date().toISOString();
  const rec = new Recorder({ page, context, shots, runId });
  let state = null;
  let setupError = null;
  page.setDefaultTimeout(SETUP_TIMEOUT_MS);
  const setupStart = performance.now();
  try {
    state = await def.setup({ page, base, context });
  } catch (e) {
    setupError = firstLine(e);
  }
  const setupMs = performance.now() - setupStart;
  const setupErrors = errors.splice(0);
  const setupErrorCount = errorCount;
  errorCount = 0;
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  const wallStart = performance.now();
  if (setupError) {
    // the setup's time stays in setupMs, untimed as every setup is; the record carries only its FAIL and why
    rec.steps.push({ id: "setup", kind: "action", label: "Make the starting state", result: "FAIL", ms: null, observed: `The setup did not finish: ${setupError}`, switches: 0, switchKinds: [] });
  } else {
    await rec.begin();
    try {
      await def.run(rec, page, { state, network });
    } catch (e) {
      rec.crash(e);
    }
  }
  const wallMs = performance.now() - wallStart;
  await context.close();
  const outcome = runOutcome(rec.steps);
  // the measured actions: a failed setup's record is not one of them, so it adds no time, switch or step to the run
  const actions = rec.steps.filter((s) => s.kind === "action" && s.id !== "setup");
  return {
    runId,
    path: name,
    startedAt,
    setupMs,
    setupErrors,
    setupErrorCount,
    elapsedMs: actions.reduce((sum, s) => sum + (s.ms ?? 0), 0),
    wallMs,
    switches: actions.reduce((sum, s) => sum + s.switches, 0),
    errors,
    errorCount,
    network: { ...network, kept: NETWORK_KEPT },
    stepCount: `${actions.length} actions, ${rec.steps.length - actions.length} checks`,
    startSignature: rec.startSignature ?? null,
    outcomeText: setupError ? `Setup did not finish: ${setupError}` : def.outcome(rec.steps),
    ...outcome,
    steps: rec.steps,
  };
}

function csvRowOf(run, meta) {
  const info = PATH_INFO[run.path];
  const notes = [
    `Wall ${Math.round(run.wallMs)} ms; setup ${Math.round(run.setupMs)} ms, untimed.`,
    run.failedChecks.length ? `Checks not as expected: ${run.failedChecks.join(" ")}.` : "",
    `Requests and sockets stopped on their way off this computer: ${run.network.blocked}.`,
    run.network.blocked > run.network.blockedTo.length ? `Only the first ${run.network.blockedTo.length} of their destinations are kept.` : "",
    run.network.socketsNotKept ? `Sockets to places past the first ${run.network.socketsTo.length} kept: ${run.network.socketsNotKept}.` : "",
    run.setupErrorCount ? `App errors during setup: ${run.setupErrorCount}.` : "",
    meta.sameAsBase === true ? "" : `App code ${baseWords(meta.sameAsBase)}.`,
    // the revision column names the app code; this says when the checkout's commit does not hold the runner that made the row
    meta.runnerDirty ? "The runner's own files had uncommitted changes." : "",
  ].filter(Boolean).join(" ");
  const retried = run.steps.filter((s) => /second Enter/i.test(s.observed ?? "")).map((s) => s.id);
  return {
    run_id: run.runId,
    date_utc: run.startedAt,
    revision: meta.revision,
    client: meta.client,
    viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
    locale: `${LOCALE}, ${TIMEZONE}`,
    role: info.role,
    task_group: info.taskGroup,
    path: run.path,
    method: "automated check",
    participant: "none (runner)",
    starting_state: info.startingState,
    steps: run.stepCount,
    expected_outcome: info.expected,
    observed_outcome: clip(run.outcomeText),
    completed: run.completed ? "yes" : "no",
    result: run.result,
    elapsed_ms: Math.round(run.elapsedMs),
    errors: run.errorCount,
    error_notes: run.errorCount ? clip(run.errors.join("; ")) : "none",
    context_switches: run.switches,
    next_action_within_5s: "n/a (automated)",
    help: "n/a (automated)",
    help_notes: "",
    recovery: retried.length ? `The runner pressed Enter twice at ${retried.join(" ")} (the / menu took the first).` : "none",
    unsupported_steps: run.unsupported.join(" ") || "none",
    evidence: `runs.json, run ${run.runId}`,
    notes,
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`);
    return 2;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const root = git(here, ["rev-parse", "--show-toplevel"]);
  const desktop = join(root, "apps", "desktop");
  if (!existsSync(join(desktop, "package.json"))) throw new Error(`no apps/desktop in ${root}; run this from the Manut AI repository`);
  const req = createRequire(join(desktop, "package.json"));
  let chromium;
  try {
    ({ chromium } = req("@playwright/test"));
  } catch {
    throw new Error("Playwright is not installed in apps/desktop; run pnpm install first");
  }
  const playwrightVersion = JSON.parse(readFileSync(join(dirname(req.resolve("@playwright/test")), "package.json"), "utf8")).version;
  const viteVersion = JSON.parse(readFileSync(join(desktop, "node_modules", "vite", "package.json"), "utf8")).version;
  const rev = revisionInfo(root);
  if (opts.hand) return handOver({ chromium, root, rev, opts, def: definePaths({ here, root })[opts.hand] });
  const out = ownFolder(opts.out ?? mkdtempSync(join(tmpdir(), "manut-1107-")), "The output folder");
  const shots = opts.shots ? ownFolder(opts.shots, "The screenshot folder") : null;
  const paths = definePaths({ here, root });
  const startedAt = new Date().toISOString();
  const loadStart = loadavg().map((x) => x.toFixed(2)).join(" ");
  console.log(`Output: ${out}`);
  console.log(`Checkout ${rev.head.slice(0, 9)}; ${checkoutWords(rev)}. Load ${loadStart}.`);

  // the dev server's log can name this machine's folders, so it stays out of the results, which may be published
  const logPath = join(mkdtempSync(join(tmpdir(), "manut-1107-log-")), "vite.log");
  console.log(`Dev server log: ${logPath}`);
  const server = await startServer(root, opts.port, logPath);
  let browser = null;
  const stopAll = async () => {
    await browser?.close().catch(() => {});
    await server.stop();
  };
  const onSignal = (sig) => {
    stopAll().finally(() => process.exit(sig === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const runs = [];
  let warmUpMs = null;
  let client = "";
  try {
    browser = await chromium.launch();
    client = `Chromium ${browser.version()} (Playwright ${playwrightVersion}), the desktop app's browser build (Vite ${viteVersion}), Practice mode`;
    // the first load compiles the app's modules; it is made once here, untimed, so run 1 is not slower than the others for that alone
    const warm = await browser.newContext({ viewport: VIEWPORT });
    await stopAway(warm, newNetwork());
    const wp = await warm.newPage();
    const w0 = performance.now();
    await wp.goto(`${server.url}/`);
    await wp.getByTestId("first-run").waitFor({ timeout: SERVER_START_MS });
    warmUpMs = performance.now() - w0;
    await warm.close();
    for (const name of opts.paths) {
      for (let n = 1; n <= opts.runs; n++) {
        const run = await runOnce({ browser, base: server.url, name, def: paths[name], n, shots });
        runs.push(run);
        console.log(`${run.runId}: ${run.result}, ${Math.round(run.elapsedMs)} ms in actions, ${run.switches} context switches, ${run.errorCount} app errors, unsupported: ${run.unsupported.join(" ") || "none"}, checks not as expected: ${run.failedChecks.join(" ") || "none"}`);
      }
    }
  } finally {
    await stopAll();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
  const meta = {
    base: BASE_REVISION,
    head: rev.head,
    revision: rev.revision,
    revisionShort: rev.revision,
    sameAsBase: rev.sameAsBase,
    dirty: rev.dirty,
    runnerDirty: rev.runnerDirty,
    startedAt,
    endedAt: new Date().toISOString(),
    client,
    node: process.version,
    playwright: playwrightVersion,
    vite: viteVersion,
    machine: `${platform()} ${release()} ${arch()}, ${cpus().length} logical cores, ${Math.round(totalmem() / 2 ** 30)} GiB memory`,
    loadStart,
    loadEnd: loadavg().map((x) => x.toFixed(2)).join(" "),
    viewport: VIEWPORT,
    locale: LOCALE,
    timezone: TIMEZONE,
    runsPerPath: opts.runs,
    paths: opts.paths,
    serverStartMs: Math.round(server.startMs),
    warmUpMs: warmUpMs === null ? null : Math.round(warmUpMs),
    limits: { STEP_TIMEOUT_MS, SETUP_TIMEOUT_MS, SERVER_START_MS },
  };
  const rows = [...runs.map((r) => csvRowOf(r, meta)), ...unmeasuredRows(Object.fromEntries(opts.paths.map((p) => [p, PATH_INFO[p]])), meta.revision)];
  writeKept(out, "runs.csv", toCsv(rows));
  writeKept(out, "runs.json", `${JSON.stringify({ meta, runs }, null, 2)}\n`);
  writeKept(out, "summary.md", `${summaryMarkdown(meta, runs)}\n`);
  console.log(`Wrote runs.csv, runs.json and summary.md to ${out}`);
  return runs.some((r) => r.result === "FAIL") ? 1 : 0;
}

/** Opens one path's starting state in a visible Chromium window for a facilitator, made by the same setup the measured runs use,
 *  and waits until the window is closed. It measures nothing: the facilitator times the session as script.md says. */
async function handOver({ chromium, root, rev, opts, def }) {
  const logPath = join(mkdtempSync(join(tmpdir(), "manut-1107-log-")), "vite.log");
  console.log(`Checkout ${rev.head.slice(0, 9)}; ${checkoutWords(rev)}. Dev server log: ${logPath}`);
  const server = await startServer(root, opts.port, logPath);
  let browser = null;
  const stopAll = async () => {
    await browser?.close().catch(() => {});
    await server.stop();
  };
  const onSignal = (sig) => {
    stopAll().finally(() => process.exit(sig === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    browser = await chromium.launch({ headless: false });
    const { context, network } = await openContext(browser, server.url, def);
    const page = await context.newPage();
    page.setDefaultTimeout(SETUP_TIMEOUT_MS);
    await def.setup({ page, base: server.url, context });
    page.setDefaultTimeout(0);
    console.log(`The starting state of ${opts.hand} is ready in the Chromium window. Hand it over and start the clock as script.md says; close the window when the session ends.`);
    await new Promise((done) => {
      page.once("close", done);
      browser.once("disconnected", done);
    });
    console.log(`Requests and sockets stopped on their way off this computer during the session: ${network.blocked}.`);
  } finally {
    await stopAll();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`The baseline did not run: ${e.message}`);
    process.exit(2);
  },
);
