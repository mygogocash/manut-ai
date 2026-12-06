// Tests for the stacked-items scripts, run against a temporary state folder, a local bare repository as origin and
// stand-ins for gh, sleep, claude and the lead-merge scripts. Nothing reaches GitHub or starts a real helper.
// Scripts are found beside this file, so the tests pass wherever the skill's folder is.
// Run alone: node --test <this file>
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, statSync, symlinkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const script = (name) => join(here, name);
const scratch = mkdtempSync(join(tmpdir(), "stacked-items-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const gitEnv = (home) => ({
  ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GIT_CONFIG_GLOBAL: "/dev/null",
});
const git = (env, cwd, ...args) => execFileSync("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env, encoding: "utf8" }).trim();
const sh = (file, body) => { writeFileSync(file, `#!/bin/bash\n${body}\n`); chmodSync(file, 0o755); };
const run = (file, args, env, options = {}) => {
  const out = spawnSync("bash", [file, ...args], { env, encoding: "utf8", ...options });
  return { status: out.status, out: out.stdout + out.stderr };
};
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** A state folder, and a bin folder first on PATH holding a gh that answers `pr view N` from state-N / view-N files. */
function world(name) {
  const home = join(scratch, name);
  const state = join(home, "state");
  const bin = join(home, "bin");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  mkdirSync(bin, { recursive: true });
  sh(join(bin, "gh"), String.raw`d=$(dirname "$0")
n=$3; kind=""; prev=""
for a in "$@"; do [ "$prev" = "--json" ] && kind=$a; prev=$a; done
if [ "$kind" = state ]; then cat "$d/state-$n" 2>/dev/null; else cat "$d/view-$n" 2>/dev/null; fi
[ -f "$d/state-$n" ] || exit 1`);
  const env = { ...gitEnv(home), PATH: `${bin}:${process.env.PATH}`, LEAD_STATE: state };
  const setState = (n, s, title = "t") => { writeFileSync(join(bin, `state-${n}`), s); writeFileSync(join(bin, `view-${n}`), `${s} ${title}`); };
  const lines = (f) => (existsSync(join(state, f)) ? readFileSync(join(state, f), "utf8").split("\n").filter(Boolean) : []);
  return { home, state, bin, env, setState, lines, put: (f, text) => writeFileSync(join(state, f), text) };
}

describe("pending-stacks.sh", () => {
  it("moves a line only when every base has merged, and only once", () => {
    const w = world("pending");
    w.setState(501, "MERGED"); w.setState(505, "OPEN"); w.setState(493, "MERGED");
    w.put("pending-stacks.txt", "501|/wt/a:520:336:a\n501,505|/wt/b:521:337:b\n501,493|/wt/c:522:338:c | with a bar\n");
    const first = run(script("pending-stacks.sh"), [], w.env);
    assert.equal(first.status, 0, first.out);
    assert.deepEqual(w.lines("cr-wait.txt"), ["/wt/a:520:336:a", "/wt/c:522:338:c | with a bar"]);
    assert.deepEqual(w.lines("pending-stacks.txt"), ["501,505|/wt/b:521:337:b"]);
    // 505 merges: the waiting line goes, and a repeat run adds nothing twice.
    w.setState(505, "MERGED");
    run(script("pending-stacks.sh"), [], w.env);
    run(script("pending-stacks.sh"), [], w.env);
    assert.deepEqual(w.lines("cr-wait.txt"), ["/wt/a:520:336:a", "/wt/c:522:338:c | with a bar", "/wt/b:521:337:b"]);
    assert.deepEqual(w.lines("pending-stacks.txt"), []);
  });

  it("keeps a line whose base cannot be read", () => {
    const w = world("pending-unread");
    w.put("pending-stacks.txt", "999|/wt/x:1:1:x\n");
    run(script("pending-stacks.sh"), [], w.env);
    assert.deepEqual(w.lines("cr-wait.txt"), []);
    assert.deepEqual(w.lines("pending-stacks.txt"), ["999|/wt/x:1:1:x"]);
  });
});

describe("pending-stacks.sh, record edges", () => {
  it("queues a last record that has no newline", () => {
    const w = world("pending-nonl");
    w.setState(501, "MERGED");
    w.put("pending-stacks.txt", "501|/wt/a:520:336:a");
    run(script("pending-stacks.sh"), [], w.env);
    assert.deepEqual(w.lines("cr-wait.txt"), ["/wt/a:520:336:a"]);
    assert.deepEqual(w.lines("pending-stacks.txt"), []);
  });

  it("refuses a cr-wait.txt that is a link, writing through nothing", () => {
    const w = world("pending-link");
    w.setState(501, "MERGED");
    w.put("pending-stacks.txt", "501|/wt/a:520:336:a\n");
    const target = join(w.home, "elsewhere.txt"); writeFileSync(target, "");
    symlinkSync(target, join(w.state, "cr-wait.txt"));
    const r = run(script("pending-stacks.sh"), [], w.env);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /is a link: nothing changed/);
    assert.equal(readFileSync(target, "utf8"), "");
    assert.deepEqual(w.lines("pending-stacks.txt"), ["501|/wt/a:520:336:a"]);
  });

  it("refuses a state folder that is a link", () => {
    const w = world("pending-dirlink");
    const real = join(w.home, "real-state"); mkdirSync(real, { mode: 0o700 });
    writeFileSync(join(real, "pending-stacks.txt"), "501|/wt/a:520:336:a\n");
    const linked = join(w.home, "linked-state"); symlinkSync(real, linked);
    const r = run(script("pending-stacks.sh"), [], { ...w.env, LEAD_STATE: linked });
    assert.notEqual(r.status, 0);
    assert.equal(existsSync(join(real, "cr-wait.txt")), false);
  });

  it("keeps the line, and does not say queued, when the append fails", () => {
    const w = world("pending-append");
    w.setState(501, "MERGED");
    w.put("pending-stacks.txt", "501|/wt/a:520:336:a\n");
    mkdirSync(join(w.state, "cr-wait.txt"));
    const r = run(script("pending-stacks.sh"), [], w.env);
    assert.doesNotMatch(r.out, /queued: /);
    assert.deepEqual(w.lines("pending-stacks.txt"), ["501|/wt/a:520:336:a"]);
  });
});

