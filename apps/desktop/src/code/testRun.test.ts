// A test run read from its command and its output (src/code/testRun.ts). The outputs in __fixtures__/test-output are
// what the runners printed for the same small project, one test of which expects "590.00" and gets "59.00": vitest
// 3.2.7 (also through `pnpm test`, and with colours forced on), node 26.13's own runner (the spec and the TAP
// reporters), pytest 8.4.2 and cargo 1.100 were run on this Mac and saved as they came. Jest and Go are not installed
// here, so their files are written from each runner's documented default output; a tab stands where Go prints one.
// Item 250 added real runs of mocha 12.0.3, Python 3.12.16's unittest, ava 8.6.0, deno 2.9.8 and cargo-nextest 0.9.152
// (files named for them), run in a scratch folder with this project's one failing test and saved as they came apart from that
// folder, which reads as /work/shop. Cypress was not run (its Electron download is large and opens a window): its samples are
// built from the code that prints them, and say so.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_NAMES, readTestOutput, runnerOf, runsTests, stripAnsi, testsRunOutside } from "./testRun";

const fixture = (name: string) => readFileSync(join(__dirname, "__fixtures__", "test-output", `${name}.txt`), "utf8");
const read = (name: string, ok?: boolean) => readTestOutput(fixture(name), { ok });

// Mocha, Playwright Test and Python's unittest are also kept as test strings below. Playwright Test 1.65.1 and Python 3.9.6's
// unittest were run on this Mac, in the same small project as the fixtures (one test expects "590.00" and gets "59.00"), and are
// as they came apart from this Mac's folder, which reads as the project's. The mocha samples were first what its documentation
// shows for the spec reporter; mocha 12.0.3 and Python 3.12.16 have since been run, their files are the ones named for them, and
// the strings that have the same shape (a title over two lines, a hook, the unindented `'59.00' !== '590.00'`) are what those runs print.
const text = (...lines: string[]): string => lines.join("\n");

/** Playwright Test, list reporter, piped (no colours): five tests, all passed. */
const PW_PASS = text(
  "",
  "Running 5 tests using 1 worker",
  "",
  "  ✓  1 tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR (1ms)",
  "  ✓  2 tests/promptpay.spec.ts:7:3 › promptpay › shows the shop name (0ms)",
  "  ✓  3 tests/promptpay.spec.ts:8:3 › promptpay › reads the shop ID (0ms)",
  "  ✓  4 tests/promptpay.spec.ts:9:3 › promptpay › keeps the total (0ms)",
  "  ✓  5 tests/promptpay.spec.ts:10:3 › promptpay › adds a QR (0ms)",
  "",
  "  5 passed (309ms)",
  "",
);

/** The same run with the first test failing: its error block comes before the summary, which names the test again. */
const PW_FAIL = text(
  "",
  "Running 5 tests using 1 worker",
  "",
  "  ✘  1 tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR (3ms)",
  "  ✓  2 tests/promptpay.spec.ts:7:3 › promptpay › shows the shop name (1ms)",
  "  ✓  3 tests/promptpay.spec.ts:8:3 › promptpay › reads the shop ID (0ms)",
  "  ✓  4 tests/promptpay.spec.ts:9:3 › promptpay › keeps the total (0ms)",
  "  ✓  5 tests/promptpay.spec.ts:10:3 › promptpay › adds a QR (0ms)",
  "",
  "",
  "  1) tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ────────────────────────",
  "",
  "    Error: expect(received).toBe(expected) // Object.is equality",
  "",
  '    Expected: "590.00"',
  '    Received: "59.00"',
  "",
  '      3 | test.describe("promptpay", () => {',
  '      4 |   test("locks the amount into the QR", async () => {',
  '    > 5 |     expect("59.00").toBe(process.env.WANT ?? "59.00");',
  "        |                     ^",
  "      6 |   });",
  '      7 |   test("shows the shop name", async () => { expect("Baan Mali").toContain("Mali"); });',
  '      8 |   test("reads the shop ID", async () => { expect(process.env.SHOP ?? "0000000000").toHaveLength(10); });',
  "        at /Users/fon/baanmali-preorder/tests/promptpay.spec.ts:5:21",
  "",
  "    Error Context: test-results/promptpay-promptpay-locks-the-amount-into-the-QR/error-context.md",
  "",
  "  1 failed",
  "    tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ─────────────────────────",
  "  4 passed (493ms)",
  "",
);

/** The failed run's summary with colours on (FORCE_COLOR=1), as the shell hands it on. */
const PW_FAIL_COLOUR = text(
  "\u001b[2m    Error Context: test-results/promptpay-promptpay-locks-the-amount-into-the-QR/error-context.md\u001b[22m",
  "",
  "\u001b[31m  1 failed\u001b[39m",
  "\u001b[31m    tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR \u001b[2m─────────────────────────\u001b[22m\u001b[39m",
  "\u001b[32m  4 passed\u001b[39m\u001b[2m (501ms)\u001b[22m",
  "",
);

/** A run of six tests, one of them `test.skip`: the summary counts it apart from the ones that passed. */
const PW_FAIL_SKIP = text(
  "  1 failed",
  "    tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ─────────────────────────",
  "  1 skipped",
  "  4 passed (526ms)",
  "",
);

/** `--retries=1`: a test that failed and passed on its retry is flaky, which Playwright's exit status calls a pass. */
const PW_FLAKY = text(
  "  1 flaky",
  "    tests/flaky.spec.ts:2:1 › passes on its second try ─────────────────────────────────────────────",
  "  5 passed (505ms)",
  "",
);

/** `--max-failures=1`: the run stopped at the first failure, so four tests never ran, and it says an error was outside any test. */
const PW_STOPPED = text(
  "  1 failed",
  "    tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ─────────────────────────",
  "  4 did not run",
  "  1 error was not a part of any test, see above for details",
  "",
);

/** A project named `chromium` in the config puts its name before each test's place. */
const PW_FAIL_PROJECT = text(
  "  1 failed",
  "    [chromium] › tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ────────────",
  "  4 passed (266ms)",
  "",
);

/** What `playwright test` says when it finds no test to run, and when a spec file has a syntax error (nothing runs at all). */
const PW_NOTHING = text("Error: No tests found.", "Make sure that arguments are regular expressions matching test files.", "You may need to escape symbols like \"$\" or \"*\" and quote the arguments.", "");
const PW_SYNTAX = text("SyntaxError: /Users/fon/baanmali-preorder/tests/broken.spec.ts: Unexpected token (3:0)", "", "   at broken.spec.ts:3", "", "  1 | import { test } from \"@playwright/test\";", "  2 | test(\"x\", async () => {", "> 3 |", "    | ^", "");

/** unittest (Python 3.9.6), the quiet form: five tests, all passed. */
const UT_PASS = text(".....", "----------------------------------------------------------------------", "Ran 5 tests in 0.000s", "", "OK", "");

/** The same run with a test failing: its header names it, after a line of `=`. */
const UT_FAIL = text(
  "..F..",
  "======================================================================",
  "FAIL: test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay)",
  "----------------------------------------------------------------------",
  "Traceback (most recent call last):",
  '  File "/Users/fon/baanmali-preorder/tests/test_promptpay.py", line 6, in test_locks_the_amount_into_the_qr',
  '    self.assertEqual("59.00", os.environ.get("WANT", "59.00"))',
  "AssertionError: '59.00' != '590.00'",
  "- 59.00",
  "+ 590.00",
  "?   +",
  "",
  "",
  "----------------------------------------------------------------------",
  "Ran 5 tests in 0.000s",
  "",
  "FAILED (failures=1)",
  "",
);

/** One test failed, one raised, one was skipped and one is an expected failure: the verdict counts each kind apart. */
const UT_MIXED = text(
  "xsFE.",
  "======================================================================",
  "ERROR: test_reads_the_shop_id (tests.test_promptpay.PromptPay)",
  "----------------------------------------------------------------------",
  "Traceback (most recent call last):",
  '  File "/Users/fon/baanmali-preorder/tests/test_promptpay.py", line 11, in test_reads_the_shop_id',
  '    raise ValueError("no PROMPTPAY_SHOP_ID")',
  "ValueError: no PROMPTPAY_SHOP_ID",
  "",
  "======================================================================",
  "FAIL: test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay)",
  "----------------------------------------------------------------------",
  "Traceback (most recent call last):",
  '  File "/Users/fon/baanmali-preorder/tests/test_promptpay.py", line 6, in test_locks_the_amount_into_the_qr',
  '    self.assertEqual("59.00", "590.00")',
  "AssertionError: '59.00' != '590.00'",
  "",
  "----------------------------------------------------------------------",
  "Ran 5 tests in 0.000s",
  "",
  "FAILED (failures=1, errors=1, skipped=1, expected failures=1)",
  "",
);

/** A test module that could not be imported is an error of a test that unittest makes up for it. */
const UT_IMPORT_ERROR = text(
  "E",
  "======================================================================",
  "ERROR: test_broken_import (unittest.loader._FailedTest)",
  "----------------------------------------------------------------------",
  "ImportError: Failed to import test module: test_broken_import",
  "Traceback (most recent call last):",
  '  File "/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework/Versions/3.9/lib/python3.9/unittest/loader.py", line 154, in loadTestsFromName',
  "    module = __import__(module_name)",
  "ModuleNotFoundError: No module named 'nothing_here_exists'",
  "",
  "",
  "----------------------------------------------------------------------",
  "Ran 1 test in 0.000s",
  "",
  "FAILED (errors=1)",
  "",
);

/** Mocha's spec reporter, word for word from its documentation ("Getting started"): one test, passed. */
const MOCHA_DOCS_PASS = text("  Array", "    #indexOf()", "      ✓ should return -1 when the value is not present", "", "  1 passing (9ms)", "");

/** Mocha's documentation (the third-party interface page) shows one run with a test passed, one pending and one failed, word for
 *  word, apart from the stack trace's last lines: the failure is listed under its number with its whole title on one line. */
const MOCHA_DOCS_FAIL = text(
  "  Example",
  "    - Here's the addition we made to the UI",
  "    ✓ passing test",
  "    1) failing test",
  "",
  "",
  "  1 passing (5ms)",
  "  1 pending",
  "  1 failing",
  "",
  "  1) Example failing test:",
  "     Error: it failed!",
  "      at Context.<anonymous> (/Users/danielstjules/Desktop/example/test.js:11:11)",
  "      at callFn (/Users/danielstjules/Desktop/example/node_modules/mocha/lib/runnable.js:266:21)",
  "      at Test.Runnable.run",
  "",
);

/** Written by hand in the same form, not run and not from the documentation: five tests of the canvas's project, all passed. */
const MOCHA_PASS = text(
  "  promptpay",
  "    ✔ shows the shop name",
  "    ✔ reads the shop ID",
  "    ✔ keeps the total",
  "    ✔ adds a QR",
  "    ✔ locks the amount into the QR",
  "",
  "",
  "  5 passing (14ms)",
  "",
);

/** Written by hand, not run: a title that is a suite and a test is continued over indented lines in the list of failures, each
 *  level two spaces further in, with the colon after the last. A hook that failed is listed as the test it was for. */
const MOCHA_FAIL = text(
  "  promptpay",
  "    ✔ shows the shop name",
  "    ✔ reads the shop ID",
  "    1) locks the amount into the QR",
  "    2) \"before each\" hook for \"keeps the total\"",
  "",
  "",
  "  2 passing (11ms)",
  "  2 failing",
  "",
  "  1) promptpay",
  "       locks the amount into the QR:",
  "",
  "      AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
  "",
  "'59.00' !== '590.00'",
  "",
  "      + expected - actual",
  "",
  "      -59.00",
  "      +590.00",
  "      ",
  "      at Context.<anonymous> (test/promptpay.test.js:6:12)",
  "      at process.processImmediate (node:internal/timers:491:21)",
  "",
  "  2) promptpay",
  '       "before each" hook for "keeps the total":',
  "     Error: connect ECONNREFUSED 127.0.0.1:5432",
  "      at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1637:16)",
  "",
);

