// A test run, read from its command and its output, for a lane's state (src/code/lane.ts).
//
// Two questions are asked apart. Whether a command runs tests is read from its words (`runsTests`): the dial's own
// reading (command.ts) answers whether Kit may run a command alone, and it calls an unquoted pattern unreadable, which
// a test run is not. What a run found is read from its output (`readTestOutput`): vitest, jest, node's own runner,
// pytest, `go test`, `cargo test`, mocha, Playwright Test, Python's unittest, Cypress, ava, `deno test` and `cargo
// nextest` each print a summary, and the counts and the failing tests' names are taken from it, with the few lines in
// which the runner says what was wrong with each (its expected and received values). Pure: nothing runs and nothing is
// looked up.
//
// The rule that matters is the one about a pass. A run is read as passed only when its output says tests ran, says
// none failed, and its command did not end with an error. Anything else the parser cannot read is `unknown`, which
// never shows as Checked: a lane that says tests passed when they did not would send a developer to a pull request on
// a broken change. A failure is the other way round: it is read from what the output says, whatever the exit status
// said, because a command such as `vitest run || true` hides its failure from the status and not from its output.

import { trimEndChars } from "../lib/linearText";
import { insideProject } from "./command";

/** What the output of a test run says. */
export type TestRead =
  /** Tests ran and none failed; `passed` is how many, or null when the runner gives no count (`go test` without -v). */
  | { kind: "passed"; passed: number | null }
  /** The output says the run failed. `failed` of `total` tests (null when it gives no count), and which, when it names
   *  them: at most `MAX_NAMES`, each cut to a short line. `wrong` is, for the tests that have it, the runner's own words
   *  about what was wrong; absent when the reading keeps none. */
  | { kind: "failed"; failed: number | null; total: number | null; names: string[]; wrong?: Wrong[] }
  /** The output does not say. It is never a pass. */
  | { kind: "unknown"; why: "no_output" | "no_summary" | "no_tests" | "errors" | "exit" };

/** What the runner printed under one failing test to say what was wrong, a few lines as it printed them: the value it
 *  expected and the one it got, in the runner's own form (`Expected: "590.00"`, `left: "59.00"`, `- 59.00`). Nothing is
 *  worked out from them: a runner that prints two values does not always say which one the test wanted. */
export interface Wrong {
  name: string;
  lines: string[];
}

export type Runner = "vitest" | "jest" | "node" | "pytest" | "go" | "cargo" | "mocha" | "playwright" | "unittest" | "cypress" | "ava" | "deno" | "nextest";

/** The most failing tests named, and the longest a name is. The lane shows a few; the terminal has the rest. */
export const MAX_NAMES = 10;
const NAME_MAX = 160;
/** The most lines kept of what one failing test said was wrong, and the longest one. */
const WRONG_LINES = 6;
const WRONG_LINE_MAX = 200;
/** How much of the end of an output is read. A summary is at the end, and the shell sends no more than its end. */
const TAIL_MAX = 64 * 1024;
/** A line longer than this is no summary and no name; skipping it keeps every pattern below linear in the output. */
const LINE_MAX = 2_000;

// ---- text ---------------------------------------------------------------------------------------------------------

// Colours and cursor moves (CSI), window titles and links (OSC), and the two-character escapes. A runner colours some
// of its lines even when its output goes to a pipe, vitest's expected and received values among them.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-Z\\-_]/g;

/** `text` without its terminal escape sequences. */
export const stripAnsi = (text: string): string => text.replace(ANSI, "");

const num = (s: string): number => Number.parseInt(s, 10);

/** `3 passed | 1 skipped` or `1 failed, 12 passed, 14 total` as `{ passed: 3, skipped: 1 }`. */
function counts(list: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of list.matchAll(/(\d+)(?: ([a-z]+))?/g)) {
    if (m[2]) out[m[2]] = (out[m[2]] ?? 0) + num(m[1]);
  }
  return out;
}

/** Strips trailing `\s*\[.*\]\s*$` in O(n) without regex backtracking on long whitespace runs. */
function stripTrailingBracket(rest: string): string {
  let end = rest.length;
  while (end > 0 && /\s/.test(rest[end - 1])) end -= 1;
  if (end === 0 || rest.charCodeAt(end - 1) !== 93) return rest;
  let lineStart = 0;
  for (let i = end - 1; i >= 0; i -= 1) {
    const c = rest.charCodeAt(i);
    if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
      lineStart = i + 1;
      break;
    }
  }
  const open = rest.indexOf("[", lineStart);
  if (open < 0 || open >= end - 1) return rest;
  let cut = open;
  while (cut > 0 && /\s/.test(rest[cut - 1])) cut -= 1;
  return rest.slice(0, cut);
}

/** A name as one short line. */
function nameOf(raw: string): string {
  const one = raw.replace(/\s+/g, " ").trim();
  return one.length > NAME_MAX ? `${one.slice(0, NAME_MAX - 1)}…` : one;
}

// `apps/web test: ` at the start of each line of a package's run, which pnpm prints when it runs a script in several packages
// at once. The readers that match whole lines from their start take it off first; a line that has none is as it was.
const PNPM_PREFIX = /^[\w@./-]+ \S+: /;
const unprefixed = (line: string): string => line.replace(PNPM_PREFIX, "");
/** The package prefix pnpm puts before a line of a package's run (`apps/web test: `), or nothing. Two lines are one package's when
 *  it is the same: `pnpm -r --stream` mixes the lines of packages that run at once, and a reader that follows one state through
 *  them (a mocha summary, a Cypress run, a Deno report) keeps a state for each prefix, so one package's line is never read as part
 *  of another's. One command's lines have no prefix and are one package. */
const prefixOf = (line: string): string => PNPM_PREFIX.exec(line)?.[0] ?? "";

