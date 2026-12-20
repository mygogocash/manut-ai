// Tests of the journey baseline's pure parts (lib.mjs). No browser and no server:
//   node --test docs/ux/m0/1107/baseline/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BASE_REVISION,
  COLUMNS,
  MAX_RUNS,
  PATH_NAMES,
  NETWORK_KEPT,
  away,
  awaySocket,
  baseWords,
  checkoutWords,
  clip,
  countSwitches,
  csvField,
  csvRow,
  mdTable,
  median,
  newNetwork,
  noteBlocked,
  noteSocket,
  parseArgs,
  runOutcome,
  stopAway,
  summaryMarkdown,
  toCsv,
  unmeasuredRows,
  whereTo,
} from "./lib.mjs";
import { PATH_INFO } from "./paths.mjs";

const here = dirname(fileURLToPath(import.meta.url));

test("csvField quotes what RFC 4180 needs quoted and doubles quotes", () => {
  assert.equal(csvField(null), "");
  assert.equal(csvField(undefined), "");
  assert.equal(csvField("plain"), "plain");
  assert.equal(csvField("a,b"), '"a,b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField("two\nlines"), '"two\nlines"');
  assert.equal(csvField(" padded"), '" padded"');
  assert.equal(csvField("padded "), '"padded "');
  assert.equal(csvField("คุณเมย์, on LINE"), '"คุณเมย์, on LINE"');
});

test("csvField keeps a spreadsheet from reading text as a formula, and leaves numbers alone", () => {
  assert.equal(csvField("=1+1"), "'=1+1");
  assert.equal(csvField("+66 81"), "'+66 81");
  assert.equal(csvField("-x"), "'-x");
  assert.equal(csvField("@name"), "'@name");
  assert.equal(csvField("\tx"), "'\tx");
  assert.equal(csvField("=a,b"), `"'=a,b"`);
  assert.equal(csvField(-3), "-3");
  assert.equal(csvField(0), "0");
  assert.equal(csvField(2511), "2511");
  assert.throws(() => csvField(Number.NaN), /not a finite number/);
  assert.throws(() => csvField(Number.POSITIVE_INFINITY), /not a finite number/);
});

test("csvRow writes every column in order and refuses a key that is not a column", () => {
  const line = csvRow({ notes: "last", run_id: "r1", result: "PASS" });
  const cells = line.split(",");
  assert.equal(cells.length, COLUMNS.length);
  assert.equal(cells[COLUMNS.indexOf("run_id")], "r1");
  assert.equal(cells[COLUMNS.indexOf("result")], "PASS");
  assert.equal(cells.at(-1), "last");
  assert.throws(() => csvRow({ run_id: "r1", reslut: "PASS" }), /not a results column: reslut/);
});

test("toCsv starts with the header and ends every line with LF only", () => {
  const csv = toCsv([{ run_id: "a" }, { run_id: "b" }]);
  const lines = csv.split("\n");
  assert.equal(lines[0], COLUMNS.join(","));
  assert.equal(lines.length, 4); // header, two rows, and the empty string after the last LF
  assert.equal(lines[3], "");
  assert.ok(!csv.includes("\r"));
  assert.equal(toCsv([]), `${COLUMNS.join(",")}\n`);
});

test("results-template.csv holds exactly the runner's columns", () => {
  const template = readFileSync(join(here, "..", "results-template.csv"), "utf8");
  assert.equal(template, `${COLUMNS.join(",")}\n`);
});

test("clip makes white space one space and cuts at the limit with an ellipsis", () => {
  assert.equal(clip("  a \n\t b  "), "a b");
  assert.equal(clip("abcdefgh", 8), "abcdefgh");
  assert.equal(clip("abcdefghi", 8), "abcde...");
  assert.equal(clip("abcdefghi", 8).length, 8);
  assert.equal(clip(null, 8), "");
  assert.throws(() => clip("abc", 3), /at least 4/);
  assert.throws(() => clip("abc", 4.5), /at least 4/);
});

test("median takes the middle, the mean of the middle two, or null", () => {
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([1, null, undefined, Number.NaN, 3]), 2);
});

