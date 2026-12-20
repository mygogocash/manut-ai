// The pure parts of the journey baseline (docs/ux/m0/1107): the results' columns, CSV writing, the context-switch rule, a run's
// outcome, the rows nobody has observed yet, and the summary tables. Nothing here starts a browser or a server, so
// lib.test.mjs tests all of it with `node --test` and no app running.

/** The M0 base every worker of #1107, #1108 and #1109 starts from (the lead's brief, 14 Dec 2026). The runner says whether the
 *  app code it ran is this revision's. */
export const BASE_REVISION = "7b3b0ee71f3c14c26f3da0b813add099923a7df3";

/** One row a run, in this order. results-template.csv holds exactly this header, and lib.test.mjs keeps the two equal, so a
 *  facilitator's sheet and the runner's file can be read by the same columns. */
export const COLUMNS = Object.freeze([
  "run_id",
  "date_utc",
  "revision",
  "client",
  "viewport",
  "locale",
  "role",
  "task_group",
  "path",
  "method",
  "participant",
  "starting_state",
  "steps",
  "expected_outcome",
  "observed_outcome",
  "completed",
  "result",
  "elapsed_ms",
  "errors",
  "error_notes",
  "context_switches",
  "next_action_within_5s",
  "help",
  "help_notes",
  "recovery",
  "unsupported_steps",
  "evidence",
  "notes",
]);

/** What one step can come to. UNSUPPORTED is a step the app at this revision has no way to do; SKIPPED is a step not tried because
 *  an earlier action failed. */
export const STEP_RESULTS = Object.freeze(["PASS", "FAIL", "UNSUPPORTED", "SKIPPED"]);

/** What one run (one row) can come to. PARTIAL is a run that reached its end with at least one step unsupported or different from
 *  what was expected; FAIL is a run that could not reach its end; UNMEASURED is a row nobody has observed. */
export const RUN_RESULTS = Object.freeze(["PASS", "PARTIAL", "FAIL", "UNMEASURED"]);

/** The three journeys, by the names the runner, the fixtures and the results use. */
export const PATH_NAMES = Object.freeze(["first-reply", "owner-engineer", "parallel"]);

/** The most runs of each path one command may ask for: enough to see the spread, and few enough that a mistyped number cannot
 *  keep a shared Mac busy for an hour. */
export const MAX_RUNS = 20;

/** The longest observed text a cell keeps. The JSON keeps the same text, so nothing is lost that a reader needs, and a spreadsheet
 *  stays readable. */
export const OBSERVED_MAX = 400;

/** Spreadsheet programs read a cell that starts with one of these as a formula. A cell written by this runner never starts with
 *  one: it gets a leading apostrophe, which the programs show as text. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV field (RFC 4180): quoted when it holds a comma, a quote, a line break or spaces at either end, with quotes doubled. A
 *  number is written as itself; only text gets the apostrophe, so a negative count stays a number. */
export function csvField(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`not a finite number: ${value}`);
    return String(value);
  }
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A CSV line from an object keyed by COLUMNS. A key that is not a column is refused, so a typo cannot drop a value silently. */
export function csvRow(row) {
  for (const key of Object.keys(row)) {
    if (!COLUMNS.includes(key)) throw new Error(`not a results column: ${key}`);
  }
  return COLUMNS.map((c) => csvField(row[c])).join(",");
}

/** A whole CSV file: the header, then one line a row. Lines end in LF, not RFC 4180's CRLF: spreadsheet programs read both, and a
 *  CR at a line's end is trailing white space to `git diff --check`, which every commit here passes. */
export function toCsv(rows) {
  return [COLUMNS.join(","), ...rows.map(csvRow)].map((l) => `${l}\n`).join("");
}

/** Text cut to `max` characters with its runs of white space made one space, ending in "..." when it was cut. */
export function clip(text, max = OBSERVED_MAX) {
  const one = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!Number.isInteger(max) || max < 4) throw new Error(`clip needs a limit of at least 4, not ${max}`);
  return one.length <= max ? one : `${one.slice(0, max - 3)}...`;
}

/** The hosts that are this computer. A request or socket to any other host, another loopback address included, is stopped. */
export const LOCAL_HOSTS = Object.freeze(["127.0.0.1", "localhost", "[::1]"]);

/** A request that would leave this computer. Every one is stopped and counted; Practice should make none. */
export function away(url) {
  return (url.protocol === "http:" || url.protocol === "https:") && !LOCAL_HOSTS.includes(url.hostname);
}