describe("done-check.sh", () => {
  /** A stand-in helper: a script named claude run as `claude -p ...` with its working folder in `cwd`. */
  function helper(w, cwd, ...extra) {
    mkdirSync(cwd, { recursive: true });
    sh(join(w.bin, "claude"), "sleep 30");
    return spawn("bash", [join(w.bin, "claude"), "-p", ...extra], { cwd, stdio: "ignore" });
  }
  const ready = async () => sleepMs(400);

  it("is DONE only when the pull requests merged, nothing waits and no listed helper runs", async () => {
    const w = world("done");
    w.put("mine.txt", "501\n502\n");
    w.put("mine-worktrees.txt", "cc-item343-pins\n");
    w.setState(501, "MERGED"); w.setState(502, "OPEN");
    let r = run(script("done-check.sh"), [], w.env);
    assert.equal(r.status, 1);
    assert.match(r.out, /open: #502 \| pending stacks: 0 \| running: none/);
    w.setState(502, "MERGED");
    w.put("pending-stacks.txt", "501|/wt/x:1:1:x\n");
    r = run(script("done-check.sh"), [], w.env);
    assert.match(r.out, /pending stacks: 1/);
    w.put("pending-stacks.txt", "");
    r = run(script("done-check.sh"), [], w.env);
    assert.equal(r.out.trim(), "DONE");
    assert.equal(r.status, 0);
  });

  it("finds a listed helper, resumed with --resume too, and ignores one in another worktree", async () => {
    const w = world("done-run");
    w.put("mine.txt", "501\n"); w.setState(501, "MERGED");
    w.put("mine-worktrees.txt", "/somewhere/cc-item343-pins\n");
    const other = helper(w, join(w.home, "cc-item900-other"));
    const resumed = helper(w, join(w.home, "cc-item343-pins"), "--resume", "abc123", "--model", "opus");
    try {
      await ready();
      const r = run(script("done-check.sh"), [], w.env);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /running: cc-item343-pins/);
      assert.doesNotMatch(r.out, /cc-item900/);
      resumed.kill();
      await sleepMs(300);
      assert.equal(run(script("done-check.sh"), [], w.env).out.trim(), "DONE");
    } finally { other.kill(); resumed.kill(); }
  });

  it("counts a final pull request line with no newline", () => {
    const w = world("done-nonl");
    w.put("mine.txt", "456"); w.setState(456, "OPEN");
    const r = run(script("done-check.sh"), [], w.env);
    assert.equal(r.status, 1);
    assert.match(r.out, /open: #456/);
  });

  it("finds a helper whose listed worktree path ends in a slash", async () => {
    const w = world("done-slash");
    w.put("mine.txt", "501\n"); w.setState(501, "MERGED");
    w.put("mine-worktrees.txt", "/somewhere/cc-item343-pins/\n");
    const h = helper(w, join(w.home, "cc-item343-pins"));
    try {
      await ready();
      const r = run(script("done-check.sh"), [], w.env);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /running: cc-item343-pins/);
    } finally { h.kill(); }
  });

  it("is never DONE with no pull requests listed", () => {
    const w = world("done-empty");
    const r = run(script("done-check.sh"), [], w.env);
    assert.equal(r.status, 1);
    assert.match(r.out, /not DONE/);
  });
});