// A line that ends what a runner says about one failure: a stack frame, a numbered line of source with the caret under it, the
// rule of a report, and the notes a runner adds after its message.
const MESSAGE_END = /^\s*(?:at \S|❯|⎯|[-=_─]{5,}\s*$|(?:>\s*)?\d+\s*\|(?:\s|$)|\|\s*\^|note: |stack backtrace:|Traceback \(|File ")/;

// The lines a runner's totals are on. They come after the last failure and are never what a failure said, but a failure that printed
// no stack and no source after its message (jest's `--noStackTrace`, a test that threw a string) is followed by them directly, so a
// message that reached one has ended.
const TOTALS = /^\s*(?:Test Files\s+\d|Tests\s+\d|Start at\s+\d|Duration\s+\d|Test Suites:\s|Tests:\s|Snapshots:\s|Time:\s|Ran all test suites\b|\d+ (?:passing|failing|pending)\b|Ran \d+ tests? in\b|test result: |ℹ (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\s)/;

/** A line of what a runner said was wrong, cut short. */
const cut = (text: string): string => (text.length > WRONG_LINE_MAX ? `${text.slice(0, WRONG_LINE_MAX - 1)}…` : text);

/** The first lines of what the runner says about one failure, from line `from` on: the ones that say something, up to a line that
 *  ends a message (`MESSAGE_END`), a line of the run's totals (`TOTALS`) or one that matches `stop`, which is the heading of the next
 *  failure. Each is as the runner printed it without its indent, and cut to a short line.
 *
 *  `key` is for a reader that follows each package on its own: the prefix pnpm put on the lines of the package the failure is of
 *  (`apps/web test: `, or "" when the command's lines have none). Only that package's lines are read, with exactly that prefix off,
 *  so a line another package printed in between (`pnpm --stream` mixes them) is neither a line of the message nor the end of it, and
 *  a line of the message that has the shape of a prefix (`Expected value: 590`) is kept whole. Without `key`, whatever has the shape
 *  of a prefix comes off (`unprefixed`). */
function messageFrom(lines: string[], from: number, stop?: RegExp, key?: string): string[] {
  const out: string[] = [];
  for (let i = from; i < lines.length && out.length < WRONG_LINES; i++) {
    if (key && !lines[i].startsWith(key)) continue;
    const line = key === undefined ? unprefixed(lines[i]) : lines[i].slice(key.length);
    // jest's `Test Suites: ` reads as a package's prefix (`apps/web test: `), so the totals are tried on the line as it came too
    if (MESSAGE_END.test(line) || TOTALS.test(lines[i]) || TOTALS.test(line) || stop?.test(line)) break;
    const text = line.trim();
    if (text) out.push(cut(text));
  }
  return out;
}

/** `message` kept under `name` unless the name has one already, or the runner said nothing. */
function keep(wrong: Map<string, string[]>, name: string, message: string[]): void {
  if (message.length && !wrong.has(name)) wrong.set(name, message);
}

// ---- one runner's summary, as the parts of the output it found ----------------------------------------------------

/** One summary of one run. `ran`: at least one test ran, or the run failed. A summary of zero tests is a part with `ran`
 *  false, which says "no tests ran" rather than nothing. */
interface Part {
  ran: boolean;
  passed: number | null;
  /** null when the run failed without a count (a suite that could not run). */
  failed: number | null;
  total: number | null;
  /** The output says the run failed, whether or not it counts the tests that did. */
  broke: boolean;
  /** The output reports errors beside the counts (vitest's unhandled errors), or a run that did not finish (a canceled Cypress run,
   *  one whose banner no table followed): not a pass. */
  fault: boolean;
  /** Where in the output the summary stands (a line number), set only by the readers whose lines another runner repeats: mocha's
   *  and Cypress's, and cargo test's. `readTestOutput` uses it to tell the mocha lines inside a Cypress run from a mocha run of its
   *  own, and the `test result:` lines inside a nextest run's captured output from a cargo test run of its own. */
  at?: number;
  /** For a Cypress summary, the line where the run it closes began: its `(Run Starting)` banner, else the line after the summary
   *  before it of the same package, else the first line (a banner the tail cut off). */
  from?: number;
}

interface Found {
  parts: Part[];
  /** The failing tests' names, kept only when the parser found its own summary: another runner's lines are not read. */
  names: string[];
  /** For some of the names, what the runner said was wrong (`Wrong`): a few lines each, as it printed them. */
  wrong: Map<string, string[]>;
}

const part = (p: Partial<Part>): Part => ({ ran: true, passed: 0, failed: 0, total: null, broke: false, fault: false, ...p });
// shared by every reader that finds nothing, so it is never added to
const nothing: Found = { parts: [], names: [], wrong: new Map() };
const found = (parts: Part[], names: string[], wrong: Map<string, string[]> = new Map()): Found => (parts.length ? { parts, names, wrong } : nothing);

const VITEST_TESTS = /\bTests\s+(\d+ (?:failed|passed|skipped|todo|pending)(?: \| \d+ (?:failed|passed|skipped|todo|pending))*) \((\d+)\)\s*$/;
const VITEST_FILES = /\bTest Files\s+(\d+ (?:failed|passed|skipped)(?: \| \d+ (?:failed|passed|skipped))*) \((\d+)\)\s*$/;
const VITEST_ERRORS = /\bErrors\s+\d+ errors?\s*$/;
const VITEST_FAIL = /^\s*FAIL\s+(\S.*)$/;

function vitest(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // The pane shows a failure by its title, which a file does not make its own (`Cart > checkout` can fail in two files, or in one file under
  // two projects of a workspace), so each title keeps the places that headed it, the project and the file, and its lines are quoted only when
  // it has one: what the first place said is no account of the second.
  const places = new Map<string, Set<string>>();
  const told: [name: string, message: string[]][] = [];
  // a `Test Files` line comes first; a file that could not run has no test to count, so it fails the run by itself
  let filesFailed = 0;
  const closeFiles = () => {
    if (filesFailed > 0) parts.push(part({ failed: null, broke: true }));
    filesFailed = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const files = VITEST_FILES.exec(line);
    if (files) {
      closeFiles();
      filesFailed = counts(files[1]).failed ?? 0;
      continue;
    }
    const tests = VITEST_TESTS.exec(line);
    if (tests) {
      const c = counts(tests[1]);
      const failed = c.failed ?? 0;
      parts.push(part({ passed: c.passed ?? 0, failed: failed > 0 || filesFailed === 0 ? failed : null, total: num(tests[2]), broke: failed > 0 || filesFailed > 0, ran: num(tests[2]) > 0 || filesFailed > 0 }));
      filesFailed = 0;
      continue;
    }
    if (VITEST_ERRORS.test(line) && parts.length) parts[parts.length - 1].fault = true;
    const fail = VITEST_FAIL.exec(line);
    if (fail) {
      // `|project| file > suite > test` in a workspace; a file that could not load is `file [ file ]`
      const rest = fail[1].replace(/^\|[^|]*\|\s*/, "");
      const at = rest.indexOf(" > ");
      const name = nameOf(at >= 0 ? rest.slice(at + 3) : stripTrailingBracket(rest));
      names.push(name);
      // the heading's own text up to the title is the place: the project (`|unit| `) and the file
      const place = at >= 0 ? fail[1].slice(0, fail[1].length - rest.length + at) : fail[1];
      places.set(name, (places.get(name) ?? new Set()).add(place));
      told.push([name, messageFrom(lines, i + 1, VITEST_FAIL)]);
    }
  }
  closeFiles();
  for (const [name, message] of told) if (places.get(name)?.size === 1) keep(wrong, name, message);
  return found(parts, names, wrong);
}

const JEST_TESTS = /(?:^|\s)Tests:\s+(\d+ [a-z]+(?:, \d+ [a-z]+)*)\s*$/;
const JEST_SUITES = /(?:^|\s)Test Suites:\s+(\d+ [a-z]+(?:, \d+ [a-z]+)*)\s*$/;
const JEST_NAME = /^\s*● (\S.*)$/;
// the blocks jest prints with a bullet that are no test: console output, a suite that could not run, warnings
const JEST_NOT_A_TEST = /^(?:Test suite failed to run|Console\b|Validation Warning|Obsolete snapshot|Deprecation)/;
const JEST_FAIL_FILE = /^\s*FAIL\s+(\S+)/;

function jest(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const files: string[] = [];
  const wrong = new Map<string, string[]>();
  // what jest says under `● Test suite failed to run` is kept under the file named by the `FAIL` line above it
  const wrongOfFile = new Map<string, string[]>();
  let lastFile = "";
  let suitesFailed = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const suites = JEST_SUITES.exec(line);
    if (suites) {
      suitesFailed = counts(suites[1]).failed ?? 0;
      continue;
    }
    const tests = JEST_TESTS.exec(line);
    if (tests) {
      const c = counts(tests[1]);
      const total = c.total ?? 0;
      const failed = c.failed ?? 0;
      // a suite that could not run counts no test, and "0 tests" is no total to keep beside a failed run
      const counted = failed > 0 || suitesFailed === 0;
      parts.push(part({ passed: c.passed ?? 0, failed: counted ? failed : null, total: counted ? total : null, broke: failed > 0 || suitesFailed > 0, ran: total > 0 || suitesFailed > 0 }));
      suitesFailed = 0;
      continue;
    }
    const name = JEST_NAME.exec(line);
    if (name && !JEST_NOT_A_TEST.test(name[1])) {
      names.push(nameOf(name[1]));
      keep(wrong, nameOf(name[1]), messageFrom(lines, i + 1, JEST_NAME));
    } else if (name?.[1].startsWith("Test suite failed to run") && lastFile) keep(wrongOfFile, lastFile, messageFrom(lines, i + 1, JEST_NAME));
    const file = JEST_FAIL_FILE.exec(line);
    if (file) {
      files.push(nameOf(file[1]));
      lastFile = nameOf(file[1]);
    }
  }
  // a suite that could not run names no test, so its file is the name
  return names.length ? found(parts, names, wrong) : found(parts, files, wrongOfFile);
}

const NODE_COUNT = /^\s*(?:ℹ|#)\s+(tests|suites|pass|fail|cancelled|skipped|todo)\s+(\d+)\s*$/;
const NODE_FAILING = /^\s*✖ failing tests:\s*$/;
/** Linear-time match equivalent to `/^\s*\u2716\s+(\S.*?)\s+\(\d+(?:\.\d+)?ms\)\s*$/` without lazy-wildcard backtracking. */
function matchNodeFailed(line: string): string | null {
  if (line.includes("\n") || line.includes("\r")) return null;
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith("ms)")) return null;
  const open = trimmed.lastIndexOf("(");
  if (open <= 0 || !/^\(\d+(?:\.\d+)?ms\)$/.test(trimmed.slice(open))) return null;
  const beforeParen = trimmed.slice(0, open);
  const nameEnd = beforeParen.trimEnd().length;
  if (nameEnd === beforeParen.length) return null;
  const head = /^\s*\u2716\s+/.exec(beforeParen.slice(0, nameEnd));
  if (!head) return null;
  const name = beforeParen.slice(head[0].length, nameEnd);
  return name.length > 0 ? name : null;
}
const TAP_NOT_OK = /^(\s*)not ok \d+ - (.+?)(?:\s+# (SKIP|TODO)\b.*)?$/;

function node(lines: string[]): Found {
  const parts: Part[] = [];
  let block: Record<string, number> | null = null;
  const close = () => {
    if (!block) return;
    const failed = (block.fail ?? 0) + (block.cancelled ?? 0);
    const total = block.tests ?? 0;
    parts.push(part({ passed: block.pass ?? 0, failed, total, broke: failed > 0, ran: total > 0 }));
    block = null;
  };
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  let listing = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const count = NODE_COUNT.exec(line);
    if (count) {
      // a run's counts start with `tests`; a second one is another run
      if (count[1] === "tests") close();
      (block ??= {})[count[1]] = num(count[2]);
      continue;
    }
    // the spec reporter ends with the list of the tests that failed, one `✖ name (time)` each
    if (NODE_FAILING.test(line)) {
      listing = true;
      continue;
    }
    const failed = listing ? matchNodeFailed(line) : null;
    if (failed) {
      names.push(nameOf(failed));
      // what follows is the error, up to its stack, and the next failure begins with `test at file:line` and its own `✖`
      keep(wrong, nameOf(failed), messageFrom(lines, i + 1, /^(?:test at |\s*\u2716)/));
    }
    // the TAP reporter marks a failure `not ok N - name`, and a suite that failed because a test in it did is marked too:
    // its block says `type: 'suite'`
    const tap = TAP_NOT_OK.exec(line);
    if (tap && !tap[3]) {
      let suite = false;
      for (let j = i + 1; j < lines.length && j < i + 60 && /^\s/.test(lines[j]) && lines[j].search(/\S/) > tap[1].length; j++) {
        if (/^\s*type: 'suite'\s*$/.test(lines[j])) suite = true;
        if (/^\s*\.\.\.\s*$/.test(lines[j])) break;
      }
      if (!suite) names.push(nameOf(tap[2]));
    }
  }
  close();
  return found(parts, names, wrong);
}

// `=== 1 failed, 13 passed in 2.31s ===`, or `1 failed, 13 passed in 2.31s (0:00:02)` with -q, ending the line
const PYTEST_END = / in (?:\d+(?:\.\d+)?)s(?: \(\d+:\d+:\d+\))?[\s=]*$/;
const PYTEST_OUTCOME = /^(\d+) ([a-z]+(?: [a-z]+)?)$/;
const PYTEST_NAME = /^(?:FAILED|ERROR) +(\S+::\S+|\S+\.py)(?= |$)/;
// each failure has a header, `____ test_x ____` (`____ ERROR at setup of test_x ____`), and under it the lines pytest marks with an E:
// the error, and the two values it compared. The `?` lines of a diff only point at what differs.
const PYTEST_HEADER = /^_{3,} (\S.*?) _{3,}$/;
const PYTEST_E = /^E\s+(\S.*)$/;

function pytest(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  // one for each heading, in order: two tests of one name in two files have the same heading, so it is no key
  const blocks: { title: string; lines: string[] }[] = [];
  let block: string[] | null = null;
  for (const line of lines) {
    const header = PYTEST_HEADER.exec(line);
    if (header) {
      block = [];
      blocks.push({ title: header[1], lines: block });
      continue;
    }
    if (block) {
      const e = PYTEST_E.exec(line);
      if (/^={5,}/.test(line)) block = null;
      else if (e && !/^\?(?:\s|$)/.test(e[1]) && block.length < WRONG_LINES) block.push(cut(e[1].trim()));
    }
    const name = PYTEST_NAME.exec(line);
    if (name) names.push(nameOf(name[1]));
    const end = PYTEST_END.exec(line);
    if (!end) continue;
    const head = line.slice(0, end.index).replace(/^[\s=]+/, "").trim();
    if (head === "no tests ran") {
      parts.push(part({ ran: false }));
      continue;
    }
    const pieces = head.split(", ").map((p) => PYTEST_OUTCOME.exec(p));
    if (pieces.some((p) => !p)) continue;
    const c: Record<string, number> = {};
    for (const p of pieces) c[p![2]] = (c[p![2]] ?? 0) + num(p![1]);
    // an error is a test that could not run, so it counts as one that failed
    const failed = (c.failed ?? 0) + (c.error ?? 0) + (c.errors ?? 0);
    const passed = c.passed ?? 0;
    const others = (c.skipped ?? 0) + (c.xfailed ?? 0) + (c.xpassed ?? 0);
    // a line of other words ("3 packages in 2s", "1 warning in 0.5s") says nothing of tests
    if (failed + passed + others === 0) continue;
    parts.push(part({ ran: failed + passed > 0, passed, failed, total: failed + passed + others, broke: failed > 0 }));
  }
  // The short summary names `file.py::Class::test_x` after the details, whose heading says `Class.test_x` (`test_x` for a function, and
  // `ERROR at setup of Class.test_x` for a fixture that raised). A name is given the lines under a heading only when it is the one test
  // that heading can be of: with the same name in two files, or in two classes' methods of one name, lines of the other test would be
  // worse than none.
  const wrong = new Map<string, string[]>();
  const pathOf = (name: string): string => {
    const at = name.indexOf("::");
    return at >= 0 ? name.slice(at + 2).split("::").join(".") : name;
  };
  const distinct = [...new Set(names)];
  for (const name of distinct) {
    const path = pathOf(name);
    if (distinct.some((other) => other !== name && pathOf(other) === path)) continue;
    const headed = blocks.filter((b) => b.title === path || b.title.endsWith(` ${path}`));
    if (headed.length === 1) keep(wrong, name, headed[0].lines);
  }
  return found(parts, names, wrong);
}

const GO_OK = /^ok\s+\S+\s+(?:\d+(?:\.\d+)?s|\(cached\))(?:\s+(.*))?$/;
const GO_FAIL_PACKAGE = /^FAIL\s+\S+\s+(?:\d+(?:\.\d+)?s|\[(?:build|setup) failed\])/;
const GO_TEST = /^--- (PASS|FAIL|SKIP): (\S+) \(/;
const GO_RUN = /^=== (?:RUN|CONT|PAUSE)\s/;
// the heading `go test -v` prints above the logs of the test that runs, again where the output goes back to a test after another's
const GO_HEADING = /^=== (?:RUN|CONT|NAME)\s+(\S+)\s*$/;

/** What a failed Go test logged, which `go test` prints indented. Without -v it is under the test's `--- FAIL:` line, up to the report
 *  of its first subtest (an indented `--- FAIL:` heading, and under it what that subtest logged, which is not the test's to quote).
 *  With -v each test's logs are printed as they happen, under a `=== RUN` heading and above its report, so they are read from there,
 *  but only when the heading just above them names this test: the lines above a parent's report are those of the subtest that ran
 *  last, and without -v the lines above a report are the report of the test before it. */
function goMessage(lines: string[], at: number, name: string): string[] {
  const logged = (l: string) => /^[ \t]+\S/.test(l) && !/^\s*(?:--- |=== )/.test(l);
  const below: string[] = [];
  for (let i = at + 1; i < lines.length && /^[ \t]/.test(lines[i]) && below.length < WRONG_LINES; i++) {
    if (/^[ \t]+--- /.test(lines[i])) break;
    if (logged(lines[i])) below.push(cut(lines[i].trim()));
  }
  if (below.length) return below;
  // a log of several lines has white space where it has a blank one, which is no end of what the test printed
  let top = at - 1;
  while (top >= 0 && /^[ \t]/.test(lines[top])) top--;
  if (top < 0 || GO_HEADING.exec(lines[top])?.[1] !== name) return [];
  return lines.slice(top + 1, at).filter(logged).map((l) => cut(l.trim())).slice(-WRONG_LINES);
}

function go(lines: string[]): Found {
  let ok = 0;
  let empty = 0;
  let broken = 0;
  let verbose = false;
  const seen = { PASS: 0, FAIL: 0, SKIP: 0 };
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const pass = GO_OK.exec(line);
    if (pass) {
      if (pass[1]?.includes("[no tests to run]")) empty++;
      else ok++;
      continue;
    }
    if (GO_FAIL_PACKAGE.test(line)) {
      broken++;
      continue;
    }
    const test = GO_TEST.exec(line);
    if (test) {
      seen[test[1] as keyof typeof seen]++;
      if (test[1] === "FAIL") {
        names.push(nameOf(test[2]));
        keep(wrong, nameOf(test[2]), goMessage(lines, i, test[2]));
      }
    } else if (GO_RUN.test(line)) verbose = true;
  }
  // a run without -v prints no line per test, so a pass has no count
  verbose ||= seen.PASS + seen.SKIP > 0;
  const total = verbose ? seen.PASS + seen.FAIL + seen.SKIP : null;
  if (broken > 0 || seen.FAIL > 0) return { parts: [part({ passed: verbose ? seen.PASS : null, failed: seen.FAIL > 0 ? seen.FAIL : null, total, broke: true })], names, wrong };
  if (ok > 0 && !(verbose && seen.PASS === 0)) return { parts: [part({ passed: verbose ? seen.PASS : null, total })], names: [], wrong: new Map() };
  return ok + empty > 0 ? { parts: [part({ ran: false })], names: [], wrong: new Map() } : nothing;
}

const CARGO_RESULT = /^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored;/;
const CARGO_FAILED = /^test (\S.*?) \.\.\. FAILED$/;
// under `failures:` each failed test has what it printed, after a heading `---- tests::x stdout ----`: the panic, with the values
// `assert_eq!` compared
const CARGO_OUTPUT = /^---- (\S.*?) stdout ----$/;
// the line that says where a thread panicked holds no value, only the thread's name and a place
const PANICKED = /^thread '.*' (?:\(\d+\) )?panicked at /;

function cargo(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const r = CARGO_RESULT.exec(line);
    if (r) {
      const passed = num(r[2]);
      const failed = num(r[3]);
      parts.push(part({ ran: passed + failed > 0, passed, failed, total: passed + failed + num(r[4]), broke: r[1] === "FAILED", at: i }));
      continue;
    }
    const f = CARGO_FAILED.exec(line);
    if (f) names.push(nameOf(f[1]));
    const output = CARGO_OUTPUT.exec(line);
    if (output) keep(wrong, nameOf(output[1]), messageFrom(lines, i + 1, /^----\s|^failures:\s*$/).filter((l) => !PANICKED.test(l)));
  }
  return found(parts, names, wrong);
}

/** What a reporter prints for a time: `309ms`, `1.2s`, `3m`. Playwright prints `-` when it has none. */
const TIME = "\\d+(?:\\.\\d+)?(?:ms|s|m|h|d)";

// ---- mocha ---------------------------------------------------------------------------------------------------------

// The spec reporter, and the ones that share its end (dot, min, progress, list), end a run with `  5 passing (14ms)`, then
// `  1 pending` and `  1 failing` only when there are some, then the list of failures. The first line is always there and carries
// the time, so it is the one that begins a run's counts: a line of the others alone is no more than words.
const MOCHA_PASSING = new RegExp(`^\\s*(\\d+) passing \\(${TIME}\\)$`);
const MOCHA_COUNT = /^\s*(\d+) (pending|failing)$/;
// the list numbers each failure from 1: `  1) Example failing test:`, or a title over several lines, `  1) suite`, then `       test:`
const MOCHA_FAILURE = /^ {2}(\d+)\) (\S.*)$/;
const MOCHA_TITLE_LINES = 8;