test("countSwitches counts a page, window or mode change, and a panel change only on its own", () => {
  const at = (page, panel = "none", mode = "owner", window = 1) => ({ page, panel, mode, window });
  assert.deepEqual(countSwitches(null, at("home")), { count: 0, kinds: [] });
  assert.deepEqual(countSwitches(at("home"), at("home")), { count: 0, kinds: [] });
  assert.deepEqual(countSwitches(at("home"), at("manut")), { count: 1, kinds: ["page"] });
  // opening a lane that shows its Diff is one switch, not two
  assert.deepEqual(countSwitches(at("code"), at("lane:s1", "lane-chip-diff")), { count: 1, kinds: ["page"] });
  assert.deepEqual(countSwitches(at("lane:s1", "lane-chip-diff"), at("lane:s1", "lane-chip-preview")), { count: 1, kinds: ["panel"] });
  assert.deepEqual(countSwitches(at("code", "none", "owner"), at("code", "none", "developer")), { count: 1, kinds: ["mode"] });
  assert.deepEqual(countSwitches(at("code", "none", "owner", 1), at("code", "none", "owner", 2)), { count: 1, kinds: ["window"] });
  assert.deepEqual(countSwitches(at("code", "none", "owner"), at("lane:s1", "x", "developer")), { count: 2, kinds: ["page", "mode"] });
});

test("runOutcome tells PASS, PARTIAL and FAIL apart and refuses an unknown result", () => {
  const s = (id, kind, result) => ({ id, kind, result });
  assert.deepEqual(runOutcome([s("A1", "action", "PASS"), s("A2", "check", "PASS")]), { completed: true, result: "PASS", unsupported: [], failedChecks: [] });
  assert.deepEqual(runOutcome([s("A1", "action", "PASS"), s("A2", "check", "UNSUPPORTED")]), { completed: true, result: "PARTIAL", unsupported: ["A2"], failedChecks: [] });
  assert.deepEqual(runOutcome([s("A1", "action", "PASS"), s("A2", "check", "FAIL")]), { completed: true, result: "PARTIAL", unsupported: [], failedChecks: ["A2"] });
  assert.equal(runOutcome([s("A1", "action", "FAIL"), s("A2", "check", "SKIPPED")]).result, "FAIL");
  assert.equal(runOutcome([s("A1", "action", "FAIL")]).completed, false);
  assert.equal(runOutcome([s("A1", "check", "SKIPPED")]).result, "FAIL");
  assert.equal(runOutcome([]).result, "PASS");
  assert.throws(() => runOutcome([s("A1", "action", "OK")]), /A1 has no known result: OK/);
});

test("parseArgs takes every option in both forms and keeps the defaults", () => {
  assert.deepEqual(parseArgs([]), { runs: 3, out: null, port: 5391, paths: [...PATH_NAMES], shots: null, hand: null, help: false });
  assert.equal(parseArgs(["--hand", "owner-engineer"]).hand, "owner-engineer");
  assert.equal(parseArgs(["--hand=parallel", "--port", "5400"]).port, 5400);
  assert.equal(parseArgs(["--runs", "5"]).runs, 5);
  assert.equal(parseArgs(["--runs=5"]).runs, 5);
  assert.equal(parseArgs(["--runs", String(MAX_RUNS)]).runs, MAX_RUNS);
  assert.equal(parseArgs(["--port", "1024"]).port, 1024);
  assert.equal(parseArgs(["--out", "res"]).out, "res");
  assert.equal(parseArgs(["--out=a=b"]).out, "a=b");
  assert.equal(parseArgs(["--shots", "s"]).shots, "s");
  assert.deepEqual(parseArgs(["--paths", "parallel,first-reply,parallel"]).paths, ["parallel", "first-reply"]);
  assert.deepEqual(parseArgs(["--paths= owner-engineer "]).paths, ["owner-engineer"]);
  assert.equal(parseArgs(["-h"]).help, true);
  assert.equal(parseArgs(["--help"]).help, true);
});

