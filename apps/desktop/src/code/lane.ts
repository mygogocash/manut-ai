// A lane's state (the design canvas's Code, StatesCode and KitCode boards): what the events of a coding session have
// shown, the state the owner reads from that at a glance, and the line under the lane's row.
//
// Four things are kept per lane and nothing else: the test runs in flight, the last run that ended with what its output
// said (testRun.ts), the end of that output and the command that ran it, whether a file changed after it (or began to while it ran), and when the last
// turn ended (item 167b, for the line of a lane the person has not looked at). The rest of a state is what the app already
// knows, and the functions here take it as facts, as thread/status.ts does for a thread: a turn running, the asks that wait,
// how the session ended. A test's output can hold anything a test prints, so when its step ends it is masked as a whole first
// (`masked`) and then read and kept: the names of the failing tests and the lines that say what was wrong are found in the masked
// text, and what is kept of the output is its end with each line cut (`keptOutput`). The Tests view beside the lane
// (LanePane.tsx) shows it, so the wrong value a failing test printed can be read where it was printed. The command is kept
// for the same view, with any key in it hidden first.
import type { Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import type { SessionRec } from "../sessions/agents";
import type { Say } from "./command";
import { readTestOutput, runnerOf, runsTests, stripAnsi, testsRunOutside, type TestRead, type Wrong } from "./testRun";

/** What a lane's events have shown. */
export interface LaneRecord {
  /** The test runs in flight, by step id, each with the command that runs it. */
  steps: Record<string, string>;
  /** The last test run that ended: what its output said, when it ended (ms), the command that ran it as one line with any key in
   *  it hidden and the rest cut (`keptCommand`), and the end of what it printed (`keptOutput`), when the step handed on any.
   *  `replayed`: it was read from the terminal helper's replay of a kept lane (after a restart or a reconnect, item 267), which
   *  keeps no time, so `at` is when it was read again and the Tests view does not give it as the time it finished. */
  run?: { read: TestRead; at: number; command: string; output?: string; replayed?: true };
  /** A file changed after that run, so what it said is of older code. */
  changed: boolean;
  /** The test runs in flight (ids of `steps`) that a file began to change after, when there are any. What such a run says is of code
   *  that was already changing, so its end does not make the lane current: it ends as a run that a file changed after. */
  edited?: string[];
  /** The ids of the other command steps in flight, those whose start did not read as a test run. A step's end may carry the whole
   *  command, which can be a test run the start's was not (the shell cuts a step's detail short, and an ACP step with no line is titled
   *  by its description), so a file that began to change while one of them ran must be known to have, or its result would make the
   *  lane current though it never saw the change. Each goes when its step ends. */
  shells?: string[];
  /** The person took a turn back at this time (ms), and none has started since. */
  revertedAt?: number;
  /** That rewind put the files back too. Rewind to before a turn (sessions/rewind.ts) puts the folder's files back before it
   *  asks the agent to take the chat back to a named message, so its `rewound` names that message (`id`); the agent's own
   *  rewind of the last message names none and leaves the files as they are. */
  revertedFiles?: boolean;
  /** The person brought the files back (Bring it back, sessions/rewind.ts) at this time (ms), and no turn has started since: the
   *  files are as they were just before the rewind, and the chat is still where the rewind left it. */
  backAt?: number;
  /** The last turn ended at this time (ms), however it ended. It is what "Finished at 14:32" says for a lane whose turn ended
   *  while its chat was off screen (laneMark.ts); whether the person has looked at it since is the sessions store's own mark. */
  endedAt?: number;
  /** The last turn ended with an error. A prompt error ends the turn without ending the session, so the lane's status alone
   *  cannot tell Manut's updates that the job stopped rather than finished. Set at each turn's end, and absent after a good one. */
  endedInError?: true;
  /** The last turn was stopped by the person before it finished. It is neither a finished job nor a failed one, so Manut's updates
   *  post nothing for it. Set at each turn's end, and absent after any other ending. */
  endedInterrupted?: true;
  /** The last turn ended because the person's own plan is at its limit (item 293, the sessions store's `planLimit` mark). The
   *  job waits for the plan and never moves to the AI budget, and the row says so. Set at each turn's end, absent after any other. */
  endedAtLimit?: true;
}

export const emptyLane = (): LaneRecord => ({ steps: {}, changed: false });

type LaneEvent = { event: string; [k: string]: unknown };

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** `lane` after a file began to change: what the last run said is of older code, and so is what each run still in flight will say,
 *  since it began before the change and its output does not tell whether it saw it. The same object when this changes nothing. */
function changed(lane: LaneRecord): LaneRecord {
  // every command in flight, not the test runs alone: one whose start did not read as a test run may be read as one at its end
  const open = [...Object.keys(lane.steps), ...(lane.shells ?? [])].filter((id) => !lane.edited?.includes(id));
  if (lane.changed && open.length === 0) return lane;
  return { ...lane, changed: true, ...(open.length > 0 ? { edited: [...(lane.edited ?? []), ...open] } : {}) };
}

/** `lane` with command step `id` no longer in flight, and no mark of it left. */
function without(lane: LaneRecord, id: string): LaneRecord {
  const { [id]: _done, ...steps } = lane.steps;
  const { edited, shells, ...rest } = lane;
  const marked = edited?.filter((k) => k !== id) ?? [];
  const others = shells?.filter((k) => k !== id) ?? [];
  return { ...rest, steps, ...(marked.length > 0 ? { edited: marked } : {}), ...(others.length > 0 ? { shells: others } : {}) };
}

/** A step's output as the lane takes everything from it: without its colours and carriage returns, and with any key in it hidden by
 *  the app's one masker. It is masked as a whole, before anything is read or cut, because a key is not always inside one line: a
 *  private key is lines of base64 that no one of them shows to be a key, the masker joins a token broken over a few lines, and a cut
 *  can leave the front of a key too short for the masker to know. What the reader finds in it (a failing test's name, the lines that
 *  say what was wrong) and what is kept of its end are taken from this text, so none of them can hold a key the masker knows. */
const masked = (output: string): string => maskSecrets(stripAnsi(output).replace(/\r\n?/g, "\n").trimEnd());

/** The most of a run's output a lane keeps, and the longest line of it. What a run says is at its end, so the end is kept. */
export const OUTPUT_KEEP = 12_000;
const OUTPUT_LINE_MAX = 400;

/** The end of `text` (already masked) as the lane keeps it: each line cut short, and no more than its last `OUTPUT_KEEP`
 *  characters, from the start of a line, with a mark where the front was cut. */
function endOf(text: string): string {
  const whole = text
    .split("\n")
    .map((l) => (l.length > OUTPUT_LINE_MAX ? `${l.slice(0, OUTPUT_LINE_MAX - 1)}…` : l))
    .join("\n");
  if (whole.length <= OUTPUT_KEEP) return whole;
  const tail = whole.slice(-OUTPUT_KEEP);
  const at = tail.indexOf("\n");
  return `…\n${at >= 0 ? tail.slice(at + 1) : tail}`;
}

/** What a lane keeps of a test run's output, for the Tests view: without its colours, with any key in it hidden by the app's one
 *  masker and only then cut (so a cut can never leave the front of a key too short for the masker to know), each line cut short, and
 *  no more than its last `OUTPUT_KEEP` characters, from the start of a line. Empty when the step handed on none. */
export function keptOutput(output: string | undefined): string {
  if (typeof output !== "string" || output.trim() === "") return "";
  return endOf(masked(output));
}

/** The longest command a lane keeps, as the running list cuts one (running/model.ts) and the shell cuts a step's start. */
export const COMMAND_MAX = 160;

/** A command as the lane keeps it and the Tests view shows it: one line, with any key in it hidden by the app's one masker, and
 *  only then cut, so a cut can never leave the front of a key too short for the masker to know. */
const keptCommand = (command: string): string => {
  const line = maskSecrets(command.replace(/\s+/g, " ").trim());
  return line.length > COMMAND_MAX ? `${line.slice(0, COMMAND_MAX - 1)}…` : line;
};

/** Where a lane works (its own folder, else the session's), and the home folder for a `~` in a command. */
export interface LaneWhere {
  root: string;
  home?: string | null;
}

/** Whether `command` runs the lane's own tests: it runs tests, and none of them in another folder than the lane's. */
const ownRun = (command: string, where: LaneWhere | undefined): boolean => runsTests(command) && !(where && testsRunOutside(command, where.root, where.home));

/** `lane` after one event of its session. The same object when the event changes nothing, so a store can tell. `where`:
 *  the folder the lane works in, so a test run its words send elsewhere (the developer's own folder) is not read as the
 *  lane's. */
export function noteLane(lane: LaneRecord, ev: LaneEvent, now: number, where?: LaneWhere): LaneRecord {
  switch (ev.event) {
    case "tool.start": {
      const id = text(ev.tool_id);
      const detail = text(ev.detail);
      // a step's `name` is the shell's own kind for it: a command is `terminal`, a file edit `patch`
      if (ev.name === "terminal" && id) {
        if (ownRun(detail, where)) return { ...lane, steps: { ...lane.steps, [id]: detail } };
        // any other command is kept by its id alone, for its end may carry the command that makes it a test run (`shells`)
        return lane.shells?.includes(id) ? lane : { ...lane, shells: [...(lane.shells ?? []), id] };
      }
      return ev.name === "patch" ? changed(lane) : lane;
    }
    case "tool.diff":
      return changed(lane);
    case "subagent":
      // a subagent's own edits come in its events, not as the lane's
      return Array.isArray(ev.diff) && ev.diff.length > 0 ? changed(lane) : lane;
    case "tool.end": {
      const id = text(ev.tool_id);
      // the command the step began with, when that read as a test run; the shell cuts a step's detail short, so the
      // step's end may carry the whole command, which is read in its place and may be a test run the start's was not
      const began = lane.steps[id];
      const command = text(ev.command) || began;
      // the step is over whatever it was: a run that its end's command no longer reads as one (the shell cut that command short) is
      // not left in flight, and a command kept by its id alone is in flight no more
      const rest = began !== undefined || lane.shells?.includes(id) ? without(lane, id) : lane;
      if (command === undefined || !runsTests(command)) return rest;
      // the whole command, read at the end, ran its tests in another folder: no run of the lane's
      if (!ownRun(command, where)) return rest;
      // the person said no, so the command never ran: it is no test run, and an earlier result stands
      if (ev.declined === true) return rest;
      // masked once, as a whole, and read and kept from that (`masked`): the reading's names and wrong lines hold no key either
      const output = typeof ev.output === "string" ? masked(ev.output) : undefined;
      const read = readTestOutput(output, { ok: typeof ev.ok === "boolean" ? ev.ok : undefined, runner: runnerOf(command) });
      const shown = output ? endOf(output) : "";
      // the run saw the code as it was when it began: a file that began to change after that is not what it ran, and the lane is
      // as stale as it would be for a change after the run's end
      const overtaken = lane.edited?.includes(id) === true;
      const replayed = ev.replay === true ? { replayed: true as const } : {};
      return { ...rest, run: { read, at: now, command: keptCommand(command), ...(shown ? { output: shown } : {}), ...replayed }, changed: overtaken };
    }
    case "turn.start":
      return lane.revertedAt === undefined && lane.backAt === undefined ? lane : { ...lane, revertedAt: undefined, revertedFiles: undefined, backAt: undefined };
    case "files.back":
      // Bring it back put the files as they were just before the rewind back: the lane is no longer reverted. Its tests were
      // cleared by the rewind and the files that came back are of no run, so it reads by its tests again (Not run yet); the
      // chat did not come back, and its line says so
      return lane.revertedAt === undefined ? lane : { ...lane, revertedAt: undefined, revertedFiles: undefined, backAt: now };
    case "turn.end": {
      // A replayed end has no time of its own (item 267), and the one the lane had belongs to an earlier turn, so it is made unknown:
      // the row then says the last message's time, which is near it, and never that a turn from before the restart ended just now,
      // nor an earlier turn's end beside this turn's state.
      const endedAt = ev.replay === true ? undefined : now;
      // a run still in flight when its turn ended (Stop) has no end that counts, and no command is in flight after it
      const { endedInError: _was, endedInterrupted: _stopped, endedAtLimit: _limit, ...kept } = lane;
      const atLimit = ev.outcome === "error" && ev.planLimit === true;
      const ending = { endedAt, ...(ev.outcome === "error" ? { endedInError: true as const } : {}),
        ...(ev.outcome === "interrupted" ? { endedInterrupted: true as const } : {}), ...(atLimit ? { endedAtLimit: true as const } : {}) };
      if (Object.keys(lane.steps).length === 0 && lane.shells === undefined && lane.edited === undefined) {
        // a replayed end that changes nothing keeps the same record, so a reconnect does not redraw every lane
        const same = lane.endedAt === endedAt && (lane.endedInError === true) === (ev.outcome === "error") &&
          (lane.endedInterrupted === true) === (ev.outcome === "interrupted") && (lane.endedAtLimit === true) === atLimit;
        return same ? lane : { ...kept, ...ending };
      }
      const { edited: _edited, shells: _shells, ...rest } = kept;
      return { ...rest, steps: {}, ...ending };
    }
    case "rewound":
      // the work the turn did is taken back, so what its tests said is of nothing that is there now
      return text(ev.id) ? { steps: {}, changed: false, revertedAt: now, revertedFiles: true } : { steps: {}, changed: false, revertedAt: now };
    default:
      return lane;
  }
}

/** What the lane's tests say now. */
export type LaneTest =
  /** No test has run in this lane. */
  | "none"
  | "running"
  /** A test ran, and a file changed after it. */
  | "stale"
  | "passed"
  | "failed"
  /** A test ran and its output could not be read. */
  | "unknown";

export function testState(lane: LaneRecord): LaneTest {
  if (Object.keys(lane.steps).length > 0) return "running";
  if (!lane.run) return "none";
  return lane.changed ? "stale" : lane.run.read.kind;
}

/** The facts a lane's state is read from. */
export interface LaneFacts {
  /** The session could not start, or ended in an error. */
  ended: boolean;
  /** A turn runs now. */
  working: boolean;
  /** Questions and approvals of the lane that wait on the person. */
  asks: number;
  /** The person took the last turn back, and none has started since. */
  reverted: boolean;
  test: LaneTest;
}

/** The facts of a lane read from its session's record: the one place that says how a session's own state becomes a lane's, so the
 *  row (Lanes.tsx) and the header of an open lane (SessionView.tsx) decide a state from the same facts. A session that could not
 *  start, or ended with an error, is ended; one that ended by itself is not, and reads by its tests. */
export function laneFactsOf(rec: Pick<SessionRec, "status" | "error">, lane: LaneRecord, working: boolean, asks: number): LaneFacts {
  return { ended: rec.status === "failed" || (rec.status === "exited" && !!rec.error), working, asks, reverted: lane.revertedAt !== undefined, test: testState(lane) };
}

export type LaneStatus = "needs_you" | "working" | "failed" | "reverted" | "checked" | "tests_failed" | "unconfirmed" | "stale" | "not_run";

/** The state a lane's row shows. This function alone decides it. Checked is only a run that passed, and says nothing of
 *  code that changed after it, a run that could not be read, or no run. A run whose code changed after it is `stale`
 *  (G-23), never `not_run`. */
export function laneStatus(f: LaneFacts): LaneStatus {
  if (f.asks > 0) return "needs_you";
  if (f.working) return "working";
  if (f.ended) return "failed";
  if (f.reverted) return "reverted";
  switch (f.test) {
    case "passed":
      return "checked";
    case "failed":
      return "tests_failed";
    case "unknown":
      return "unconfirmed";
    case "stale":
      return "stale";
    default:
      return "not_run";
  }
}

/** A state's tag: its words (and the slots they have), and its colour as the canvas's `.tag` classes name it (none: the plain tag). */
export interface LaneTag {
  key: Key;
  vars?: { n: number };
  tone: "ok" | "err" | "run" | "warn" | "";
}

/** A state's tag. `passed`: how many tests the last run passed, for a Checked lane, as the canvas's one tag says it, "Checked: 14
 *  tests passed"; null or none when the runner gave no count, and the tag says only Checked. */
export function laneTag(status: LaneStatus, passed?: number | null): LaneTag {
  switch (status) {
    case "needs_you":
      return { key: "ss.needsYou", tone: "warn" };
    case "working":
      return { key: "ss.working", tone: "run" };
    case "checked":
      if (typeof passed === "number") return passed === 1 ? { key: "lane.tag.checked1", tone: "ok" } : { key: "lane.tag.checkedN", vars: { n: passed }, tone: "ok" };
      return { key: "lane.tag.checked", tone: "ok" };
    case "tests_failed":
      return { key: "lane.tag.testsFailed", tone: "err" };
    case "failed":
      return { key: "lane.tag.failed", tone: "err" };
    case "reverted":
      return { key: "lane.tag.reverted", tone: "" };
    case "unconfirmed":
      return { key: "lane.tag.unconfirmed", tone: "" };
    case "stale":
      return { key: "lane.tag.stale", tone: "" };
    case "not_run":
      return { key: "lane.tag.notRun", tone: "" };
  }
}

/** How many tests the last run passed, when it passed: the count the Checked tag says (`laneTag`). Null when the runner gave none
 *  (`go test` without -v), and none when the last run did not pass. */
export const passedOf = (lane: LaneRecord): number | null | undefined => (lane.run?.read.kind === "passed" ? lane.run.read.passed : undefined);

export interface LaneLineInput {
  status: LaneStatus;
  lane: LaneRecord;
  /** How many files the lane's chat changed (`changedFiles`), for the line of a Checked lane. */
  files?: number;
  /** The lane has a branch to say it works on. */
  branch: boolean;
  /** The words of the ask that waits first. */
  ask?: string;
  /** When the turn was reverted, or its files brought back, as the person reads a time. */
  time?: string;
  /** The session's own words for how it ended; the row shows them, not a line of this one's. */
  error?: string;
}

/** What a run that finished said, in the lane's own words: how many tests passed, how many of how many failed, or that its result
 *  could not be read. The row's line and the Tests view beside the lane say it the same way. */
export function resultLine(read: TestRead): Say {
  switch (read.kind) {
    case "passed":
      if (read.passed === null) return { key: "lane.line.checkedSome" };
      return read.passed === 1 ? { key: "lane.line.checked1" } : { key: "lane.line.checkedN", vars: { n: read.passed } };
    case "failed":
      if (read.failed === null) return { key: "lane.line.failedSome" };
      if (read.total !== null && read.total >= read.failed) return { key: "lane.line.failedOf", vars: { failed: read.failed, total: read.total } };
      return read.failed === 1 ? { key: "lane.line.failed1" } : { key: "lane.line.failedN", vars: { n: read.failed } };
    case "unknown":
      return { key: "lane.line.unconfirmed" };
  }
}

/** The one line under a Checked lane, as the canvas says it, "Edited 3 files and ran 14 tests": how many files the lane's chat changed
 *  and how many tests the last run counted. A lane that changed no file says only what it ran, and a run with no count says the tests. */
export function editedLine(tests: number | null, files: number): Say {
  if (files < 1) return tests === null ? { key: "lane.line.ranSome" } : tests === 1 ? { key: "lane.line.ran1" } : { key: "lane.line.ranN", vars: { tests } };
  if (files === 1) return tests === null ? { key: "lane.line.edited1RanSome" } : tests === 1 ? { key: "lane.line.edited1Ran1" } : { key: "lane.line.edited1RanN", vars: { tests } };
  return tests === null ? { key: "lane.line.editedNRanSome", vars: { files } } : tests === 1 ? { key: "lane.line.editedNRan1", vars: { files } } : { key: "lane.line.editedNRanN", vars: { files, tests } };
}

/** The line under a lane's row, as a dictionary key and its slots, or null when there is nothing to add. */
export function laneLine(i: LaneLineInput): Say | null {
  const read = i.lane.run?.read;
  switch (i.status) {
    case "needs_you":
      return { key: "lane.line.asks", vars: { ask: i.ask ?? "" } };
    case "working":
      return { key: i.branch ? "lane.line.working" : "lane.line.workingHere" };
    case "reverted":
      return { key: i.lane.revertedFiles ? "lane.line.revertedFiles" : "lane.line.reverted", vars: { time: i.time ?? "" } };
    case "checked":
      // the tag says how many tests passed; this line says what the lane did to get there
      return read?.kind === "passed" ? editedLine(read.passed, i.files ?? 0) : { key: "lane.line.checkedSome" };
    case "tests_failed":
      return read?.kind === "failed" ? resultLine(read) : { key: "lane.line.failedSome" };
    case "unconfirmed":
      return { key: "lane.line.unconfirmed" };
    case "stale":
      return { key: "lane.line.stale" };
    case "not_run":
      // the files came back after a rewind and the chat did not: said until the next turn starts
      if (i.lane.backAt !== undefined) return { key: "lane.line.broughtBack", vars: { time: i.time ?? "" } };
      return testState(i.lane) === "stale" ? { key: "lane.line.stale" } : null;
    case "failed":
      return null;
  }
}

/** Why a run that could not be read could not, in the Tests view's words. */
const WHY: Record<Extract<TestRead, { kind: "unknown" }>["why"], Key> = {
  no_output: "lane.pane.why.no_output",
  no_summary: "lane.pane.why.no_summary",
  no_tests: "lane.pane.why.no_tests",
  errors: "lane.pane.why.errors",
  exit: "lane.pane.why.exit",
};

/** What the Tests view beside a lane shows (LanePane.tsx), read from the record alone: the runs in flight, and the last one that
 *  finished with what it said, when it finished, the command that ran it and the end of what it printed (masked and cut,
 *  so the view can show it as it stands). */
export interface LaneTests {
  /** The commands of the test runs in flight, any key in them hidden. */
  running: string[];
  /** The last run that finished: none when no test ran, or a rewound turn took it away. */
  last: {
    say: Say;
    tone: "ok" | "err" | "";
    /** The words for why a run could not be read, when it could not. */
    why?: Key;
    /** The failing tests' names, already masked, and how many more the run had than it named. */
    names: string[];
    more: number;
    /** What the runner said was wrong under some of those names, already masked: a few lines each, as it printed them. */
    wrong?: Wrong[];
    /** The end of what the run printed, masked and cut (`keptOutput`); none when the step handed on none. */
    output?: string;
    /** When it finished (ms). */
    at: number;
    /** It came back with the lane's replay (item 267), whose time is not known: the view says it finished before the lane was
     *  taken up again, not at `at`. */
    replayed?: true;
    command: string;
  } | null;
  /** A file changed after that run, so what it said is of older code. */
  stale: boolean;
}

export function laneTests(lane: LaneRecord): LaneTests {
  const running = Object.values(lane.steps).map(keptCommand);
  const run = lane.run;
  if (!run) return { running, last: null, stale: false };
  const { read } = run;
  const names = read.kind === "failed" ? read.names : [];
  const wrong = read.kind === "failed" ? (read.wrong ?? []) : [];
  return {
    running,
    last: {
      say: resultLine(read),
      tone: read.kind === "passed" ? "ok" : read.kind === "failed" ? "err" : "",
      ...(read.kind === "unknown" ? { why: WHY[read.why] } : {}),
      names,
      more: read.kind === "failed" && names.length > 0 ? Math.max(0, (read.failed ?? names.length) - names.length) : 0,
      ...(wrong.length > 0 ? { wrong } : {}),
      ...(run.output ? { output: run.output } : {}),
      at: run.at,
      ...(run.replayed ? { replayed: true as const } : {}),
      command: run.command,
    },
    stale: lane.changed,
  };
}

/** The failing tests the row names (a few, since the terminal has them all) and how many more there were. Only the
 *  last run's, and only while it is of the code as it is. */
export function failedNames(lane: LaneRecord, shown = 3): { names: string[]; more: number } {
  const read = lane.run?.read;
  if (read?.kind !== "failed" || lane.changed) return { names: [], more: 0 };
  const names = read.names.slice(0, shown);
  return { names, more: names.length === 0 ? 0 : Math.max(0, (read.failed ?? read.names.length) - names.length) };
}