/** The title of the failure that begins at line `at` (its text after the number is `first`): what ends in a colon, which may
 *  be the first line or the last of a few, each further in than the one before. Joined as the other runners' names are.
 *
 *  `key` is the prefix pnpm put on the lines of the package the failure is of (`prefixOf`; "" when the command's lines have none): a
 *  title goes on over that package's next lines, and a line another package printed in between (`pnpm --stream` mixes them) is
 *  neither a part of it nor the end of it. `end` is the line that has the title's last part, where its message begins, and `used`
 *  are the lines after `at` that the title is made of: another package's lines can stand among them, and the caller must read
 *  those as that package's own, so it does not move past them. */
function mochaTitle(lines: string[], at: number, first: string, key: string): { title: string; end: number; used: number[] } | null {
  const parts = [first.trim()];
  const used: number[] = [];
  let end = at;
  for (let n = 0; n <= MOCHA_TITLE_LINES; n++) {
    const last = parts[parts.length - 1];
    if (last.endsWith(":")) {
      parts[parts.length - 1] = last.slice(0, -1).trimEnd();
      return { title: parts.join(" > "), end, used };
    }
    let k = end + 1;
    while (k < lines.length && prefixOf(lines[k]) !== key) k++;
    const next = k < lines.length ? unprefixed(lines[k]) : "";
    if (!next.startsWith("     ")) return null;
    parts.push(next.trim());
    used.push(k);
    end = k;
  }
  return null;
}