describe("a test run's output", () => {
  describe("vitest", () => {
    it("reads a run that passed, with its count", () => {
      expect(read("vitest-pass")).toEqual({ kind: "passed", passed: 2 });
    });

    it("reads a run that failed: how many of how many, and which test", () => {
      expect(read("vitest-fail")).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay > locks the amount into the QR"] });
    });

    it("reads the same run with its colours on, and through pnpm's own lines", () => {
      expect(read("vitest-fail-color")).toEqual(read("vitest-fail"));
      expect(read("pnpm-vitest-fail")).toEqual(read("vitest-fail"));
    });

    it("leaves a run that found no tests unknown", () => {
      expect(read("vitest-none")).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("names a file that could not run, since no test of it ran", () => {
      const out = [" FAIL  tests/broken.test.ts [ tests/broken.test.ts ]", "SyntaxError: Unexpected token", "", " Test Files  1 failed (1)", "      Tests  no tests"].join("\n");
      expect(readTestOutput(out)).toMatchObject({ kind: "failed", failed: null, total: null, names: ["tests/broken.test.ts"] });
    });

    it("never reads errors outside the tests as a pass", () => {
      const out = [" Test Files  1 passed (1)", "      Tests  3 passed (3)", "     Errors  1 error"].join("\n");
      expect(readTestOutput(out)).toEqual({ kind: "unknown", why: "errors" });
    });

    it("drops the project a workspace run puts before a test's name", () => {
      expect(readTestOutput([" FAIL  |unit| src/a.test.ts > a > b", "      Tests  1 failed (1)"].join("\n"))).toMatchObject({ names: ["a > b"] });
    });
  });

  describe("jest", () => {
    it("reads a run that passed", () => {
      expect(read("jest-pass")).toEqual({ kind: "passed", passed: 14 });
    });

    it("reads a run that failed, whichever order its counts come in", () => {
      expect(read("jest-fail")).toMatchObject({ kind: "failed", failed: 1, total: 14, names: ["promptpay › locks the amount into the QR"] });
    });

    it("reads a suite that could not run as a failed run, and names its file", () => {
      expect(read("jest-suite-failed")).toMatchObject({ kind: "failed", failed: null, total: null, names: ["tests/broken.test.ts"] });
    });

    it("leaves a run that found no tests unknown", () => {
      expect(readTestOutput("No tests found, exiting with code 1\n")).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput("Test Suites: 0 total\nTests:       0 total\n")).toEqual({ kind: "unknown", why: "no_tests" });
    });
  });

  describe("node's own runner", () => {
    it("reads a run that passed", () => {
      expect(read("node-pass")).toEqual({ kind: "passed", passed: 2 });
    });

    it("reads a run that failed: its summary counts, and the test its list of failing tests names", () => {
      expect(read("node-fail")).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["locks the amount into the QR"] });
    });

    it("reads the TAP reporter's failure, and leaves out the suite that failed only because of it", () => {
      expect(read("node-tap-fail")).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["locks the amount into the QR"] });
    });

    it("counts a test that never finished as one that failed", () => {
      const out = ["ℹ tests 4", "ℹ suites 0", "ℹ pass 2", "ℹ fail 1", "ℹ cancelled 1", "ℹ skipped 0", "ℹ todo 0"].join("\n");
      expect(readTestOutput(out)).toMatchObject({ kind: "failed", failed: 2, total: 4 });
    });

    it("leaves a run of no tests unknown", () => {
      expect(readTestOutput("ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\n")).toEqual({ kind: "unknown", why: "no_tests" });
    });
  });

  describe("pytest", () => {
    it("reads a run that passed", () => {
      expect(read("pytest-pass")).toEqual({ kind: "passed", passed: 2 });
    });

    it("reads a run that failed, with the test's id from its short summary", () => {
      expect(read("pytest-fail")).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["test_promptpay.py::test_locks_the_amount_into_the_qr"] });
    });

    it("reads the quiet form of the summary, and counts an error as a failure", () => {
      expect(readTestOutput("..F\n1 failed, 2 passed in 0.12s\n")).toMatchObject({ kind: "failed", failed: 1, total: 3 });
      expect(readTestOutput("ERROR test_a.py - ImportError: no module\n2 errors in 0.05s\n")).toMatchObject({ kind: "failed", failed: 2, total: 2, names: ["test_a.py"] });
      // a line of captured logging that starts with ERROR is not a test
      expect(readTestOutput("ERROR    root:test_a.py:5 a log line\n1 failed in 0.05s\n")).toMatchObject({ names: [] });
    });

    it("leaves a run that collected nothing unknown", () => {
      expect(readTestOutput("============================ no tests ran in 0.01s =============================\n")).toEqual({ kind: "unknown", why: "no_tests" });
    });
  });

  describe("go test", () => {
    it("reads packages that passed, though a run without -v gives no count", () => {
      expect(read("go-pass")).toEqual({ kind: "passed", passed: null });
    });

    it("counts a verbose run's tests", () => {
      expect(read("go-pass-verbose")).toEqual({ kind: "passed", passed: 2 });
    });

    it("reads a failing test by its name, with no total when it was not run with -v", () => {
      expect(read("go-fail")).toMatchObject({ kind: "failed", failed: 1, total: null, names: ["TestLocksTheAmountIntoTheQR"] });
    });

    it("gives the total of a verbose run, a skipped test among them", () => {
      expect(read("go-fail-verbose")).toMatchObject({ kind: "failed", failed: 1, total: 4, names: ["TestLocksTheAmountIntoTheQR"] });
    });

    it("reads a package that would not build as a failed run, which the output says", () => {
      expect(read("go-build-failed")).toMatchObject({ kind: "failed", failed: null, total: null, names: [] });
    });

    it("leaves a package with no test files unknown", () => {
      expect(read("go-no-tests")).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput("ok  \texample.com/shop/x\t0.002s [no tests to run]\n")).toEqual({ kind: "unknown", why: "no_tests" });
    });
  });

  describe("cargo test", () => {
    it("adds up the test binaries of a run that passed", () => {
      expect(read("cargo-pass")).toEqual({ kind: "passed", passed: 2 });
    });

    it("reads a run that failed and names the test", () => {
      expect(read("cargo-fail")).toMatchObject({ kind: "failed", failed: 1, total: 3, names: ["tests::locks_the_amount_into_the_qr"] });
    });

    it("adds up every binary when the run goes on past the failure", () => {
      expect(read("cargo-nofailfast")).toMatchObject({ kind: "failed", failed: 1, total: 4, names: ["tests::locks_the_amount_into_the_qr"] });
    });

    it("leaves a build that did not compile unknown, since no test ran", () => {
      expect(read("cargo-compile-error")).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("leaves a binary with no tests unknown", () => {
      expect(readTestOutput("running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n")).toEqual({ kind: "unknown", why: "no_tests" });
    });
  });

  describe("mocha", () => {
    it("reads the documentation's own run that passed", () => {
      expect(readTestOutput(MOCHA_DOCS_PASS)).toEqual({ kind: "passed", passed: 1 });
    });

    it("reads a run that passed, with its count", () => {
      expect(readTestOutput(MOCHA_PASS)).toEqual({ kind: "passed", passed: 5 });
      expect(readTestOutput(MOCHA_PASS, { runner: "mocha" })).toEqual({ kind: "passed", passed: 5 });
    });

    it("reads the documentation's run that failed: its counts, with a pending test among them, and the test its list of failures names", () => {
      expect(readTestOutput(MOCHA_DOCS_FAIL)).toMatchObject({ kind: "failed", failed: 1, total: 3, names: ["Example failing test"] });
    });

    it("names a test by its whole title when the list continues it over indented lines, and a hook by the test it was for", () => {
      expect(readTestOutput(MOCHA_FAIL)).toMatchObject({
        kind: "failed",
        failed: 2,
        total: 4,
        names: ["promptpay > locks the amount into the QR", 'promptpay > "before each" hook for "keeps the total"'],
      });
    });

    it("takes a name only from a line numbered as the next failure, and only from a title that ends in its colon", () => {
      const counts = "  1 passing (4ms)\n  1 failing\n\n";
      // a line numbered out of order in a test's own output is not the list's
      expect(readTestOutput(`${counts}  7) not a failure:\n  1) a real one:\n`)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: ["a real one"] });
      // a title that goes on past the lines that may carry one, or whose next line is not further in, is no name
      expect(readTestOutput(`${counts}  1) suite\nand then a line that is not indented\n`)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [] });
      expect(readTestOutput(`${counts}  1) suite\nsome heading of the output:\n`)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [] });
      expect(readTestOutput(`${counts}  1) suite\n${"       more\n".repeat(12)}       found:\n`)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [] });
      expect(readTestOutput(`${counts}  1) suite\n${"       more\n".repeat(3)}       found:\n`)).toMatchObject({ names: ["suite > more > more > more > found"] });
      // the list comes only after a count of failures: a numbered line before one, or after a run of none, is nobody's
      expect(readTestOutput("  1) a:\n  3 passing (4ms)\n  1) b:\n")).toEqual({ kind: "passed", passed: 3 });
    });

    it("reads the counts when the list of failures was cut away by the end the shell hands on, with no name", () => {
      // mocha prints its counts before the list, so a long list pushes them out of the end the shell sends: then nothing is read
      const counts = MOCHA_FAIL.slice(0, MOCHA_FAIL.indexOf("  1) promptpay"));
      expect(readTestOutput(counts)).toMatchObject({ kind: "failed", failed: 2, total: 4, names: [] });
      expect(readTestOutput(MOCHA_FAIL.slice(MOCHA_FAIL.indexOf("  1) promptpay")))).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("leaves a run in which no test ran unknown: none passed, or only pending ones", () => {
      expect(readTestOutput("\n  0 passing (2ms)\n")).toEqual({ kind: "unknown", why: "no_tests" });
      expect(readTestOutput("\n  0 passing (2ms)\n  3 pending\n")).toEqual({ kind: "unknown", why: "no_tests" });
    });

    it("does not take a pass from a run whose command ended in an error, and reads a failure whatever the status said", () => {
      expect(readTestOutput(MOCHA_PASS, { ok: false })).toEqual({ kind: "unknown", why: "exit" });
      expect(readTestOutput(MOCHA_FAIL, { ok: true })).toMatchObject({ kind: "failed", failed: 2 });
      expect(readTestOutput(MOCHA_FAIL, { ok: false })).toMatchObject({ kind: "failed", failed: 2 });
    });

    it("reads only mocha's summary when the command names mocha, and mocha's is not read for another runner", () => {
      expect(readTestOutput(fixture("vitest-pass"), { runner: "mocha" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(MOCHA_PASS, { runner: "vitest" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(MOCHA_PASS, { runner: "playwright" })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("reads no line that only looks like a count: the first one carries the time, and the others come after it", () => {
      for (const out of ["  3 passing\n", "  1 failing\n  1) a:\n", "  2 pending\n", "3 passes (5ms)\n", "  3 passing (5ms) more\n"]) {
        expect(readTestOutput(out, { runner: "mocha" }), JSON.stringify(out)).toEqual({ kind: "unknown", why: "no_summary" });
      }
    });

    it("adds up the runs of a workspace, each line led by pnpm's package prefix", () => {
      const prefixed = (pkg: string, out: string) => out.split("\n").map((l) => `${pkg} test: ${l}`).join("\n");
      expect(readTestOutput(`${prefixed("apps/api", MOCHA_PASS)}\n${prefixed("packages/format", MOCHA_DOCS_PASS)}`)).toEqual({ kind: "passed", passed: 6 });
      expect(readTestOutput(`${prefixed("apps/api", MOCHA_PASS)}\n${prefixed("packages/format", MOCHA_FAIL)}`)).toMatchObject({ kind: "failed", failed: 2, total: 9 });
    });

    it("quotes a failure from the lines of its own package, though another package's lines came between its title and its message", () => {
      const prefixed = (pkg: string, out: string): string[] => out.replace(/\n$/, "").split("\n").map((l) => `${pkg} test: ${l}`);
      const api = prefixed("apps/api", MOCHA_FAIL);
      const title = api.findIndex((l) => l.endsWith("       locks the amount into the QR:"));
      expect(title).toBeGreaterThan(0);
      // web's lines, between the api's title and the message under it, are no part of that message
      const mixed = [...api.slice(0, title + 1), ...prefixed("apps/web", "    ✔ adds a QR\n    ✔ keeps the total"), ...api.slice(title + 1)].join("\n");
      const read = readTestOutput(mixed);
      expect(read).toMatchObject({ kind: "failed", failed: 2, total: 4, names: ["promptpay > locks the amount into the QR", 'promptpay > "before each" hook for "keeps the total"'] });
      expect(read.kind === "failed" ? read.wrong : []).toEqual([
        { name: "promptpay > locks the amount into the QR", lines: ["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", "'59.00' !== '590.00'", "+ expected - actual", "-59.00", "+590.00"] },
        { name: 'promptpay > "before each" hook for "keeps the total"', lines: ["Error: connect ECONNREFUSED 127.0.0.1:5432"] },
      ]);
    });

    it("reads a title that another package's lines came in the middle of, and reads those lines as that package's own", () => {
      const prefixed = (pkg: string, out: string): string[] => out.replace(/\n$/, "").split("\n").map((l) => `${pkg} test: ${l}`);
      const api = prefixed("apps/api", MOCHA_FAIL);
      // the first failure's title is two lines, `  1) promptpay` and `       locks the amount into the QR:`
      const head = api.findIndex((l) => l.endsWith("  1) promptpay"));
      expect(head).toBeGreaterThan(0);
      expect(api[head + 1]).toMatch(/ {7}locks the amount into the QR:$/);
      // web's counts stand between the two lines: they are web's run, and its title is still the api's
      const mixed = [...api.slice(0, head + 1), ...prefixed("apps/web", "  3 passing (2ms)"), ...api.slice(head + 1)].join("\n");
      const read = readTestOutput(mixed);
      // 7 tests, 2 of them failed: the api's 4 and web's 3, and the failure the title names is named with what was wrong
      expect(read).toMatchObject({ kind: "failed", failed: 2, total: 7, names: ["promptpay > locks the amount into the QR", 'promptpay > "before each" hook for "keeps the total"'] });
      expect(read.kind === "failed" ? read.wrong : []).toEqual([
        { name: "promptpay > locks the amount into the QR", lines: ["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", "'59.00' !== '590.00'", "+ expected - actual", "-59.00", "+590.00"] },
        { name: 'promptpay > "before each" hook for "keeps the total"', lines: ["Error: connect ECONNREFUSED 127.0.0.1:5432"] },
      ]);
      // a title of three lines with a line of web's after each of the first two, and web's own failure list after them
      const deep = text("  1 passing (4ms)", "  1 failing", "", "  1) suite", "       group", "       found:", "     Error: wrong", "");
      const lines = prefixed("apps/api", deep);
      const split = [lines[0], lines[1], lines[2], lines[3], "apps/web test: some progress", lines[4], "apps/web test: more progress", ...lines.slice(5)].join("\n");
      expect(readTestOutput(split)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: ["suite > group > found"], wrong: [{ name: "suite > group > found", lines: ["Error: wrong"] }] });
      // the title still has to be indented lines of the package's own: a line of its own that is not one ends it, whoever's lines came between
      const broken = [lines[0], lines[1], lines[2], lines[3], "apps/web test:        not api's", "apps/api test: and then a line that is not indented", lines[5]].join("\n");
      expect(readTestOutput(broken)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [] });
      // and a line of a title that has the shape of a count is a part of the title, not a run of its own, with another package's line
      // before it or none (a test may be named `2 passing (1ms)`)
      const odd = prefixed("apps/api", text("  1 passing (4ms)", "  1 failing", "", "  1) suite", "       2 passing (1ms)", "       found:", "     Error: wrong", ""));
      for (const output of [odd.join("\n"), [...odd.slice(0, 4), "apps/web test: some progress", ...odd.slice(4)].join("\n")]) {
        expect(readTestOutput(output)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: ["suite > 2 passing (1ms) > found"], wrong: [{ name: "suite > 2 passing (1ms) > found", lines: ["Error: wrong"] }] });
      }
    });
  });

  describe("Playwright Test", () => {
    it("reads a run that passed, with its count", () => {
      expect(readTestOutput(PW_PASS)).toEqual({ kind: "passed", passed: 5 });
      expect(readTestOutput(PW_PASS, { runner: "playwright" })).toEqual({ kind: "passed", passed: 5 });
    });

    it("reads a run that failed: how many of how many, and which test the summary lists, whatever the error block above it says", () => {
      expect(readTestOutput(PW_FAIL)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay › locks the amount into the QR"] });
    });

    it("reads the same summary with its colours on", () => {
      expect(readTestOutput(PW_FAIL_COLOUR)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay › locks the amount into the QR"] });
    });

    it("counts a skipped test in the total and not among the ones that passed", () => {
      expect(readTestOutput(PW_FAIL_SKIP)).toMatchObject({ kind: "failed", failed: 1, total: 6, names: ["promptpay › locks the amount into the QR"] });
      expect(readTestOutput("  2 skipped\n  3 passed (1.1s)\n")).toEqual({ kind: "passed", passed: 3 });
    });

    it("takes a project's name off the test's place, and names a test once", () => {
      expect(readTestOutput(PW_FAIL_PROJECT)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay › locks the amount into the QR"] });
      const twice = ["  2 failed", "    [chromium] › a.spec.ts:3:1 › a › b ───", "    [webkit] › a.spec.ts:3:1 › a › b ───", "  3 passed (2.0s)"].join("\n");
      expect(readTestOutput(twice)).toMatchObject({ kind: "failed", failed: 2, total: 5, names: ["a › b"] });
    });

    it("names each test the summary lists under failed, as many as it counts and no more", () => {
      const two = ["  2 failed", "    a.spec.ts:3:1 › a › first ───", "    b.spec.ts:7:1 › b ───", "  3 passed (2.0s)"].join("\n");
      expect(readTestOutput(two)).toMatchObject({ kind: "failed", failed: 2, total: 5, names: ["a › first", "b"] });
      // one failed: the next place is another kind's (here a flaky test's) and is not named
      const one = ["  1 failed", "    a.spec.ts:3:1 › a ───", "    b.spec.ts:7:1 › b ───", "  1 passed (1ms)"].join("\n");
      expect(readTestOutput(one)).toMatchObject({ failed: 1, names: ["a"] });
      // a flaky test is listed under its own line, and is no failure
      expect(readTestOutput(["  1 failed", "    a.spec.ts:3:1 › a ───", "  1 flaky", "    b.spec.ts:7:1 › b ───", "  1 passed (1ms)"].join("\n"))).toMatchObject({ failed: 1, total: 3, names: ["a"] });
    });

    it("reads a flaky test as one that passed, as Playwright's own status does, and never when the command ended in an error", () => {
      // 5 passed and 1 flaky: the flaky one is not in the line that counts the passed
      expect(readTestOutput(PW_FLAKY)).toEqual({ kind: "passed", passed: 6 });
      expect(readTestOutput(PW_FLAKY, { ok: false })).toEqual({ kind: "unknown", why: "exit" });
    });

    it("reads a run that stopped at its first failure as failed, with the tests that did not run in its total", () => {
      expect(readTestOutput(PW_STOPPED)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay › locks the amount into the QR"] });
    });

    it("leaves a run that stopped without a failure unknown: a test that did not run, or was interrupted, or an error outside the tests is no pass", () => {
      const interrupted = ["  1 interrupted", "    tests/a.spec.ts:3:1 › x ───", "  4 did not run", ""].join("\n");
      expect(readTestOutput(interrupted)).toEqual({ kind: "unknown", why: "errors" });
      // in the order Playwright prints them: did not run, then passed
      expect(readTestOutput("  2 did not run\n  3 passed (1.2s)\n")).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput("  4 did not run\n", { runner: "playwright" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput("  3 passed (1.2s)\n  1 error was not a part of any test, see above for details\n")).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput("  3 passed (1.2s)\n  2 errors were not a part of any test, see above for details\n")).toEqual({ kind: "unknown", why: "errors" });
    });

    it("leaves a run that found no test, or could not load one, unknown", () => {
      expect(readTestOutput(PW_NOTHING)).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(PW_SYNTAX)).toEqual({ kind: "unknown", why: "no_summary" });
      // every test skipped: nothing ran, and a line of skipped tests alone is no more than words
      expect(readTestOutput("  2 skipped\n", { runner: "playwright" })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("reads no line that only looks like a summary: passed carries the time, and failed is followed by the test", () => {
      for (const out of [
        "  3 passed\n",
        "  3 failed\n",
        "  3 failed\n  more words\n",
        "  3 failed\n    a plain line with no place\n",
        // a place with fewer or more than four spaces before it is not the summary's
        "  3 failed\n  abtests/a.spec.ts:3:1 › x\n",
        "  3 failed\n      tests/a.spec.ts:3:1 › x\n",
        "  3 flaky\n",
        "3 passed (1.2s)\n",
        "   3 passed (1.2s)\n",
        "  3 passed (soon)\n",
      ]) {
        expect(readTestOutput(out, { runner: "playwright" }), JSON.stringify(out)).toEqual({ kind: "unknown", why: "no_summary" });
      }
    });

    it("does not take a pass from a run whose command ended in an error, and reads a failure whatever the status said", () => {
      expect(readTestOutput(PW_PASS, { ok: false })).toEqual({ kind: "unknown", why: "exit" });
      expect(readTestOutput(PW_FAIL, { ok: true })).toMatchObject({ kind: "failed", failed: 1 });
    });

    it("is read as Playwright's only when the command names it", () => {
      expect(readTestOutput(PW_PASS, { runner: "vitest" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(fixture("vitest-pass"), { runner: "playwright" })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("adds up the runs of a workspace, each line led by pnpm's package prefix, and a block of one run is not another's", () => {
      const prefixed = (pkg: string, out: string) => out.split("\n").map((l) => `${pkg} test:e2e: ${l}`).join("\n");
      expect(readTestOutput(`${prefixed("apps/web", PW_PASS)}\n${prefixed("apps/desktop", PW_PASS)}`)).toEqual({ kind: "passed", passed: 10 });
      expect(readTestOutput(`${prefixed("apps/web", PW_PASS)}\n${prefixed("apps/desktop", PW_FAIL)}`)).toMatchObject({ kind: "failed", failed: 1, total: 10, names: ["promptpay › locks the amount into the QR"] });
      // two failed blocks in a row are two runs, whatever they name
      expect(readTestOutput(`${PW_FAIL_PROJECT}${PW_FAIL_PROJECT}`)).toMatchObject({ kind: "failed", failed: 2, total: 10 });
    });
  });

  describe("unittest", () => {
    it("reads a run that passed, with its count", () => {
      expect(readTestOutput(UT_PASS)).toEqual({ kind: "passed", passed: 5 });
      expect(readTestOutput(UT_PASS, { runner: "unittest" })).toEqual({ kind: "passed", passed: 5 });
    });

    it("reads a run that failed: how many of how many, and which test its header after the line of equals signs names", () => {
      expect(readTestOutput(UT_FAIL)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay)"] });
    });

    it("reads the verbose form, whose lines `… ok` and `… FAIL` are no header", () => {
      const verbose = text(
        "test_adds_a_qr (tests.test_promptpay.PromptPay) ... ok",
        "test_keeps_the_total (tests.test_promptpay.PromptPay) ... ok",
        "test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay) ... FAIL",
        "test_reads_the_shop_id (tests.test_promptpay.PromptPay) ... ok",
        "test_shows_the_shop_name (tests.test_promptpay.PromptPay) ... ok",
        "",
        UT_FAIL.split("\n").slice(1).join("\n"),
      );
      expect(readTestOutput(verbose)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay)"] });
    });

    it("counts a test that raised as one that failed, and a skipped test or an expected failure as neither passed nor failed", () => {
      expect(readTestOutput(UT_MIXED)).toMatchObject({
        kind: "failed",
        failed: 2,
        total: 5,
        names: ["test_reads_the_shop_id (tests.test_promptpay.PromptPay)", "test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay)"],
      });
    });

    it("reads a test module that could not be imported as the failed test unittest makes up for it", () => {
      expect(readTestOutput(UT_IMPORT_ERROR)).toMatchObject({ kind: "failed", failed: 1, total: 1, names: ["test_broken_import (unittest.loader._FailedTest)"] });
    });

    it("reads an unexpected success as a failure, as unittest does, with no name since it prints none", () => {
      expect(readTestOutput(text(".u", "-".repeat(70), "Ran 2 tests in 0.000s", "", "FAILED (unexpected successes=1)", ""))).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [] });
    });

    it("counts only the tests that ran and were not skipped among the ones that passed", () => {
      expect(readTestOutput(text(".s.", "-".repeat(70), "Ran 3 tests in 0.000s", "", "OK (skipped=1)", ""))).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(text(".x.", "-".repeat(70), "Ran 3 tests in 0.000s", "", "OK (expected failures=1)", ""))).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(text(".", "-".repeat(70), "Ran 1 test in 0.000s", "", "OK", ""))).toEqual({ kind: "passed", passed: 1 });
    });

    it("leaves a run of no tests unknown: Python before 3.12 says OK of none, and 3.12 and after say NO TESTS RAN", () => {
      expect(readTestOutput(text("", "-".repeat(70), "Ran 0 tests in 0.000s", "", "OK", ""))).toEqual({ kind: "unknown", why: "no_tests" });
      expect(readTestOutput(text("", "-".repeat(70), "Ran 0 tests in 0.000s", "", "NO TESTS RAN", ""))).toEqual({ kind: "unknown", why: "no_tests" });
    });

    it("leaves a run in which every test was skipped unknown, since nothing passed", () => {
      expect(readTestOutput(text("s", "-".repeat(70), "Ran 1 test in 0.000s", "", "OK (skipped=1)", ""))).toEqual({ kind: "unknown", why: "no_tests" });
    });

    it("leaves a run that says how many tests ran and no verdict unknown", () => {
      expect(readTestOutput(text("....", "-".repeat(70), "Ran 5 tests in 0.000s", ""))).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(text("Ran 5 tests in 0.000s", "", "that is all", "OK"))).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("takes no name from a line that only looks like a header, and keeps the counts", () => {
      // a test's own output that says FAIL: or ERROR: is no header, since no line of `=` stands above it
      const out = text("FAIL: not a header", "ERROR: nor is this", "-".repeat(70), "Ran 1 test in 0.100s", "", "FAILED (failures=1)", "");
      expect(readTestOutput(out)).toMatchObject({ kind: "failed", failed: 1, total: 1, names: [] });
      // and a short line of `=` is a rule of some other kind
      expect(readTestOutput(text("=".repeat(19), "FAIL: x (a.B)", "-".repeat(70), "Ran 1 test in 0.100s", "", "FAILED (failures=1)", ""))).toMatchObject({ names: [] });
      // and the verdict is the next line that says anything, whatever number of blank lines come between
      expect(readTestOutput(text("=".repeat(70), "FAIL: x (a.B)", "-".repeat(70), "Ran 1 test in 0.1s", "", "", "", "FAILED (failures=1)", ""))).toMatchObject({ failed: 1, names: ["x (a.B)"] });
    });

    it("does not take a pass from a run whose command ended in an error, and reads a failure whatever the status said", () => {
      expect(readTestOutput(UT_PASS, { ok: false })).toEqual({ kind: "unknown", why: "exit" });
      expect(readTestOutput(UT_FAIL, { ok: true })).toMatchObject({ kind: "failed", failed: 1 });
    });

    it("is read as unittest's only when the command names it", () => {
      expect(readTestOutput(UT_PASS, { runner: "pytest" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(fixture("pytest-pass"), { runner: "unittest" })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("adds up the runs of a workspace, each line led by pnpm's package prefix", () => {
      const prefixed = (pkg: string, out: string) => out.split("\n").map((l) => `${pkg} test: ${l}`).join("\n");
      expect(readTestOutput(`${prefixed("services/pay", UT_PASS)}\n${prefixed("services/shop", UT_PASS)}`)).toEqual({ kind: "passed", passed: 10 });
      expect(readTestOutput(`${prefixed("services/pay", UT_PASS)}\n${prefixed("services/shop", UT_FAIL)}`)).toMatchObject({ kind: "failed", failed: 1, total: 10 });
    });
  });

  describe("the three newest readers beside the others", () => {
    it("read nothing from the outputs of the six that came before them, and are not read in theirs", () => {
      for (const name of ["vitest-pass", "vitest-fail", "jest-pass", "jest-fail", "node-pass", "node-fail", "pytest-pass", "pytest-fail", "go-pass", "go-fail", "cargo-pass", "cargo-fail"]) {
        for (const runner of ["mocha", "playwright", "unittest"] as const) {
          expect(readTestOutput(fixture(name), { runner }), `${name} as ${runner}`).toMatchObject({ kind: "unknown" });
        }
      }
      // with no runner named every reader is tried, and a run of one is read as it always was
      expect(read("vitest-fail")).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay > locks the amount into the QR"] });
      expect(readTestOutput(`${fixture("vitest-pass")}\n${MOCHA_PASS}\n${PW_PASS}\n${UT_PASS}`)).toEqual({ kind: "passed", passed: 17 });
    });

    it("are not slowed by lines made to look like their summaries, each as long as a line may be", () => {
      const lines = [
        `  ${"1 passing ".repeat(190)}(`,
        "1) ".repeat(600),
        "Ran 1 tests in ".repeat(130),
        "=".repeat(1_999),
        "FAIL: ".repeat(330),
        `  ${"1 failed ".repeat(220)}`,
        `    ${"a › ".repeat(480)}`,
        "OK (".repeat(480),
        `${"x ".repeat(300)}test: ${"y ".repeat(300)}`,
      ];
      const out = Array.from({ length: 60 }, () => lines.join("\n")).join("\n");
      const at = performance.now();
      for (const runner of ["mocha", "playwright", "unittest", undefined] as const) readTestOutput(out, { runner });
      expect(performance.now() - at).toBeLessThan(1_500);
    });
  });

  describe("mocha 12.0.3, as it printed", () => {
    it("reads a run that passed with a test pending", () => {
      expect(read("mocha-pass")).toEqual({ kind: "passed", passed: 2 });
      expect(read("mocha-pass", false)).toEqual({ kind: "unknown", why: "exit" });
    });

    it("reads a failure: its counts, its whole title, and the lines in which mocha says what was wrong", () => {
      expect(read("mocha-fail")).toEqual({
        kind: "failed",
        failed: 1,
        total: 3,
        names: ["promptpay > locks the amount into the QR"],
        wrong: [{ name: "promptpay > locks the amount into the QR", lines: ["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", "'59.00' !== '590.00'", "+ expected - actual", "-59.00", "+590.00"] }],
      });
    });

    it("reads a hook that failed as the test it was for, and says nothing of tests when none ran or none were found", () => {
      const hook = 'promptpay > "before all" hook for "builds the payload"';
      expect(read("mocha-hook-failed")).toEqual({ kind: "failed", failed: 1, total: 1, names: [hook], wrong: [{ name: hook, lines: ["Error: no PROMPTPAY_SHOP_ID"] }] });
      expect(read("mocha-pending")).toEqual({ kind: "unknown", why: "no_tests" });
      expect(read("mocha-empty")).toEqual({ kind: "unknown", why: "no_tests" });
      expect(read("mocha-no-files")).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("keeps a long run's counts, which stand above its list of failures, only when more than the last 8 KiB of it is read", () => {
      const out = fixture("mocha-many-failures");
      expect(out.length).toBeGreaterThan(8 * 1024);
      const whole = readTestOutput(out);
      expect(whole).toMatchObject({ kind: "failed", failed: 40, total: 40 });
      expect(whole.kind === "failed" && whole.names).toHaveLength(MAX_NAMES);
      expect(readTestOutput(out.slice(-8 * 1024))).toEqual({ kind: "unknown", why: "no_summary" });
    });
  });

  describe("Python 3.12.16's unittest, as it printed", () => {
    it("reads a run that passed with a test skipped, quiet and verbose", () => {
      expect(read("python312-pass")).toEqual({ kind: "passed", passed: 2 });
      expect(read("python312-pass-verbose")).toEqual({ kind: "passed", passed: 2 });
    });

    it("reads a failure, naming the test without the method that 3.12 prints twice, with the error and the diff under it", () => {
      const name = "test_locks_the_amount_into_the_qr (tests.test_promptpay.PromptPay)";
      expect(read("python312-fail")).toEqual({ kind: "failed", failed: 1, total: 3, names: [name], wrong: [{ name, lines: ["AssertionError: '59.00' != '590.00'", "- 59.00", "+ 590.00"] }] });
    });

    it("reads a chained traceback as the last exception with its diff, and not the cause's, whichever sentence chains them", () => {
      // a real run: one test raised `from` a cause, one raised while it handled another exception, and one failed plainly
      const r = read("python312-chained-fail");
      expect(r).toMatchObject({ kind: "failed", failed: 3, total: 3 });
      const linesOf = (title: string) => (r.kind === "failed" ? r.wrong?.find((w) => w.name.startsWith(`${title} (`))?.lines : undefined);
      expect(linesOf("test_a_cause_is_chained")).toEqual(["ValueError: invalid order"]);
      expect(linesOf("test_one_is_handled_while_another_comes")).toEqual(["AssertionError: 590 != 59"]);
      expect(linesOf("test_a_plain_failure")).toEqual(["AssertionError: '59.00' != '590.00'", "- 59.00", "+ 590.00"]);
      // each report is read to its own end: the plain failure between two chained ones is not given the last chain's exception
      expect(r.kind === "failed" ? r.wrong?.map((w) => w.name.split(" ")[0]) : []).toEqual(["test_a_cause_is_chained", "test_a_plain_failure", "test_one_is_handled_while_another_comes"]);
      // under pnpm's package prefix on each line it reads the same
      const prefixed = fixture("python312-chained-fail").split("\n").map((l) => `apps/api test: ${l}`).join("\n");
      expect(readTestOutput(prefixed)).toEqual(r);
    });

    it("says `NO TESTS RAN` where 3.11 and before say OK, and a run of skipped tests ran none", () => {
      expect(read("python312-no-tests")).toEqual({ kind: "unknown", why: "no_tests" });
      expect(read("python312-skipped")).toEqual({ kind: "unknown", why: "no_tests" });
    });
  });

  describe("ava 8.6.0, as it printed", () => {
    it("reads a run that passed, with a skipped test beside it", () => {
      expect(read("ava-pass")).toEqual({ kind: "passed", passed: 2 });
      expect(read("ava-pass", false)).toEqual({ kind: "unknown", why: "exit" });
    });

    it("reads a failure: ava counts no passed test beside a failed one, and says what was wrong under the test's title", () => {
      const name = "promptpay > locks the amount into the QR";
      expect(read("ava-fail")).toEqual({ kind: "failed", failed: 1, total: null, names: [name], wrong: [{ name, lines: ["Difference (- actual, + expected):", "- '59.00'", "+ '590.00'"] }] });
    });

    it("reads a failure's account through pnpm's package prefix on each line, as it reads it without", () => {
      const prefixed = fixture("ava-fail").split("\n").map((l) => `apps/web test: ${l}`).join("\n");
      expect(readTestOutput(prefixed)).toEqual(read("ava-fail"));
    });

    it("gives a test the lines of an account only when its name could be the mark of that account alone", () => {
      // a test titled `checkout` that threw (ava adds the message to the name on the `✘` line), and one titled `checkout rejects empty carts`
      const account = (title: string, place: string, code: string, said: string[]) => ["  ─", "", `  ${title}`, "", `  ${place}`, "", `    ${code}`, "", ...said, "", `  › file://${place}:5`, ""];
      const threw = account("checkout", "tests/cart.js:3", '3: test("checkout", async () => { throw new Error("Boom"); });', ["  Error: Boom"]);
      const differs = account("checkout rejects empty carts", "tests/cart.js:7", '7: test("checkout rejects empty carts", (t) => { t.is(1, 2); });', ["  Difference (- actual, + expected):", "", "  - 1", "  + 2"]);
      const out = (...marks: string[]) => text("", ...marks.map((m) => `  ✘ [fail]: ${m}`), ...threw, ...differs, "  2 tests failed", "");
      const wrongOf = (output: string) => {
        const read = readTestOutput(output);
        return read.kind === "failed" ? (read.wrong ?? []) : null;
      };
      // `checkout Boom` can be the mark of the first account alone
      expect(wrongOf(out("checkout Boom", "checkout rejects empty carts"))).toEqual([{ name: "checkout Boom", lines: ["Error: Boom"] }]);
      // `checkout rejects empty carts` is the second test's title, and also the first's title with the message "rejects empty carts" that it
      // might have thrown: the name is kept, its lines are not
      expect(readTestOutput(out("checkout Boom", "checkout rejects empty carts"))).toMatchObject({ names: ["checkout Boom", "checkout rejects empty carts"] });
      // so for the test that did throw "rejects empty carts", whose mark is the same line as the other's
      expect(wrongOf(out("checkout rejects empty carts", "checkout rejects empty carts"))).toEqual([]);
      // a name that two titles begin, and no title is, belongs to neither
      expect(wrongOf(out("checkout rejects empty carts Boom"))).toEqual([]);
      // a name that no title is or begins has no account
      expect(wrongOf(out("cart Boom"))).toEqual([]);
      // one title in two files is one name for two accounts
      const other = account("checkout", "tests/other.js:3", '3: test("checkout", () => { throw new Error("Other"); });', ["  Error: Other"]);
      const twice = text("", "  ✘ [fail]: checkout Boom", "  ✘ [fail]: checkout Other", ...threw, ...other, "  2 tests failed", "");
      expect(wrongOf(twice)).toEqual([]);
    });

    it("reads a run of skipped tests alone as no test run, a failed lifecycle function as a failure, and a pass with an uncaught exception as no pass", () => {
      expect(readTestOutput("\n  1 test skipped\n", { runner: "ava" })).toEqual({ kind: "unknown", why: "no_tests" });
      expect(readTestOutput("\n  1 lifecycle function failed\n  3 tests skipped\n", { runner: "ava" })).toMatchObject({ kind: "failed", failed: 1, total: null });
      expect(readTestOutput("\n  2 tests passed\n  1 uncaught exception\n", { runner: "ava" })).toMatchObject({ kind: "failed", failed: null });
    });

    it("leaves what a run did to its snapshot files out of its total, which does count the tests it skipped and had todo", () => {
      // 4 tests (2 passed, 1 skipped, 1 todo) and 3 snapshot lines, which are no test: beside a mocha run that failed two of its four,
      // the total is the tests of both
      const footer = "\n  2 tests passed\n  1 snapshot updated\n  2 snapshots removed\n  1 test skipped\n  1 test todo\n";
      expect(readTestOutput(`${footer}${MOCHA_FAIL}`)).toMatchObject({ kind: "failed", failed: 2, total: 8 });
      expect(readTestOutput(footer, { runner: "ava" })).toEqual({ kind: "passed", passed: 2 });
      // a run that only updated snapshots ran no test
      expect(readTestOutput("\n  1 snapshot updated\n", { runner: "ava" })).toEqual({ kind: "unknown", why: "no_tests" });
    });

    it("reads nothing from a count that is not the footer: it stands at two spaces, and a line of another kind ends it", () => {
      expect(readTestOutput("3 tests passed\n", { runner: "ava" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput("    3 tests passed\n", { runner: "ava" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput("  3 tests passed\nsomething else\n  1 test failed\n", { runner: "ava" })).toMatchObject({ kind: "failed", failed: 1 });
    });

    it("follows each package's footer on its own under pnpm --stream, so another package's line does not end it", () => {
      const a = (line: string): string => `apps/a test: ${line}`;
      const b = (line: string): string => `apps/b test: ${line}`;
      // a's footer is `2 tests passed` and `1 test skipped`, with a line of b's between them. b's line ends no footer of a's: the skipped
      // test is a test of a's run, so a is 3 tests beside mocha's 4. Closed there, it stood alone as a run of no test and was left out (6).
      const mixed = text(a("  2 tests passed"), b("  progress of the other package"), a("  1 test skipped"), "");
      expect(readTestOutput(`${mixed}${MOCHA_FAIL}`)).toMatchObject({ kind: "failed", failed: 2, total: 7 });
      // a line of a's own does end its footer, as a line of the run's own ends it without a prefix
      const own = text(a("  2 tests passed"), a("  something else"), a("  1 test skipped"), "");
      expect(readTestOutput(`${own}${MOCHA_FAIL}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      // and a footer that the output ended in is closed, for each package that had one open
      expect(readTestOutput(text(a("  2 tests passed"), b("  3 tests passed"), ""))).toEqual({ kind: "passed", passed: 5 });
      expect(readTestOutput(text(a("  2 tests passed"), b("  3 tests passed"), a("  1 test skipped"), ""), { runner: "ava" })).toEqual({ kind: "passed", passed: 5 });
    });
  });

  describe("deno 2.9.8, as it printed", () => {
    /** `lines` as pnpm prints them when it runs a script in several packages at once: the package and the script before each line. */
    const prefixed = (pkg: string, lines: string[]): string[] => lines.map((l) => `${pkg} test: ${l}`);
    /** A failing test's entry under ERRORS: the name and where it was written, then what it said was wrong (one line, or several
     *  split at `\n`), then the source line that ends the message. */
    const entry = ([name, place, said]: [string, string, string]): string[] => [
      `${name} => ${place}`,
      ...said.split("\n").map((l, i) => (i === 0 ? `error: ${l}` : l)),
      "",
      "  throw new AssertionError(message);",
      "        ^",
      "    at file:///work/shop/x_test.ts:4:3",
      "",
    ];
    /** One package's report of tests that failed: each under ERRORS with what was wrong, then each again under FAILURES, then the footer. */
    const report = (...tests: [string, string, string][]): string =>
      text("", " ERRORS ", "", ...tests.flatMap(entry), " FAILURES ", "", ...tests.map(([name, place]) => `${name} => ${place}`), "", `FAILED | 0 passed | ${tests.length} failed (13ms)`, "", "error: Test failed", "");
    /** `report`'s lines as one package printed them under pnpm. */
    const packaged = (pkg: string, out: string): string[] => prefixed(pkg, out.replace(/\n$/, "").split("\n"));

    it("reads a run that passed, with the downloads before it and a test ignored", () => {
      expect(read("deno-pass")).toEqual({ kind: "passed", passed: 2 });
      expect(read("deno-pass", false)).toEqual({ kind: "unknown", why: "exit" });
    });

    it("reads a failure from its one summary line, naming the test from under FAILURES and quoting its diff from under ERRORS", () => {
      const name = "promptpay > locks the amount into the QR";
      expect(read("deno-fail")).toEqual({
        kind: "failed",
        failed: 1,
        total: 3,
        names: [name],
        wrong: [{ name, lines: ["error: AssertionError: Values are not equal.", "[Diff] Actual / Expected", "-   59.00", "+   590.00"] }],
      });
    });

    it("counts tests and not steps, and names a failed step after its test", () => {
      expect(read("deno-steps")).toEqual({ kind: "passed", passed: 1 });
      expect(read("deno-step-fail")).toMatchObject({ kind: "failed", failed: 1, total: 1, names: ["promptpay > steps that fail > locks the amount into the QR"] });
    });

    it("reads a run with a flaky test as the pass it is, the flaky one counted among the passes and not beside them", () => {
      // `--retry 1`: the test failed once and passed on its retry. The footer says `1 flaky` before `1 ignored`, and its `2 passed`
      // already holds that test: the file has two tests besides the ignored one.
      expect(read("deno-flaky")).toEqual({ kind: "passed", passed: 2 });
      expect(read("deno-flaky", false)).toEqual({ kind: "unknown", why: "exit" });
      // the field in the other places it can stand, with steps counted beside it
      expect(readTestOutput("ok | 3 passed | 0 failed | 1 flaky (11ms)\n", { runner: "deno" })).toEqual({ kind: "passed", passed: 3 });
      expect(readTestOutput("ok | 2 passed (1 step) | 0 failed | 1 ignored | 1 flaky (11ms)\n", { runner: "deno" })).toEqual({ kind: "passed", passed: 2 });
      // and a failed run that has one is still a failure, its total the tests it ran and skipped without the flaky one twice
      expect(readTestOutput("FAILED | 2 passed | 1 failed | 1 flaky | 1 ignored (11ms)\n", { runner: "deno" })).toEqual({ kind: "failed", failed: 1, total: 4, names: [] });
    });

    it("reads a test that failed again on its retry as any failure, the `retrying` lines before the report no part of it", () => {
      const name = "promptpay > locks the amount into the QR";
      expect(read("deno-retry-fails")).toEqual({
        kind: "failed",
        failed: 1,
        total: 1,
        names: [name],
        wrong: [{ name, lines: ["error: AssertionError: Values are not equal.", "[Diff] Actual / Expected", "-   59.00", "+   590.00"] }],
      });
    });

    it("names a failed test from a tail that begins at FAILURES and quotes nothing for it: what follows its name there is the summary", () => {
      // The shell hands on the last 64 KiB, so a long report can lose the ERRORS above it. The lines after a name under FAILURES are the
      // summary and `error: Test failed`, which are not what the test did wrong.
      const whole = fixture("deno-fail");
      const tail = whole.slice(whole.indexOf(" FAILURES "));
      expect(tail).toContain("FAILED | 1 passed | 1 failed");
      expect(readTestOutput(tail, { runner: "deno" })).toEqual({ kind: "failed", failed: 1, total: 3, names: ["promptpay > locks the amount into the QR"] });
      // with the ERRORS in the tail it is quoted from there, once
      expect(readTestOutput(whole, { runner: "deno" })).toMatchObject({ wrong: [{ name: "promptpay > locks the amount into the QR", lines: expect.arrayContaining(["+   590.00"]) }] });
    });

    it("follows the ERRORS and FAILURES of each package on its own under pnpm --stream, so another package's summary ends none of the first's", () => {
      const name = "promptpay > locks the amount into the QR";
      const a = prefixed("apps/a", fixture("deno-fail").replace(/\n$/, "").split("\n"));
      const errors = a.findIndex((l) => l.endsWith(" ERRORS "));
      expect(errors).toBeGreaterThan(0);
      // b's whole report lands between a's `ERRORS` heading and the name of the failed test under it: one state for all the lines took
      // b's summary for the end of a's section and quoted nothing for a's test
      const mixed = [...a.slice(0, errors + 1), ...prefixed("apps/b", ["ok | 1 passed | 0 failed (3ms)"]), ...a.slice(errors + 1)].join("\n");
      expect(readTestOutput(mixed, { runner: "deno" })).toEqual({
        kind: "failed",
        failed: 1,
        total: 4,
        names: [name],
        wrong: [{ name, lines: ["error: AssertionError: Values are not equal.", "[Diff] Actual / Expected", "-   59.00", "+   590.00"] }],
      });
    });

    it("gives a name that two places printed no excerpt, and a test's entries under ERRORS and FAILURES are one failure", () => {
      // one test name in two files: two failures of one name, and what was wrong with the first is no account of the second
      expect(readTestOutput(report(["checkout", "./a_test.ts:3:6", "Boom"], ["checkout", "./b_test.ts:7:6", "Bang"]), { runner: "deno" })).toEqual({ kind: "failed", failed: 2, total: 2, names: ["checkout"] });
      // two names with one place each keep their own account, whichever section each was read in
      expect(readTestOutput(report(["checkout", "./a_test.ts:3:6", "Boom"], ["refund", "./b_test.ts:7:6", "Bang"]), { runner: "deno" })).toEqual({
        kind: "failed",
        failed: 2,
        total: 2,
        names: ["checkout", "refund"],
        wrong: [
          { name: "checkout", lines: ["error: Boom"] },
          { name: "refund", lines: ["error: Bang"] },
        ],
      });
      // the same test under both sections, at one place, is one failure with its account
      expect(readTestOutput(report(["checkout", "./a_test.ts:3:6", "Boom"]), { runner: "deno" })).toEqual({ kind: "failed", failed: 1, total: 1, names: ["checkout"], wrong: [{ name: "checkout", lines: ["error: Boom"] }] });
    });

    it("quotes a failure from the lines of its own package, though another package's footer came between its name and its message", () => {
      const name = "promptpay > locks the amount into the QR";
      const a = prefixed("apps/a", fixture("deno-fail").replace(/\n$/, "").split("\n"));
      // the line that names the test under ERRORS: what a said was wrong is the lines after it
      const at = a.findIndex((l) => l.endsWith(`${name} => ./promptpay_test.ts:9:6`));
      expect(at).toBeGreaterThan(0);
      // b's footer, between a's name and a's assertion, was read as one more line of what a said was wrong
      const mixed = [...a.slice(0, at + 1), ...prefixed("apps/b", ["ok | 1 passed | 0 failed (3ms)"]), ...a.slice(at + 1)].join("\n");
      expect(readTestOutput(mixed, { runner: "deno" })).toEqual({
        kind: "failed",
        failed: 1,
        total: 4,
        names: [name],
        wrong: [{ name, lines: ["error: AssertionError: Values are not equal.", "[Diff] Actual / Expected", "-   59.00", "+   590.00"] }],
      });
    });

    it("tells a name in one package from the same name at the same path in another, and quotes neither of them", () => {
      // deno writes a path relative to the folder its command ran in, so two packages can print one path for one name
      const a = packaged("apps/a", report(["checkout", "./cart_test.ts:3:6", "Boom"]));
      const b = packaged("apps/b", report(["checkout", "./cart_test.ts:3:6", "Bang"]));
      const both = { kind: "failed", failed: 2, total: 2, names: ["checkout"] };
      expect(readTestOutput([...a, ...b].join("\n"), { runner: "deno" })).toEqual(both);
      // and when `--stream` mixes the two a line at a time
      expect(readTestOutput(a.flatMap((l, i) => [l, b[i]]).join("\n"), { runner: "deno" })).toEqual(both);
      // one package's entries under ERRORS and under FAILURES are still the one failure, with its account, prefix or none
      const one = { kind: "failed", failed: 1, total: 1, names: ["checkout"], wrong: [{ name: "checkout", lines: ["error: Boom"] }] };
      expect(readTestOutput(a.join("\n"), { runner: "deno" })).toEqual(one);
      expect(readTestOutput(report(["checkout", "./cart_test.ts:3:6", "Boom"]), { runner: "deno" })).toEqual(one);
    });

    it("reads a test name with a colon of its own as it was printed, and its message whole, where no package's prefix stands before them", () => {
      const name = "User service: creates a user";
      // `User service: ` and the message's `Expected value: ` each have the shape of what pnpm puts before a package's lines
      // (`apps/a test: `), and where no line has one they are the report's own words
      const out = report([name, "./user_test.ts:3:6", "Boom\nExpected value: 590.00"]);
      const whole = { kind: "failed", failed: 1, total: 1, names: [name], wrong: [{ name, lines: ["error: Boom", "Expected value: 590.00"] }] };
      expect(readTestOutput(out, { runner: "deno" })).toEqual(whole);
      // under pnpm only the package's own prefix comes off
      expect(readTestOutput(packaged("apps/a", out).join("\n"), { runner: "deno" })).toEqual(whole);
    });

    it("says nothing of tests when all were filtered out or no module was found", () => {
      expect(read("deno-filtered")).toEqual({ kind: "unknown", why: "no_tests" });
      expect(read("deno-no-tests")).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("reads a FAILED run that counts no test of its own as a failure with no count", () => {
      expect(readTestOutput("FAILED | 0 passed | 0 failed (4ms)\n", { runner: "deno" })).toEqual({ kind: "failed", failed: null, total: null, names: [] });
    });
  });

  describe("cargo nextest 0.9.152, as it printed", () => {
    it("reads a run that passed, with cargo's own lines before it", () => {
      expect(read("nextest-pass")).toEqual({ kind: "passed", passed: 2 });
      expect(read("nextest-pass", false)).toEqual({ kind: "unknown", why: "exit" });
    });

    it("reads a failure from its Summary, naming the test and quoting the panic from under its `stderr`", () => {
      const name = "tests::locks_the_amount_into_the_qr";
      expect(read("nextest-fail")).toEqual({ kind: "failed", failed: 1, total: 2, names: [name], wrong: [{ name, lines: ["assertion `left == right` failed", 'left: "59.00"', 'right: "590.00"'] }] });
    });

    it("quotes the panic of a failure when pnpm put its package's name before every line of the report", () => {
      const name = "tests::locks_the_amount_into_the_qr";
      const prefixed = fixture("nextest-fail")
        .split("\n")
        .map((l) => (l === "" ? l : `crates/pay test: ${l}`))
        .join("\n");
      // the `stderr ───` marker and the rule under the panic carry the prefix too, and the reading is the one the plain report gets
      expect(readTestOutput(prefixed, { runner: "nextest" })).toEqual(readTestOutput(fixture("nextest-fail"), { runner: "nextest" }));
      expect(readTestOutput(prefixed, { runner: "nextest" })).toMatchObject({ kind: "failed", wrong: [{ name, lines: ["assertion `left == right` failed", 'left: "59.00"', 'right: "590.00"'] }] });
    });

    // A run of failing tests as nextest prints it, built from the fixtures' lines: each test's status line and its output when it ends,
    // the rule and Summary, then each failing test's status line again.
    const status = (binary: string, name: string): string => `        FAIL [   0.006s] (1/2) ${binary} ${name}`;
    const detail = (name: string, left: string): string[] => [
      "  stdout ───",
      "",
      "    running 1 test",
      `    test ${name} ... FAILED`,
      "",
      "  stderr ───",
      "",
      `    thread '${name}' (152848408) panicked at src/lib.rs:21:9:`,
      "    assertion `left == right` failed",
      `      left: ${left}`,
      '     right: "590.00"',
      "",
    ];
    const foot = (tests: [binary: string, name: string][]): string[] => [
      "────────────",
      `     Summary [   0.012s] ${tests.length} tests run: 0 passed, ${tests.length} failed, 0 skipped`,
      ...tests.map(([binary, name]) => status(binary, name)),
      "error: test run failed",
    ];
    const run = (...tests: [binary: string, name: string, left: string][]): string[] => [
      "────────────",
      `    Starting ${tests.length} tests across ${new Set(tests.map((t) => t[0])).size} binaries`,
      ...tests.flatMap(([binary, name, left]) => [status(binary, name), ...detail(name, left)]),
      ...foot(tests.map(([binary, name]) => [binary, name])),
    ];
    const panic = (left: string): string[] => ["assertion `left == right` failed", `left: ${left}`, 'right: "590.00"'];

    it("quotes the panic of a test only when one binary printed it: one name in two binaries is two failures and has no excerpt", () => {
      const same = run(["alpha", "tests::smoke", '"1"'], ["beta", "tests::smoke", '"2"']).join("\n");
      expect(readTestOutput(same, { runner: "nextest" })).toEqual({ kind: "failed", failed: 2, total: 2, names: ["tests::smoke"] });
      // each binary's own tests keep their own account, and the status line printed again after the Summary is no second binary
      expect(readTestOutput(run(["alpha", "tests::one", '"1"'], ["beta", "tests::two", '"2"']).join("\n"), { runner: "nextest" })).toEqual({
        kind: "failed",
        failed: 2,
        total: 2,
        names: ["tests::one", "tests::two"],
        wrong: [
          { name: "tests::one", lines: panic('"1"') },
          { name: "tests::two", lines: panic('"2"') },
        ],
      });
    });

    it("tells a binary in one package from one of the same name in another under pnpm, and reads each panic from its own package's lines", () => {
      const prefixed = (pkg: string, lines: string[]): string[] => lines.map((l) => `${pkg} test: ${l}`);
      // one binary and one test name in two packages: only the prefix says they are two
      const two = [...prefixed("crates/a", run(["shop", "tests::smoke", '"1"'])), ...prefixed("crates/b", run(["shop", "tests::smoke", '"2"']))].join("\n");
      expect(readTestOutput(two, { runner: "nextest" })).toEqual({ kind: "failed", failed: 2, total: 2, names: ["tests::smoke"] });
      // b's test ended first and a's next, then b's output and a's: a's scan for its own `stderr` found b's, and a was quoted b's panic
      const mixed = [
        ...prefixed("crates/b", [status("shop", "tests::two")]),
        ...prefixed("crates/a", [status("shop", "tests::one")]),
        ...prefixed("crates/b", detail("tests::two", '"2"')),
        ...prefixed("crates/a", detail("tests::one", '"1"')),
        ...prefixed("crates/a", foot([["shop", "tests::one"]])),
        ...prefixed("crates/b", foot([["shop", "tests::two"]])),
      ].join("\n");
      expect(readTestOutput(mixed, { runner: "nextest" })).toEqual({
        kind: "failed",
        failed: 2,
        total: 2,
        names: ["tests::two", "tests::one"],
        wrong: [
          { name: "tests::two", lines: panic('"2"') },
          { name: "tests::one", lines: panic('"1"') },
        ],
      });
    });

    it("reads a run cut short at its first failure as the failure of the tests it chose, those still running or not", () => {
      const name = "fails_at_once";
      expect(read("nextest-cancelled")).toMatchObject({ kind: "failed", failed: 1, total: 3, names: [name] });
      expect(read("nextest-fail-others-running")).toMatchObject({ kind: "failed", failed: 1, total: 3, names: [name] });
    });

    it("counts a test that timed out as one that failed, and a flaky test that passed on its retry as passed", () => {
      expect(read("nextest-timeout")).toMatchObject({ kind: "failed", failed: 3, total: 3, names: ["fails_at_once", "slow_one", "slow_two"] });
      expect(read("nextest-flaky")).toEqual({ kind: "passed", passed: 1 });
    });

    it("says nothing of tests when none were chosen, and never calls an interrupted run a pass", () => {
      expect(read("nextest-none")).toEqual({ kind: "unknown", why: "no_tests" });
      expect(readTestOutput("     Summary [   0.5s] 1/3 tests run: 1 passed, 0 failed, 2 skipped\n", { runner: "nextest" })).toEqual({ kind: "unknown", why: "errors" });
    });

    it("is not read in an output that cargo test's reader reads, and does not read it", () => {
      for (const name of ["cargo-pass", "cargo-fail", "cargo-nofailfast"]) expect(readTestOutput(fixture(name), { runner: "nextest" }), name).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(fixture("nextest-fail"), { runner: "cargo" })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    // Real runs (0.9.152) of the project of the other samples. `--no-output-indent` puts what each failing test printed at the margin, under
    // `── stdout ──` and `── stderr ──`; `--no-capture` prints it as the test runs, above the test's status line. Either way the test
    // binary's own `test result: FAILED. 0 passed; 1 failed; ...` stands where cargo test's reader looks, once for each test.
    const QR = "tests::locks_the_amount_into_the_qr";
    const PANIC = ["assertion `left == right` failed", 'left: "59.00"', 'right: "590.00"'];

    it("counts a run once when what its tests printed is not indented, or not captured, and so stands at the margin with its own summary", () => {
      const flat = readTestOutput(fixture("nextest-fail-no-output-indent"));
      expect(flat).toEqual({
        kind: "failed",
        failed: 3,
        total: 6,
        names: [QR, "fails_at_once", "passes_on_the_second_try"],
        wrong: [
          { name: QR, lines: PANIC },
          { name: "fails_at_once", lines: PANIC },
          { name: "passes_on_the_second_try", lines: ["first attempt"] },
        ],
      });
      // the same with the runner named, as the lane has it for `cargo nextest run`
      expect(readTestOutput(fixture("nextest-fail-no-output-indent"), { runner: "nextest" })).toEqual(flat);
      // the run was stopped at its first failure, with 4 of its 6 tests not run: 1 failed of the 6 it chose
      expect(readTestOutput(fixture("nextest-fail-no-capture"))).toEqual({ kind: "failed", failed: 1, total: 6, names: [QR] });
      expect(readTestOutput(fixture("nextest-fail-no-capture"), { runner: "nextest" })).toEqual({ kind: "failed", failed: 1, total: 6, names: [QR] });
    });

    it("counts a run once when the tail the shell kept begins after its Starting line, and what its tests printed stands at the margin", () => {
      const whole = fixture("nextest-fail-no-output-indent");
      // the shell keeps the end of a long output: here it begins at the first test's status line, which is the first thing it knows the run by
      const tail = whole.slice(whole.indexOf("        PASS ["));
      expect(tail).not.toContain("Starting");
      expect(tail).toContain("test result: FAILED");
      expect(readTestOutput(tail)).toEqual(readTestOutput(whole));
    });

    it("counts a run once when the tail begins at a `START` record, whose duration is blank, with the test's own summary after it", () => {
      const whole = fixture("nextest-fail-no-capture");
      // `--no-capture` prints a `START [         ]` line when a test begins, and the test's output follows it: the tail here begins at the second
      // test's, so the `Starting` line and the first test's report are gone and a `START` record is the first thing it knows the run by
      const tail = whole.slice(whole.indexOf("       START [         ] (2/6)"));
      expect(tail).not.toContain("Starting");
      expect(tail.startsWith("       START [         ] (2/6)")).toBe(true);
      expect(tail).toContain("test result: FAILED");
      // the test binary's `1 failed` is the nextest run's own, counted by its Summary: 1 failed of the 6 it chose, not 2 of 7
      expect(readTestOutput(tail)).toEqual({ kind: "failed", failed: 1, total: 6, names: [QR] });
      expect(readTestOutput(tail)).toEqual(readTestOutput(whole));
      // a cargo run after its Summary is still a run of its own (3 tests, 1 failed)
      expect(readTestOutput(`${tail}\n${fixture("cargo-fail")}`)).toMatchObject({ kind: "failed", failed: 2, total: 9 });
      expect(readTestOutput(`${fixture("cargo-fail")}\n${tail}`)).toMatchObject({ kind: "failed", failed: 2, total: 9 });
    });

    it("quotes the panic under `── stderr ──` as it quotes the one under `stderr ───`", () => {
      expect(readTestOutput(fixture("nextest-fail-no-output-indent"), { runner: "nextest" })).toMatchObject({ wrong: [{ name: QR, lines: PANIC }, { name: "fails_at_once", lines: PANIC }, { name: "passes_on_the_second_try", lines: ["first attempt"] }] });
      expect(readTestOutput(fixture("nextest-fail"), { runner: "nextest" })).toMatchObject({ wrong: [{ name: QR, lines: PANIC }] });
    });

    it("still counts a cargo test run beside a nextest run, before it or after it, as a run of its own", () => {
      const pass = fixture("cargo-pass");
      const cargoFail = fixture("cargo-fail");
      // cargo's passing run counts 3 tests (one of them ignored), its failing one 3 (one ignored too)
      expect(readTestOutput(cargoFail)).toMatchObject({ kind: "failed", failed: 1, total: 3 });
      for (const [name, failed, total] of [["nextest-fail", 1, 2], ["nextest-fail-no-output-indent", 3, 6], ["nextest-fail-no-capture", 1, 6]] as const) {
        const report = fixture(name);
        expect(readTestOutput(`${pass}\n${report}`), name).toMatchObject({ kind: "failed", failed, total: total + 3 });
        expect(readTestOutput(`${report}\n${pass}`), name).toMatchObject({ kind: "failed", failed, total: total + 3 });
        expect(readTestOutput(`${pass}\n${report}\n${pass}`), name).toMatchObject({ kind: "failed", failed, total: total + 6 });
        // a run of cargo's that failed is a failure of its own, whichever side of the report it stands on
        expect(readTestOutput(`${cargoFail}\n${report}`), name).toMatchObject({ kind: "failed", failed: failed + 1, total: total + 3 });
        expect(readTestOutput(`${report}\n${cargoFail}`), name).toMatchObject({ kind: "failed", failed: failed + 1, total: total + 3 });
      }
      // a nextest run that passed does not take a cargo failure away, and cargo's pass does not make a failed nextest run one
      expect(readTestOutput(`${fixture("nextest-pass")}\n${cargoFail}`)).toMatchObject({ kind: "failed", failed: 1, total: 5 });
      expect(readTestOutput(`${pass}\n${fixture("nextest-pass")}`)).toEqual({ kind: "passed", passed: 4 });
    });

    it("quotes what was wrong in a cargo run beside a nextest run, unless both failed a test of one name", () => {
      const flat = fixture("nextest-fail-no-output-indent");
      // cargo's own run failed another test: two runners, two names, each quoted once (the nextest run's `test x ... FAILED` lines at
      // the margin are nextest's, and add no second reporter to its names)
      const other = fixture("cargo-fail").replaceAll(QR, "tests::refunds_the_amount");
      const beside = readTestOutput(`${other}\n${flat}`);
      expect(beside).toMatchObject({ kind: "failed", failed: 4, total: 9, names: ["tests::refunds_the_amount", QR, "fails_at_once", "passes_on_the_second_try"] });
      expect(beside.kind === "failed" ? beside.wrong : []).toEqual([
        { name: "tests::refunds_the_amount", lines: PANIC },
        { name: QR, lines: PANIC },
        { name: "fails_at_once", lines: PANIC },
        { name: "passes_on_the_second_try", lines: ["first attempt"] },
      ]);
      // both failed the one test: the name stands once, with no lines, and the nextest run's other tests keep theirs
      const same = readTestOutput(`${fixture("cargo-fail")}\n${flat}`);
      expect(same).toMatchObject({ kind: "failed", failed: 4, total: 9, names: [QR, "fails_at_once", "passes_on_the_second_try"] });
      expect(same.kind === "failed" ? same.wrong : []).toEqual([
        { name: "fails_at_once", lines: PANIC },
        { name: "passes_on_the_second_try", lines: ["first attempt"] },
      ]);
    });
  });

  // Cypress was not run. These are built from the code that prints them (packages/server/lib/util/print-run.ts in cypress-io/cypress,
  // v16.5.0): the table that ends a run, whose last row totals every spec, and the epilogue of one spec, which is mocha's.
  const CY_RULE = "  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐";
  const CY_EPILOGUE_FAIL = text(
    "  promptpay",
    "    ✓ builds the payload (120ms)",
    "    1) locks the amount into the QR",
    "",
    "",
    "  1 passing (3s)",
    "  1 failing",
    "",
    "  1) promptpay",
    "       locks the amount into the QR:",
    "     AssertionError: expected '59.00' to equal '590.00'",
    "      at Context.eval (webpack:///./cypress/e2e/promptpay.cy.js:7:0)",
    "",
  );
  const cyTable = (row: string): string =>
    text("", "  (Run Finished)", "", "", "       Spec                                              Tests  Passing  Failing  Pending  Skipped  ", CY_RULE, row, CY_RULE.replace("┌", "└").replace("┐", "┘"), "");
  const CY_TABLE_PASS = cyTable("    ✔  All specs passed!                        00:02        2        2        -        -        -  ");
  const CY_TABLE_FAIL = cyTable("    ✖  1 of 1 failed (100%)                     00:03        2        1        1        -        -  ");

  describe("Cypress, as its source prints it", () => {
    it("reads the last row of the table that ends a run, and names the failing test from the spec's own epilogue", () => {
      const name = "promptpay > locks the amount into the QR";
      expect(readTestOutput(`${CY_EPILOGUE_FAIL}${CY_TABLE_FAIL}`)).toEqual({ kind: "failed", failed: 1, total: 2, names: [name], wrong: [{ name, lines: ["AssertionError: expected '59.00' to equal '590.00'"] }] });
      expect(readTestOutput(CY_TABLE_PASS, { ok: true })).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(CY_TABLE_PASS, { ok: false })).toEqual({ kind: "unknown", why: "exit" });
    });

    it("counts a run once, though mocha's reader would also see the epilogue's `2 passing`", () => {
      const epilogue = text("  promptpay", "    ✓ builds the payload (1ms)", "    ✓ locks the amount into the QR (1ms)", "", "", "  2 passing (3s)", "");
      expect(readTestOutput(`${epilogue}${CY_TABLE_PASS}`)).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(`${epilogue}${CY_TABLE_PASS}`, { runner: "cypress" })).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(epilogue, { runner: "cypress" })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    // A whole run as Cypress prints it: the banner under a rule of `=`, the header of the spec, its epilogue, then the table.
    const CY_BANNER = text(
      "",
      "=".repeat(100),
      "",
      "  (Run Starting)",
      "",
      CY_RULE,
      "  │ Cypress:        16.5.0                                                                         │",
      CY_RULE.replace("┌", "└").replace("┐", "┘"),
      "",
      "",
      "─".repeat(100),
      "",
      "  Running:  promptpay.cy.js                                                                 (1 of 1)",
      "",
      "",
    );
    const cyRun = (epilogue: string, table: string): string => `${CY_BANNER}${epilogue}${table}`;
    const cyEpilogue = (n: number): string => text("  promptpay", ...Array.from({ length: n }, (_, i) => `    ✓ test ${i + 1} (1ms)`), "", "", `  ${n} passing (3s)`, "");
    const cyPassed = (n: number): string => cyTable(`    ✔  All specs passed!                        00:02        ${n}        ${n}        -        -        -  `);
    /** The last row of a run that was canceled (print-run.ts: a dash for the mark, and the counts of the specs that ran). */
    const cyCanceled = (counts: string): string => cyTable(`    -  The run was canceled                     00:02        ${counts}  `);

    it("counts a run once when it is whole, banner and all", () => {
      expect(readTestOutput(cyRun(cyEpilogue(2), cyPassed(2)))).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(cyRun(cyEpilogue(2), cyPassed(2)), { runner: "cypress" })).toEqual({ kind: "passed", passed: 2 });
      // two runs one after the other, each with its own banner and table, count each of their tests once
      expect(readTestOutput(`${cyRun(cyEpilogue(2), cyPassed(2))}${cyRun(cyEpilogue(3), cyPassed(3))}`)).toEqual({ kind: "passed", passed: 5 });
    });

    it("counts a mocha run of its own before the banner, which the table does not, so that it failing fails the command", () => {
      // `mocha && cypress run` would stop at the first failure, but `mocha; cypress run`, or a script that runs both, would not
      const name = "promptpay > locks the amount into the QR";
      const run = readTestOutput(`${MOCHA_FAIL}${cyRun(cyEpilogue(2), cyPassed(2))}`);
      expect(run).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      expect(run.kind === "failed" ? run.names : []).toContain(name);
      // the same two runs the other way round
      expect(readTestOutput(`${cyRun(cyEpilogue(2), cyPassed(2))}${MOCHA_FAIL}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
    });

    it("adds up a mocha run that passed beside a Cypress run, whichever came first, and a mocha run between two of Cypress's", () => {
      expect(readTestOutput(`${MOCHA_PASS}${cyRun(cyEpilogue(2), cyPassed(2))}`)).toEqual({ kind: "passed", passed: 7 });
      expect(readTestOutput(`${cyRun(cyEpilogue(2), cyPassed(2))}${MOCHA_PASS}`)).toEqual({ kind: "passed", passed: 7 });
      expect(readTestOutput(`${cyRun(cyEpilogue(2), cyPassed(2))}${MOCHA_PASS}${cyRun(cyEpilogue(3), cyPassed(3))}`)).toEqual({ kind: "passed", passed: 10 });
    });

    it("still fails a Cypress run whose own spec failed, with the spec's test named, beside a mocha run that passed", () => {
      const name = "promptpay > locks the amount into the QR";
      // 5 mocha tests and Cypress's 2, one of which failed
      expect(readTestOutput(`${MOCHA_PASS}${cyRun(CY_EPILOGUE_FAIL, CY_TABLE_FAIL)}`)).toMatchObject({ kind: "failed", failed: 1, total: 7, names: [name] });
    });

    it("reads a spec that could not run as a failed run with no count, and a canceled run that counted no test as no test run", () => {
      expect(readTestOutput(cyTable("    ✖  1 of 1 failed (100%)                     00:01        -        -        -        -        -  "), { runner: "cypress" })).toEqual({ kind: "failed", failed: null, total: null, names: [] });
      expect(readTestOutput(cyTable("    -  The run was canceled                     00:01        -        -        -        -        -  "), { runner: "cypress" })).toEqual({ kind: "unknown", why: "no_tests" });
    });

    it("does not let a mocha run that passed stand for the whole when a Cypress run beside it was canceled before its first test", () => {
      // the table counts nothing (a dash for each), so the canceled run is no test run of its own, and a run that did not finish
      // is still not a reason to call the output a pass
      const none = cyRun("", cyCanceled("-        -        -        -        -"));
      expect(readTestOutput(none, { runner: "cypress" })).toEqual({ kind: "unknown", why: "no_tests" });
      for (const both of [`${MOCHA_PASS}${none}`, `${none}${MOCHA_PASS}`]) {
        expect(readTestOutput(both)).toEqual({ kind: "unknown", why: "errors" });
      }
      // a mocha run that passed beside a Cypress run that finished is still the pass of both
      expect(readTestOutput(`${MOCHA_PASS}${cyRun(cyEpilogue(2), cyPassed(2))}`)).toEqual({ kind: "passed", passed: 7 });
    });

    it("never reads a canceled run as a pass, whatever its specs printed, and as a failure only when a test in it failed", () => {
      // a spec that passed and then the run was canceled: the spec's `2 passing` is no pass of the run, with the runner named or not
      const canceled = cyRun(cyEpilogue(2), cyCanceled("2        2        -        -        -"));
      for (const runner of [undefined, "cypress"] as const) {
        expect(readTestOutput(canceled, { runner }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
      }
      // and not when the command's own status said it went well
      expect(readTestOutput(canceled, { ok: true })).toEqual({ kind: "unknown", why: "errors" });
      // a test that failed before the cancel is a failure of the run, which the spec's epilogue names
      const name = "promptpay > locks the amount into the QR";
      const failed = readTestOutput(cyRun(CY_EPILOGUE_FAIL, cyCanceled("2        1        1        -        -")));
      expect(failed).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
    });

    it("keeps a mocha run beside a canceled Cypress run as a run of its own, and reads the whole as no pass", () => {
      const canceled = cyRun(cyEpilogue(2), cyCanceled("2        2        -        -        -"));
      // a mocha run that passed does not make the canceled run one
      expect(readTestOutput(`${MOCHA_PASS}${canceled}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${canceled}${MOCHA_PASS}`)).toEqual({ kind: "unknown", why: "errors" });
      // one that failed fails the output, before the canceled run or after it, and the canceled run's own spec is not counted twice
      expect(readTestOutput(`${MOCHA_FAIL}${canceled}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      expect(readTestOutput(`${canceled}${MOCHA_FAIL}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
    });

    /** A run that was cut off: its banner and what the specs that ran printed, and neither the `(Run Finished)` header nor the table. */
    const cyCutOff = (epilogue: string): string => `${CY_BANNER}${epilogue}`;
    /**
     * A run whose output stopped between the header and the table: print-run.ts prints `(Run Finished)` with a call of its own and the
     * table with the verdict in one call after it, so the header comes first and is no verdict.
     */
    const cyHeaderOnly = (epilogue: string): string => `${CY_BANNER}${epilogue}${text("", "  (Run Finished)", "", "")}`;
    /**
     * What the 64 KiB tail of such a run keeps when it began after the banner: the specs' epilogue and the `(Run Finished)` header, with
     * nothing before them to say a Cypress run was begun and nothing after them to say how it ended.
     */
    const cyLostBanner = (epilogue: string): string => `${epilogue}${text("", "  (Run Finished)", "", "")}`;

    it("never reads a run whose banner no table followed as a pass, whatever its specs printed, with the runner named or not", () => {
      // a wrapper that handles the process's end and goes on can exit well, so the command's own status is no help
      const cut = cyCutOff(cyEpilogue(2));
      for (const runner of [undefined, "cypress"] as const) {
        expect(readTestOutput(cut, { runner }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
        expect(readTestOutput(cut, { runner, ok: true }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
      }
      // a banner alone is as much a run that did not finish
      expect(readTestOutput(CY_BANNER, { runner: "cypress" })).toEqual({ kind: "unknown", why: "errors" });
    });

    it("keeps a mocha run beside a run that was cut off as a run of its own, and a spec that failed before the cut as a failure", () => {
      const cut = cyCutOff(cyEpilogue(2));
      // one that passed is no pass of the whole; one that failed fails it, before the cut run or after it
      expect(readTestOutput(`${MOCHA_PASS}${cut}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${cut}${MOCHA_PASS}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${MOCHA_FAIL}${cut}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      // a spec that failed before the cut is a failure of the run, which its epilogue names
      const name = "promptpay > locks the amount into the QR";
      expect(readTestOutput(cyCutOff(CY_EPILOGUE_FAIL))).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
    });

    it("reads a run that was cut off before another one began as no pass of the whole, whichever came first", () => {
      const cut = cyCutOff(cyEpilogue(2));
      expect(readTestOutput(`${cut}${cyRun(cyEpilogue(3), cyPassed(3))}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${cyRun(cyEpilogue(3), cyPassed(3))}${cut}`)).toEqual({ kind: "unknown", why: "errors" });
    });

    it("never reads a run whose `(Run Finished)` header came but whose table did not as a pass, as it does not one cut off before the header", () => {
      // The header is no verdict: the table that holds it is printed after the header, in one call. Output that stops between them under a
      // wrapper that exits well has a spec's `2 passing` and nothing that says the run was whole, and a spec that could not run prints no
      // epilogue to say so.
      const stopped = cyHeaderOnly(cyEpilogue(2));
      for (const runner of [undefined, "cypress"] as const) {
        expect(readTestOutput(stopped, { runner }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
        expect(readTestOutput(stopped, { runner, ok: true }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
      }
      // a spec that failed before the output stopped is still a failure of the run, which its epilogue names
      const name = "promptpay > locks the amount into the QR";
      expect(readTestOutput(cyHeaderOnly(CY_EPILOGUE_FAIL))).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
      expect(readTestOutput(cyHeaderOnly(CY_EPILOGUE_FAIL), { runner: "cypress" })).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
      // a mocha run of its own beside it counts as it does beside a run cut off before the header: one that passed is no pass of the
      // whole, one that failed fails it
      expect(readTestOutput(`${MOCHA_PASS}${stopped}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${stopped}${MOCHA_PASS}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${MOCHA_FAIL}${stopped}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      expect(readTestOutput(`${stopped}${MOCHA_FAIL}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      // and one that stopped there before another run began is no pass of the whole either, whichever came first
      expect(readTestOutput(`${stopped}${cyRun(cyEpilogue(3), cyPassed(3))}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${cyRun(cyEpilogue(3), cyPassed(3))}${stopped}`)).toEqual({ kind: "unknown", why: "errors" });
    });

    it("never reads a tail that lost its banner but kept the `(Run Finished)` header as a pass: the header is a run awaiting its verdict", () => {
      // A tail that begins after the banner shows no sign that Cypress was run but the header, which is printed with a call of its own
      // before the table. Output that stops between them under a wrapper that exits well has a spec's `2 passing` and nothing that says
      // the run was whole, so a mocha reading of the epilogue alone confirmed a pass the table never gave.
      const stopped = cyLostBanner(cyEpilogue(2));
      for (const runner of [undefined, "cypress"] as const) {
        expect(readTestOutput(stopped, { runner }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
        expect(readTestOutput(stopped, { runner, ok: true }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
      }
      // a spec that failed before the output stopped is still a failure of the run, which its epilogue names
      const name = "promptpay > locks the amount into the QR";
      expect(readTestOutput(cyLostBanner(CY_EPILOGUE_FAIL))).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
      expect(readTestOutput(cyLostBanner(CY_EPILOGUE_FAIL), { runner: "cypress" })).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
      // a mocha run with no Cypress mark in it is the pass of its own, as before, and Cypress's table after a header is still its verdict
      expect(readTestOutput(cyEpilogue(2), { ok: true })).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(`${cyEpilogue(2)}${CY_TABLE_PASS}`, { ok: true })).toEqual({ kind: "passed", passed: 2 });
      expect(readTestOutput(`${CY_EPILOGUE_FAIL}${CY_TABLE_FAIL}`)).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
      // a mocha run of its own beside it counts as it does beside a run cut off after its banner: one that passed is no pass of the whole,
      // one that failed fails it, and a run that finished before the header or after it does not give it a verdict
      expect(readTestOutput(`${MOCHA_PASS}${stopped}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${stopped}${MOCHA_PASS}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${MOCHA_FAIL}${stopped}`)).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      expect(readTestOutput(`${cyRun(cyEpilogue(3), cyPassed(3))}${stopped}`)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(`${stopped}${cyRun(cyEpilogue(3), cyPassed(3))}`)).toEqual({ kind: "unknown", why: "errors" });
      // two headers in a row are one run's wait, and its one table answers both
      expect(readTestOutput(`${cyEpilogue(2)}${cyTable("    ✔  All specs passed!                        00:02        2        2        -        -        -  ").replace("(Run Finished)", "(Run Finished)\n\n  (Run Finished)")}`)).toEqual({ kind: "passed", passed: 2 });
    });

    it("does not read a run whose `(Run Finished)` header came but whose row it cannot read as a pass by the specs' own lines", () => {
      // Cypress was not run for these tests. A row in a layout it may print some day is a verdict this reader cannot read, and the specs'
      // own lines cannot stand for it (a spec that could not run has none), so Not confirmed is the reading that cannot be wrong
      const drift = `${CY_BANNER}${cyEpilogue(2)}${cyTable("    ok  every spec passed                        00:02        2        2        -        -        -  ")}`;
      expect(readTestOutput(drift)).toEqual({ kind: "unknown", why: "errors" });
      expect(readTestOutput(drift, { ok: true })).toEqual({ kind: "unknown", why: "errors" });
    });

    describe("under pnpm --stream, which mixes the lines of the packages that run at once", () => {
      const prefixed = (pkg: string, output: string): string[] => output.replace(/\n$/, "").split("\n").map((l) => `${pkg} test: ${l}`);
      /** `into` with the lines `other` put in before its line `at`. */
      const among = (into: string[], other: string[], at: number): string => `${[...into.slice(0, at), ...other, ...into.slice(at)].join("\n")}\n`;
      const e2e = prefixed("apps/e2e", cyRun(cyEpilogue(2), cyPassed(2)));
      // after e2e's banner and before its spec's epilogue, which is where another package's lines can come
      const epilogueAt = e2e.findIndex((l) => l.endsWith("  promptpay"));

      it("keeps the mocha counts of another package that printed between a Cypress run's banner and its table", () => {
        expect(epilogueAt).toBeGreaterThan(0);
        // the api package's five passes stand beside e2e's two, which its own table counts and its epilogue does not count again
        expect(readTestOutput(among(e2e, prefixed("apps/api", MOCHA_PASS), epilogueAt))).toEqual({ kind: "passed", passed: 7 });
        // and its failures fail the whole
        expect(readTestOutput(among(e2e, prefixed("apps/api", MOCHA_FAIL), epilogueAt))).toMatchObject({ kind: "failed", failed: 2, total: 6 });
      });

      it("follows each package's run on its own: two that run at once are both whole, and one that was cut off is not made whole by another's table", () => {
        expect(readTestOutput(among(e2e, prefixed("apps/web", cyRun(cyEpilogue(3), cyPassed(3))), epilogueAt))).toEqual({ kind: "passed", passed: 5 });
        expect(readTestOutput(among(e2e, prefixed("apps/web", cyCutOff(cyEpilogue(3))), epilogueAt))).toEqual({ kind: "unknown", why: "errors" });
        // nor by a header with no table after it: another package's table is no verdict of this one's run
        expect(readTestOutput(among(e2e, prefixed("apps/web", cyHeaderOnly(cyEpilogue(3))), epilogueAt))).toEqual({ kind: "unknown", why: "errors" });
        // and the same for a package whose banner the tail lost: its header waits for its own table, and e2e's is not that
        expect(readTestOutput(among(e2e, prefixed("apps/web", cyLostBanner(cyEpilogue(3))), epilogueAt))).toEqual({ kind: "unknown", why: "errors" });
      });

      it("counts the failure of a package whose mocha counts stand on either side of a spec's epilogue as that package's, not the spec's", () => {
        // api prints `0 passing`, e2e's spec prints its `2 passing`, and only then does api print the `1 failing` that belongs to its own
        // `0 passing`. One state through all of the lines made the failure a part of e2e's epilogue, which the Cypress table then
        // replaced, and the api's failure was gone from a run whose command may have exited well.
        const passingAt = e2e.findIndex((l) => l.endsWith("  2 passing (3s)"));
        const api = (line: string): string => `apps/api test: ${line}`;
        const failing = [api("  1 failing"), api(""), api("  1) boot"), api("       starts the server:"), api("     Error: connect ECONNREFUSED 127.0.0.1:5432"), api("      at TCPConnectWrap.afterConnect (node:net:1637:16)")];
        const mixed = `${[...e2e.slice(0, passingAt), api("  0 passing (4ms)"), e2e[passingAt], ...failing, ...e2e.slice(passingAt + 1)].join("\n")}\n`;
        const read = readTestOutput(mixed);
        expect(read).toMatchObject({ kind: "failed", failed: 1, total: 3, names: ["boot > starts the server"] });
        expect(read.kind === "failed" ? read.wrong : []).toEqual([{ name: "boot > starts the server", lines: ["Error: connect ECONNREFUSED 127.0.0.1:5432"] }]);
        // the same with the runner named, as the lane has it for `pnpm -r exec cypress run`
        expect(readTestOutput(mixed, { runner: "cypress" })).toMatchObject({ kind: "failed", failed: 1 });
        // and no failure of the api: its `0 passing` is a run of no tests, and e2e's table counts e2e's own two
        const quiet = `${[...e2e.slice(0, passingAt), api("  0 passing (4ms)"), e2e[passingAt], ...e2e.slice(passingAt + 1)].join("\n")}\n`;
        expect(readTestOutput(quiet)).toEqual({ kind: "passed", passed: 2 });
      });
    });

    describe("with the runner named, whose command can have no mocha run of its own", () => {
      const name = "promptpay > locks the amount into the QR";

      it("reads a run cut off after a spec failed as that failure, as it does with the runner left out", () => {
        const cut = cyCutOff(CY_EPILOGUE_FAIL);
        const plain = readTestOutput(cut);
        expect(plain).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
        expect(readTestOutput(cut, { runner: "cypress" })).toEqual(plain);
        expect(readTestOutput(cut, { runner: "cypress", ok: true })).toEqual(plain);
        expect(plain.kind === "failed" ? plain.wrong : []).toEqual([{ name, lines: ["AssertionError: expected '59.00' to equal '590.00'"] }]);
      });

      it("reads a failing spec in a tail that lost its banner as a failure, and a passing one as nothing, whether a table follows or not", () => {
        expect(readTestOutput(CY_EPILOGUE_FAIL, { runner: "cypress" })).toMatchObject({ kind: "failed", failed: 1, total: 2, names: [name] });
        expect(readTestOutput(cyEpilogue(2), { runner: "cypress" })).toEqual({ kind: "unknown", why: "no_summary" });
        // a `(Run Finished)` header whose row cannot be read is no verdict: its failing spec still fails it, and its passing one confirms nothing
        const drift = (epilogue: string) => `${CY_BANNER}${epilogue}${cyTable("    ok  every spec passed                        00:02        2        2        -        -        -  ")}`;
        expect(readTestOutput(drift(CY_EPILOGUE_FAIL), { runner: "cypress" })).toMatchObject({ kind: "failed", failed: 1, names: [name] });
        expect(readTestOutput(drift(cyEpilogue(2)), { runner: "cypress" })).toEqual({ kind: "unknown", why: "errors" });
        // a header whose banner the tail lost and whose table never came is the same: its failing spec fails it, its passing one confirms nothing
        expect(readTestOutput(cyLostBanner(CY_EPILOGUE_FAIL), { runner: "cypress" })).toMatchObject({ kind: "failed", failed: 1, names: [name] });
        expect(readTestOutput(cyLostBanner(cyEpilogue(2)), { runner: "cypress" })).toEqual({ kind: "unknown", why: "errors" });
      });

      it("never lets a spec that passed in a run that did not finish stand for a pass, beside a run that did", () => {
        const cut = cyCutOff(cyEpilogue(2));
        for (const runner of [undefined, "cypress"] as const) {
          expect(readTestOutput(cut, { runner }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
          expect(readTestOutput(`${cyRun(cyEpilogue(3), cyPassed(3))}${cut}`, { runner }), String(runner)).toEqual({ kind: "unknown", why: "errors" });
        }
        // the epilogue of the run that finished is counted by its table and not again, so one that failed after it fails once
        const both = readTestOutput(`${cyRun(cyEpilogue(3), cyPassed(3))}${cyCutOff(CY_EPILOGUE_FAIL)}`, { runner: "cypress" });
        expect(both).toMatchObject({ kind: "failed", failed: 1, names: [name] });
      });
    });

    it("reads a table whose tests were all pending as no test run, and a row of a spec in its box as no total", () => {
      expect(readTestOutput(cyTable("    ✔  All specs passed!                        00:01        3        -        -        3        -  "), { runner: "cypress" })).toEqual({ kind: "unknown", why: "no_tests" });
      const specRow = "  │ ✔  promptpay.cy.js                          00:02        2        2        -        -        - │";
      // a spec's own row, in its box, is no verdict: alone it is nothing to read, and under the header of a table whose last row is not
      // there it is a run still waiting for one
      expect(readTestOutput(`${specRow}\n`, { runner: "cypress" })).toEqual({ kind: "unknown", why: "no_summary" });
      expect(readTestOutput(cyTable(specRow), { runner: "cypress" })).toEqual({ kind: "unknown", why: "errors" });
    });

    it("reads a long run's time, in hours or in milliseconds", () => {
      expect(readTestOutput("    ✔  All specs passed!   1:02:03   40   40   -   -   -  \n", { runner: "cypress" })).toEqual({ kind: "passed", passed: 40 });
      expect(readTestOutput("    ✔  All specs passed!   845ms   1   1   -   -   -  \n", { runner: "cypress" })).toEqual({ kind: "passed", passed: 1 });
    });
  });

  describe("what each runner says was wrong, in its own words", () => {
    const first = (r: ReturnType<typeof readTestOutput>) => (r.kind === "failed" ? (r.wrong?.[0]?.lines ?? []) : []);

    it("keeps the lines under the failing test's heading, up to the code or the stack that follows", () => {
      expect(first(read("vitest-fail"))).toEqual(["AssertionError: expected '59.00' to be '590.00' // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"']);
      expect(first(read("jest-fail"))).toEqual(["expect(received).toBe(expected) // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"']);
      expect(first(read("node-fail"))).toEqual(["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", "'59.00' !== '590.00'"]);
      expect(first(read("cargo-fail"))).toEqual(["assertion `left == right` failed", 'left: "59.00"', 'right: "590.00"']);
      expect(first(readTestOutput(MOCHA_FAIL))).toEqual(["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", "'59.00' !== '590.00'", "+ expected - actual", "-59.00", "+590.00"]);
      expect(first(readTestOutput(UT_FAIL))).toEqual(["AssertionError: '59.00' != '590.00'", "- 59.00", "+ 590.00"]);
    });

    it("takes the E lines of pytest's details for the test its short summary names, without the diff's `?` lines", () => {
      expect(first(read("pytest-fail"))).toEqual(["AssertionError: assert '59.00' == '590.00'", "- 590.00", "+ 59.00"]);
    });

    it("gives a vitest title that two files or two projects share no lines, since what one said is no account of the other", () => {
      // The pane shows the title and not the file, so a title two files fail cannot carry the assertion of the one that printed first
      const said = (got: string) => [`AssertionError: expected '${got}' to be '590.00'`, "", " ❯ src/cart.test.ts:9:21", ""];
      const totals = [" Test Files  2 failed (2)", "      Tests  2 failed (2)", ""];
      const files = text(" FAIL  src/a.test.ts > Cart > checkout", ...said("59.00"), " FAIL  src/b.test.ts > Cart > checkout", ...said("0.00"), ...totals);
      const both = readTestOutput(files);
      expect(both).toMatchObject({ kind: "failed", failed: 2, total: 2, names: ["Cart > checkout"] });
      expect(both).not.toHaveProperty("wrong");
      // the same file in two projects of a workspace is two places too
      const projects = text(" FAIL  |unit| src/a.test.ts > Cart > checkout", ...said("59.00"), " FAIL  |node| src/a.test.ts > Cart > checkout", ...said("0.00"), ...totals);
      expect(readTestOutput(projects)).toMatchObject({ kind: "failed", failed: 2, names: ["Cart > checkout"] });
      expect(readTestOutput(projects)).not.toHaveProperty("wrong");
      // a title only one file failed has its lines, whatever another file's other title says
      const own = readTestOutput(text(" FAIL  src/a.test.ts > Cart > checkout", ...said("59.00"), " FAIL  src/b.test.ts > Cart > refund", ...said("0.00"), ...totals));
      expect(own.kind === "failed" ? own.wrong : []).toEqual([
        { name: "Cart > checkout", lines: ["AssertionError: expected '59.00' to be '590.00'"] },
        { name: "Cart > refund", lines: ["AssertionError: expected '0.00' to be '590.00'"] },
      ]);
      // one place that is headed twice (the report printed again) is one place: its lines are kept
      const again = readTestOutput(text(" FAIL  src/a.test.ts > Cart > checkout", ...said("59.00"), " FAIL  src/a.test.ts > Cart > checkout", ...said("59.00"), ...totals));
      expect(again.kind === "failed" ? again.wrong : []).toEqual([{ name: "Cart > checkout", lines: ["AssertionError: expected '59.00' to be '590.00'"] }]);
    });

    it("gives a name that two runners both reported none of their lines, and keeps the lines of a name that one reported", () => {
      // A vitest run and a mocha run in one output (`pnpm -r test`) that each failed a test of one title: the aggregate has one entry
      // for it, and neither runner's assertion is an account of both, so it quotes neither. The counts and the name are right all the same.
      const shared = "promptpay > locks the amount into the QR";
      const hook = 'promptpay > "before each" hook for "keeps the total"';
      for (const output of [`${fixture("vitest-fail")}\n${MOCHA_FAIL}`, `${MOCHA_FAIL}\n${fixture("vitest-fail")}`]) {
        const both = readTestOutput(output);
        expect(both).toMatchObject({ kind: "failed", failed: 3, total: 9, names: [shared, hook] });
        // the hook was named by mocha alone, so its lines stay; the title that both named has none
        expect(both.kind === "failed" ? both.wrong : []).toEqual([{ name: hook, lines: ["Error: connect ECONNREFUSED 127.0.0.1:5432"] }]);
      }
      // each of the two alone still quotes the title
      expect(first(read("vitest-fail"))).toEqual(["AssertionError: expected '59.00' to be '590.00' // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"']);
      expect(first(readTestOutput(MOCHA_FAIL))).toHaveLength(5);
    });

    it("gives a method the lines under its own class's heading, and a name two files share none, not the other test's", () => {
      // a real run (pytest 8.4.2): `TestPromptPay.test_locks` and `TestCheckout.test_locks` fail, and so does `test_same` in each of two files,
      // which pytest heads alike
      const r = read("pytest-same-names-fail");
      expect(r).toMatchObject({ kind: "failed", failed: 4, total: 5 });
      const linesOf = (name: string): string[] | undefined => (r.kind === "failed" ? r.wrong?.find((w) => w.name === name)?.lines : undefined);
      expect(linesOf("test_a.py::TestPromptPay::test_locks")).toEqual(["AssertionError: assert '59.00' == '590.00'", "- 590.00", "+ 59.00"]);
      expect(linesOf("test_a.py::TestCheckout::test_locks")).toEqual(["assert [1, 2] == [1, 3]", "At index 1 diff: 2 != 3", "Use -v to get more diff"]);
      expect(linesOf("test_a.py::test_same")).toBeUndefined();
      expect(linesOf("test_b.py::test_same")).toBeUndefined();
    });

    it("gives a function in one file the lines under its heading though a method elsewhere has the same name", () => {
      const out = text(
        "=================================== FAILURES ===================================",
        "___________________________ TestCheckout.test_locks ____________________________",
        "E       assert 1 == 2",
        "__________________________________ test_locks __________________________________",
        "E       assert 'a' == 'b'",
        "=========================== short test summary info ============================",
        "FAILED test_a.py::TestCheckout::test_locks - assert 1 == 2",
        "FAILED test_b.py::test_locks - assert 'a' == 'b'",
        "========================= 2 failed in 0.02s ==========================",
        "",
      );
      const r = readTestOutput(out);
      expect(r).toMatchObject({ kind: "failed", failed: 2 });
      expect(r.kind === "failed" ? r.wrong : []).toEqual([
        { name: "test_a.py::TestCheckout::test_locks", lines: ["assert 1 == 2"] },
        { name: "test_b.py::test_locks", lines: ["assert 'a' == 'b'"] },
      ]);
    });

    it("takes what Go logged, under the test's `--- FAIL:` line without -v and above it with -v", () => {
      expect(first(read("go-fail"))).toEqual(['promptpay_test.go:14: expected "590.00", got "59.00"']);
      expect(first(read("go-fail-verbose"))).toEqual(['promptpay_test.go:14: expected "590.00", got "59.00"']);
    });

    it("gives a Go test none of what its subtests logged, as go test prints them without -v or with it, and keeps what the test logged itself", () => {
      const end = ["FAIL", "FAIL\texample.com/shop\t0.004s", "FAIL", ""];
      // without -v the parent's report holds each subtest's heading, indented, and what that subtest logged under it
      const nested = text("--- FAIL: TestCart (0.00s)", "    --- FAIL: TestCart/refund (0.00s)", "        cart_test.go:20: refund wrong", "    --- FAIL: TestCart/checkout (0.00s)", "        cart_test.go:30: checkout wrong", ...end);
      const r = readTestOutput(nested);
      expect(r).toMatchObject({ kind: "failed", failed: 1, names: ["TestCart"] });
      expect(r).not.toHaveProperty("wrong");
      // what the parent logged before its first subtest's report is its own, and is kept up to that report
      const own = text("--- FAIL: TestCart (0.00s)", "    cart_test.go:10: the cart was built from 2 items", "    --- FAIL: TestCart/refund (0.00s)", "        cart_test.go:20: refund wrong", ...end);
      expect(first(readTestOutput(own))).toEqual(["cart_test.go:10: the cart was built from 2 items"]);
      // with -v the logs were printed as they happened, under the heading of the test that ran, and the last of them are the subtest's that ran last
      const verbose = text("=== RUN   TestCart", "=== RUN   TestCart/refund", "    cart_test.go:20: refund wrong", "=== RUN   TestCart/checkout", "    cart_test.go:30: checkout wrong", "--- FAIL: TestCart (0.00s)", "    --- FAIL: TestCart/refund (0.00s)", "    --- FAIL: TestCart/checkout (0.00s)", ...end);
      expect(readTestOutput(verbose)).toMatchObject({ kind: "failed", names: ["TestCart"] });
      expect(readTestOutput(verbose)).not.toHaveProperty("wrong");
      // and a parent that logged after its subtests ran has that, under the heading go test prints where the output goes back to it
      const after = text("=== RUN   TestCart", "=== RUN   TestCart/checkout", "    cart_test.go:30: checkout wrong", "=== NAME  TestCart", "    cart_test.go:35: the cart ended with 0 items", "--- FAIL: TestCart (0.00s)", "    --- FAIL: TestCart/checkout (0.00s)", ...end);
      expect(first(readTestOutput(after))).toEqual(["cart_test.go:35: the cart ended with 0 items"]);
    });

    it("gives a Go test that logged nothing none of what the report above it holds", () => {
      // without -v the lines above a `--- FAIL:` line are the report of the test before it
      const quiet = text("--- FAIL: TestA (0.00s)", "    a_test.go:5: boom", "--- FAIL: TestB (0.00s)", "FAIL", "FAIL\texample.com/shop\t0.004s", "FAIL", "");
      const r = readTestOutput(quiet);
      expect(r).toMatchObject({ kind: "failed", failed: 2, names: ["TestA", "TestB"] });
      expect(r.kind === "failed" ? r.wrong : []).toEqual([{ name: "TestA", lines: ["a_test.go:5: boom"] }]);
    });

    it("takes the lines under the heading of the same test above Playwright's summary", () => {
      const out = text(
        "",
        "  1) [chromium] › tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ─────────",
        "",
        "    Error: expect(received).toBe(expected) // Object.is equality",
        "",
        '    Expected: "590.00"',
        '    Received: "59.00"',
        "",
        "      2 |   test(\"x\", async () => {",
        '    > 3 |     expect(qr("590")).toBe("590.00");',
        "        |                       ^",
        "",
        "  1 failed",
        "    [chromium] › tests/promptpay.spec.ts:4:3 › promptpay › locks the amount into the QR ────────────",
        "  4 passed (266ms)",
        "",
      );
      expect(first(readTestOutput(out))).toEqual(["Error: expect(received).toBe(expected) // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"']);
    });

    it("takes a Playwright failure's lines by the whole place of its test, so a title that two tests share is never given the other's", () => {
      const heading = (n: number, place: string) => `  ${n}) ${place} ─────────────────────────`;
      const said = (got: string) => ["", "    Error: expect(received).toBe(expected) // Object.is equality", "", '    Expected: "590.00"', `    Received: "${got}"`, "", "        at /w/tests/x.spec.ts:5:21", ""];
      const flaky = "[chromium] › tests/cart.spec.ts:4:3 › checkout › pays";
      const failing = "[chromium] › tests/pay.spec.ts:9:3 › checkout › pays";
      // a flaky test of the same title, in another file, has its heading first: the failing test is given the lines of its own
      const out = text("", heading(1, flaky), ...said("0.00"), heading(2, failing), ...said("59.00"), "  1 failed", `    ${failing} ────`, "  1 flaky", `    ${flaky} ────`, "  3 passed (1s)", "");
      expect(first(readTestOutput(out))).toEqual(["Error: expect(received).toBe(expected) // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"']);
      // the project is part of the place: the same file and title in two projects are two tests
      const firefox = "[firefox] › tests/pay.spec.ts:9:3 › checkout › pays";
      const projects = text("", heading(1, firefox), ...said("0.00"), heading(2, failing), ...said("59.00"), "  1 failed", `    ${failing} ────`, "  1 flaky", `    ${firefox} ────`, "  3 passed (1s)", "");
      expect(first(readTestOutput(projects))).toContain('Received: "59.00"');
      // two failing tests of one title cannot each have lines under the name they share: neither is given what only one of them said
      const both = text("", heading(1, failing), ...said("59.00"), heading(2, firefox), ...said("0.00"), "  2 failed", `    ${failing} ────`, `    ${firefox} ────`, "  3 passed (1s)", "");
      const read = readTestOutput(both);
      expect(read).toMatchObject({ kind: "failed", failed: 2 });
      expect(read.kind === "failed" ? read.names : []).toEqual(["checkout › pays"]);
      expect(read).not.toHaveProperty("wrong");
    });

    it("gives a Playwright failure no lines when two reports in one output head the same place, since the output does not say whose is whose", () => {
      const heading = (n: number, place: string) => `  ${n}) ${place} ─────────────────────────`;
      const said = (got: string) => ["", "    Error: expect(received).toBe(expected) // Object.is equality", "", '    Expected: "590.00"', `    Received: "${got}"`, "", "        at /w/tests/x.spec.ts:5:21", ""];
      // one step ran two commands: the test was flaky in the first's report and failed in the second's, at the one place
      const place = "[chromium] › tests/pay.spec.ts:9:3 › checkout › pays";
      const firstRun = text("", heading(1, place), ...said("0.00"), "  1 flaky", `    ${place} ────`, "  3 passed (1s)", "");
      const secondRun = text("", heading(1, place), ...said("59.00"), "  1 failed", `    ${place} ────`, "  3 passed (1s)", "");
      const read = readTestOutput(`${firstRun}${secondRun}`);
      expect(read).toMatchObject({ kind: "failed", failed: 1, names: ["checkout › pays"] });
      // not the flaky run's value under the failing test's name
      expect(read).not.toHaveProperty("wrong");
      // the second run alone is as it was: its own lines
      expect(first(readTestOutput(secondRun))).toContain('Received: "59.00"');
    });

    it("keeps no more than a few short lines of a long message, and none where the runner said none", () => {
      const message = Array.from({ length: 20 }, (_, i) => `line ${i} ${"x".repeat(400)}`);
      const out = text("  1 passing (5ms)", "  1 failing", "", "  1) a", "       b:", ...message, "");
      const wrong = readTestOutput(out, { runner: "mocha" });
      const lines = wrong.kind === "failed" ? (wrong.wrong?.[0]?.lines ?? []) : [];
      expect(lines).toHaveLength(6);
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(200);
      expect(readTestOutput(text("  1 passing (5ms)", "  1 failing", "", "  1) a", "       b:", ""), { runner: "mocha" })).not.toHaveProperty("wrong");
      expect(read("go-build-failed")).not.toHaveProperty("wrong");
    });

    it("keeps nothing of a run that passed", () => {
      expect(read("vitest-pass")).not.toHaveProperty("wrong");
    });

    it("stops at the run's totals when a failure printed no stack or source after its message, and never takes a totals line for the message", () => {
      const vitestRun = text(
        " FAIL  tests/promptpay.test.ts > promptpay > locks the amount into the QR",
        "AssertionError: expected '59.00' to be '590.00'",
        "",
        " Test Files  1 failed (1)",
        "      Tests  1 failed | 13 passed (14)",
        "   Start at  10:27:39",
        "   Duration  410ms",
        "",
      );
      expect(first(readTestOutput(vitestRun))).toEqual(["AssertionError: expected '59.00' to be '590.00'"]);
      // nothing between the heading and the totals: the failure is still named and counted, and has no wrong value
      const bare = readTestOutput(text(" FAIL  tests/promptpay.test.ts > locks the amount into the QR", "      Tests  1 failed | 13 passed (14)", ""));
      expect(bare).toMatchObject({ kind: "failed", failed: 1, total: 14, names: ["locks the amount into the QR"] });
      expect(bare).not.toHaveProperty("wrong");
      const jestRun = text(
        "  ● promptpay › locks the amount into the QR",
        "",
        "    expect(received).toBe(expected)",
        "",
        '    Expected: "590.00"',
        '    Received: "59.00"',
        "",
        "Test Suites: 1 failed, 1 total",
        "Tests:       1 failed, 13 passed, 14 total",
        "Snapshots:   0 total",
        "Time:        0.5 s",
        "Ran all test suites.",
        "",
      );
      expect(first(readTestOutput(jestRun))).toEqual(["expect(received).toBe(expected)", 'Expected: "590.00"', 'Received: "59.00"']);
      const jestBare = readTestOutput(text("  ● promptpay › a", "", "Test Suites: 1 failed, 1 total", "Tests:       1 failed, 1 total", ""));
      expect(jestBare).toMatchObject({ kind: "failed", names: ["promptpay › a"] });
      expect(jestBare).not.toHaveProperty("wrong");
    });
  });

  describe("several runs in one output", () => {
    it("adds up a workspace's packages, each line led by pnpm's package prefix", () => {
      const out = [...fixture("vitest-pass").split("\n").map((l) => `packages/format test: ${l}`), ...fixture("vitest-pass").split("\n").map((l) => `apps/desktop test: ${l}`)].join("\n");
      expect(readTestOutput(out)).toEqual({ kind: "passed", passed: 4 });
    });

    it("reads one failing package among passing ones as a failed run", () => {
      const out = `${fixture("vitest-pass")}\n${fixture("vitest-fail")}`;
      expect(readTestOutput(out)).toMatchObject({ kind: "failed", failed: 1, total: 7, names: ["promptpay > locks the amount into the QR"] });
    });

    it("adds up different runners, and fails the whole when one of them failed", () => {
      expect(readTestOutput(`${fixture("vitest-pass")}\n${fixture("cargo-pass")}`)).toEqual({ kind: "passed", passed: 4 });
      expect(readTestOutput(`${fixture("vitest-pass")}\n${fixture("pytest-fail")}`)).toMatchObject({ kind: "failed", failed: 1, total: 7 });
    });

    it("has no count for a run that gave none, so the total of a pass is not a guess", () => {
      expect(readTestOutput(`${fixture("vitest-pass")}\n${fixture("go-pass")}`)).toEqual({ kind: "passed", passed: null });
    });
  });

  describe("what is never read as a pass", () => {
    it("leaves output with no summary unknown", () => {
      // the last seven are what mocha, Playwright and unittest print some of, and not the whole of
      for (const out of ["", "   \n\n", "Done in 3.2s\n", "Tests are fun\n", "all good", "PASS\n", "OK\n", "Ran 3 tests in 0.1s\n", "  3 passed\n", "  3 failed\n", "  3 passing\n", "  1 failing\n", "  2 skipped\n"]) {
        expect(readTestOutput(out), JSON.stringify(out)).toMatchObject({ kind: "unknown" });
        expect(readTestOutput(out, { ok: true }), JSON.stringify(out)).toMatchObject({ kind: "unknown" });
      }
      expect(readTestOutput(undefined)).toEqual({ kind: "unknown", why: "no_output" });
    });

    it("does not take a pass from a run whose command ended with an error", () => {
      expect(read("vitest-pass", false)).toEqual({ kind: "unknown", why: "exit" });
      expect(read("go-pass", false)).toEqual({ kind: "unknown", why: "exit" });
    });

    it("does not call an unreadable run that ended with an error a failure either, for the output does not say so", () => {
      expect(readTestOutput("sh: vitest: command not found\n", { ok: false })).toEqual({ kind: "unknown", why: "no_summary" });
    });

    it("trusts the output over an exit status that hid the failure (`|| true`)", () => {
      expect(read("vitest-fail", true)).toMatchObject({ kind: "failed", failed: 1 });
    });

    it("reads a passed run whose exit status is not known", () => {
      expect(read("vitest-pass", undefined)).toEqual({ kind: "passed", passed: 2 });
    });
  });

  describe("an output cut from its head, as the shell sends only the end of a long one", () => {
    it("still reads the summary, with no name when the failure's lines were cut away", () => {
      const tail = fixture("vitest-fail").slice(-260);
      expect(readTestOutput(tail)).toMatchObject({ kind: "failed", failed: 1, total: 5, names: [] });
    });

    it("reads only the end of an output of megabytes, quickly", () => {
      const out = `${"x".repeat(80)}\n`.repeat(40_000) + fixture("vitest-pass");
      const at = performance.now();
      expect(readTestOutput(out)).toEqual({ kind: "passed", passed: 2 });
      expect(performance.now() - at).toBeLessThan(500);
    });

    it("is not slowed by lines made to look like a summary, each as long as a line may be", () => {
      const lines = [`Tests ${"1 passed | ".repeat(170)}`, "= ".repeat(950), `${"1 passed, ".repeat(190)}in`, "ok  ".repeat(480), "FAIL ".repeat(380), `● ${"a ".repeat(900)}`];
      const out = Array.from({ length: 60 }, () => lines.join("\n")).join("\n");
      const at = performance.now();
      readTestOutput(out);
      expect(performance.now() - at).toBeLessThan(500);
      // and a line past the limit is not read at all
      expect(readTestOutput(`Tests  1 passed (1)${" ".repeat(3_000)}x`)).toMatchObject({ kind: "unknown" });
    });
  });

  describe("which tests failed", () => {
    it("keeps the first few names, each once and each short", () => {
      const lines = Array.from({ length: 30 }, (_, i) => ` FAIL  a.test.ts > case ${i % 15} ${"x".repeat(300)}`);
      const r = readTestOutput([...lines, "      Tests  30 failed (30)"].join("\n"));
      if (r.kind !== "failed") throw new Error("expected a failed run");
      expect(r.names).toHaveLength(MAX_NAMES);
      expect(new Set(r.names).size).toBe(r.names.length);
      expect(Math.max(...r.names.map((n) => n.length))).toBeLessThanOrEqual(160);
    });
  });
});

describe("stripAnsi", () => {
  it("takes out colours, cursor moves and window titles, and keeps the words", () => {
    expect(stripAnsi("\u001b[1m\u001b[31m1 failed\u001b[39m\u001b[22m | \u001b[32m3 passed\u001b[39m")).toBe("1 failed | 3 passed");
    expect(stripAnsi("a\u001b[2K\u001b[1Gb\u001b]0;title\u0007c")).toBe("abc");
    expect(stripAnsi("plain text, 100% (3)")).toBe("plain text, 100% (3)");
  });
});

describe("whether a command runs tests", () => {
  const yes = [
    "pnpm test",
    "npm test",
    "npm t",
    "npm run test",
    "npm run test:unit",
    "npm run-script test",
    "yarn test",
    "yarn run test:e2e",
    "bun test",
    "pnpm --filter @manut/desktop test",
    "pnpm -r --workspace-concurrency=1 --if-present --no-bail test",
    "pnpm -C apps/desktop test -- --run",
    "pnpm run test --reporter=verbose",
    "pnpm exec vitest run src/code/testRun.test.ts",
    "pnpm vitest run",
    "npx vitest run",
    "npx --yes jest --ci",
    "vitest",
    "vitest run tests/*.test.ts",
    "jest",
    "node --test",
    "node --test tests/",
    "node --test-reporter=spec --test",
    "pytest -q",
    "py.test",
    "python -m pytest",
    "python3 -m pytest tests/ -x",
    "go test ./...",
    "go test -v -run TestX ./pkg",
    "cargo test",
    "cargo test --workspace --no-fail-fast",
    "npx playwright test",
    "pnpm exec playwright test",
    "pnpm playwright test --project=chromium",
    "playwright test e2e/kit-code.spec.ts --reporter=line --workers=2",
    "npx playwright test --reporter=list",
    "mocha",
    "npx mocha",
    "npx mocha 'test/**/*.js' --reporter dot",
    "pnpm exec mocha --recursive",
    "./node_modules/.bin/mocha test/",
    "python -m unittest",
    "python3 -m unittest discover",
    "python3 -m unittest discover -s tests -v",
    "python3.12 -m unittest tests.test_promptpay",
    "cd svc && python -m unittest -v",
    "cd apps/desktop && pnpm test",
    "CI=1 pnpm test",
    "FORCE_COLOR=0 NODE_ENV=test npx vitest run",
    "time pnpm test",
    "pnpm lint && pnpm test",
    "pnpm typecheck; pnpm test | tail -20",
    "pnpm test || true",
    "(cd packages/format && pnpm test)",
    "echo start\npnpm test",
  ];
  const no = [
    "pnpm install",
    "pnpm build",
    "pnpm typecheck",
    "pnpm lint",
    "pnpm add vitest",
    "npm install jest",
    "npm run build",
    "yarn add -D pytest",
    "git commit -m 'test'",
    "git commit -m \"fix: pnpm test\"",
    "echo go test",
    "echo \"cargo test\"",
    "cat tests/a.test.ts",
    "ls test",
    "grep -r pytest .",
    "go build ./...",
    "go vet ./...",
    "cargo build",
    "cargo check",
    "cargo nextest list run",
    "node index.js",
    "node scripts/test-data.js",
    "python app.py",
    "playwright install",
    "npx playwright install chromium",
    "playwright show-report",
    "npx playwright codegen http://localhost:3000",
    "pnpm add -D mocha",
    "npm install --save-dev @playwright/test",
    "echo mocha",
    "cat test/mocha.opts",
    "python -m venv .venv",
    "python -m http.server 8000",
    "python -m pip install unittest2",
    "python3 -m unittester",
    "pnpm --filter test build",
    "",
    "   ",
  ];

  it.each(yes)("is a test run: %s", (line) => expect(runsTests(line)).toBe(true));
  it.each(no)("is not a test run: %s", (line) => expect(runsTests(line)).toBe(false));
});

describe("the runner a command names", () => {
  const cases: [string, ReturnType<typeof runnerOf>][] = [
    ["vitest run", "vitest"],
    ["pnpm exec vitest run", "vitest"],
    ["npx jest --ci", "jest"],
    ["node --test", "node"],
    ["pytest -q", "pytest"],
    ["python3 -m pytest", "pytest"],
    ["go test ./...", "go"],
    ["cd svc && go test -v ./...", "go"],
    ["cargo test --workspace", "cargo"],
    ["mocha", "mocha"],
    ["npx mocha --reporter dot", "mocha"],
    ["pnpm exec mocha test/", "mocha"],
    ["npx playwright test", "playwright"],
    ["pnpm exec playwright test --project=chromium", "playwright"],
    ["python -m unittest", "unittest"],
    ["python3 -m unittest discover -s tests", "unittest"],
    ["cd svc && python3.12 -m unittest -v", "unittest"],
    ["npx ava", "ava"],
    ["pnpm exec ava --serial", "ava"],
    ["cypress run", "cypress"],
    ["npx cypress run --browser chrome", "cypress"],
    ["deno test --allow-env", "deno"],
    ["cargo nextest run", "nextest"],
    ["cargo nextest run --profile ci --no-fail-fast", "nextest"],
    ["cargo nextest --color never run", "nextest"],
    ["cargo +nightly nextest r", "nextest"],
    // an option's value stands before the subcommand, whether the option is written apart from it or with `=` or its short name
    ["cargo nextest --profile ci run", "nextest"],
    ["cargo nextest -P ci r", "nextest"],
    ["cargo nextest --profile=ci run", "nextest"],
    ["cargo nextest --manifest-path crates/pay/Cargo.toml --no-pager run --no-fail-fast", "nextest"],
    // `cypress open` and `install`, `deno fmt`, and what nextest only lists or archives, run no test
    ["cypress open", null],
    ["cypress install", null],
    ["deno fmt", null],
    ["cargo nextest list", null],
    ["cargo nextest archive --archive-file a.tar.zst", null],
    // a word after the subcommand that reads `run` is the list's filter, not the subcommand
    ["cargo nextest list run", null],
    ["cargo nextest --profile ci list r", null],
    ["cargo nextest show-config run", null],
    // two different runners in one line
    ["mocha && npx playwright test", null],
    ["python -m unittest && pytest", null],
    ["cargo test && cargo nextest run", null],
    ["npx playwright test && npx playwright test --project=webkit", "playwright"],
    // a package's own `test` script runs whatever the project chose, so the output says which
    ["pnpm test", null],
    ["npm run test:unit", null],
    // two different runners in one line: neither is the one
    ["cargo test && go test ./...", null],
    ["pnpm install", null],
  ];
  it.each(cases)("%s", (line, runner) => expect(runnerOf(line)).toBe(runner));
});

describe("where a command runs its tests, for a lane in a folder of its own", () => {
  const LANE = "/Users/fon/.manut/lanes/baanmali-preorder/promptpay-qr";
  const HOME = "/Users/fon";
  const outside = (line: string) => testsRunOutside(line, LANE, HOME);

  it("runs them in the lane's folder, or one inside it", () => {
    for (const line of ["pnpm test", "cd apps/web && pnpm test", `cd ${LANE}/apps/web && vitest run`, "cd apps && cd web && go test ./...", "pnpm -C apps/web test", "npm --prefix=apps/web test", "cd .. && cd promptpay-qr && pnpm test", "FOO=1 pnpm test", "pnpm build && ls"]) {
      expect(outside(line), line).toBe(false);
    }
  });

  it("runs them outside when the words send them to another folder: the developer's own, another lane's, up and out", () => {
    for (const line of [
      "cd /Users/fon/work/baanmali-preorder && pnpm test",
      "cd ~/work/baanmali-preorder && pnpm test",
      "cd ../other-lane && pnpm test",
      "pushd /tmp && vitest run",
      "pnpm -C /Users/fon/work/baanmali-preorder test",
      "pnpm --dir ../.. test",
      "yarn --cwd=/Users/fon/work/baanmali-preorder test",
      "cd && pnpm test",
    ]) {
      expect(outside(line), line).toBe(true);
    }
  });

  it("counts a folder the words cannot say as outside: a variable, a pattern, the last folder, after a popd", () => {
    for (const line of ["cd $PROJECT && pnpm test", "cd \"$(git rev-parse --show-toplevel)\" && pnpm test", "cd app* && pnpm test", "cd - && pnpm test", "popd && pnpm test"]) {
      expect(outside(line), line).toBe(true);
    }
    // `~` with no home folder known
    expect(testsRunOutside("cd ~/x && pnpm test", LANE, null)).toBe(true);
  });

  it("runs none outside when it runs no tests, wherever it goes", () => {
    expect(outside("cd /Users/fon/work/baanmali-preorder && pnpm build")).toBe(false);
    // a quoted word is one word: no `cd` here
    expect(outside('git commit -m "cd /tmp && pnpm test"')).toBe(false);
  });
});
