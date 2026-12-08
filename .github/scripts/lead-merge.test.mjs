// Tests for the lead's merge on CI (.claude/skills/lead-merge/scripts/ci-wait.sh and finish-item.sh --ci), run by
// `node --test` (the root `pnpm test` does, and CI's Desktop tests job). The lead merges an item when CI is green on the
// exact commit that merges, so the rules that keep it exact are pinned: only a push's or a person's run counts, a failed
// or cancelled job refuses, and a commit that moved, was never pushed, or is not on top of the lead's branch never merges.
// They run against local repositories and a stand-in `gh`; nothing reaches GitHub.
//
// The rules of the item's pull request (one per ticket, the owner, 2 Dec 2026) are tested beside the scripts, in
// .claude/skills/lead-merge/scripts/item-pr.test.mjs, and imported here, so everything that runs this file (the root
// `pnpm test`, CI's Desktop tests job and gate.sh) runs them too, with no change to those lists: a change to
// package.json or ci.yml would run every CI job.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { pullRequest, setOpen, standInGh } from "../../.claude/skills/lead-merge/scripts/stand-in-gh.mjs";
import "../../.claude/skills/lead-merge/scripts/item-pr.test.mjs";
// The merge queue's CI step (item 299b), tested beside its script for the same reason.
import "../../.claude/skills/lead-merge/scripts/merge-queue.test.mjs";
// The orchestrator's skills (5 Dec 2026): their tests live beside their scripts and run here, with the lead's.
import "../../.claude/skills/stacked-items/scripts/stacked-items.test.mjs";
import "../../.claude/skills/qa-pass/scripts/qa-pass.test.mjs";
import "../../.claude/skills/codex-review/scripts/codex-review.test.mjs";
import "../../.claude/skills/coderabbit-standard/scripts/coderabbit-standard.test.mjs";