function mocha(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // Each package's counts are followed on its own, by the prefix pnpm puts on its lines (`prefixOf`): `pnpm -r --stream` mixes the
  // lines of packages that run at once, and one package's `1 failing` is no part of the `2 passing` another printed before it. One
  // command's lines have no prefix and are one package. `next` is the number of the next failure the list names, once a line has
  // said there are some: 0 until then, and no failure is numbered 0.
  interface Block {
    passing: number;
    pending: number;
    failing: number;
    at: number;
    next: number;
  }
  const blocks = new Map<string, Block>();
  const close = (key: string) => {
    const block = blocks.get(key);
    if (block) parts.push(part({ ran: block.passing + block.failing > 0, passed: block.passing, failed: block.failing, total: block.passing + block.pending + block.failing, broke: block.failing > 0, at: block.at }));
    blocks.delete(key);
  };
  // the lines that a failure's title went on over, which are no line to read again (another package's lines can stand among them, and
  // those are read as the other package's own, so the loop cannot jump over a title as it would over a run of its own lines)
  const inTitle = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (inTitle.has(i)) continue;
    const key = prefixOf(lines[i]);
    const line = unprefixed(lines[i]);
    const passing = MOCHA_PASSING.exec(line);
    if (passing) {
      close(key);
      blocks.set(key, { passing: num(passing[1]), pending: 0, failing: 0, at: i, next: 0 });
      continue;
    }
    const block = blocks.get(key);
    if (!block) continue;
    const count = MOCHA_COUNT.exec(line);
    if (count) {
      block[count[2] as "pending" | "failing"] = num(count[1]);
      if (count[2] === "failing" && block.failing > 0) block.next = 1;
      continue;
    }
    const failure = MOCHA_FAILURE.exec(line);
    if (failure && num(failure[1]) === block.next) {
      const title = mochaTitle(lines, i, failure[2], key);
      if (title) {
        names.push(nameOf(title.title));
        // the error follows the title, up to its stack: mocha indents only its first line, so a diff may stand at the margin
        keep(wrong, nameOf(title.title), messageFrom(lines, title.end + 1, /^ {2}\d+\) /, key));
        for (const k of title.used) inTitle.add(k);
      }
      block.next++;
    }
  }
  for (const key of [...blocks.keys()]) close(key);
  // in the order the output printed them: a package's block is closed by its next summary or the end, not by where it began
  parts.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return found(parts, names, wrong);
}

// ---- Playwright Test -----------------------------------------------------------------------------------------------

// The list, line and dot reporters end a run with a line for each kind of outcome that there is, in this order, and under
// `failed`, `interrupted` and `flaky` the place of each test: `[chromium] › tests/a.spec.ts:4:3 › suite › test ────`. A test that
// failed and passed on its retry is flaky, which the status of the command calls a pass. Last, when there is anything above it,
// comes a line for errors that were not any test's (a failed global setup).
const PW_KINDS = ["failed", "interrupted", "flaky", "skipped", "did not run", "passed"] as const;
const PW_COUNT = /^ {2}(\d+) (failed|interrupted|flaky|skipped|did not run)$/;
const PW_PASSED = new RegExp(`^ {2}(\\d+) passed \\((?:-|${TIME})\\)$`);
const PW_ERRORS = /^ {2}\d+ errors? (?:was|were) not a part of any test, see above for details$/;

/** A test as the line that gives its place names it, or null when the line is none: its `name` (the title as the report gives it,
 *  without the project and the file) and its `place`, the whole line without the rule that ends it (`[chromium] › tests/a.spec.ts:4:3
 *  › suite › test`). The place is what tells two tests of one title apart: the same title in two files, in two projects, or in a
 *  flaky test and a failing one. */
function pwPlace(raw: string): { name: string; place: string } | null {
  const line = unprefixed(raw);
  // four spaces exactly: a line indented less is another part of the output, and one indented more is a code frame
  if (!line.startsWith("    ")) return null;
  const rest = line.slice(4);
  const project = /^\[[^\]]*\] › /.exec(rest)?.[0] ?? "";
  const location = /^(\S+:\d+:\d+) › /.exec(rest.slice(project.length));
  if (!location) return null;
  const from = project.length + location[0].length;
  // the rule of `─` that fills the line out is no part of the name
  let end = rest.length;
  while (end > from && (rest[end - 1] === "─" || rest[end - 1] === " ")) end--;
  const name = nameOf(rest.slice(from, end));
  return { name, place: `${project}${location[1]} › ${name}` };
}

/** A test's name from the line that gives its place, or null when the line is none. */
const pwName = (raw: string): string | null => pwPlace(raw)?.name ?? null;

function playwright(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // each failure is told in full above the summary, under a heading `  1) [chromium] › tests/a.spec.ts:4:3 › suite › test ────`, and
  // a row of the summary finds its own by the whole place: a title is not the test's alone (a flaky test of the same title in another
  // file has a heading too, and may come first)
  const headings = new Map<string, number>();
  // a place that two headings give (a test that was flaky in one command's output and failed in another's, when one step ran both)
  // names no one failure, and the output does not say where one command's report ends: a row of that place is given no lines
  const twice = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const heading = /^ {2}\d+\) (\S.*)$/.exec(unprefixed(lines[i]));
    const at = heading ? pwPlace(`    ${heading[1]}`) : null;
    if (at === null) continue;
    if (headings.has(at.place)) twice.add(at.place);
    else headings.set(at.place, i);
  }
  // the places of the failing tests of each name: what the runner said is kept by name, so a name of two tests has none
  const places = new Map<string, Set<string>>();
  let block: Partial<Record<(typeof PW_KINDS)[number], number>> | null = null;
  let last = -1;
  let errors = false;
  // the block holds a line that says something only in a summary: skipped and did not run mean nothing alone, and come before the
  // line that anchors them (a test's place under failed, interrupted or flaky, or the time after passed)
  let anchored = false;
  const close = () => {
    if (block && anchored) {
      const n = (k: (typeof PW_KINDS)[number]) => block?.[k] ?? 0;
      const failed = n("failed");
      const passed = n("passed") + n("flaky");
      const total = failed + passed + n("interrupted") + n("skipped") + n("did not run");
      // a test that did not run, was interrupted, or came with an error of its own is a run that did not finish
      parts.push(part({ ran: passed + failed + n("interrupted") > 0, passed, failed, total, broke: failed > 0, fault: n("interrupted") > 0 || n("did not run") > 0 || errors }));
    }
    block = null;
    last = -1;
    errors = false;
    anchored = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = unprefixed(lines[i]);
    const count = PW_COUNT.exec(line);
    const passed = count ? null : PW_PASSED.exec(line);
    if (!count && !passed) {
      if (block && PW_ERRORS.test(line)) errors = true;
      continue;
    }
    const kind = count ? (count[2] as (typeof PW_KINDS)[number]) : "passed";
    const n = num((count ?? passed)![1]);
    const rank = PW_KINDS.indexOf(kind);
    // these three have the place of each test under them, and a line that has none is somebody else's words
    if (rank <= 2 && (i + 1 >= lines.length || pwName(lines[i + 1]) === null)) continue;
    // each kind comes once and in order, so one that does not come after the last is the first of another run's
    if (block && rank <= last) close();
    (block ??= {})[kind] = n;
    last = rank;
    if (rank <= 2 || kind === "passed") anchored = true;
    if (kind === "failed") {
      for (let j = i + 1; j <= i + n && j < lines.length; j++) {
        const row = pwPlace(lines[j]);
        if (row === null) break;
        names.push(row.name);
        places.set(row.name, (places.get(row.name) ?? new Set<string>()).add(row.place));
        const at = twice.has(row.place) ? undefined : headings.get(row.place);
        if (at !== undefined) keep(wrong, row.name, messageFrom(lines, at + 1, /^ {2}\d+\) /));
      }
    }
  }
  close();
  // two failing tests that share a name (in two files, or two projects) cannot both have the lines kept under it: neither is given
  // what only one of them said
  for (const [name, at] of places) if (at.size > 1) wrong.delete(name);
  return found(parts, names, wrong);
}

// ---- Python's unittest ---------------------------------------------------------------------------------------------

// A run ends with `Ran 5 tests in 0.000s`, a blank line and its verdict: `OK`, or `FAILED (failures=1, errors=1)`, with `skipped=`,
// `expected failures=` and `unexpected successes=` when there are any; Python 3.12 and after say `NO TESTS RAN` where 3.11 and
// before say `OK`. An unexpected success makes the run FAILED. Each test that failed or raised has a header above, after a line of
// `=`: `FAIL: test_x (tests.test_a.A)` (`ERROR:` for one that raised or could not be imported).
const UT_RAN = /^Ran (\d+) tests? in \d+(?:\.\d+)?s$/;
const UT_VERDICT = /^(OK|FAILED|NO TESTS RAN)(?: \(([^()]*)\))?$/;
const UT_RULE = /^={20,}$/;
const UT_NAME = /^(?:FAIL|ERROR): (\S.*)$/;
const UT_INFO = /^(failures|errors|skipped|expected failures|unexpected successes)=(\d+)$/;

/** Python 3.12 puts the method in the dotted path as well: `test_x (tests.test_a.A.test_x)`, where 3.11 and before say `test_x (tests.test_a.A)`. */
const unittestName = (raw: string): string => nameOf(raw.replace(/^(\S+) \((.*)\.\1\)$/, "$1 ($2)"));

// the sentences Python puts between the blocks of a chained traceback, one for an exception raised `from` another and one for an
// exception raised while another was being handled; each stands alone on a line with a blank one around it
const UT_CHAINED = /^(?:The above exception was the direct cause of the following exception|During handling of the above exception, another exception occurred):$/;

/** What unittest printed under the header at line `at`: a rule, then the traceback, indented, whose last line is the error, and a
 *  diff after it. A chained traceback has the cause's block first, then one of the sentences above, and the error raised last, which
 *  is the test's, in the last block: the report is read from there, up to its own end (the next header's rule, or the rule above
 *  `Ran`). Only the error and what follows it are kept; the `?` lines of a diff point at what differs and hold no value. */