/** A socket that would leave this computer. Playwright's request routing does not see sockets, so they are stopped apart. */
export function awaySocket(url) {
  return (url.protocol === "ws:" || url.protocol === "wss:") && !LOCAL_HOSTS.includes(url.hostname);
}

/** Where a request or socket was going, without its sign-in, query or fragment: each can carry a token, and the results are
 *  published. */
export function whereTo(raw) {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "(an address that does not parse)";
  }
}

/** The most destinations a run keeps by name, of stopped requests and of sockets each; the counts beside them are always
 *  complete. A hand-over can stay open for an hour, and a socket that reconnects would otherwise add itself every time. */
export const NETWORK_KEPT = 50;

/** A run's record of where its page tried to go: what was stopped on its way off this computer, and every socket it opened.
 *  `socketsNotKept` counts the sockets whose place is not in `socketsTo` because the list was full, so a reader knows the list
 *  is not the whole of where the sockets went. */
export function newNetwork() {
  return { blocked: 0, blockedTo: [], sockets: 0, awaySockets: 0, socketsTo: [], socketsNotKept: 0 };
}

/** Counts a stopped request or socket, and keeps where it was going while fewer than NETWORK_KEPT are kept. */
export function noteBlocked(network, raw) {
  network.blocked++;
  if (network.blockedTo.length < NETWORK_KEPT) network.blockedTo.push(whereTo(raw));
}

/** Counts a socket the page opened, and one to another address apart (an address that does not parse counts as another);
 *  keeps each distinct destination while fewer than NETWORK_KEPT are kept. */
export function noteSocket(network, raw) {
  network.sockets++;
  let leaves = true;
  try {
    leaves = awaySocket(new URL(raw));
  } catch {
    // not an address this check can read, so it is not known to stay here
  }
  if (leaves) network.awaySockets++;
  const to = whereTo(raw);
  if (network.socketsTo.includes(to)) return;
  if (network.socketsTo.length < NETWORK_KEPT) network.socketsTo.push(to);
  else network.socketsNotKept++;
}

/** Stops every request and every socket from a browser context that would leave this computer, before it leaves, and counts
 *  each (noteBlocked). Call it before any page opens, so none is missed. It takes the context rather than importing Playwright,
 *  so its wiring is tested here without a browser. */
export async function stopAway(context, network) {
  await context.route(away, (route) => {
    noteBlocked(network, route.request().url());
    return route.abort();
  });
  // a routed socket whose handler never connects it to its server stays inside the page (Playwright's WebSocketRoute); it is
  // closed there
  await context.routeWebSocket(awaySocket, (ws) => {
    noteBlocked(network, ws.url());
    return ws.close();
  });
}