test("parseArgs refuses what it does not know and every value out of its range", () => {
  assert.throws(() => parseArgs(["--run", "3"]), /unknown option: --run/);
  assert.throws(() => parseArgs(["runs"]), /unknown option: runs/);
  assert.throws(() => parseArgs(["--runs"]), /--runs needs a value/);
  assert.throws(() => parseArgs(["--runs="]), /--runs needs a value/);
  assert.throws(() => parseArgs(["--out", "--runs", "3"]), /--out needs a value/);
  assert.throws(() => parseArgs(["--runs", "0"]), /from 1 to 20/);
  assert.throws(() => parseArgs(["--runs", String(MAX_RUNS + 1)]), /from 1 to 20/);
  assert.throws(() => parseArgs(["--runs", "2.5"]), /from 1 to 20/);
  assert.throws(() => parseArgs(["--runs", "-1"]), /from 1 to 20|needs a value/);
  assert.throws(() => parseArgs(["--runs", "3x"]), /from 1 to 20/);
  assert.throws(() => parseArgs(["--port", "1023"]), /from 1024 to 65535/);
  assert.throws(() => parseArgs(["--port", "65536"]), /from 1024 to 65535/);
  assert.throws(() => parseArgs(["--paths", "first-reply,nope"]), /not nope/);
  assert.throws(() => parseArgs(["--paths", ","]), /not nothing/);
  assert.throws(() => parseArgs(["--hand", "first-reply,parallel"]), /--hand takes one of/);
  assert.throws(() => parseArgs(["--hand", "parallel", "--runs", "3"]), /takes no --runs/);
  assert.throws(() => parseArgs(["--out", "x", "--hand", "parallel", "--shots", "y"]), /takes no --out, --shots/);
});

test("unmeasuredRows lists every walkthrough, participant and comparison nobody has observed", () => {
  const rows = unmeasuredRows(PATH_INFO, BASE_REVISION.slice(0, 9));
  const by = (path) => rows.filter((r) => r.path === path);
  // one walkthrough and five participants a path, and T3 Code and Orca on the two engineering paths
  assert.equal(by("first-reply").length, 6);
  assert.equal(by("owner-engineer").length, 8);
  assert.equal(by("parallel").length, 8);
  assert.ok(rows.every((r) => r.result === "UNMEASURED" && r.elapsed_ms === "unmeasured" && r.revision === "7b3b0ee71"));
  assert.equal(new Set(rows.map((r) => r.run_id)).size, rows.length);
  assert.deepEqual(by("owner-engineer").filter((r) => r.method === "comparison").map((r) => r.client), ["T3 Code", "Orca"]);
  assert.ok(by("first-reply").filter((r) => r.method === "participant observation").every((r) => r.next_action_within_5s === "unmeasured"));
  assert.ok(by("parallel").every((r) => r.next_action_within_5s === "n/a"));
  for (const r of rows) assert.doesNotThrow(() => csvRow(r));
});

test("mdTable escapes pipes and line breaks so each row keeps its columns", () => {
  const table = mdTable(["A", "B"], [["x|y", "two\nlines"]]);
  const lines = table.split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[1], "| --- | --- |");
  assert.equal(lines[2], "| x\\|y | two lines |");
});

test("baseWords says identical, different, or not compared", () => {
  assert.match(baseWords(true), /^identical to the M0 base 7b3b0ee71$/);
  assert.match(baseWords(false), /^differs from the M0 base 7b3b0ee71$/);
  assert.match(baseWords(null), /^not compared/);
});

test("away and awaySocket stop what would leave this computer, each for its own protocols", () => {
  for (const u of ["https://api.example.com/v1", "http://example.com/", "http://127.0.0.2:5391/", "https://10.0.0.1/"]) assert.equal(away(new URL(u)), true, u);
  for (const u of ["http://127.0.0.1:5391/src/x.ts", "http://localhost:5391/", "http://[::1]:5391/", "ws://example.com/", "data:text/plain,hi", "blob:http://127.0.0.1:5391/1"]) {
    assert.equal(away(new URL(u)), false, u);
  }
  for (const u of ["wss://example.com/socket", "ws://example.com:8080/"]) assert.equal(awaySocket(new URL(u)), true, u);
  for (const u of ["ws://127.0.0.1:5391/?token=abc", "ws://localhost:5391/", "ws://[::1]:5391/", "https://example.com/"]) assert.equal(awaySocket(new URL(u)), false, u);
});