function unittestMessage(lines: string[], at: number): string[] {
  let i = at + 1;
  // the first rule of `-` is the header's own, the next is the end of the last report
  for (let j = at + 1; j < lines.length; j++) {
    const line = unprefixed(lines[j]);
    if (UT_RULE.test(line) || (j > at + 1 && /^-{20,}$/.test(line))) break;
    if (UT_CHAINED.test(line)) i = j + 1;
  }
  while (i < lines.length && /^(?:-{20,}$|Traceback \(|\s|$)/.test(unprefixed(lines[i]))) i++;
  return messageFrom(lines, i).filter((l) => !/^\?(?:\s|$)/.test(l));
}

function unittest(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // the line before was the rule of `=` that stands above each header: a test's own output may print `FAIL: …` anywhere else
  let afterRule = false;
  for (let i = 0; i < lines.length; i++) {
    const line = unprefixed(lines[i]);
    const name = afterRule ? UT_NAME.exec(line) : null;
    if (name) {
      names.push(unittestName(name[1]));
      keep(wrong, unittestName(name[1]), unittestMessage(lines, i));
    }
    afterRule = UT_RULE.test(line);
    const ran = UT_RAN.exec(line);
    if (!ran) continue;
    // the verdict is the next line that says anything: a blank line comes between
    let at = i + 1;
    while (at < lines.length && unprefixed(lines[at]).trim() === "") at++;
    const verdict = at < lines.length ? UT_VERDICT.exec(unprefixed(lines[at])) : null;
    if (!verdict) continue;
    const info: Record<string, number> = {};
    for (const piece of (verdict[2] ?? "").split(", ")) {
      const m = UT_INFO.exec(piece);
      if (m) info[m[1]] = num(m[2]);
    }
    const total = num(ran[1]);
    const failed = (info.failures ?? 0) + (info.errors ?? 0) + (info["unexpected successes"] ?? 0);
    // a skipped test and an expected failure were run and are neither
    const passed = Math.max(0, total - failed - (info.skipped ?? 0) - (info["expected failures"] ?? 0));
    if (verdict[1] === "NO TESTS RAN") parts.push(part({ ran: false }));
    else parts.push(part({ ran: passed + failed > 0, passed, failed: failed > 0 || verdict[1] === "OK" ? failed : null, total, broke: verdict[1] === "FAILED" || failed > 0 }));
  }
  return found(parts, names, wrong);
}

// ---- Cypress -------------------------------------------------------------------------------------------------------

// `cypress run` ends with a table of its spec files and a last row for all of them: `✔  All specs passed!   00:02   2   2   -   -   -`,
// or `✖  1 of 2 failed (50%)   00:02   14   13   1   -   -`, under the heads Tests, Passing, Failing, Pending and Skipped, with a dash
// for none. A run that was stopped says `The run was canceled` under a dash in place of the mark, with the counts of the specs that
// ran: it is a run that did not finish, so it is a failure when a test in it failed and is never a pass, and the specs it printed
// are no run of mocha's. Each spec's own epilogue is mocha's, so the failing tests are named as mocha's are. A run begins with a banner,
// `(Run Starting)`, and its verdict is the last row of its table: a banner that no such row follows, before the next banner or the end
// of the output, is a run that was cut off (its process ended under a wrapper that went on and exited well), which is never a pass
// either. The `(Run Finished)` header that comes before the table says nothing of the verdict: Cypress prints it with a call of its own
// and the table in another after it, so the output can stop between them, and a row this reader cannot read is a verdict it cannot name,
// which a spec's own `2 passing` cannot stand for (a spec that could not run prints no epilogue at all). The header is the mark of a
// Cypress run too, for a tail that began after the banner (the output is read from its last 64 KiB): it opens a run that has no banner,
// so a header that no row follows is a run that did not finish as much as a banner that none follows, and the specs' `2 passing` that
// the tail kept do not stand for it. Read from Cypress's source (packages/server/lib/util/print-run.ts), not from a run of it.
const CY_TIME = "\\d+ms|(?:\\d+:)?\\d{2}:\\d{2}";
const CY_COUNTS = `\\s+(?:${CY_TIME})\\s+(\\d+|-)\\s+(\\d+|-)\\s+(\\d+|-)\\s+(\\d+|-)\\s+(\\d+|-)\\s*$`;
const CY_FOOTER = new RegExp(`^\\s*[✔√✖×]\\s+(All specs passed!|\\d+ of \\d+ failed \\(\\d+%\\))${CY_COUNTS}`);
const CY_CANCELED = new RegExp(`^\\s*-\\s+(The run was canceled)${CY_COUNTS}`);
// the banner that begins a run, under a rule of `=` (print-run.ts prints it with `terminal.header`, as `  (Run Starting)`)
const CY_STARTING = /^\s*\(Run Starting\)\s*$/;
// the header that comes before a run's table, printed the same way as `  (Run Finished)`
const CY_FINISHED = /^\s*\(Run Finished\)\s*$/;

function cypress(lines: string[]): Found {
  const parts: Part[] = [];
  const n = (s: string): number => (s === "-" ? 0 : num(s));
  // Each package's run is followed on its own: where it began (the mocha lines from there to its table are its specs, not a run of
  // mocha's) and whether it is still open, with no verdict row after its banner or its header. One command's lines have no prefix and
  // are one package.
  const runs = new Map<string, { from: number; open: boolean }>();
  const runOf = (line: string) => {
    const key = prefixOf(line);
    const run = runs.get(key) ?? { from: 0, open: false };
    runs.set(key, run);
    return run;
  };
  // a run began and no verdict row closed it
  let cutOff = false;
  for (let i = 0; i < lines.length; i++) {
    const line = unprefixed(lines[i]);
    if (CY_STARTING.test(line)) {
      const run = runOf(lines[i]);
      // a banner while the run before it of the same package never printed its verdict row: that run was cut off
      if (run.open) cutOff = true;
      Object.assign(run, { from: i, open: true });
      continue;
    }
    if (CY_FINISHED.test(line)) {
      // The header is a run awaiting its verdict, whether the tail kept the banner or not: it opens a run that none did, from where the
      // last one ended (or the output's start), and leaves one that a banner opened as it was.
      runOf(lines[i]).open = true;
      continue;
    }
    const m = CY_FOOTER.exec(line) ?? CY_CANCELED.exec(line);
    if (!m) continue;
    const run = runOf(lines[i]);
    const [tests, passed, failed] = [n(m[2]), n(m[3]), n(m[4])];
    const canceled = m[1] === "The run was canceled";
    const specsFailed = !canceled && !m[1].startsWith("All");
    if (canceled) {
      // the run stopped before it was done: what passed is no pass of the whole, as for a nextest run that was interrupted; it failed
      // only if a test in it did
      parts.push(part({ ran: passed + failed > 0, passed, failed, total: tests > 0 ? tests : null, broke: failed > 0, fault: failed === 0, at: i, from: run.from }));
    } else {
      // a spec that could not run is a failed spec with no test of its own to count
      parts.push(part({ ran: passed + failed > 0 || specsFailed, passed, failed: failed > 0 || !specsFailed ? failed : null, total: tests > 0 ? tests : null, broke: specsFailed || failed > 0, at: i, from: run.from }));
    }
    Object.assign(run, { from: i + 1, open: false });
  }
  for (const run of runs.values()) if (run.open) cutOff = true;
  // A run that was cut off counts no test of its own: the specs it printed before it were cut off are mocha's lines, which stay what
  // they say (a failing spec is a failure; a passing one is no pass of a run that did not finish). That holds for a run whose
  // `(Run Finished)` header came and whose row did not, or could not be read, as much as for one with no header: neither has a verdict.
  // And it holds for a header whose banner the tail lost, which has no banner to be the run's mark.
  if (cutOff) parts.push(part({ ran: true, passed: 0, failed: 0, total: 0, fault: true }));
  // The specs' own epilogues are mocha's lines, read by the mocha reader (`readTestOutput` reads them for a command that names
  // Cypress, too): the names of the failing tests and what was wrong with them come from there.
  return found(parts, []);
}

// ---- ava -----------------------------------------------------------------------------------------------------------

// A run ends with a line for each kind of outcome there is, indented two spaces and in this order: `1 lifecycle function failed`,
// `1 test failed` (or, when none did, `2 tests passed`), `1 known failure`, `1 test skipped`, `1 test todo`, and last what makes a
// pass a failure: unhandled rejections, uncaught exceptions, tests left pending by a timeout. A failed test is marked as it ends,
// `✘ [fail]: title`, and told in full after a rule: its title, its place, the code around it, and what was wrong.
const AVA_LINE = /^ {2}(\d+) (lifecycle functions? failed|tests? failed|tests? passed|known failures?|tests? skipped|tests? todo|snapshots? updated|snapshots? removed|unhandled rejections?|uncaught exceptions?|tests? remained pending after a timeout|previous failures? in test files that were not rerun)(?: \[\d{2}:\d{2}:\d{2}\])?$/;
const AVA_NAME = /^ {2}✘ \[(?:fail|unexpected pass|postcondition failure[^\]]*)\]: (\S.*)$/;
const AVA_KINDS: [RegExp, "hooks" | "failed" | "passed" | "other" | "faults" | "snapshots"][] = [
  [/^lifecycle/, "hooks"],
  [/^tests? failed/, "failed"],
  [/^tests? passed/, "passed"],
  [/^(?:unhandled|uncaught|tests? remained|previous)/, "faults"],
  // what a run did to its snapshot files (`1 snapshot updated`, `2 snapshots removed`) says nothing of how many tests there were
  [/^snapshots? /, "snapshots"],
  // known failures, skipped and todo tests: tests all the same, which the total counts
  [/./, "other"],
];

function ava(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // The footer each package is in the middle of, by the prefix pnpm puts on its lines (`prefixOf`): `pnpm -r --stream` mixes the lines of
  // packages that run at once, so a line of another package ends no footer of this one's, and only a line of its own, or the end of the
  // output, does. One command's lines have no prefix and are one package.
  const blocks = new Map<string, Record<string, number>>();
  const close = (key: string) => {
    const block = blocks.get(key);
    if (!block) return;
    blocks.delete(key);
    const failed = (block.failed ?? 0) + (block.hooks ?? 0);
    const faults = block.faults ?? 0;
    const passed = block.passed ?? 0;
    // ava counts the tests that passed only when none failed, so a failed run has no total to show
    parts.push(part({ ran: passed + failed > 0 || faults > 0, passed: failed + faults > 0 ? null : passed, failed: failed > 0 || faults === 0 ? failed : null, total: failed + faults > 0 ? null : passed + (block.other ?? 0), broke: failed + faults > 0 }));
  };
  // the full account of a failure: a title, a place `tests/a.js:10`, numbered lines of code, then what was wrong. A list and not a map: two
  // accounts with one title (the same test in two files) must be seen as two
  const told: [title: string, message: string[]][] = [];
  // under `pnpm -r`, the lines around the place carry the package's prefix as the place's own does
  const plain = (k: number): string => unprefixed(lines[k]);
  for (let i = 0; i < lines.length; i++) {
    const line = plain(i);
    const name = AVA_NAME.exec(line);
    if (name) names.push(nameOf(name[1]));
    if (/^ {2}\S+:\d+$/.test(line) && i >= 2 && plain(i - 1).trim() === "" && /^ {2}\S/.test(plain(i - 2))) {
      let at = i + 1;
      while (at < lines.length && (plain(at).trim() === "" || /^\s+\d+: /.test(plain(at)))) at++;
      told.push([nameOf(plain(i - 2)), messageFrom(lines, at, /^\s*›/)]);
    }
    const m = AVA_LINE.exec(line);
    const key = prefixOf(lines[i]);
    if (m) {
      const kind = AVA_KINDS.find(([re]) => re.test(m[2]))?.[1] ?? "other";
      const block = blocks.get(key) ?? {};
      blocks.set(key, block);
      block[kind] = (block[kind] ?? 0) + num(m[1]);
    } else if (line.trim() !== "") close(key);
  }
  for (const key of [...blocks.keys()]) close(key);
  // The title in an account is the test's title; the name on the `✘` line is that title, followed by the error's message when the test
  // threw one. So a name can be the mark of an account whose title is the name or begins it, and it gets that account's lines only when
  // exactly one is. A test `checkout` that threw "rejects empty carts" has the name of another test titled `checkout rejects empty
  // carts`, and one title in two files is one name for two accounts. Nothing in the output tells those apart, and another test's lines
  // are worse than none.
  for (const name of names) {
    const own = told.filter(([title]) => name === title || name.startsWith(`${title} `));
    if (own.length === 1) keep(wrong, name, own[0][1]);
  }
  return found(parts, names, wrong);
}

