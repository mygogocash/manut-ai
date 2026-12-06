// Tests for launch-qa.sh against a temporary state folder and stand-ins for gh, start-item.sh and claude-run.sh.
// Run alone: node --test <this file>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "qa-pass-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const sh = (file, body) => { writeFileSync(file, `#!/bin/bash\n${body}\n`); chmodSync(file, 0o755); };
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

function world(name, prs = '[{"number":509,"title":"Mobile Home"},{"number":513,"title":"More & the drawer"}]') {
  const home = join(scratch, name), bin = join(home, "bin"), state = join(home, "state");
  mkdirSync(bin, { recursive: true }); mkdirSync(state, { recursive: true, mode: 0o700 });
  writeFileSync(join(bin, "prs.json"), prs);
  sh(join(bin, "gh"), `d=$(dirname "$0"); echo "$@" >> "$d/gh.calls"; jq -r '.[] | "- #\\(.number) \\(.title // "")"' "$d/prs.json"`);
  sh(join(bin, "start-item"), `mkdir -p "${home}/wt-$1-$2"; echo "$1 $2 $3" > "${home}/start.args"; echo "${home}/wt-$1-$2"`);
  sh(join(bin, "claude-run"), `printf '%s\\n' "$@" > "${home}/claude-run.args"`);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LEAD_STATE: state, LEAD_START_ITEM: join(bin, "start-item"), CLAUDE_RUN: join(bin, "claude-run") };
  const launch = (...args) => { const o = spawnSync("bash", [join(here, "launch-qa.sh"), ...args], { env, encoding: "utf8" }); return { status: o.status, out: o.stdout + o.stderr }; };
  return { home, state, bin, launch };
}

describe("launch-qa.sh", () => {
  it("renders the area's brief with the open pull requests and starts the helper", async () => {
    const w = world("ok");
    const r = w.launch("ios", "/home/x/.claude-acct", "opus");
    assert.equal(r.status, 0, r.out);
    assert.equal(readFileSync(join(w.home, "start.args"), "utf8").trim(), "qaios qa-ios fix/qa-ios");
    const brief = readFileSync(join(w.state, "briefs", "qa-ios.md"), "utf8");
    assert.match(brief, /^# QA pass: the phone app in the iOS Simulator/);
    assert.match(brief, /branch `fix\/qa-ios`/);
    assert.match(brief, /- #509 Mobile Home\n- #513 More & the drawer\n/);
    assert.match(brief, new RegExp(`${w.state}/qa/ios\\.md`));
    assert.match(brief, /open-pr\.sh fix\/qa-ios - 'QA pass over alpha: ios fixes' <body file>/);
    assert.doesNotMatch(brief, /@[A-Z_]+@/);
    for (let i = 0; i < 50 && !existsSync(join(w.home, "claude-run.args")); i++) await sleepMs(100);
    const args = readFileSync(join(w.home, "claude-run.args"), "utf8").split("\n");
    assert.deepEqual(args.slice(2, 5), ["qa-ios", "/home/x/.claude-acct", "opus"]);
    assert.match(readFileSync(join(w.bin, "gh.calls"), "utf8"), /pulls\?base=alpha&state=open/);
  });

  it("says so in the brief when no pull request is open", () => {
    const w = world("none", "[]");
    assert.equal(w.launch("desktop", "/a/b").status, 0);
    assert.match(readFileSync(join(w.state, "briefs", "qa-desktop.md"), "utf8"), /- \(none are open\)/);
  });

  it("warns instead of passing on a partial list when the read fails part way", () => {
    const w = world("partial");
    // A gh that prints the first page and then fails, as --paginate does when a later page errors.
    sh(join(w.bin, "gh"), `echo "- #509 Mobile Home"; exit 1`);
    assert.equal(w.launch("desktop", "/a/b").status, 0);
    const brief = readFileSync(join(w.state, "briefs", "qa-desktop.md"), "utf8");
    assert.match(brief, /the list could not be read/);
    assert.doesNotMatch(brief, /#509 Mobile Home/);
  });

  it("refuses an unknown area or no account, starting nothing", () => {
    const w = world("bad");
    assert.equal(w.launch("android", "/a/b").status, 2);
    assert.equal(w.launch("ios").status, 2);
    assert.equal(existsSync(join(w.home, "start.args")), false);
  });

  it("refuses a briefs folder that is a symlink, starting no helper", () => {
    const w = world("symlink");
    const elsewhere = join(w.home, "elsewhere"); mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(w.state, "briefs"));
    const r = w.launch("ios", "/a/b");
    assert.equal(r.status, 1); assert.match(r.out, /not this user's own, mode 700/);
    assert.equal(existsSync(join(elsewhere, "qa-ios.md")), false);
    assert.equal(existsSync(join(w.home, "claude-run.args")), false);
  });

  it("reads every page of the pull request list", () => {
    const w = world("paginate");
    w.launch("ios", "/a/b");
    assert.match(readFileSync(join(w.bin, "gh.calls"), "utf8"), /--paginate/);
  });

  it("has a part for every area it accepts", () => {
    for (const a of ["ios", "webshell", "desktop"]) assert.ok(existsSync(join(here, "..", "templates", `qa-${a}.part.md`)), a);
  });
});