/** The median of a list of numbers (the mean of the middle two for an even count), or null for an empty list. */
export function median(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * How many context switches one step made, by the rule script.md gives facilitators: each change of page, panel, window or mode
 * counts as one. A panel that appears because its page, window or mode changed is part of that change and is not counted again,
 * so opening a lane that shows its Diff is one switch, not two. A signature is what the runner reads after each step:
 * `{ page, panel, mode, window }`, each a string or a number.
 */
export function countSwitches(prev, next) {
  if (!prev || !next) return { count: 0, kinds: [] };
  const kinds = [];
  for (const k of ["page", "window", "mode"]) if (prev[k] !== next[k]) kinds.push(k);
  if (kinds.length === 0 && prev.panel !== next.panel) kinds.push("panel");
  return { count: kinds.length, kinds };
}

/** A run's outcome from its steps: completed when no action failed and nothing was skipped; PASS when every step was as expected,
 *  PARTIAL when it completed with a step unsupported or a check failed, FAIL when it did not complete. */
export function runOutcome(steps) {
  for (const s of steps) {
    if (!STEP_RESULTS.includes(s.result)) throw new Error(`step ${s.id} has no known result: ${s.result}`);
  }
  const failedAction = steps.some((s) => s.kind === "action" && s.result === "FAIL");
  const skipped = steps.some((s) => s.result === "SKIPPED");
  const unsupported = steps.filter((s) => s.result === "UNSUPPORTED").map((s) => s.id);
  const failedChecks = steps.filter((s) => s.kind === "check" && s.result === "FAIL").map((s) => s.id);
  const completed = !failedAction && !skipped;
  const result = !completed ? "FAIL" : unsupported.length || failedChecks.length ? "PARTIAL" : "PASS";
  return { completed, result, unsupported, failedChecks };
}

/** Reads `--name value` and `--name=value`. Every option is listed here; anything else is refused with its name. `--hand` opens
 *  one path's starting state for a facilitator instead of measuring, so the options that shape a measurement are refused with it. */
export function parseArgs(argv) {
  const opts = { runs: 3, out: null, port: 5391, paths: [...PATH_NAMES], shots: null, hand: null, help: false };
  const takes = new Set(["--runs", "--out", "--port", "--paths", "--shots", "--hand"]);
  const given = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (!takes.has(name)) throw new Error(`unknown option: ${arg}`);
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined || value === "" || (eq < 0 && value.startsWith("--"))) throw new Error(`${name} needs a value`);
    given.add(name);
    if (name === "--runs") opts.runs = wholeNumber(name, value, 1, MAX_RUNS);
    else if (name === "--port") opts.port = wholeNumber(name, value, 1024, 65535);
    else if (name === "--out") opts.out = value;
    else if (name === "--shots") opts.shots = value;
    else if (name === "--hand") {
      if (!PATH_NAMES.includes(value)) throw new Error(`--hand takes one of ${PATH_NAMES.join(", ")}; not ${value}`);
      opts.hand = value;
    } else {
      const paths = value.split(",").map((p) => p.trim()).filter(Boolean);
      const unknown = paths.filter((p) => !PATH_NAMES.includes(p));
      if (paths.length === 0 || unknown.length) throw new Error(`--paths takes ${PATH_NAMES.join(", ")}; not ${unknown.join(", ") || "nothing"}`);
      opts.paths = [...new Set(paths)];
    }
  }
  const clash = ["--runs", "--out", "--paths", "--shots"].filter((n) => given.has(n));
  if (opts.hand && clash.length) throw new Error(`--hand opens one starting state and measures nothing, so it takes no ${clash.join(", ")}`);
  return opts;
}

function wholeNumber(name, value, min, max) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(n) || n < min || n > max) throw new Error(`${name} takes a whole number from ${min} to ${max}, not "${value}"`);
  return n;
}

/** Who has not been observed yet, by method: one facilitator walkthrough a path, five participants a path (the PRD's measures are
 *  four of five), and the comparison tools on the two engineering paths. */
export const UNMEASURED_PLAN = Object.freeze({
  participants: Object.freeze({ "first-reply": ["P1", "P2", "P3", "P4", "P5"], "owner-engineer": ["E1", "E2", "E3", "E4", "E5"], parallel: ["E1", "E2", "E3", "E4", "E5"] }),
  comparisons: Object.freeze({ "owner-engineer": ["T3 Code", "Orca"], parallel: ["T3 Code", "Orca"] }),
});

/** The rows of the results that nobody has observed, each UNMEASURED with its reason, ready to be filled in. `paths` gives each
 *  path's role, task group, starting state and expected outcome (paths.mjs `PATH_INFO`). */
export function unmeasuredRows(paths, revision) {
  const rows = [];
  for (const [name, info] of Object.entries(paths)) {
    const base = {
      revision,
      role: info.role,
      task_group: info.taskGroup,
      path: name,
      starting_state: info.startingState,
      expected_outcome: info.expected,
      completed: "unmeasured",
      result: "UNMEASURED",
      elapsed_ms: "unmeasured",
      errors: "unmeasured",
      context_switches: "unmeasured",
      next_action_within_5s: name === "first-reply" ? "unmeasured" : "n/a",
      help: "unmeasured",
      recovery: "unmeasured",
    };
    rows.push({ ...base, run_id: `${name}-walkthrough-1`, method: "facilitator walkthrough", participant: "F1", notes: "Not run: no facilitator has walked this path. script.md says how." });
    for (const p of UNMEASURED_PLAN.participants[name] ?? []) {
      rows.push({ ...base, run_id: `${name}-${p}`, method: "participant observation", participant: p, notes: "Not run: no participant has been observed. Consented research only (PRD #1165, section 6)." });
    }
    for (const tool of UNMEASURED_PLAN.comparisons[name] ?? []) {
      rows.push({
        ...base,
        run_id: `${name}-${tool.toLowerCase().replaceAll(" ", "-")}`,
        method: "comparison",
        participant: "none",
        client: tool,
        next_action_within_5s: "n/a",
        notes: `Not run: an equivalent setup in ${tool} (same fixture repository, agent, permissions and no real account) has not been established. script.md, "Comparing with T3 Code and Orca".`,
      });
    }
  }
  return rows;
}