describe("heartbeat.sh", () => {
  it("ends early when one of my pull requests is newly held, and prints the picture", () => {
    const w = world("heartbeat");
    w.put("mine.txt", "501\n502\n"); w.put("merge-held.txt", "/wt/z:777:9:not mine\n");
    w.put("merge-queue.txt", "/wt/q:503:12:queued first\n");
    w.setState(501, "OPEN", "Mobile Home"); w.setState(502, "MERGED", "Chat");
    // A stand-in sleep: its second call holds #502, so the wait must end there, not after 50 minutes.
    sh(join(w.bin, "sleep"), `d=$(dirname "$0"); n=$(cat "$d/slept" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "$d/slept"
[ $n = 2 ] && echo "/wt/y:502:8:red twice" >> "${w.state}/merge-held.txt"; exit 0`);
    const r = run(script("heartbeat.sh"), ["50"], w.env);
    assert.equal(r.status, 0, r.out);
    assert.equal(readFileSync(join(w.bin, "slept"), "utf8").trim(), "2");
    assert.match(r.out, /ended early/);
    assert.match(r.out, /== held \(mine\)\n\/wt\/y:502:8:red twice\n/);
    assert.doesNotMatch(r.out, /777/);
    assert.match(r.out, /#501 OPEN Mobile Home/);
    assert.match(r.out, /== helpers by account/);
    assert.match(r.out, /== queue head\n503:12:queued first/);
  });

  it("prints a last pull request line that has no newline", () => {
    const w = world("heartbeat-nonl");
    w.put("mine.txt", "501"); w.setState(501, "OPEN", "Mobile Home");
    sh(join(w.bin, "sleep"), "exit 0");
    const r = run(script("heartbeat.sh"), ["1"], w.env);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /#501 OPEN Mobile Home/);
  });

  it("matches the pull request field only, not an item id that equals another's number", () => {
    const w = world("heartbeat-field");
    w.put("mine.txt", "501\n"); w.setState(501, "OPEN");
    w.put("merge-held.txt", "/wt/other:700:501:an unrelated hold\n/wt/mine:501:9:mine\n");
    sh(join(w.bin, "sleep"), "exit 0");
    const r = run(script("heartbeat.sh"), ["1"], w.env);
    assert.match(r.out, /== held \(mine\)\n\/wt\/mine:501:9:mine\n== my PRs/);
  });

  it("ends early when one hold is cleared and another set between two polls", () => {
    const w = world("heartbeat-swap");
    w.put("mine.txt", "501\n502\n"); w.setState(501, "OPEN"); w.setState(502, "OPEN");
    w.put("merge-held.txt", "/wt/a:501:1:first\n");
    sh(join(w.bin, "sleep"), `d=$(dirname "$0"); n=$(cat "$d/slept" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "$d/slept"
[ $n = 2 ] && echo "/wt/b:502:2:second" > "${w.state}/merge-held.txt"; exit 0`);
    const r = run(script("heartbeat.sh"), ["50"], w.env);
    assert.match(r.out, /ended early/);
  });

  it("ends early when a hold is set, cleared and set again, and not for one held all along", () => {
    const w = world("heartbeat-again");
    w.put("mine.txt", "501\n"); w.setState(501, "OPEN");
    w.put("merge-held.txt", "/wt/a:501:1:first\n");
    // Call 2 clears the hold and call 3 sets it again: the third poll must end the wait, though 501 was held at the start.
    sh(join(w.bin, "sleep"), `d=$(dirname "$0"); n=$(cat "$d/slept" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "$d/slept"
[ $n = 2 ] && : > "${w.state}/merge-held.txt"
[ $n = 3 ] && echo "/wt/a:501:1:again" > "${w.state}/merge-held.txt"; exit 0`);
    const r = run(script("heartbeat.sh"), ["50"], w.env);
    assert.match(r.out, /ended early/);
    assert.equal(readFileSync(join(w.bin, "slept"), "utf8").trim(), "3");

    const calm = world("heartbeat-steady");
    calm.put("mine.txt", "501\n"); calm.setState(501, "OPEN");
    calm.put("merge-held.txt", "/wt/a:501:1:first\n");
    sh(join(calm.bin, "sleep"), `d=$(dirname "$0"); echo x >> "$d/slept"; exit 0`);
    const r2 = run(script("heartbeat.sh"), ["6"], calm.env);
    assert.doesNotMatch(r2.out, /ended early/);
    assert.equal(readFileSync(join(calm.bin, "slept"), "utf8").split("\n").filter(Boolean).length, 6);
  });

  it("waits the whole time when nothing is held", () => {
    const w = world("heartbeat-calm");
    w.put("mine.txt", "501\n"); w.setState(501, "OPEN");
    w.put("pending-stacks.txt", "501|/wt/x:1:1:x\n");
    sh(join(w.bin, "sleep"), `d=$(dirname "$0"); echo x >> "$d/slept"; exit 0`);
    const r = run(script("heartbeat.sh"), ["10"], w.env);
    assert.equal(readFileSync(join(w.bin, "slept"), "utf8").split("\n").filter(Boolean).length, 10);
    assert.doesNotMatch(r.out, /ended early/);
  });
});

describe("watch-any.sh", () => {
  it("prints the report of each ended helper only, and the session id of an error", async () => {
    const w = world("watch");
    mkdirSync(join(w.state, "claude"), { recursive: true });
    writeFileSync(join(w.state, "claude", "item1.json"), JSON.stringify({ is_error: false, result: "built it", session_id: "s1" }));
    writeFileSync(join(w.state, "claude", "item2.json"), JSON.stringify({ is_error: true, result: "usage limit reached", session_id: "s2" }));
    const running = spawn("sleep", ["30"], { stdio: "ignore" });
    const dead1 = spawn("true"); const dead2 = spawn("true");
    await sleepMs(300);
    try {
      const r = run(script("watch-any.sh"), [`${dead1.pid}:item1`, `${dead2.pid}:item2`, `${running.pid}:item3`, `${dead2.pid}:item4`], { ...w.env, WATCH_TICK: "0.1" });
      assert.match(r.out, /===== item1\nok\nsession: s1\nbuilt it/);
      assert.match(r.out, /===== item2\nERROR\nsession: s2\nusage limit reached/);
      assert.match(r.out, /===== item4\nno report/);
      assert.doesNotMatch(r.out, /item3/);
    } finally { running.kill(); }
  });

  it("refuses an argument that is not pid:name", () => {
    const w = world("watch-bad");
    const r = run(script("watch-any.sh"), ["nonsense"], w.env);
    assert.equal(r.status, 2);
  });
});

describe("launch-helper.sh", () => {
  /** A clone of a bare origin holding alpha and three branches; f.txt is changed differently by feat/a and feat/b. */
  function repo(name) {
    const w = world(name);
    const origin = join(w.home, "origin.git"), clone = join(w.home, "clone");
    git(w.env, w.home, "init", "-q", "--bare", origin);
    git(w.env, w.home, "clone", "-q", origin, clone);
    writeFileSync(join(clone, "f.txt"), "base\n"); git(w.env, clone, "add", "."); git(w.env, clone, "commit", "-q", "-m", "base");
    git(w.env, clone, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    for (const [branch, file, text] of [["feat/a", "f.txt", "from a\n"], ["feat/b", "f.txt", "from b\n"], ["feat/ok", "ok.txt", "ok\n"]]) {
      git(w.env, clone, "checkout", "-q", "-B", branch, "origin/alpha");
      writeFileSync(join(clone, file), text); git(w.env, clone, "add", "."); git(w.env, clone, "commit", "-q", "-m", branch);
      git(w.env, clone, "push", "-q", "origin", branch);
    }
    sh(join(w.bin, "start-item"), `git -C "${clone}" fetch -q origin
git -C "${clone}" worktree add -q "${w.home}/wt-$1-$2" -b "$3" origin/alpha
echo "${w.home}/wt-$1-$2"`);
    sh(join(w.bin, "claude-run"), `printf '%s\\n' "$@" > "${w.home}/claude-run.args"`);
    const part = join(w.home, "part.md"); writeFileSync(part, "# Item 7: a thing\n\nBuild the thing.\n");
    const env = { ...w.env, LEAD_START_ITEM: join(w.bin, "start-item"), CLAUDE_RUN: join(w.bin, "claude-run"), MANUT_CLONE: clone, LAUNCH_SKIP_INSTALL: "1" };
    const launch = (...extra) => run(script("launch-helper.sh"), ["--item", "7", "--name", "thing", "--branch", "feat/thing", "--part", part,
      "--account", "/home/x/.claude-acct", "--model", "opus", "--title", "[7] A thing & more", ...extra], env);
    return { ...w, clone, launch, brief: () => readFileSync(join(w.state, "briefs", "7-thing.md"), "utf8"), wt: join(w.home, "wt-7-thing") };
  }
  const started = async (w) => { for (let i = 0; i < 50 && !existsSync(join(w.home, "claude-run.args")); i++) await sleepMs(100); return readFileSync(join(w.home, "claude-run.args"), "utf8").split("\n"); };

  it("merges the bases, writes the brief and starts the helper on the account and model", async () => {
    const w = repo("launch-ok");
    const r = w.launch("--base", "feat/ok");
    assert.equal(r.status, 0, r.out);
    assert.equal(readFileSync(join(w.wt, "ok.txt"), "utf8"), "ok\n");
    const brief = w.brief();
    assert.match(brief, /^# Item 7: a thing/);
    assert.match(brief, /Your worktree is `[^`]*wt-7-thing`, branch `feat\/thing`/);
    assert.match(brief, /stacked on: feat\/ok/);
    assert.match(brief, /open-pr\.sh feat\/thing <issue number> '\[7\] A thing & more' <body file>/);
    assert.doesNotMatch(brief, /The merges|@[A-Z]+@/);
    const args = await started(w);
    assert.deepEqual(args.slice(0, 5), [w.wt, join(w.state, "briefs", "7-thing.md"), "item7", "/home/x/.claude-acct", "opus"]);
  });

  it("aborts a conflicting merge, leaves the worktree clean and names the files in the brief", async () => {
    const w = repo("launch-conflict");
    const r = w.launch("--base", "feat/a", "--base", "feat/b");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /merge of feat\/b conflicted/);
    assert.equal(git(w.env, w.wt, "status", "--porcelain"), "");
    assert.equal(existsSync(join(w.clone, ".git", "worktrees", "wt-7-thing", "MERGE_HEAD")), false);
    assert.equal(readFileSync(join(w.wt, "f.txt"), "utf8"), "from a\n");
    const brief = w.brief();
    assert.match(brief, /## The merges/);
    assert.match(brief, /Merging `origin\/feat\/b` conflicted in these files:\n- `f.txt`/);
    assert.doesNotMatch(brief, /Merging `origin\/feat\/a`/);
    await started(w);
  });

  it("renders a title with quotes as one shell argument", async () => {
    const w = repo("launch-quotes");
    const title = `[7] Add "Ask first" and it's done`;
    const r = w.launch("--title", title);
    assert.equal(r.status, 0, r.out);
    const cmd = w.brief().match(/`\.claude\/skills\/lead-merge\/scripts\/open-pr\.sh ([^`]*)`/)[1]
      .replace("<issue number>", "1").replace("<body file>", "body.md");
    const argv = spawnSync("bash", ["-c", `printf '%s\\n' ${cmd}`], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    assert.deepEqual(argv, ["feat/thing", "1", title, "body.md"]);
    await started(w);
  });

  it("refuses a title with a newline before making a worktree or a brief", () => {
    const w = repo("launch-newline");
    const r = w.launch("--title", "[7] first\nsecond");
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /newline/);
    assert.equal(existsSync(w.wt), false);
    assert.equal(existsSync(join(w.state, "briefs", "7-thing.md")), false);
  });

  it("refuses a base that is not pushed, before making a worktree", () => {
    const w = repo("launch-unpushed");
    const r = w.launch("--base", "feat/nope");
    assert.equal(r.status, 1);
    assert.match(r.out, /feat\/nope is not pushed yet/);
    assert.equal(existsSync(w.wt), false);
  });

  it("refuses a briefs folder that is a symlink, starting no helper", () => {
    const w = repo("launch-symlink");
    const elsewhere = join(w.home, "elsewhere"); mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(w.state, "briefs"));
    const r = w.launch("--base", "feat/ok");
    assert.equal(r.status, 1); assert.match(r.out, /not this user's own, mode 700/);
    assert.equal(existsSync(join(elsewhere, "7-thing.md")), false);
    assert.equal(existsSync(join(w.home, "claude-run.args")), false);
  });

  it("is executable in git, so the command in SKILL.md runs in a fresh checkout", () => {
    for (const f of ["launch-helper.sh", "pending-stacks.sh", "heartbeat.sh", "done-check.sh", "watch-any.sh"]) {
      assert.ok(statSync(script(f)).mode & 0o100, `${f} is not executable`);
    }
  });

  it("needs its arguments", () => {
    const w = repo("launch-usage");
    assert.equal(run(script("launch-helper.sh"), ["--item", "7"], w.env).status, 2);
  });
});
