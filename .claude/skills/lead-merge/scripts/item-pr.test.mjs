// Tests for one pull request per ticket (the owner, 2 Dec 2026): open-pr.sh, the pull request finish-item.sh requires
// before it merges (with --ci and the gate's way), and delete-merged.sh, which deletes a merged item's branch on GitHub
// only once GitHub shows its pull request merged. They run against a local bare repository as origin and a stand-in gh
// first on PATH (stand-in-gh.mjs), which answers from canned JSON and records every call; nothing reaches GitHub.
//
// Run alone: node --test .claude/skills/lead-merge/scripts/item-pr.test.mjs
// .github/scripts/lead-merge.test.mjs imports this file, so the root `pnpm test`, CI's Desktop tests job and gate.sh run
// it too, with no change to their lists.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { REPO, ghCalls, pullRequest, pullState, setOpen, setPull, standInGh } from "./stand-in-gh.mjs";

const scripts = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "item-pr-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Git with a fixed author and no config of the machine's, a made-up token, and no waiting between GitHub's reads. */
const gitEnv = (home) => ({
  ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GH_TOKEN: "made-up", ITEM_PR_POLL: "0",
});
const git = (env, cwd, ...args) => execFileSync("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env, encoding: "utf8" }).trim();
const commit = (env, cwd, file, text) => {
  writeFileSync(join(cwd, file), text);
  git(env, cwd, "add", file);
  git(env, cwd, "commit", "-q", "-m", `change ${file}`);
  return git(env, cwd, "rev-parse", "HEAD");
};
/** The -f and -F fields of one recorded `gh api` call, by name. */
const fields = (call) =>
  Object.fromEntries(call.flatMap((a, i) => (["-f", "-F"].includes(call[i - 1]) ? [[a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]] : [])));
const run = (script, args, options) => {
  const out = spawnSync("bash", [script, ...args], { ...options, encoding: "utf8" });
  return { status: out.status, out: out.stdout + out.stderr };
};

describe("open-pr.sh", () => {
  /** A worktree whose origin is a local bare repository holding alpha and the pushed branch feat/x. */
  function world(name) {
    const home = join(scratch, name);
    mkdirSync(home, { recursive: true });
    const env = gitEnv(home);
    const origin = join(home, "origin.git");
    git(env, home, "init", "-q", "--bare", origin);
    const work = join(home, "work");
    git(env, home, "clone", "-q", origin, work);
    commit(env, work, "base.txt", "base\n");
    git(env, work, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    git(env, work, "checkout", "-q", "-b", "feat/x");
    const head = commit(env, work, "item.txt", "item\n");
    git(env, work, "push", "-q", "-u", "origin", "feat/x");
    const gh = standInGh(join(home, "gh"));
    const body = join(home, "body.md");
    writeFileSync(body, "Lane diff: what is done and what is left.\n\nNeeds the owner: nothing.\n");
    const open = (...args) => run(join(scripts, "open-pr.sh"), args, { cwd: work, env: { ...env, PATH: `${gh}:${process.env.PATH}` } });
    return { env, home, work, head, gh, body, open, calls: () => ghCalls(gh) };
  }
  const LIST = `repos/${REPO}/pulls?head=mygogocash:feat/x&state=open&per_page=100`;

  it("refuses main, alpha and a pilot branch as the branch, before asking GitHub anything", () => {
    const w = world("open-main");
    for (const branch of ["main", "alpha", "pilot/week-1", "pilot/week-2"]) {
      const { status, out } = w.open(branch, "34", "[71] Lane diff", w.body);
      assert.equal(status, 1, out);
      assert.match(out, new RegExp(`open-pr refused: ${branch} is not an item branch: nothing opened`));
    }
    assert.deepEqual(w.calls(), []);
  });

  it("refuses a branch that is not on GitHub, before asking GitHub anything", () => {
    const w = world("open-unpushed");
    git(w.env, w.work, "checkout", "-q", "-b", "feat/later");
    const { status, out } = w.open("feat/later", "34", "[71] Lane diff", w.body);
    assert.equal(status, 1);
    assert.match(out, /feat\/later is not on GitHub; push it first/);
    assert.deepEqual(w.calls(), []);
  });

  it("refuses an issue that is not a number or -, an empty title, and an empty or missing body", () => {
    const w = world("open-args");
    assert.match(w.open("feat/x", "#34", "t", w.body).out, /the issue is its number \(34, not #34\), or - for none/);
    assert.match(w.open("feat/x", "34", "", w.body).out, /the title is empty/);
    const empty = join(w.home, "empty.md");
    writeFileSync(empty, "\n");
    assert.match(w.open("feat/x", "34", "t", empty).out, /the body file is empty/);
    assert.match(w.open("feat/x", "34", "t", join(w.home, "missing.md")).out, /there is no body file/);
    assert.deepEqual(w.calls(), []);
  });

  it("prints the open pull request a branch already has and opens none", () => {
    const w = world("open-exists");
    setOpen(w.gh, [pullRequest({ number: 12, sha: w.head, draft: true })]);
    const { status, out } = w.open("feat/x", "34", "[71] Lane diff", w.body);
    assert.equal(status, 0, out);
    assert.match(out, /feat\/x already has an open pull request, so none was opened/);
    assert.match(out, /#12 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/12 \(into alpha, a draft\)/);
    assert.deepEqual(w.calls().map((c) => c.slice(0, 2)), [["api", LIST]]);
    // One into another base is printed too, and named as one finish-item.sh will not merge through: main, which takes
    // alpha only through the owner's release pull request, and pilot/week-1, frozen since 2 Dec 2026.
    for (const base of ["main", "pilot/week-1"]) {
      const m = world(`open-exists-${base.replace("/", "-")}`);
      setOpen(m.gh, [pullRequest({ number: 13, base, sha: m.head })]);
      const into = m.open("feat/x", "34", "[71] Lane diff", m.body);
      assert.equal(into.status, 1);
      assert.match(into.out, new RegExp(`#13 https://github\\.com/mygogocash/manut-ai/pull/13 \\(into ${base}\\)`));
      assert.match(into.out, /finish-item\.sh merges an item only through exactly one open pull request into alpha/);
      assert.equal(m.calls().length, 1);
    }
  });

  it("opens a draft into alpha through REST, with the body and its Closes line, then asks CodeRabbit", () => {
    const w = world("open-new");
    const { status, out } = w.open("feat/x", "34", "[71] Lane diff", w.body);
    assert.equal(status, 0, out);
    const calls = w.calls();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[0].slice(0, 2), ["api", LIST]);
    assert.deepEqual(calls[1].slice(0, 4), ["api", "-X", "POST", `repos/${REPO}/pulls`]);
    assert.deepEqual(fields(calls[1]), {
      title: "[71] Lane diff", head: "feat/x", base: "alpha", draft: "true",
      body: "Lane diff: what is done and what is left.\n\nNeeds the owner: nothing.\n\nCloses #34",
    });
    assert.deepEqual(calls[2], ["api", "-X", "POST", `repos/${REPO}/issues/41/comments`, "-f", "body=@coderabbitai review", "--silent"]);
    // REST only: never gh pr create, never GraphQL.
    assert.ok(!calls.some((c) => c[0] === "pr" || c.includes("graphql")));
    assert.match(out, /opened #41, a draft from feat\/x into alpha for #34\n/);
    assert.match(out, /asked CodeRabbit to review it\n#41 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/41\n$/);
  });

  it("leaves the Closes line out for -", () => {
    const w = world("open-no-issue");
    const { status, out } = w.open("feat/x", "-", "Lead merge: one pull request per ticket", w.body);
    assert.equal(status, 0, out);
    assert.equal(fields(w.calls()[1]).body, "Lane diff: what is done and what is left.\n\nNeeds the owner: nothing.");
    assert.match(out, /opened #41, a draft from feat\/x into alpha\n/);
  });

  it("says so when GitHub refuses the pull request or the request to CodeRabbit", () => {
    const refused = world("open-refused");
    writeFileSync(join(refused.gh, "create.fail"), "");
    const r = refused.open("feat/x", "34", "[71] Lane diff", refused.body);
    assert.equal(r.status, 1);
    assert.match(r.out, /GitHub did not open the pull request/);
    assert.equal(refused.calls().length, 2);
    const silent = world("open-no-comment");
    writeFileSync(join(silent.gh, "comment.fail"), "");
    const s = silent.open("feat/x", "34", "[71] Lane diff", silent.body);
    assert.equal(s.status, 1);
    assert.match(s.out, /could not ask CodeRabbit; ask it by hand/);
    assert.match(s.out, /#41 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/41/);
  });
});

describe("finish-item.sh and the item's pull request", () => {
  /** The lead's and an item's worktrees where finish-item.sh expects them, the item's branch pushed to a local origin
   *  with one open pull request (`pr` changes it), and the script beside a stand-in ci-wait.sh that records itself among
   *  gh's calls and may dirty the lead's worktree or close the pull request while it "waits". */
  function world(name, pr = {}) {
    const home = join(scratch, name);
    mkdirSync(home, { recursive: true });
    const env = gitEnv(home);
    const origin = join(home, "origin.git");
    git(env, home, "init", "-q", "--bare", origin);
    const repo = join(home, "Developer", "manut-ai");
    git(env, home, "clone", "-q", origin, repo);
    commit(env, repo, "base.txt", "base\n");
    git(env, repo, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    const lead = join(home, ".t3", "worktrees", "manut-ai", "t3-lead");
    git(env, repo, "worktree", "add", "-q", "-b", "feat/continue-alpha", lead, "HEAD");
    const item = join(home, ".t3", "worktrees", "manut-ai", "cc-item1-x");
    git(env, repo, "worktree", "add", "-q", "-b", "feat/x", item, "feat/continue-alpha");
    const head = commit(env, item, "item.txt", "item\n");
    git(env, item, "push", "-q", "-u", "origin", "feat/x");
    const gh = standInGh(join(home, "gh"), { lead });
    setOpen(gh, [pullRequest({ sha: head, ...pr })]);
    const bin = join(home, "scripts");
    mkdirSync(bin);
    for (const f of ["finish-item.sh", "item-pr.sh"]) copyFileSync(join(scripts, f), join(bin, f));
    writeFileSync(join(bin, "ci-wait.sh"), `#!/bin/bash
printf 'ci-wait\\037%s\\037%s\\037\\036' "$1" "$2" >> "${gh}/calls"
[ -n "\${WAIT_DIRTIES:-}" ] && echo stray > "${lead}/stray.txt"
[ -n "\${WAIT_CLOSES:-}" ] && echo "[]" > "${gh}/open.json"
exit "\${WAIT_VERDICT:-0}"
`);
    chmodSync(join(bin, "ci-wait.sh"), 0o755);
    const message = join(home, "message");
    writeFileSync(message, "Merge item 1\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n");
    const finish = (extra = {}, ...args) =>
      run(join(bin, "finish-item.sh"), [...args, item, message], { env: { ...env, PATH: `${gh}:${process.env.PATH}`, LEAD_WORKTREE: lead, ...extra } });
    /** The calls in order, shortened: "read" for a read of the open pull requests, "ci-wait", "pr ready <n>". */
    const steps = () => ghCalls(gh).map((c) => (c[0] === "ci-wait" ? "ci-wait" : c[0] === "pr" ? `pr ${c[1]} ${c[2]}` : c[1].startsWith(`repos/${REPO}/pulls?`) ? "read" : c.join(" ")));
    const leadHead = () => git(env, lead, "rev-parse", "HEAD");
    const onGitHub = () => git(env, repo, "ls-remote", "origin", "refs/heads/feat/x");
    return { env, lead, item, head, gh, finish, steps, leadHead, onGitHub };
  }
  /** Nothing merged, nothing removed. */
  const untouched = (w, before) => {
    assert.equal(w.leadHead(), before);
    assert.ok(existsSync(w.item));
    assert.notEqual(w.onGitHub(), "");
  };

  it("refuses an item with no open pull request before CI's wait, and says how to open one", () => {
    const w = world("fin-none");
    setOpen(w.gh, []);
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /feat\/x has no open pull request, and one ticket merges through one/);
    assert.match(out, /open-pr\.sh feat\/x <issue number or -> <title> <body file>\nnothing merged/);
    assert.deepEqual(w.steps(), ["read"]);
    untouched(w, before);
  });

  it("refuses a pull request into main or into pilot/week-1, frozen since 2 Dec 2026", () => {
    for (const base of ["main", "pilot/week-1"]) {
      const w = world(`fin-into-${base.replace("/", "-")}`, { base });
      const before = w.leadHead();
      const { status, out } = w.finish({}, "--ci");
      assert.equal(status, 1);
      assert.match(out, new RegExp(`#41 \\(https://github\\.com/mygogocash/manut-ai/pull/41\\) goes into ${base}, not alpha`));
      assert.deepEqual(w.steps(), ["read"]);
      untouched(w, before);
    }
  });

  it("never takes alpha, the working branch, as an item's branch", () => {
    const w = world("fin-alpha-branch");
    git(w.env, w.item, "checkout", "-q", "-b", "alpha");
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /alpha is not an item branch: nothing merged or removed/);
    assert.deepEqual(w.steps(), []);
    untouched(w, before);
  });

  it("refuses a pull request whose head is not the commit that merges, at once with --ci, to the last character", () => {
    const w = world("fin-head", { sha: "f".repeat(40) });
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, new RegExp(`#41's head on GitHub is f{40}, not ${w.head}, the commit that merges`));
    assert.deepEqual(w.steps(), ["read"]);
    untouched(w, before);
    // A head that differs only after its seventh character is another commit all the same.
    const near = world("fin-head-near");
    const other = near.head.slice(0, 7) + (near.head[7] === "0" ? "1" : "0") + near.head.slice(8);
    setOpen(near.gh, [pullRequest({ sha: other })]);
    const nearBefore = near.leadHead();
    const n = near.finish({}, "--ci");
    assert.equal(n.status, 1);
    assert.match(n.out, new RegExp(`#41's head on GitHub is ${other}, not ${near.head}`));
    untouched(near, nearBefore);
  });

  it("refuses two open pull requests for one branch, whatever their bases", () => {
    const w = world("fin-two");
    setOpen(w.gh, [pullRequest({ number: 41, sha: w.head }), pullRequest({ number: 42, base: "main", sha: w.head })]);
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /feat\/x has 2 open pull requests, and one ticket merges through one/);
    assert.match(out, /#41 into alpha: .*\n {2}#42 into main: /);
    untouched(w, before);
  });

  it("marks a draft ready only after every check, just before the merge, and keeps the branch on GitHub", () => {
    const w = world("fin-draft", { draft: true });
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 0, out);
    assert.deepEqual(w.steps(), ["read", "ci-wait", "read", "pr ready 41"]);
    assert.deepEqual(ghCalls(w.gh).at(-1), ["pr", "ready", "41", "--repo", REPO]);
    // The lead's branch was still where it was when the pull request was marked: the merge came after.
    assert.equal(readFileSync(join(w.gh, "lead-at-ready"), "utf8").trim(), before);
    assert.equal(git(w.env, w.lead, "rev-parse", "HEAD^2"), w.head);
    assert.match(out, /through #41\n/);
    assert.ok(!existsSync(w.item));
    // GitHub marks #41 merged once the lead's push carries its head into alpha, so its branch stays until then.
    assert.notEqual(w.onGitHub(), "");
    // The lead pushes the working branch, alpha, never the frozen pilot/week-1.
    assert.match(out, /\nnext: mark the plan and the handoff, commit, then: git -C \S+ push origin HEAD:alpha\n/);
    assert.match(out, /delete-merged\.sh 41\n$/);
  });

  it("never marks a draft ready when a check after CI's wait fails, and merges nothing", () => {
    const dirtied = world("fin-draft-dirtied", { draft: true });
    const before = dirtied.leadHead();
    const d = dirtied.finish({ WAIT_DIRTIES: "1" }, "--ci");
    assert.equal(d.status, 1);
    assert.match(d.out, /the lead's worktree has uncommitted files: nothing merged/);
    assert.equal(dirtied.leadHead(), before);
    // The pull request was closed while CI ran.
    const closed = world("fin-draft-closed", { draft: true });
    const c = closed.finish({ WAIT_CLOSES: "1" }, "--ci");
    assert.equal(c.status, 1);
    assert.match(c.out, /feat\/x has no open pull request/);
    assert.deepEqual(closed.steps(), ["read", "ci-wait", "read"]);
    for (const w of [dirtied, closed]) {
      assert.ok(!w.steps().some((s) => s.startsWith("pr ready")));
      assert.ok(existsSync(w.item));
    }
  });

  it("merges nothing when GitHub refuses to mark the draft ready", () => {
    const w = world("fin-ready-refused", { draft: true });
    writeFileSync(join(w.gh, "ready.fail"), "");
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /could not mark #41 ready for review: nothing merged/);
    untouched(w, before);
  });

  it("counts only pull requests from the item's own branch in this repository, whatever else GitHub's answer holds", () => {
    const w = world("fin-filter");
    setOpen(w.gh, [pullRequest({ number: 7, branch: "feat/other", sha: "a".repeat(40) }), pullRequest({ number: 8, from: "someone/fork", sha: w.head }), pullRequest({ sha: w.head })]);
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 0, out);
    assert.match(out, /through #41\n/);
  });

  it("merges a pull request that is not a draft without marking it", () => {
    const w = world("fin-ready");
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 0, out);
    assert.deepEqual(w.steps(), ["read", "ci-wait", "read"]);
  });

  it("requires the pull request the gate's way too, reading again while GitHub catches up with its push", () => {
    const none = world("gate-none");
    setOpen(none.gh, []);
    const before = none.leadHead();
    const refused = none.finish();
    assert.equal(refused.status, 1);
    assert.match(refused.out, /feat\/x has no open pull request/);
    assert.equal(none.leadHead(), before);
    // A commit the gate checked that GitHub has not seen: finish-item.sh pushes it, and the pull request shows the old
    // head for one more read.
    const lag = world("gate-lag");
    const newer = commit(lag.env, lag.item, "late.txt", "late\n");
    setOpen(lag.gh, [pullRequest({ sha: newer })]);
    setOpen(lag.gh, [pullRequest({ sha: lag.head })], 1);
    const merged = lag.finish();
    assert.equal(merged.status, 0, merged.out);
    assert.deepEqual(lag.steps(), ["read", "read"]);
    assert.equal(git(lag.env, lag.lead, "rev-parse", "HEAD^2"), newer);
    // A head that never catches up is refused once its reads run out.
    const stuck = world("gate-stuck");
    commit(stuck.env, stuck.item, "late.txt", "late\n");
    const s = stuck.finish({ ITEM_PR_TRIES: "3" });
    assert.equal(s.status, 1);
    assert.match(s.out, /#41's head on GitHub is [0-9a-f]{40}, not [0-9a-f]{40}, the commit that merges/);
    assert.deepEqual(stuck.steps(), ["read", "read", "read"]);
  });
});

describe("delete-merged.sh", () => {
  /** The clone where the script expects it, its origin a local bare repository holding alpha and feat/x. */
  function world(name) {
    const home = join(scratch, name);
    mkdirSync(home, { recursive: true });
    const env = gitEnv(home);
    const origin = join(home, "origin.git");
    git(env, home, "init", "-q", "--bare", origin);
    const repo = join(home, "Developer", "manut-ai");
    git(env, home, "clone", "-q", origin, repo);
    commit(env, repo, "base.txt", "base\n");
    git(env, repo, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    git(env, repo, "checkout", "-q", "-b", "feat/x");
    const head = commit(env, repo, "item.txt", "item\n");
    git(env, repo, "push", "-q", "origin", "feat/x");
    const gh = standInGh(join(home, "gh"));
    const remove = (...numbers) =>
      run(join(scripts, "delete-merged.sh"), numbers, { env: { ...env, PATH: `${gh}:${process.env.PATH}`, ITEM_PR_TRIES: "3" } });
    const onGitHub = (branch = "feat/x") => git(env, repo, "ls-remote", "origin", `refs/heads/${branch}`);
    return { home, origin, env, repo, head, gh, remove, onGitHub, calls: () => ghCalls(gh) };
  }

  it("deletes the branch once GitHub shows the pull request merged, reading again until it does", () => {
    const w = world("del-merged");
    setPull(w.gh, 41, pullState({ merged: false, open: true, sha: w.head }), 1);
    setPull(w.gh, 41, pullState({ sha: w.head }));
    const { status, out } = w.remove("41");
    assert.equal(status, 0, out);
    assert.match(out, /deleted feat\/x, #41's branch, on GitHub; #41 shows merged/);
    assert.equal(w.onGitHub(), "");
    assert.equal(w.calls().length, 2);
  });

  it("counts a branch GitHub deleted itself as done, whether before its read or during its own deletion", () => {
    // The repository deletes a merged pull request's branch itself (delete_branch_on_merge; #131's went three seconds
    // after its merge), so after the lead's push this usually finds the branch gone.
    const before = world("del-gone");
    setPull(before.gh, 41, pullState({ sha: before.head }));
    git(before.env, before.repo, "push", "-q", "origin", "--delete", "feat/x");
    const b = before.remove("41");
    assert.equal(b.status, 0, b.out);
    assert.match(b.out, /#41 shows merged, and its branch feat\/x is already gone/);
    // GitHub can also delete it between this script's read of origin and its own deletion, which then fails: a stand-in
    // git deletes the branch at origin just before passing that push on to git itself.
    const during = world("del-race");
    setPull(during.gh, 41, pullState({ sha: during.head }));
    const realGit = execFileSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const shim = join(during.home, "git-shim");
    mkdirSync(shim);
    writeFileSync(join(shim, "git"), [
      "#!/bin/bash",
      `case "$*" in *"push -q origin --delete feat/x") "${realGit}" --git-dir "${during.origin}" update-ref -d refs/heads/feat/x ;; esac`,
      `exec "${realGit}" "$@"`,
      "",
    ].join("\n"));
    chmodSync(join(shim, "git"), 0o755);
    const d = run(join(scripts, "delete-merged.sh"), ["41"], { env: { ...during.env, PATH: `${shim}:${during.gh}:${process.env.PATH}`, ITEM_PR_TRIES: "3" } });
    assert.equal(d.status, 0, d.out);
    assert.match(d.out, /#41 shows merged, and its branch feat\/x is gone: GitHub deleted it meanwhile/);
    assert.doesNotMatch(d.out, /could not delete/);
    assert.equal(during.onGitHub(), "");
  });

  it("keeps the branch of a pull request GitHub has not shown merged, or that was closed unmerged", () => {
    const open = world("del-open");
    setPull(open.gh, 41, pullState({ merged: false, open: true, sha: open.head }));
    const o = open.remove("41");
    assert.equal(o.status, 1);
    assert.match(o.out, /#41 is not merged on GitHub yet: its branch feat\/x is kept/);
    assert.equal(open.calls().length, 3);
    assert.notEqual(open.onGitHub(), "");
    const closed = world("del-closed");
    setPull(closed.gh, 41, pullState({ merged: false, sha: closed.head }));
    const c = closed.remove("41");
    assert.equal(c.status, 1);
    assert.match(c.out, /#41 was closed without merging: its branch feat\/x is kept/);
    assert.equal(closed.calls().length, 1);
    assert.notEqual(closed.onGitHub(), "");
  });

  it("keeps a branch that moved after the merge, and never deletes main, alpha, a pilot or cloud branch, or another base's", () => {
    const w = world("del-guards");
    setPull(w.gh, 41, pullState({ sha: "e".repeat(40) }));
    const moved = w.remove("41");
    assert.equal(moved.status, 1);
    assert.match(moved.out, /feat\/x moved after #41 merged .*: it is kept/);
    const cases = { 42: { branch: "pilot/week-1" }, 43: { branch: "cloud/night" }, 44: { branch: "main" }, 45: { base: "main" }, 46: { from: "someone/fork" }, 47: { branch: "alpha" } };
    for (const [n, s] of Object.entries(cases)) setPull(w.gh, n, pullState({ sha: w.head, ...s }));
    const { status, out } = w.remove("42", "43", "44", "45", "46", "47", "x");
    assert.equal(status, 1);
    assert.match(out, /#42's branch is pilot\/week-1, which is never deleted here/);
    assert.match(out, /#43's branch is cloud\/night, which is never deleted here/);
    assert.match(out, /#44's branch is main, which is never deleted here/);
    assert.match(out, /#45 went into main, not alpha: only an item's branch is deleted here/);
    assert.match(out, /#46's branch is in someone\/fork, not mygogocash\/manut-ai: nothing deleted/);
    assert.match(out, /#47's branch is alpha, which is never deleted here/);
    assert.match(out, /x is not a pull request number: nothing deleted/);
    assert.notEqual(w.onGitHub(), "");
    assert.notEqual(w.onGitHub("alpha"), "");
  });
});

describe("item-pr.sh's working branch", () => {
  it("is never main or a pilot branch: open-pr.sh and finish-item.sh stop before anything else if it says either", () => {
    const named = readFileSync(join(scripts, "item-pr.sh"), "utf8");
    assert.equal(named.split("\npr_base=alpha\n").length, 2);
    for (const base of ["main", "pilot/week-1"]) {
      const dir = mkdtempSync(join(scratch, "base-"));
      for (const f of ["open-pr.sh", "finish-item.sh"]) copyFileSync(join(scripts, f), join(dir, f));
      writeFileSync(join(dir, "item-pr.sh"), named.replace("\npr_base=alpha\n", `\npr_base=${base}\n`));
      const gh = standInGh(join(dir, "gh"));
      const env = { ...gitEnv(dir), PATH: `${gh}:${process.env.PATH}`, LEAD_WORKTREE: dir };
      const body = join(dir, "body.md");
      writeFileSync(body, "What is done, what is left, what needs the owner.\n");
      for (const [script, args] of [["open-pr.sh", ["feat/x", "-", "A title", body]], ["finish-item.sh", ["--ci", dir, body]]]) {
        const { status, out } = run(join(dir, script), args, { cwd: dir, env });
        assert.equal(status, 1, out);
        assert.equal(out, `item-pr.sh names ${base} as the working branch, which is never main or a pilot/ branch: nothing done\n`);
      }
      assert.deepEqual(ghCalls(gh), []);
    }
  });
});