// ---- Deno ----------------------------------------------------------------------------------------------------------

// `deno test` ends with one line, `ok | 2 passed | 0 failed | 1 ignored (1ms)` or `FAILED | 1 passed | 1 failed (13ms)`. A test with
// steps counts them beside its own: `1 passed (2 steps) | 0 failed (1ms)`. `ignored`, `measured`, `filtered out` and `flaky` come only
// when there are some, and `flaky` stands before `ignored` (`2 passed | 0 failed | 1 flaky | 1 ignored`, a run with `--retry`). A flaky
// test failed and then passed on a retry, and the passes already count it, so it is no count of its own. A failed test is named twice,
// under ` ERRORS ` with its message and under ` FAILURES ` with nothing, as `test => ./file.ts:9:6`; a failed step as
// `test ... step => ./file.ts:5:11`.
const DENO_STEPS = "(?: \\(\\d+ steps?\\))?";
const DENO_SUMMARY = new RegExp(`^(ok|FAILED) \\| (\\d+ passed${DENO_STEPS} \\| \\d+ failed${DENO_STEPS}(?: \\| \\d+ (?:ignored|measured|filtered out|flaky)${DENO_STEPS})*) \\(\\d[^()]*\\)$`);
const DENO_SECTION = /^ (ERRORS|FAILURES) $/;
const DENO_FAILED = /^(\S.*?) => (\S+:\d+:\d+)$/;

function deno(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // The part of its report each package is in, by the prefix pnpm puts on its lines (`prefixOf`): `pnpm -r --stream` mixes the lines
  // of packages that run at once, and one package's summary ends its own section and no other's.
  const sections = new Map<string, "errors" | "failures">();
  // The places (`./a_test.ts:9:6`) each name was printed at, in either section, each with the package that printed it, and what ERRORS
  // said under each name. A test is one place of one package: its entries under ERRORS and under FAILURES are one failure. A name at
  // two places, or in two packages (deno writes a path relative to the folder its command ran in, so two packages can print one path),
  // is two tests, and what was wrong with the one is no account of the other, so the excerpt of such a name is left out (the names and
  // the counts are right all the same).
  const places = new Map<string, Set<string>>();
  const told: [name: string, message: string[]][] = [];
  for (let i = 0; i < lines.length; i++) {
    const key = prefixOf(lines[i]);
    const line = unprefixed(lines[i]);
    const heading = DENO_SECTION.exec(line);
    if (heading) {
      sections.set(key, heading[1] === "ERRORS" ? "errors" : "failures");
      continue;
    }
    const summary = DENO_SUMMARY.exec(line);
    if (summary) {
      const c = counts(summary[2]);
      const passed = c.passed ?? 0;
      const failed = c.failed ?? 0;
      const broke = summary[1] === "FAILED" || failed > 0;
      // `flaky` is left out: those tests are in `passed` already
      const total = passed + failed + (c.ignored ?? 0) + (c.measured ?? 0) + (c.filtered ?? 0);
      // "0 tests" is no total to keep beside a run that failed
      parts.push(part({ ran: passed + failed > 0 || broke, passed, failed: failed > 0 || !broke ? failed : null, total: total > 0 ? total : null, broke }));
      sections.delete(key);
      continue;
    }
    // A failure's line stands at the margin, where the name of a test can have the shape of a package's prefix (`User service: creates
    // a user`), which `prefixOf` would take for one. So the package it is of is the longest prefix of an open section that the line
    // begins with, and only that comes off: with none open, or none that the line begins with, it is nobody's.
    let owner: string | undefined;
    for (const open of sections.keys()) if (lines[i].startsWith(open) && (owner === undefined || open.length > owner.length)) owner = open;
    const failed = owner === undefined ? null : DENO_FAILED.exec(lines[i].slice(owner.length));
    if (owner !== undefined && failed) {
      const name = nameOf(failed[1].replace(/ \.\.\. /g, " > "));
      names.push(name);
      const at = places.get(name) ?? new Set<string>();
      at.add(`${owner}\n${failed[2]}`);
      places.set(name, at);
      // Only ERRORS has a message under a name. What follows a name under FAILURES is the summary line and `error: Test failed`, which a
      // tail that begins inside FAILURES (the ERRORS above it cut off) would otherwise give as what the test did wrong. The message ends
      // where the source line begins (`throw new AssertionError(message);`) or the next heading does, and is read from this package's
      // lines alone: another package's footer can stand between the name and the message.
      if (sections.get(owner) === "errors") told.push([name, messageFrom(lines, i + 1, /^\s*throw |^\S.* => \S+:\d+:\d+$|^ (?:ERRORS|FAILURES) $/, owner)]);
    }
  }
  for (const [name, message] of told) if (places.get(name)?.size === 1) keep(wrong, name, message);
  return found(parts, names, wrong);
}

// ---- cargo nextest -------------------------------------------------------------------------------------------------