test("stopAway stops and counts requests and sockets off this computer, and lets this computer's through", async () => {
  // a stand-in context that keeps what stopAway registers, as Playwright's route and routeWebSocket take it
  const registered = {};
  const context = {
    route: async (match, handler) => void (registered.route = { match, handler }),
    routeWebSocket: async (match, handler) => void (registered.socket = { match, handler }),
  };
  const network = newNetwork();
  await stopAway(context, network);
  assert.equal(registered.route.match(new URL("https://api.example.com/v1")), true);
  assert.equal(registered.route.match(new URL("http://127.0.0.1:5391/")), false);
  assert.equal(registered.socket.match(new URL("wss://example.com/s")), true);
  assert.equal(registered.socket.match(new URL("ws://127.0.0.1:5391/")), false);
  const done = [];
  await registered.route.handler({ request: () => ({ url: () => "https://api.example.com/v1?key=abc" }), abort: async () => done.push("aborted") });
  await registered.socket.handler({ url: () => "wss://example.com/s?token=abc", close: async () => done.push("closed"), connectToServer: () => done.push("connected") });
  assert.deepEqual(done, ["aborted", "closed"]);
  assert.equal(network.blocked, 2);
  assert.deepEqual(network.blockedTo, ["https://api.example.com/v1", "wss://example.com/s"]);
});

test("the network record keeps NETWORK_KEPT destinations and counts every one", () => {
  const network = newNetwork();
  for (let i = 0; i <= NETWORK_KEPT; i++) noteBlocked(network, `https://example.com/${i}?key=${i}`);
  assert.equal(network.blocked, NETWORK_KEPT + 1);
  assert.equal(network.blockedTo.length, NETWORK_KEPT);
  assert.equal(network.blockedTo.at(-1), `https://example.com/${NETWORK_KEPT - 1}`);
  // a socket that reconnects is counted each time and kept once; one to another address, or to none that parses, is counted apart
  for (let i = 0; i < 3; i++) noteSocket(network, "ws://127.0.0.1:5391/?token=abc");
  noteSocket(network, "wss://example.com/s");
  noteSocket(network, "not an address");
  assert.deepEqual([network.sockets, network.awaySockets], [5, 2]);
  assert.deepEqual(network.socketsTo, ["ws://127.0.0.1:5391/", "wss://example.com/s", "(an address that does not parse)"]);
  const many = newNetwork();
  for (let i = 0; i <= NETWORK_KEPT; i++) noteSocket(many, `ws://127.0.0.1:${5000 + i}/`);
  assert.deepEqual([many.sockets, many.socketsTo.length, many.awaySockets, many.socketsNotKept], [NETWORK_KEPT + 1, NETWORK_KEPT, 0, 1]);
  // a place not kept is counted each time a socket goes there, since the record cannot tell it was seen; a kept one never is
  noteSocket(many, `ws://127.0.0.1:${5000 + NETWORK_KEPT}/`);
  noteSocket(many, "ws://127.0.0.1:5000/");
  assert.deepEqual([many.sockets, many.socketsNotKept], [NETWORK_KEPT + 3, 2]);
});

test("whereTo keeps only where a request went, never its sign-in, query or fragment", () => {
  assert.equal(whereTo("https://user:secret@api.example.com/v1/x?key=abc#part"), "https://api.example.com/v1/x");
  assert.equal(whereTo("ws://127.0.0.1:5391/?token=abc"), "ws://127.0.0.1:5391/");
  assert.equal(whereTo("not an address"), "(an address that does not parse)");
});