/** A Markdown table, with each pipe inside a cell escaped so the table keeps its columns. */
export function mdTable(header, rows) {
  const cell = (v) => String(v ?? "").replaceAll("|", "\\|").replace(/\r?\n/g, " ");
  return [`| ${header.map(cell).join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
}

/** What the summary says of the app code a run used, against the M0 base: identical, different, or not known (the base commit is
 *  not in this clone, so nothing was compared). */
export function baseWords(sameAsBase) {
  const base = BASE_REVISION.slice(0, 9);
  if (sameAsBase === true) return `identical to the M0 base ${base}`;
  if (sameAsBase === false) return `differs from the M0 base ${base}`;
  return `not compared with the M0 base ${base}, which this clone does not have`;
}

/** What a checkout says beside its commit: whether its app code is the base's, and what has uncommitted changes. The commit names
 *  the runner that made a result only when the runner's own scripts and fixtures were committed in it too. */
export function checkoutWords({ sameAsBase, dirty, runnerDirty }) {
  const words = `app code ${baseWords(sameAsBase)}${dirty ? ", with uncommitted changes" : ""}`;
  return runnerDirty ? `${words}; the runner's own files have uncommitted changes, so the commit does not name the runner that ran` : words;
}

/** The summary of automated runs: per path, every run on its own line, then each step's result and its median time. A run's
 *  elapsed time is the sum of its actions' times (what the app took to answer each scripted action); its wall time adds the
 *  runner's own reading of the screen between them. */
export function summaryMarkdown(meta, runs) {
  const out = [`# Automated baseline, ${meta.revisionShort}`, ""];
  out.push(`Checkout: ${meta.head}; ${checkoutWords(meta)}. Run ${meta.startedAt} to ${meta.endedAt} (UTC).`, "");
  out.push(`Client: ${meta.client}. Load average at start ${meta.loadStart}, at end ${meta.loadEnd}. Times are this machine's, under that load, and include the stand-in hosts' own scripted delays.`, "");
  for (const path of [...new Set(runs.map((r) => r.path))]) {
    const mine = runs.filter((r) => r.path === path);
    out.push(`## ${path}`, "");
    // the complete count of app errors, not the messages kept (run.mjs keeps at most ERRORS_KEPT of them)
    out.push(mdTable(["Run", "Result", "Steps", "Elapsed ms", "Wall ms", "Context switches", "App errors", "Unsupported", "Failed checks"],
      mine.map((r) => [r.runId, r.result, r.stepCount, Math.round(r.elapsedMs), Math.round(r.wallMs), r.switches, r.errorCount ?? r.errors.length, r.unsupported.join(" ") || "none", r.failedChecks.join(" ") || "none"])));
    out.push("");
    // every step any run recorded, in the order the runs met them, so a step only one run has (a failed setup) keeps its row
    const ids = [...new Set(mine.flatMap((r) => r.steps.map((s) => s.id)))];
    const rows = ids.map((id) => {
      const each = mine.map((r) => r.steps.find((s) => s.id === id));
      // a run that stopped before this step says so, rather than lending it another run's result; a setup is recorded only
      // when it fails, so a run without that record set up
      const results = [...new Set(each.map((s) => s?.result ?? (id === "setup" ? "PASS" : "not reached")))].join(" / ");
      const ms = median(each.map((s) => s?.ms));
      const first = each.find(Boolean);
      // a step read from source ran nothing in the browser, so its kind says so and it shows no time: its result is the code's,
      // not something a run saw
      const source = first.method === "source";
      const switched = [...new Set(each.flatMap((s) => s?.switchKinds ?? []))].join(" ");
      return [id, source ? `${first.kind}, read from source` : first.kind, first.label, results, source || ms === null ? "" : Math.round(ms), switched];
    });
    if (mine.some((r) => r.steps.some((s) => s.method === "source"))) {
      out.push(`A step whose kind says "read from source" ran nothing in the browser: its result is what the code at ${meta.revisionShort} says, and it has no time.`, "");
    }
    out.push(mdTable(["Step", "Kind", "What", "Result (every run)", "Median ms", "Switch"], rows));
    out.push("");
  }
  // one blank line between parts, none after the last: the file's own final newline ends it, so git sees no blank line at its end
  while (out.at(-1) === "") out.pop();
  return out.join("\n");
}