// A run ends with `Summary [   0.009s] 2 tests run: 1 passed, 1 failed, 1 skipped`: `1 test run` for one, and `1/3 tests run` when the
// run was cut short (a test failed and the rest were not started). Beside `passed` may stand `(1 slow, 1 flaky, 1 leaky)`, and after
// `failed` come `exec failed` and `timed out` when there are any. A flaky test failed and then passed on a retry, which nextest calls a
// pass. Each failing test is marked as it ends, `FAIL [   0.006s] (2/2) binary tests::name`, with its output under it, and marked
// again after the summary.
const NEXTEST_SUMMARY = /^\s*Summary \[\s*\d+(?:\.\d+)?s\] (\d+)(?:\/(\d+))? tests? run: (\d+) passed(?: \((?:\d+ (?:slow|flaky|leaky)(?:, )?)+\))?, (?:(\d+) failed(?: \(\d+ due to being leaky\))?, )?(?:(\d+) exec failed, )?(?:(\d+) timed out, )?(\d+) skipped$/;
const NEXTEST_FAIL = /^\s*(?:FAIL|TIMEOUT|EXEC-FAIL|LEAK-FAIL|SIG[A-Z]+) \[\s*\d+(?:\.\d+)?s\] \(\s*\d+\/\d+\) (\S+) (\S+)\s*$/;
// the lines that end one test's output: the next test's status, the rule above the summary, and the note that the run is stopping
const NEXTEST_STOP = /^\s*(?:Cancelling|Killing)\b|^\s*[A-Z][A-Z0-9-]*(?: \d+(?:\/\d+)?)? \[/;
// the heading above what a test printed to stderr: `  stderr ───` as nextest prints it, and `── stderr ──` with `--no-output-indent`
const NEXTEST_STDERR = /^(?:\s*stderr ───|── stderr ──)\s*$/;

function nextest(lines: string[]): Found {
  const parts: Part[] = [];
  const names: string[] = [];
  const wrong = new Map<string, string[]>();
  // The binaries each test name failed in, each with the package that ran it (`prefixOf`), and the panic printed under each. One name
  // can be two tests (`tests::smoke` in two binaries, or in one binary of each of two packages), and what one panicked with is no
  // account of the other, so the excerpt of such a name is left out (the names and the counts are right all the same). A test's
  // status line is printed twice, once as it ends and once after the Summary, always with the same binary.
  const binaries = new Map<string, Set<string>>();
  const told: [name: string, message: string[]][] = [];
  for (let i = 0; i < lines.length; i++) {
    const key = prefixOf(lines[i]);
    const line = unprefixed(lines[i]);
    const summary = NEXTEST_SUMMARY.exec(line);
    if (summary) {
      const finished = num(summary[1]);
      const planned = summary[2] ? num(summary[2]) : finished;
      // a test that could not start and one that timed out failed as much as one whose assertion did
      const failed = num(summary[4] ?? "0") + num(summary[5] ?? "0") + num(summary[6] ?? "0");
      // a run that stopped early with nothing failed was interrupted: whatever passed is no pass of the whole
      parts.push(part({ ran: finished > 0, passed: num(summary[3]), failed, total: planned, broke: failed > 0, fault: failed === 0 && finished < planned }));
      continue;
    }
    const fail = NEXTEST_FAIL.exec(line);
    if (!fail) continue;
    const name = nameOf(fail[2]);
    names.push(name);
    const where = binaries.get(name) ?? new Set<string>();
    where.add(`${key}\n${fail[1]}`);
    binaries.set(name, where);
    // the panic is under `stderr ───`; what `stdout ───` holds is the test binary's own `running 1 test` and its result
    for (let j = i + 1; j < lines.length; j++) {
      // only this package's lines are read, without the prefix pnpm put before each: another package's test can end, and print its
      // output, between this one's status line and its `stderr`
      if (!lines[j].startsWith(key)) continue;
      const next = lines[j].slice(key.length);
      if (NEXTEST_STOP.test(next) || /^[─]{5,}\s*$/.test(next)) break;
      if (NEXTEST_STDERR.test(next)) {
        told.push([name, messageFrom(lines, j + 1, NEXTEST_STOP, key).filter((l) => !PANICKED.test(l))]);
        break;
      }
    }
  }
  for (const [name, message] of told) if (binaries.get(name)?.size === 1) keep(wrong, name, message);
  return found(parts, names, wrong);
}

const PARSERS: Record<Runner, (lines: string[]) => Found> = { vitest, jest, node, pytest, go, cargo, mocha, playwright, unittest, cypress, ava, deno, nextest };

/** Cypress prints mocha's counts for each spec, between its `(Run Starting)` banner and the table that totals them, so a mocha
 *  reading of the whole output counts those tests a second time. `read` is lightened of the mocha parts that stand inside a
 *  Cypress run and no other: a mocha run before the banner or after the table (`cypress run && mocha`, or `mocha; cypress run`,
 *  whose last status is Cypress's) is a run of its own, and a failure in it is a failure of the output, and so is a mocha run of
 *  another package whose lines `pnpm --stream` printed between them (`lines` say whose each line is). (Nextest's captured
 *  `test result:` lines have the same care, in `withoutNextestOutput`.) */
function withoutCypressSpecs(read: Map<Runner, Found>, lines: string[]): void {
  const cy = read.get("cypress");
  const mo = read.get("mocha");
  if (!cy?.parts.length || !mo) return;
  const inside = (p: Part): boolean => {
    const at = p.at;
    if (at === undefined) return false;
    const key = prefixOf(lines[at]);
    return cy.parts.some((c) => c.from !== undefined && c.at !== undefined && at >= c.from && at < c.at && prefixOf(lines[c.at]) === key);
  };
  read.set("mocha", { ...mo, parts: mo.parts.filter((p) => !inside(p)) });
}

// the line that begins a nextest run, and the status line of one of its tests (`PASS [   0.006s] (1/2) binary name`), which is also the
// `START [         ] (1/2) binary name` that `--no-capture` prints as a test begins, with a blank where the duration will be
const NEXTEST_STARTING = /^\s*Starting \d+ tests? across \d+ binar/;
const NEXTEST_STATUS = /^\s*[A-Z][A-Z0-9-]*(?: \d+(?:\/\d+)?)? \[(?:\s*\d+(?:\.\d+)?s| +)\] \(\s*\d+\/\d+\)/;

/** Nextest runs each test as a process of its own and prints what the process printed under the test's status line, among it the
 *  test binary's `running 1 test` and its `test result: FAILED. 0 passed; 1 failed; ...`: indented by default, and at the margin
 *  with `--no-output-indent` (or `--no-capture`, where it comes live), which is where cargo test's reader looks, so a run's tests
 *  would be counted again as a run of cargo's. Cargo's reading in `read` is made again from the lines outside a nextest run (each
 *  line within one is read as blank), a run being from its `Starting` line (its first status line when the tail cut that off) to its
 *  Summary: the summaries inside are no run of cargo's, and neither are the `test x ... FAILED` lines that name the tests nextest has
 *  named already, which a second reader would make a name of two runners and so of none of the lines. A `cargo test --doc` before the
 *  run or after it is a run of its own. The status lines printed again after the Summary do not begin a run. */
function withoutNextestOutput(read: Map<Runner, Found>, lines: string[]): void {
  if (!read.get("cargo")?.parts.length) return;
  let inside = false;
  let summarized = false;
  const within = lines.map((line) => {
    if (NEXTEST_STARTING.test(line)) {
      inside = true;
      summarized = false;
    } else if (NEXTEST_SUMMARY.test(line)) {
      inside = false;
      summarized = true;
    } else if (!inside && !summarized && NEXTEST_STATUS.test(line)) inside = true;
    return inside;
  });
  if (within.some(Boolean)) read.set("cargo", cargo(lines.map((line, i) => (within[i] ? "" : line))));
}

// ---- an output as one reading -------------------------------------------------------------------------------------

const unique = (list: string[]): string[] => [...new Set(list)];

/** What the output of one test run says. `ok` is whether its command ended without an error, when that is known: a
 *  pass needs it not to be false. `runner` limits the reading to the runner the command named; without it every
 *  runner's summary is looked for, and the ones found are added up (a workspace runs several). */
export function readTestOutput(output: string | undefined, opts: { ok?: boolean; runner?: Runner | null } = {}): TestRead {
  if (typeof output !== "string") return { kind: "unknown", why: "no_output" };
  const text = stripAnsi(output.length > TAIL_MAX ? output.slice(-TAIL_MAX) : output).replace(/\r\n?/g, "\n");
  const lines = text.split("\n").filter((l) => l.length <= LINE_MAX);
  // A command that names Cypress has no mocha run of its own, so every mocha epilogue in its output is a spec's: they are read here
  // for the names and the wrong lines of a failing spec and, outside a run whose table counted them, for the failure it says.
  const runners: Runner[] = opts.runner === "cypress" ? ["cypress", "mocha"] : opts.runner ? [opts.runner] : (Object.keys(PARSERS) as Runner[]);
  const read = new Map(runners.map((r) => [r, PARSERS[r](lines)] as const));
  withoutCypressSpecs(read, lines);
  withoutNextestOutput(read, lines);
  const specs = read.get("mocha");
  if (opts.runner === "cypress" && specs) {
    // A spec that failed is a failure of the run, whether the run was cut off or its table could not be read; a spec that passed is
    // no pass of a run whose table did not say so, which is the table's to say. (With no runner named, a mocha summary outside a
    // Cypress run may be a run of mocha's own, and counts as one.)
    read.set("mocha", { ...specs, parts: specs.parts.filter((p) => p.broke) });
  }
  const all = [...read.values()];
  const parts = all.flatMap((f) => f.parts);
  if (!parts.length) return { kind: "unknown", why: "no_summary" };
  const live = parts.filter((p) => p.ran);
  if (!live.length) return { kind: "unknown", why: "no_tests" };

  if (live.some((p) => p.broke)) {
    // a count is known only when every run that failed gave one
    const sum = (f: (p: Part) => number | null): number | null => live.reduce<number | null>((n, p) => (n === null || f(p) === null ? null : n + (f(p) as number)), 0);
    const names = unique(all.flatMap((f) => f.names)).slice(0, MAX_NAMES);
    // What was wrong is quoted under a name only when one reader reported it: two runners that each failed a test of one title (a vitest
    // run and a mocha run of a workspace, both with a `checkout`) are one entry here, and neither's assertion is an account of both.
    // The counts and the name are right all the same.
    const wrong = names.flatMap((name): Wrong[] => {
      const reporters = all.filter((f) => f.names.includes(name));
      const lines = reporters.length === 1 ? reporters[0].wrong.get(name) : undefined;
      return lines ? [{ name, lines }] : [];
    });
    return { kind: "failed", failed: sum((p) => p.failed), total: sum((p) => p.total), names, ...(wrong.length ? { wrong } : {}) };
  }
  // a run that did not finish counts though it ran no test: a Cypress run canceled before its first test, or a nextest run
  // interrupted before its first ended, is no reason to read a run beside it (`cypress run; mocha`) as the pass of the whole
  if (parts.some((p) => p.fault)) return { kind: "unknown", why: "errors" };
  if (opts.ok === false) return { kind: "unknown", why: "exit" };
  return { kind: "passed", passed: live.reduce<number | null>((n, p) => (n === null || p.passed === null ? null : n + p.passed), 0) };
}

// ---- a command, as the words it runs ------------------------------------------------------------------------------

/** `line` as its commands, each as its words, split where a shell would at `&&`, `||`, `;`, `|`, `&`, `(`, `)` and a
 *  line break, outside quotes. A quoted word is one word with its quotes off, so `git commit -m "pnpm test"` runs no
 *  tests. */
function commands(line: string): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: string | null = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < line.length) word += line[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === "\\" && i + 1 < line.length) {
      word += line[++i];
      inWord = true;
    } else if (c === "\n" || c === ";" || c === "|" || c === "&" || c === "(" || c === ")") endCommand();
    else if (c === " " || c === "\t") endWord();
    else {
      word += c;
      inWord = true;
    }
  }
  endCommand();
  return out;
}

/** A test run: the runner its command names, null when the command does not (a package's own `test` script runs
 *  whatever the project chose). */
interface Hit {
  runner: Runner | null;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Words a command may begin with that only wrap the one that runs. */
const WRAPPERS = new Set(["time", "env", "nohup", "command", "exec"]);
const SCRIPT_IS_TEST = /^(?:t|tst|tests?)(?:[:._-].*)?$|[:._-]tests?$/;
/** Options of a package manager that take the next word as their value, so it is not the command. */
const PM_VALUE_OPTIONS = new Set(["--filter", "-F", "--filter-prod", "--prefix", "-C", "--dir", "--cwd", "--workspace"]);
/** The same for `npx` and its kind: the next word is a package, not the program. */
const RUNNER_VALUE_OPTIONS = new Set(["-p", "--package"]);
/** The options `cargo nextest` takes before its subcommand that have a value of their own (`cargo nextest --help`, 0.9.152), so the
 *  word after one is that value and not the subcommand (`--profile ci run`). The others, and any written `--profile=ci`, are one word. */
const NEXTEST_VALUE_OPTIONS = new Set(["--color", "--manifest-path", "--config-file", "--user-config-file", "--tool-config-file", "-P", "--profile"]);

/** The words after the options `valued` takes a value for. */
function positionals(words: string[], valued: ReadonlySet<string>): { at: number; word: string }[] {
  const out: { at: number; word: string }[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "--") break;
    if (w.startsWith("-")) {
      if (valued.has(w)) i++;
      continue;
    }
    out.push({ at: i, word: w });
  }
  return out;
}