test("checkoutWords says whether the app code or the runner's own files have uncommitted changes", () => {
  assert.equal(checkoutWords({ sameAsBase: true, dirty: false, runnerDirty: false }), "app code identical to the M0 base 7b3b0ee71");
  assert.equal(checkoutWords({ sameAsBase: true, dirty: true, runnerDirty: false }), "app code identical to the M0 base 7b3b0ee71, with uncommitted changes");
  assert.equal(
    checkoutWords({ sameAsBase: false, dirty: false, runnerDirty: true }),
    "app code differs from the M0 base 7b3b0ee71; the runner's own files have uncommitted changes, so the commit does not name the runner that ran",
  );
});

test("summaryMarkdown lists every run, every step any run recorded, and the complete count of app errors", () => {
  const step = (id, kind, result, ms, switchKinds = []) => ({ id, kind, label: `step ${id}`, result, ms, switchKinds });
  // a check the runner answers from the code at the base, timing nothing in the browser
  const fromSource = (id) => ({ ...step(id, "check", "UNSUPPORTED", 0), method: "source" });
  const run = (n, steps, result, errorCount = 0) => ({
    runId: `p-auto-${n}`, path: "p", result, stepCount: `${steps.length} steps`, elapsedMs: 100 * n, wallMs: 150 * n, switches: 1,
    // the runner keeps at most 50 messages and counts every error
    errors: Array.from({ length: Math.min(errorCount, 50) }, (_, i) => `console error: ${i}`), errorCount, unsupported: [], failedChecks: [], steps,
  });
  const meta = { revisionShort: "7b3b0ee71", head: "f".repeat(40), sameAsBase: true, dirty: false, startedAt: "s", endedAt: "e", client: "c", loadStart: "1", loadEnd: "2" };
  const md = summaryMarkdown(meta, [
    run(1, [step("setup", "action", "FAIL", 5)], "FAIL"),
    run(2, [step("X1", "action", "PASS", 10, ["page"]), step("X2", "check", "UNSUPPORTED", 1), fromSource("X3")], "PARTIAL", 51),
    run(3, [step("X1", "action", "PASS", 30), step("X2", "check", "UNSUPPORTED", 3), fromSource("X3")], "PARTIAL"),
  ]);
  assert.match(md, /\| p-auto-2 \| PARTIAL \| 3 steps \| 200 \| 300 \| 1 \| 51 \| none \| none \|/);
  // the failed setup keeps its row although the runs that set up have no such step
  assert.match(md, /\| setup \| action \| step setup \| FAIL \/ PASS \| 5 \|  \|/);
  assert.match(md, /^Checkout: f{40}; app code identical to the M0 base 7b3b0ee71\. Run s to e \(UTC\)\.$/m);
  assert.match(summaryMarkdown({ ...meta, runnerDirty: true }, []), /; the runner's own files have uncommitted changes, so the commit does not name the runner that ran\./);
  // the runner adds the file's one final newline, so the summary itself ends on its last table's line
  assert.equal(md.at(-1), "|", "the summary ends on its last table's line, with no blank line after it");
  for (const id of ["p-auto-1", "p-auto-2", "p-auto-3"]) assert.match(md, new RegExp(`\\| ${id} \\|`));
  assert.match(md, /\| X1 \| action \| step X1 \| not reached \/ PASS \| 20 \| page \|/);
  assert.match(md, /\| X2 \| check \| step X2 \| not reached \/ UNSUPPORTED \| 2 \|  \|/);
  // a row read from source says so, shows no time, and the path says what such a row is; a path without one says nothing of it
  assert.match(md, /\| X3 \| check, read from source \| step X3 \| not reached \/ UNSUPPORTED \|  \|  \|/);
  assert.match(md, /^A step whose kind says "read from source" ran nothing in the browser: its result is what the code at 7b3b0ee71 says, and it has no time\.$/m);
  assert.doesNotMatch(summaryMarkdown(meta, [run(4, [step("X1", "action", "PASS", 10)], "PASS")]), /read from source/);
  // every line of a table has as many cells as its header
  for (const block of md.split("\n\n").filter((b) => b.startsWith("|"))) {
    const counts = block.split("\n").filter(Boolean).map((l) => l.replaceAll("\\|", "").split("|").length);
    assert.equal(new Set(counts).size, 1, block);
  }
});