const scripts = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".claude", "skills", "lead-merge", "scripts");
const scratch = mkdtempSync(join(tmpdir(), "lead-merge-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Git with a fixed author and no config of the machine's (signing, hooks), as the scripts see it under a test HOME. */
const gitEnv = (home) => ({
  ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GH_TOKEN: "made-up", GIT_CONFIG_GLOBAL: "/dev/null",
});
const git = (env, cwd, ...args) => execFileSync("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env, encoding: "utf8" }).trim();
const commit = (env, cwd, file, text) => {
  writeFileSync(join(cwd, file), text);
  git(env, cwd, "add", file);
  git(env, cwd, "commit", "-q", "-m", `change ${file}`);
  return git(env, cwd, "rev-parse", "HEAD");
};
/** Commits scripts that may run, each at its path, in one commit. */
const commitScripts = (env, cwd, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
    chmodSync(join(cwd, path), 0o755);
    git(env, cwd, "add", path);
  }
  git(env, cwd, "commit", "-q", "-m", "scripts");
  return git(env, cwd, "rev-parse", "HEAD");
};

/** A stand-in gh that answers `run list`, `run view` and the unfiltered `api .../actions/runs` from JSON files in `dir`
 *  (the last one empty unless a test writes `api-runs.json`), applying --jq with jq as gh does, and writes each call's
 *  arguments to `calls`, one line a call. */
function fakeGh(dir) {
  mkdirSync(dir, { recursive: true });
  const gh = join(dir, "gh");
  writeFileSync(gh, `#!/bin/bash
printf '%s\\n' "$*" >> "${dir}/calls"
case "$1 $2" in
  "auth token") exit 1 ;;
  "run list") data="${dir}/runs.json" ;;
  "run view") data="${dir}/run-$3.json" ;;
  "api repos/"*"/actions/runs?"*) data="${dir}/api-runs.json"; [ -f "$data" ] || printf '%s' '{"workflow_runs":[]}' > "$data" ;;
  *) echo "unexpected gh $*" >&2; exit 3 ;;
esac
while [ $# -gt 0 ]; do if [ "$1" = "--jq" ]; then jq -r "$2" < "$data"; exit; fi; shift; done
cat "$data"
`);
  chmodSync(gh, 0o755);
  return dir;
}

describe("ci-wait.sh", () => {
  const home = join(scratch, "wait-home");
  mkdirSync(home, { recursive: true });
  const env = gitEnv(home);
  const origin = join(scratch, "wait-origin.git");
  git(env, scratch, "init", "-q", "--bare", origin);
  const work = join(scratch, "wait-work");
  git(env, scratch, "clone", "-q", origin, work);
  const sha = commit(env, work, "a.txt", "one\n");
  git(env, work, "push", "-q", "origin", "HEAD:refs/heads/feat/x");
  const job = (name, conclusion) => ({ name, status: "completed", conclusion, startedAt: "2026-11-26T09:00:00Z", completedAt: "2026-11-26T09:07:30Z" });

  function wait(runs, views, ...args) {
    const dir = fakeGh(join(scratch, `gh-${Math.random().toString(36).slice(2)}`));
    writeFileSync(join(dir, "runs.json"), JSON.stringify(runs));
    if (views.unfiltered) writeFileSync(join(dir, "api-runs.json"), JSON.stringify({ workflow_runs: views.unfiltered }));
    for (const [id, view] of Object.entries(views)) if (id !== "unfiltered") writeFileSync(join(dir, `run-${id}.json`), JSON.stringify(view));
    const out = spawnSync("bash", [join(scripts, "ci-wait.sh"), "feat/x", ...args], {
      env: { ...env, PATH: `${dir}:${process.env.PATH}`, CI_WAIT_REMOTE: origin, CI_WAIT_POLL: "0", CI_WAIT_TRIES: "1", CI_WAIT_MINUTES: "0" },
      encoding: "utf8",
    });
    return { status: out.status, out: out.stdout + out.stderr };
  }

  it("reads exactly the branch's ref, never another whose name ends in it", () => {
    // git ls-remote matches the end of a ref (CodeRabbit on #150, 2 Dec 2026): refs/heads/feat/gone would also match
    // refs/heads/archive/refs/heads/feat/gone, and stand for a branch that is not on GitHub.
    git(env, work, "push", "-q", "origin", "HEAD:refs/heads/archive/refs/heads/feat/gone");
    const dir = fakeGh(join(scratch, "gh-archive"));
    writeFileSync(join(dir, "runs.json"), JSON.stringify([{ databaseId: 7, event: "push" }]));
    const out = spawnSync("bash", [join(scripts, "ci-wait.sh"), "feat/gone"], {
      env: { ...env, PATH: `${dir}:${process.env.PATH}`, CI_WAIT_REMOTE: origin, CI_WAIT_POLL: "0", CI_WAIT_TRIES: "1", CI_WAIT_MINUTES: "0" },
      encoding: "utf8",
    });
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(out.stdout + out.stderr, "feat/gone is not on GitHub: push it first\n");
  });

  it("passes when every job that ran passed, a skipped one included, and prints each job", () => {
    const { status, out } = wait([{ databaseId: 7, event: "push" }],
      { 7: { status: "completed", conclusion: "success", jobs: [job("What changed", "success"), job("Desktop Rust (macos-latest)", "skipped"), job("Typecheck", "success")] } });
    assert.equal(status, 0, out);
    assert.match(out, new RegExp(`CI for feat/x at ${sha.slice(0, 7)}`));
    assert.match(out, /success\tTypecheck\t7m 30s/);
    assert.match(out, /skipped\tDesktop Rust \(macos-latest\)\n/);
    assert.match(out, /green: every job that ran passed/);
  });

  it("refuses a run with a failed or cancelled job, or one that ended cancelled", () => {
    const failed = wait([{ databaseId: 8, event: "push" }], { 8: { status: "completed", conclusion: "failure", jobs: [job("Desktop Playwright (shard 3 of 8)", "failure")] } });
    assert.equal(failed.status, 1);
    assert.match(failed.out, /not green on .*the run ended as failure/);
    // A job cancelled inside a run GitHub still calls a success is not a pass either.
    const cancelledJob = wait([{ databaseId: 9, event: "push" }], { 9: { status: "completed", conclusion: "success", jobs: [job("Typecheck", "cancelled")] } });
    assert.equal(cancelledJob.status, 1);
    assert.match(cancelledJob.out, /a job did not pass/);
  });

  it("counts a push's or a person's run only, never a pull request's, which skips every job", () => {
    const onlyPr = wait([{ databaseId: 10, event: "pull_request" }], { 10: { status: "completed", conclusion: "success", jobs: [] } });
    assert.equal(onlyPr.status, 2);
    assert.match(onlyPr.out, /no CI run of .* on feat\/x yet/);
    // Which branches a push runs CI on is ci.yml's list, which alpha joins with row 195, so the message names the file
    // rather than a copy that can be wrong, and says how to start a run by hand.
    assert.match(onlyPr.out, /\.github\/workflows\/ci\.yml lists under push; for any other, start one by hand:\ngh workflow run ci\.yml --ref feat\/x\n/);
    assert.match(onlyPr.out, /after 1 looks in GitHub's filtered and unfiltered run listings/);
    assert.doesNotMatch(onlyPr.out, /alpha/);
    const byHand = wait([{ databaseId: 11, event: "pull_request" }, { databaseId: 12, event: "workflow_dispatch" }],
      { 12: { status: "completed", conclusion: "success", jobs: [job("Typecheck", "success")] } });
    assert.equal(byHand.status, 0, byHand.out);
    assert.match(byHand.out, /run 12:/);
  });

  // GitHub's listings filtered by branch or commit lagged minutes behind a busy queue on 2 Dec 2026 (row 196a): 99d's
  // green push run was missing from them while the unfiltered listing had it, and ci-wait.sh gave up on a run that existed.
  const listed = (over) => ({ id: 20, event: "push", path: ".github/workflows/ci.yml", head_branch: "feat/x", head_sha: sha, ...over });
  it("finds a run only GitHub's unfiltered listing has yet, matched on workflow, branch, commit and event", () => {
    const found = wait([], { unfiltered: [listed({})], 20: { status: "completed", conclusion: "success", jobs: [job("Typecheck", "success")] } });
    assert.equal(found.status, 0, found.out);
    assert.match(found.out, /run 20:/);
  });

  it("never takes another branch's, another commit's, another workflow's or a pull request's run from the unfiltered listing", () => {
    for (const other of [{ head_branch: "feat/y" }, { head_sha: "e".repeat(40) }, { path: ".github/workflows/codeql.yml" }, { event: "pull_request" }]) {
      const out = wait([], { unfiltered: [listed({ id: 21, ...other })], 21: { status: "completed", conclusion: "success", jobs: [] } });
      assert.equal(out.status, 2, `${JSON.stringify(other)}: ${out.out}`);
      assert.match(out.out, /no CI run of .* on feat\/x yet/);
    }
  });

  it("refuses a commit that is not the branch's head on GitHub, and gives up on a run that does not finish", () => {
    const other = wait([], {}, "f".repeat(40));
    assert.equal(other.status, 2);
    assert.match(other.out, /feat\/x on GitHub is at .*, not fffffff: push the commit you mean to merge/);
    const slow = wait([{ databaseId: 13, event: "push" }], { 13: { status: "in_progress", conclusion: null, jobs: [] } });
    assert.equal(slow.status, 2);
    assert.match(slow.out, /did not finish in 0 minutes/);
  });
});

describe("finish-item.sh --ci", () => {
  /** A clone with the lead's worktree and an item's worktree where the scripts expect them, under a HOME of its own,
   *  and the script beside a stand-in ci-wait.sh that answers `verdict` (and may push while it "waits"). */
  function world(name) {
    const home = join(scratch, name);
    const env = gitEnv(home);
    const origin = join(home, "origin.git");
    mkdirSync(home, { recursive: true });
    git(env, home, "init", "-q", "--bare", origin);
    const repo = join(home, "Developer", "manut-ai");
    git(env, home, "clone", "-q", origin, repo);
    commit(env, repo, "base.txt", "base\n");
    // A stand-in for the item's port script (.paradev/ports.test.mjs tests the real one), noting each call.
    commitScripts(env, repo, { ".paradev/ports.sh": `#!/bin/bash\necho "ports $1" >> "${home}/ports-ran"\n` });
    git(env, repo, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    const lead = join(home, ".t3", "worktrees", "manut-ai", "t3-0c461873-e8dd6bc2489b4766");
    git(env, repo, "worktree", "add", "-q", "-b", "feat/continue-alpha", lead, "HEAD");
    const item = join(home, ".t3", "worktrees", "manut-ai", "cc-item1-x");
    git(env, repo, "worktree", "add", "-q", "-b", "feat/x", item, "feat/continue-alpha");
    const head = commit(env, item, "item.txt", "item\n");
    git(env, item, "push", "-q", "-u", "origin", "feat/x");
    const bin = join(home, "scripts");
    mkdirSync(bin);
    for (const f of ["finish-item.sh", "item-pr.sh"]) copyFileSync(join(scripts, f), join(bin, f));
    // The item's one open pull request, into alpha at its head, as a stand-in gh answers it (item-pr.test.mjs
    // tests what finish-item.sh does without one).
    const gh = standInGh(join(home, "gh"));
    setOpen(gh, [pullRequest({ sha: head })]);
    writeFileSync(join(bin, "ci-wait.sh"), `#!/bin/bash
echo "$@" >> "${bin}/asked"
[ -n "\${WAIT_PUSHES:-}" ] && ( cd "${item}" && echo more > late.txt && git add late.txt && git commit -q -m late && git push -q origin feat/x )
[ -n "\${WAIT_SWITCHES:-}" ] && git -C "${lead}" checkout -q -b elsewhere
[ -n "\${WAIT_DIRTIES:-}" ] && echo stray > "${lead}/stray.txt"
exit "\${WAIT_VERDICT:-0}"
`);
    chmodSync(join(bin, "ci-wait.sh"), 0o755);
    const message = join(home, "message");
    writeFileSync(message, "Merge item 1\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n");
    // The lead's worktree is named each time (LEAD_WORKTREE); `extra` may take it away or point it elsewhere, and `at`
    // may hand the script another folder as the item's.
    const finish = (extra = {}, ...args) => {
      const at = extra.ITEM ?? item;
      const out = spawnSync("bash", [join(bin, "finish-item.sh"), ...args, at, message], { env: { ...env, PATH: `${gh}:${process.env.PATH}`, LEAD_WORKTREE: lead, ...extra }, encoding: "utf8" });
      return { status: out.status, out: out.stdout + out.stderr };
    };
    const asked = () => (existsSync(join(bin, "asked")) ? readFileSync(join(bin, "asked"), "utf8") : "");
    const leadHead = () => git(env, lead, "rev-parse", "HEAD");
    const portsRan = () => (existsSync(join(home, "ports-ran")) ? readFileSync(join(home, "ports-ran"), "utf8") : "");
    return { env, repo, lead, item, head, gh, finish, asked, leadHead, portsRan };
  }

  it("merges the exact commit CI passed, then removes the item's worktree and local branch, keeping it on GitHub", () => {
    const w = world("green");
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 0, out);
    assert.equal(w.asked(), `feat/x ${w.head}\n`);
    assert.equal(git(w.env, w.lead, "rev-parse", "HEAD^2"), w.head);
    assert.equal(git(w.env, w.lead, "rev-parse", "HEAD^1"), before);
    assert.ok(!existsSync(w.item));
    // The worktree's port slot went back before the worktree went.
    assert.equal(w.portsRan(), "ports release\n");
    assert.equal(git(w.env, w.repo, "branch", "--list", "feat/x"), "");
    // Deleting an open pull request's branch closes it unmerged, so the branch stays on GitHub until the lead's push has
    // GitHub mark the pull request merged; delete-merged.sh deletes it then (item-pr.test.mjs).
    assert.notEqual(git(w.env, w.repo, "ls-remote", "origin", "refs/heads/feat/x"), "");
  });

  it("merges nothing when CI is not green", () => {
    const w = world("red");
    const before = w.leadHead();
    const { status, out } = w.finish({ WAIT_VERDICT: "1" }, "--ci");
    assert.equal(status, 1);
    assert.match(out, /CI is not green on .*: nothing merged/);
    assert.equal(w.leadHead(), before);
    assert.ok(existsSync(w.item));
    assert.equal(w.portsRan(), "");
  });

  it("refuses a head GitHub does not have, so CI checks the commit that merges", () => {
    const w = world("unpushed");
    commit(w.env, w.item, "later.txt", "later\n");
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /GitHub has feat\/x at .*, the worktree at .*: push it/);
    assert.equal(w.asked(), "");
  });

  it("refuses a head other than the one the merge queue's CodeRabbit check passed (EXPECT_HEAD), however green", () => {
    const w = world("expect-head");
    const before = w.leadHead();
    // A later commit, pushed and shown as the pull request's head, whose CI would pass: only EXPECT_HEAD stops it.
    const late = commit(w.env, w.item, "late.txt", "late\n");
    git(w.env, w.item, "push", "-q", "origin", "feat/x");
    setOpen(w.gh, [pullRequest({ sha: late })]);
    const { status, out } = w.finish({ EXPECT_HEAD: w.head }, "--ci");
    assert.equal(status, 75, "75 is the queue's word for a branch that moved after its head was picked: stay queued, do not hold");
    assert.match(out, new RegExp(`feat/x moved to ${late.slice(0, 7)} after the queue checked ${w.head.slice(0, 7)}: nothing merged`));
    assert.equal(w.asked(), "", "refused before CI was asked");
    assert.equal(w.leadHead(), before);
    // The head it checked merges.
    const v = world("expect-head-same");
    const same = v.finish({ EXPECT_HEAD: v.head }, "--ci");
    assert.equal(same.status, 0, same.out);
    assert.equal(git(v.env, v.lead, "rev-parse", "HEAD^2"), v.head);
  });

  it("refuses when the branch moved on GitHub while CI ran", () => {
    const w = world("moved");
    const before = w.leadHead();
    const { status, out } = w.finish({ WAIT_PUSHES: "1" }, "--ci");
    assert.equal(status, 75, "the item's own branch moving is 75: the queue keeps it queued for its next pass, never held");
    assert.match(out, /moved (here|on GitHub) while CI ran: nothing merged/);
    assert.equal(w.leadHead(), before);
  });

  it("refuses an item that does not hold the lead's newest commit, before asking CI", () => {
    const w = world("behind");
    commit(w.env, w.lead, "lead.txt", "lead moved\n");
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /merge feat\/continue-alpha into feat\/x, push, and let CI \(or the gate\) check it again first/);
    assert.equal(w.asked(), "");
  });

  it("refuses without the lead's worktree named, merging and removing nothing", () => {
    const w = world("no-lead");
    const before = w.leadHead();
    const unset = w.finish({ LEAD_WORKTREE: "" }, "--ci");
    assert.equal(unset.status, 1);
    assert.match(unset.out, /set LEAD_WORKTREE to the lead's worktree/);
    const gone = w.finish({ LEAD_WORKTREE: join(w.repo, "no-such-folder") }, "--ci");
    assert.equal(gone.status, 1);
    assert.match(gone.out, /set LEAD_WORKTREE/);
    assert.equal(w.asked(), "");
    assert.equal(w.leadHead(), before);
    assert.ok(existsSync(w.item));
  });

  it("never takes the lead's own worktree as the item, so it is never removed", () => {
    const w = world("lead-as-item");
    const before = w.leadHead();
    const { status, out } = w.finish({ ITEM: w.lead }, "--ci");
    assert.equal(status, 1);
    assert.match(out, /the item's worktree is the lead's: nothing merged or removed/);
    assert.equal(w.asked(), "");
    assert.ok(existsSync(w.lead));
    assert.equal(w.leadHead(), before);
  });

  it("never merges or deletes main or a pilot branch, even from a helper's worktree", () => {
    const w = world("pilot-branch");
    const other = join(dirname(w.item), "cc-item2-y");
    git(w.env, w.repo, "worktree", "add", "-q", "-b", "pilot/week-2", other, "feat/continue-alpha");
    commit(w.env, other, "p.txt", "p\n");
    git(w.env, other, "push", "-q", "-u", "origin", "pilot/week-2");
    const before = w.leadHead();
    const { status, out } = w.finish({ ITEM: other }, "--ci");
    assert.equal(status, 1);
    assert.match(out, /pilot\/week-2 is not an item branch: nothing merged or removed/);
    assert.equal(w.asked(), "");
    assert.ok(existsSync(other));
    assert.notEqual(git(w.env, w.repo, "ls-remote", "origin", "refs/heads/pilot/week-2"), "");
    assert.equal(w.leadHead(), before);
  });

  it("refuses a lead worktree on main or a detached head, before asking CI, merging and removing nothing", () => {
    const m = world("lead-on-main");
    const main = git(m.env, m.repo, "rev-parse", "main");
    git(m.env, m.lead, "checkout", "-q", "--ignore-other-worktrees", "main");
    const onMain = m.finish({}, "--ci");
    assert.equal(onMain.status, 1);
    assert.match(onMain.out, /the lead's worktree is on main, which only the owner merges to: nothing merged or removed/);
    assert.equal(git(m.env, m.repo, "rev-parse", "main"), main);
    const d = world("lead-detached");
    git(d.env, d.lead, "checkout", "-q", "--detach");
    const before = d.leadHead();
    const detached = d.finish({}, "--ci");
    assert.equal(detached.status, 1);
    assert.match(detached.out, /the lead's worktree is not on a branch \(a detached head\): nothing merged or removed/);
    assert.equal(d.leadHead(), before);
    for (const w of [m, d]) {
      assert.equal(w.asked(), "");
      assert.ok(existsSync(w.item));
      assert.notEqual(git(w.env, w.repo, "ls-remote", "origin", "refs/heads/feat/x"), "");
    }
  });

  it("checks the lead's worktree again right before merging: still on its branch and clean after CI's wait", () => {
    const s = world("lead-switched");
    const branchBefore = git(s.env, s.lead, "rev-parse", "feat/continue-alpha");
    const switched = s.finish({ WAIT_SWITCHES: "1" }, "--ci");
    assert.equal(switched.status, 1);
    assert.match(switched.out, /the lead's worktree is no longer on feat\/continue-alpha: nothing merged/);
    assert.equal(git(s.env, s.lead, "rev-parse", "feat/continue-alpha"), branchBefore);
    assert.equal(s.leadHead(), branchBefore);
    assert.ok(existsSync(s.item));
    const d = world("lead-dirtied");
    const before = d.leadHead();
    const dirtied = d.finish({ WAIT_DIRTIES: "1" }, "--ci");
    assert.equal(dirtied.status, 1);
    assert.match(dirtied.out, /the lead's worktree has uncommitted files: nothing merged/);
    assert.equal(d.leadHead(), before);
    assert.ok(existsSync(d.item));
  });

  it("takes only a helper's worktree that start-item.sh made, never a session's shared one", () => {
    const w = world("shared");
    // A worktree a lead session works in, elsewhere than ~/.t3/worktrees/manut-ai/cc-item…, on a branch GitHub has.
    const shared = join(dirname(w.repo), "..", ".paradev", "worktrees", "manut-ai", "continue-session");
    git(w.env, w.repo, "worktree", "add", "-q", "-b", "feat/shared", shared, "feat/continue-alpha");
    commit(w.env, shared, "shared.txt", "shared\n");
    git(w.env, shared, "push", "-q", "-u", "origin", "feat/shared");
    const before = w.leadHead();
    const { status, out } = w.finish({ ITEM: shared }, "--ci");
    assert.equal(status, 1);
    assert.match(out, /is not a helper's worktree from start-item.sh/);
    assert.equal(w.asked(), "");
    assert.ok(existsSync(shared));
    assert.notEqual(git(w.env, w.repo, "ls-remote", "origin", "refs/heads/feat/shared"), "");
    assert.equal(w.leadHead(), before);
  });
});

describe("start-item.sh", () => {
  /** The clone where the script expects it, whose only local branch is main, as a fresh clone's is, with the frozen
   *  pilot/week-1 and a newer alpha on its origin, and a stand-in pnpm that notes it ran: installing the dependencies is
   *  not what is tested here. */
  function world(name) {
    const home = join(scratch, name);
    mkdirSync(home, { recursive: true });
    const env = gitEnv(home);
    const origin = join(home, "origin.git");
    git(env, home, "init", "-q", "--bare", origin);
    const repo = join(home, "Developer", "manut-ai");
    git(env, home, "clone", "-q", origin, repo);
    const frozen = commit(env, repo, "base.txt", "pilot\n");
    git(env, repo, "push", "-q", "origin", "HEAD:refs/heads/pilot/week-1");
    const alpha = commit(env, repo, "base.txt", "alpha\n");
    git(env, repo, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "pnpm"), `#!/bin/bash\necho installed >> "${home}/pnpm-ran"\n`);
    chmodSync(join(bin, "pnpm"), 0o755);
    const start = (...args) => {
      const out = spawnSync("bash", [join(scripts, "start-item.sh"), ...args], { env: { ...env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
      return { status: out.status, out: out.stdout + out.stderr };
    };
    return { home, env, repo, frozen, alpha, start, worktrees: join(home, ".t3", "worktrees", "manut-ai") };
  }

  it("starts an item's worktree from alpha on GitHub, never from the frozen pilot/week-1", () => {
    const w = world("start-home");
    const { status, out } = w.start("196", "x", "chore/x");
    assert.equal(status, 0, out);
    const wt = join(w.worktrees, "cc-item196-x");
    assert.equal(out, `${wt}\n`);
    assert.notEqual(w.alpha, w.frozen);
    assert.equal(git(w.env, wt, "rev-parse", "HEAD"), w.alpha);
    assert.equal(git(w.env, wt, "branch", "--show-current"), "chore/x");
  });

  it("starts a stacked item's worktree from its parent's branch on GitHub, and refuses a parent that cannot be one (item 299f)", () => {
    const w = world("start-stacked");
    git(w.env, w.repo, "checkout", "-q", "-b", "feat/parent");
    const parent = commit(w.env, w.repo, "parent.txt", "parent\n");
    git(w.env, w.repo, "push", "-q", "origin", "HEAD:refs/heads/feat/parent");
    git(w.env, w.repo, "checkout", "-q", "main");
    const { status, out } = w.start("199", "child", "feat/child", "feat/parent");
    assert.equal(status, 0, out);
    const wt = join(w.worktrees, "cc-item199-child");
    assert.equal(out, `${wt}\n`);
    assert.equal(git(w.env, wt, "rev-parse", "HEAD"), parent);
    assert.equal(git(w.env, wt, "branch", "--show-current"), "feat/child");
    // alpha named as the parent is the same as none
    const a = w.start("200", "plain", "feat/plain", "alpha");
    assert.equal(a.status, 0, a.out);
    assert.equal(git(w.env, join(w.worktrees, "cc-item200-plain"), "rev-parse", "HEAD"), w.alpha);
    for (const [parentName, said] of [
      ["main", "main is never a parent to stack on (main or a pilot/ branch, by any name)"],
      ["pilot/week-1", "pilot/week-1 is never a parent to stack on (main or a pilot/ branch, by any name)"],
      ['feat/x"y', 'feat/x"y is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes)'],
      ["feat/new", "feat/new cannot stack on itself"],
      ["feat/gone", "feat/gone is not on GitHub (origin/feat/gone)"],
    ]) {
      const r = w.start("201", "no", "feat/new", parentName);
      assert.equal(r.status, 1, `${parentName}: ${r.out}`);
      assert.equal(r.out, `${said}: no worktree made\n`);
    }
    assert.ok(!existsSync(join(w.worktrees, "cc-item201-no")));
  });

  it("gives the worktree a Paradev workspace's setup, env files from the clone and a port slot, and still prints only its path", () => {
    const w = world("start-setup");
    // Stand-ins for the real scripts (.paradev/ports.test.mjs and setup.test.mjs test those), noting how they were run.
    const note = join(w.home, "ran");
    commitScripts(w.env, w.repo, {
      ".paradev/setup.sh": `#!/bin/bash\necho "setup from $SUPERSET_ROOT_PATH" >> "${note}"\necho noisy\n`,
      ".paradev/ports.sh": `#!/bin/bash\necho "ports $1" >> "${note}"\necho noisy\n`,
    });
    git(w.env, w.repo, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    const { status, out } = w.start("198", "x", "chore/y");
    assert.equal(status, 0, out);
    const wt = join(w.worktrees, "cc-item198-x");
    assert.equal(out, `${wt}\n`);
    assert.equal(readFileSync(note, "utf8"), `setup from ${w.repo}\nports claim\n`);
  });

  it("refuses main, alpha or a pilot/ branch as a new item's branch, by any name, a cloud/ one, and a name that is not plain, making nothing", () => {
    // On a clone with no local alpha, `-b alpha` would make one that tracks origin/alpha, and the helper's usual push
    // would then put the work straight on alpha, with no pull request or review (the lead's review of #150, 2 Dec 2026).
    const w = world("start-refused");
    const branches = () => git(w.env, w.repo, "for-each-ref", "--format=%(refname)", "refs/heads");
    assert.equal(branches(), "refs/heads/main");
    for (const branch of ["alpha", "main", "pilot/week-1", "pilot/week-2", "refs/heads/alpha", "heads/alpha"]) {
      const { status, out } = w.start("197", "x", branch);
      assert.equal(status, 1, `${branch}: ${out}`);
      assert.equal(out, `${branch} is never an item's branch (main, alpha or a pilot/ branch, by any name): no worktree made\n`);
    }
    for (const name of ['feat/x"or(true)or"', "feat/x&state=closed"]) {
      const { status, out } = w.start("197", "x", name);
      assert.equal(status, 1, `${name}: ${out}`);
      assert.equal(out, `${name} is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes): no worktree made\n`);
    }
    // The night build reads cloud/ branches to know which tasks are done (the lead-merge skill).
    for (const name of ["cloud/night", "cloud/x"]) {
      const { status, out } = w.start("197", "x", name);
      assert.equal(status, 1, `${name}: ${out}`);
      assert.equal(out, `${name} is a cloud/ branch, which the night build reads to know which tasks are done: no worktree made\n`);
    }
    assert.equal(branches(), "refs/heads/main");
    assert.ok(!existsSync(join(w.worktrees, "cc-item197-x")));
    assert.ok(!existsSync(join(w.home, "pnpm-ran")));
  });
});

describe("ci-failures.sh (the ci-read skill)", () => {
  const failures = join(scripts, "..", "..", "ci-read", "scripts", "ci-failures.sh");
  // Newest first, as gh run list answers: a pull request's run, one a person started, then a push's, all on alpha.
  const RUNS = [
    { databaseId: 23, headSha: "c".repeat(40), event: "pull_request" },
    { databaseId: 22, headSha: "b".repeat(40), event: "workflow_dispatch" },
    { databaseId: 21, headSha: "a".repeat(40), event: "push" },
  ];
  const green = (sha) => ({ headSha: sha, status: "completed", conclusion: "success", jobs: [{ name: "Typecheck", status: "completed", conclusion: "success", databaseId: 1 }] });
  function read(...args) {
    const dir = fakeGh(join(scratch, `gh-${Math.random().toString(36).slice(2)}`));
    writeFileSync(join(dir, "runs.json"), JSON.stringify(RUNS));
    for (const r of RUNS) writeFileSync(join(dir, `run-${r.databaseId}.json`), JSON.stringify(green(r.headSha)));
    const out = spawnSync("bash", [failures, ...args], { env: { ...gitEnv(scratch), PATH: `${dir}:${process.env.PATH}` }, encoding: "utf8" });
    return { status: out.status, out: out.stdout + out.stderr, calls: readFileSync(join(dir, "calls"), "utf8") };
  }

  it("reads the newest run on alpha that a push or a person started, never a pull request's", () => {
    // Until row 195 runs CI on alpha's pushes, a run started by hand (gh workflow run ci.yml --ref alpha) is alpha's check.
    const newest = read();
    assert.equal(newest.status, 0, newest.out);
    assert.equal(newest.out, "bbbbbbb: completed success\n");
    // The working branch, alpha, never the frozen pilot/week-1.
    assert.match(newest.calls, /^run list --repo mygogocash\/manut-ai --workflow CI --branch alpha --limit 15 /m);
    const one = read("aaaa");
    assert.equal(one.out, "aaaaaaa: completed success\n");
    const prOnly = read("cccc");
    assert.equal(prOnly.status, 1);
    assert.equal(prOnly.out, "no CI run on alpha that a push or a person started found for 'cccc'\n");
  });

  it("takes only hex digits as a commit prefix, which goes into jq's program", () => {
    const quoted = read('a"b');
    assert.equal(quoted.status, 2);
    assert.equal(quoted.out, "a commit prefix is hex digits, such as 7ef8505\n");
    assert.doesNotMatch(quoted.calls, /run list/);
  });
});

describe("lead-merge.test.mjs's own git", () => {
  it("reads no config of the machine's, even through XDG_CONFIG_HOME", () => {
    // With HOME moved, git still read $XDG_CONFIG_HOME/git/config, so a machine whose config signs every commit failed
    // the first fixture commit (CodeRabbit on #150, 2 Dec 2026). GIT_CONFIG_GLOBAL=/dev/null keeps every global config out.
    const home = mkdtempSync(join(scratch, "config-"));
    mkdirSync(join(home, "xdg", "git"), { recursive: true });
    writeFileSync(join(home, "xdg", "git", "config"), "[commit]\n\tgpgSign = true\n");
    const read = spawnSync("git", ["config", "--get", "commit.gpgSign"], { env: { ...gitEnv(home), XDG_CONFIG_HOME: join(home, "xdg") }, encoding: "utf8" });
    assert.equal(read.status, 1, read.stdout);
  });
});

// A helper is its own session (8 Dec 2026): claude-run.sh and claude-resume.sh drop the lead's session variables before they
// start claude, so a helper is neither tied to the lead's process nor handed its messaging token, and runs on its own
// config folder.
describe("a helper's environment (claude-run.sh, claude-resume.sh)", () => {
  const leads = {
    CLAUDECODE: "1", CLAUDE_PID: "4242", CLAUDE_CODE_SESSION_ID: "lead-session", CLAUDE_CODE_CHILD_SESSION: "1",
    CLAUDE_CODE_MESSAGING_TOKEN: "lead-token", T3CODE_THREAD_ID: "lead-thread", ANTHROPIC_API_KEY: "made-up-key",
  };
  for (const [script, extra] of [["claude-run.sh", ["sonnet"]], ["claude-resume.sh", ["a-session-id", "sonnet"]]]) {
    it(`${script} starts claude without the lead's session variables, on the config folder it was given`, () => {
      const home = mkdtempSync(join(scratch, "helper-env-"));
      const bin = join(home, "bin");
      mkdirSync(bin);
      // The stand-in claude prints the environment it was started with; the script writes that as the report.
      writeFileSync(join(bin, "claude"), "#!/bin/bash\nenv\n");
      chmodSync(join(bin, "claude"), 0o755);
      const wt = join(home, "wt");
      mkdirSync(wt);
      const brief = join(home, "brief.md");
      writeFileSync(brief, "build nothing\n");
      const cfg = join(home, "cfg");
      const name = `test-helper-env-${script.replace(/\W/g, "-")}-${process.pid}`;
      const report = join("/tmp/lead-cc/claude", `${name}.json`);
      after(() => {
        rmSync(report, { force: true });
        rmSync(join("/tmp/lead-cc/claude", `${name}.stderr`), { force: true });
      });
      const out = spawnSync("bash", [join(scripts, script), wt, brief, name, cfg, ...extra], {
        env: { PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, KEEP_ME: "kept", ...leads, CLAUDE_CONFIG_DIR: join(home, "the-leads-own") },
        encoding: "utf8",
      });
      assert.equal(out.status, 0, out.stderr);
      const text = readFileSync(report, "utf8");
      const names = text.split("\n").map((l) => l.split("=")[0]);
      for (const gone of Object.keys(leads)) assert.ok(!names.includes(gone), `${gone} reached the helper`);
      assert.ok(text.split("\n").includes(`CLAUDE_CONFIG_DIR=${cfg}`), "the helper runs on the config folder it was given");
      assert.ok(text.split("\n").includes("KEEP_ME=kept"), "other variables stay");
      assert.doesNotMatch(text, /lead-token|made-up-key/);
    });
  }
});