function hitOf(words: string[]): Hit | null {
  let at = 0;
  while (at < words.length && (ASSIGNMENT.test(words[at]) || WRAPPERS.has(words[at]))) at++;
  const [head, ...rest] = words.slice(at);
  if (!head) return null;
  const program = head.split("/").pop() ?? head;
  if (program === "vitest") return { runner: "vitest" };
  if (program === "jest") return { runner: "jest" };
  if (program === "pytest" || program === "py.test") return { runner: "pytest" };
  // `playwright test` runs tests; `playwright install`, `codegen` and `show-report` do not
  if (program === "playwright") return rest[0] === "test" ? { runner: "playwright" } : null;
  if (program === "mocha" || program === "_mocha") return { runner: "mocha" };
  // `cypress run` runs the specs; `cypress open`, `install` and `verify` do not
  if (program === "cypress") return rest[0] === "run" ? { runner: "cypress" } : null;
  if (program === "ava") return { runner: "ava" };
  if (/^python[\d.]*$/.test(program)) {
    const m = rest.indexOf("-m");
    const module = m >= 0 ? rest[m + 1] : undefined;
    return module === "pytest" ? { runner: "pytest" } : module === "unittest" ? { runner: "unittest" } : null;
  }
  if (program === "node") {
    // `--test` before the script it would run
    for (const w of rest) {
      if (w === "--test") return { runner: "node" };
      if (!w.startsWith("-")) return null;
    }
    return null;
  }
  if (program === "go") return rest.find((w) => !w.startsWith("-")) === "test" ? { runner: "go" } : null;
  if (program === "cargo") {
    const at = rest.findIndex((w) => !w.startsWith("-") && !w.startsWith("+"));
    const sub = at >= 0 ? rest[at] : undefined;
    // `cargo nextest run` (or `r`) runs tests; `list`, `archive` and `show-config` do not, even with a word after them that reads `run`
    // (`cargo nextest list run` lists the tests whose name has it). The subcommand is the first word that is no option and no option's
    // value, so `--profile ci run` is a run and `list run` is not.
    if (sub === "nextest") {
      const next = positionals(rest.slice(at + 1), NEXTEST_VALUE_OPTIONS)[0]?.word;
      return next === "run" || next === "r" ? { runner: "nextest" } : null;
    }
    return sub === "test" ? { runner: "cargo" } : null;
  }
  if (program === "npx" || program === "bunx" || program === "pnpx") {
    const p = positionals(rest, RUNNER_VALUE_OPTIONS)[0];
    return p ? hitOf(rest.slice(p.at)) : null;
  }
  if (program === "deno") return rest.find((w) => !w.startsWith("-")) === "test" ? { runner: "deno" } : null;
  if (program === "pnpm" || program === "npm" || program === "yarn" || program === "bun") {
    const pos = positionals(rest, PM_VALUE_OPTIONS);
    let i = 0;
    if (pos[i]?.word === "workspace" || pos[i]?.word === "workspaces") i += program === "yarn" ? 2 : 1;
    const sub = pos[i]?.word;
    if (!sub) return null;
    if (sub === "run" || sub === "run-script") return SCRIPT_IS_TEST.test(pos[i + 1]?.word ?? "") ? { runner: null } : null;
    if (sub === "exec" || sub === "dlx" || sub === "x") return pos[i + 1] ? hitOf(rest.slice(pos[i + 1].at)) : null;
    // `pnpm vitest run` runs the program's own binary; any other word is a script of the package
    return hitOf(rest.slice(pos[i].at)) ?? (SCRIPT_IS_TEST.test(sub) ? { runner: null } : null);
  }
  return null;
}

/** The test runs in a command line: each command of it that runs tests. */
const hitsOf = (line: string): Hit[] => commands(line).flatMap((w) => hitOf(w) ?? []);

/** Whether any command of `line` runs tests: `pnpm test`, `vitest run src/a.test.ts`, `cd app && go test ./...`. */
export const runsTests = (line: string): boolean => hitsOf(line).length > 0;

/** Words a shell would turn into something else before `cd` sees them: a variable, a pattern, a command's output. */
const UNREADABLE = /[$`*?[\]{}]/;
/** A package manager's options that name the folder it runs in. */
const PM_FOLDER = new Set(["-C", "--dir", "--prefix", "--cwd"]);

/** `word` as an absolute folder from `at`, or null when the words cannot say (`-`, `~` with no home, an unreadable word). */
function folderFrom(word: string, at: string, home: string | null | undefined): string | null {
  if (word === "-" || UNREADABLE.test(word)) return null;
  if (word === "~" || word.startsWith("~/")) return home ? home + word.slice(1) : null;
  if (word.startsWith("~")) return null;
  if (word.startsWith("/") || /^[A-Za-z]:[\\/]/.test(word)) return word;
  return `${trimEndChars(at, "/\\")}/${word}`;
}

/** Whether a test run of `line` runs outside `root`, the folder a lane works in: after a `cd` or `pushd` to a folder outside
 *  it, or with a package manager told another folder (`pnpm -C`, `npm --prefix`, `yarn --cwd`). A folder the words cannot say
 *  counts as outside, and so does any run after a `popd`: a lane that read another folder's run as its own would say its
 *  tests passed when nobody ran them on its work. A line that runs no tests runs none outside. */
export function testsRunOutside(line: string, root: string, home?: string | null): boolean {
  let at: string | null = root;
  for (const words of commands(line)) {
    let i = 0;
    while (i < words.length && (ASSIGNMENT.test(words[i]) || WRAPPERS.has(words[i]))) i++;
    const [head, ...rest] = words.slice(i);
    if (!head) continue;
    if (head === "cd" || head === "pushd") {
      const to = rest.find((w) => !/^-[LPe@]+$/.test(w));
      at = at === null ? null : to === undefined ? (home ?? null) : folderFrom(to, at, home);
      continue;
    }
    if (head === "popd") {
      at = null;
      continue;
    }
    if (!hitOf(words)) continue;
    let ran = at;
    for (let k = 0; k < rest.length; k++) {
      const w = rest[k];
      const eq = w.indexOf("=");
      const flag = eq > 0 ? w.slice(0, eq) : w;
      if (!PM_FOLDER.has(flag)) continue;
      const value = eq > 0 ? w.slice(eq + 1) : rest[k + 1];
      ran = ran === null || value === undefined ? null : folderFrom(value, ran, home);
    }
    if (ran === null || !insideProject(ran, root, [])) return true;
  }
  return false;
}

/** The one runner `line`'s test runs name, or null when it names none or names more than one. A package's own `test`
 *  script names none: the output says which runner it was. */
export function runnerOf(line: string): Runner | null {
  const runners = new Set(hitsOf(line).map((h) => h.runner));
  return runners.size === 1 ? ([...runners][0] ?? null) : null;
}

/** A raw source location parsed from test runner output before path-boundary validation. */
export interface RawFailureLocation {
  /** Optional failing test name context from the nearest preceding failure heading. */
  testName: string | null;
  rawPath: string;
  line: number | null;
  column: number | null;
}

const MAX_LOCATIONS = 40;
const LOC_LINE_MAX = 1000;
const PYTEST_FILE = /^\s*File "([^"\n]{1,400})", line (\d+)/;
const RUST_ARROW = /^\s*(?:-->|panicked at)\s+((?:[A-Za-z]:)?[^\s:\n]{1,400}):(\d+)(?::(\d+))?/;
const STACK_PAREN = /\(((?:[A-Za-z]:)?[^()\s:]{1,400}):(\d+)(?::(\d+))?\)/;
const STACK_AT = /^\s*(?:at\s+|❯\s+)((?:[A-Za-z]:)?[^\s():]{1,400}):(\d+)(?::(\d+))?/;
const PW_FAIL = /^\s*\d+\)\s+(?:\[[^\]]+\]\s*›\s*)?((?:[A-Za-z]:)?[^\s:]{1,400}):(\d+)(?::(\d+))?\s*›\s*(.+)$/;
const PLAIN_COLON = /^\s*((?:[A-Za-z]:)?[^\s:()]{1,400}\.[a-zA-Z0-9]{1,10}):(\d+)(?::(\d+))?(?::|\s|$)/;

function parsePosInt(s: string | undefined): number | null {
  if (!s) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) && n > 0 && n <= 1_000_000 ? n : null;
}

/** Linear-time, lookbehind-free extraction of candidate file:line locations from test runner output.
 *  Callers MUST validate every returned `rawPath` against the lane root before opening any file. */
export function extractFailureLocations(output: string): RawFailureLocation[] {
  if (!output) return [];
  const clean = stripAnsi(output).slice(-TAIL_MAX);
  const lines = clean.split(/\r?\n/);
  const out: RawFailureLocation[] = [];
  let currentTest: string | null = null;
  let headingFile: string | null = null;

  const pushLoc = (rawPath: string, line: number | null, column: number | null, testName: string | null) => {
    if (out.length >= MAX_LOCATIONS || !rawPath) return;
    if (out.some((x) => x.rawPath === rawPath && x.line === line && x.testName === testName)) return;
    out.push({ testName, rawPath, line, column });
  };

  for (const rawLine of lines) {
    if (out.length >= MAX_LOCATIONS) break;
    if (!rawLine || rawLine.length > LOC_LINE_MAX) continue;
    const line = unprefixed(rawLine);

    const vFail = VITEST_FAIL.exec(line);
    if (vFail) {
      const rest = vFail[1].replace(/^\|[^|]*\|\s*/, "");
      const at = rest.indexOf(" > ");
      if (at >= 0) {
        headingFile = rest.slice(0, at).trim();
        currentTest = nameOf(rest.slice(at + 3));
        pushLoc(headingFile, null, null, currentTest);
      } else {
        headingFile = stripTrailingBracket(rest).trim();
        currentTest = nameOf(headingFile);
        pushLoc(headingFile, null, null, currentTest);
      }
      continue;
    }

    const jName = JEST_NAME.exec(line);
    if (jName && !JEST_NOT_A_TEST.test(jName[1])) {
      currentTest = nameOf(jName[1]);
      continue;
    }

    const pw = PW_FAIL.exec(line);
    if (pw) {
      currentTest = nameOf(pw[4]);
      pushLoc(pw[1], parsePosInt(pw[2]), parsePosInt(pw[3]), currentTest);
      continue;
    }

    const py = PYTEST_FILE.exec(line);
    if (py) {
      pushLoc(py[1], parsePosInt(py[2]), null, currentTest);
      continue;
    }

    const rs = RUST_ARROW.exec(line);
    if (rs) {
      pushLoc(rs[1], parsePosInt(rs[2]), parsePosInt(rs[3]), currentTest);
      continue;
    }

    const paren = STACK_PAREN.exec(line);
    if (paren) {
      pushLoc(paren[1], parsePosInt(paren[2]), parsePosInt(paren[3]), currentTest);
      continue;
    }

    const atLoc = STACK_AT.exec(line);
    if (atLoc) {
      pushLoc(atLoc[1], parsePosInt(atLoc[2]), parsePosInt(atLoc[3]), currentTest);
      continue;
    }

    const plain = PLAIN_COLON.exec(line);
    if (plain) {
      pushLoc(plain[1], parsePosInt(plain[2]), parsePosInt(plain[3]), currentTest);
      continue;
    }

    if (headingFile && TOTALS.test(line)) {
      currentTest = null;
      headingFile = null;
    }
  }
  return out;
}
