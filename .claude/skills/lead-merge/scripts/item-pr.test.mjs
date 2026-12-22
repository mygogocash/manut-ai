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
import { ME, REPO, ghCalls, pullRequest, pullState, setBased, setOpen, setPull, standInGh } from "./stand-in-gh.mjs";

const scripts = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "item-pr-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Git with a fixed author and no config of the machine's, a made-up token, and no waiting between GitHub's reads. */
const gitEnv = (home) => ({
  ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com", GH_TOKEN: "made-up", ITEM_PR_POLL: "0",
  GIT_CONFIG_GLOBAL: "/dev/null",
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
/** Branch names git takes that would change GitHub's lookup of a branch's pull requests if they went into it as they
 *  are (pr_open_for in item-pr.sh): a quote ends jq's string, and with `feat/x"or(true)or"` the filter took every pull
 *  request in GitHub's answer, another branch's and a fork's (the lead's review of #150, 2 Dec 2026); & starts another
 *  field of the URL's query, # ends the query, %26 is an & once decoded, and + is a space. pr_plain_branch refuses them. */
const UNPLAIN = ['feat/x"or(true)or"', "feat/x&state=closed", "feat/x#y", "feat/x%26y", "feat/x+y"];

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
    const openWith = (extra, ...args) => run(join(scripts, "open-pr.sh"), args, { cwd: work, env: { ...env, PATH: `${gh}:${process.env.PATH}`, ...extra } });
    const open = (...args) => openWith({}, ...args);
    return { env, home, work, head, gh, body, open, openWith, calls: () => ghCalls(gh) };
  }
  const LIST = `repos/${REPO}/pulls?head=mygogocash:feat/x&state=open&per_page=100`;
  /** The read of CI's runs of feat/x at <head>, and the request that starts one (item 299b). */
  const RUNS = (head) => `repos/${REPO}/actions/workflows/ci.yml/runs?branch=feat/x&head_sha=${head}&per_page=20`;
  const DISPATCH = ["api", "-X", "POST", `repos/${REPO}/actions/workflows/ci.yml/dispatches`, "-f", "ref=feat/x", "--silent"];

  it("refuses main, alpha and a pilot branch as the branch, by any name, before asking GitHub anything", () => {
    const w = world("open-main");
    for (const branch of ["main", "alpha", "pilot/week-1", "pilot/week-2", "refs/heads/alpha", "heads/main"]) {
      const { status, out } = w.open(branch, "34", "[71] Lane diff", w.body);
      assert.equal(status, 1, out);
      assert.match(out, new RegExp(`open-pr refused: ${branch} is not an item branch: nothing opened`));
    }
    assert.deepEqual(w.calls(), []);
  });

  it("refuses a branch that is not on GitHub, even when another ref's name ends in it, before asking GitHub anything", () => {
    const w = world("open-unpushed");
    git(w.env, w.work, "checkout", "-q", "-b", "feat/later");
    // git ls-remote matches the end of a ref, so refs/heads/feat/later also matched this one (CodeRabbit on #150).
    git(w.env, w.work, "push", "-q", "origin", "HEAD:refs/heads/archive/refs/heads/feat/later");
    const { status, out } = w.open("feat/later", "34", "[71] Lane diff", w.body);
    assert.equal(status, 1);
    assert.match(out, /feat\/later is not on GitHub; push it first/);
    assert.deepEqual(w.calls(), []);
  });

  it("refuses a branch name git takes but GitHub's lookup cannot, even with the branch on GitHub, before asking GitHub anything", () => {
    const w = world("open-unplain");
    for (const name of UNPLAIN) {
      git(w.env, w.work, "check-ref-format", "--branch", name);
      // On GitHub, so only its name stops the script before its lookup.
      git(w.env, w.work, "push", "-q", "origin", `HEAD:refs/heads/${name}`);
      const { status, out } = w.open(name, "34", "[71] Lane diff", w.body);
      assert.equal(status, 1, out);
      assert.equal(out, `open-pr refused: ${name} is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes): nothing opened\n`);
    }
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
    setPull(w.gh, 12, { body: "Lane diff.\n\nCloses #34" });
    const { status, out } = w.open("feat/x", "34", "[71] Lane diff", w.body);
    assert.equal(status, 0, out);
    assert.match(out, /feat\/x already has an open pull request, so none was opened/);
    assert.match(out, /#12 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/12 \(into alpha, a draft\)/);
    // The list, then the one pull request's description, to see it closes #34, then CI's runs of its head, and with none,
    // the one run it starts (item 299b).
    assert.deepEqual(w.calls().map((c) => c.slice(0, 2)), [["api", LIST], ["api", `repos/${REPO}/pulls/12`], ["api", RUNS(w.head)], ["api", "-X"]]);
    assert.deepEqual(w.calls()[3], DISPATCH);
    assert.match(out, /started CI on [0-9a-f]{8}: \.claude\/skills\/lead-merge\/scripts\/ci-wait\.sh feat\/x waits for it\n/);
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

  it("takes the branch's open pull request as the ticket's only when it closes the issue given, and compares nothing for -", () => {
    // A run for #34 once accepted a pull request that closes #35 or nothing, which finish-item.sh would then merge
    // through for #34 (CodeRabbit on #150, 2 Dec 2026).
    const w = world("open-exists-issue");
    setOpen(w.gh, [pullRequest({ number: 12, sha: w.head, draft: true })]);
    const said = (body, issue) => {
      setPull(w.gh, 12, { body });
      return w.open("feat/x", issue, "[71] Lane diff", w.body);
    };
    // GitHub's closing words, in any case and with a colon, as well as the "Closes #N" line open-pr.sh writes.
    for (const body of ["Done.\n\nCloses #34", "fixes #34", "Resolves: #34.", "CLOSED #34\n"]) assert.equal(said(body, "34").status, 0, body);
    // Another issue, a longer number, a mention that closes nothing, and no description at all (one opened by hand).
    for (const body of ["Done.\n\nCloses #35", "Closes #345", "Part of #34", "", null]) {
      const { status, out } = said(body, "34");
      assert.equal(status, 1, String(body));
      assert.match(out, /\n#12 does not close #34: its description has no "Closes #34" line\. If #34 is this item's issue, add that line to #12's description on GitHub; if not, run this again with the item's own issue\n$/);
    }
    // With - there is no issue to compare, so the description is not read.
    const before = w.calls().length;
    assert.equal(said("Closes #35", "-").status, 0);
    assert.deepEqual(w.calls().slice(before).map((c) => c[1]), [LIST, RUNS(w.head), "-X"]);
  });

  // Item 299b: a helper's push starts no CI run, so this starts the one run of its head, once.
  it("starts CI once on the branch's head, and not again while a run of it that was not cancelled is there", () => {
    const w = world("open-ci");
    setOpen(w.gh, [pullRequest({ number: 12, sha: w.head, draft: true })]);
    setPull(w.gh, 12, { body: "Closes #34" });
    const runs = (list) => writeFileSync(join(w.gh, "ci-runs.json"), JSON.stringify({ workflow_runs: list }));
    // a push's or a hand-started run that is going or ended: none is started
    for (const run of [{ event: "workflow_dispatch", conclusion: null }, { event: "push", conclusion: "failure" }]) {
      runs([run]);
      const before = w.calls().length;
      const { status, out } = w.open("feat/x", "34", "[71] Lane diff", w.body);
      assert.equal(status, 0, out);
      assert.match(out, /CI already has a run on [0-9a-f]{8}\n$/);
      assert.ok(!w.calls().slice(before).some((c) => c[3]?.endsWith("/dispatches")), JSON.stringify(run));
    }
    // only a pull request's run, or a cancelled one: one is started
    for (const run of [{ event: "pull_request", conclusion: "success" }, { event: "workflow_dispatch", conclusion: "cancelled" }]) {
      runs([run]);
      const before = w.calls().length;
      assert.equal(w.open("feat/x", "34", "[71] Lane diff", w.body).status, 0);
      assert.deepEqual(w.calls().slice(before).at(-1), DISPATCH, JSON.stringify(run));
    }
  });

  it("says how to start CI by hand when GitHub would not start it, and exits 1", () => {
    const w = world("open-ci-refused");
    writeFileSync(join(w.gh, "dispatch.fail"), "");
    const { status, out } = w.open("feat/x", "34", "[71] Lane diff", w.body);
    assert.equal(status, 1);
    assert.match(out, /GitHub would not start CI; start it by hand: gh workflow run ci\.yml --repo mygogocash\/manut-ai --ref feat\/x\n#41 /);
  });

  it("opens a draft into alpha through REST, with the body and its Closes line, then asks CodeRabbit", () => {
    const w = world("open-new");
    const { status, out } = w.open("feat/x", "34", "[71] Lane diff", w.body);
    assert.equal(status, 0, out);
    const calls = w.calls();
    assert.equal(calls.length, 5);
    assert.deepEqual(calls.slice(3), [["api", RUNS(w.head), "--jq", calls[3][3]], DISPATCH]);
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
    assert.match(out, /asked CodeRabbit to review it\nstarted CI on [0-9a-f]{8}: [^\n]+\n#41 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/41\n$/);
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

  it("skips asking CodeRabbit when OPEN_PR_SKIP_CR=1 while still dispatching CI, and stays opt-in", () => {
    const w = world("open-skip-cr");
    // Even if commenting would fail, OPEN_PR_SKIP_CR=1 never posts the @coderabbitai review comment.
    writeFileSync(join(w.gh, "comment.fail"), "");
    const { status, out } = w.openWith({ OPEN_PR_SKIP_CR: "1" }, "feat/x", "34", "[71] Lane diff", w.body);
    assert.equal(status, 0, out);
    const calls = w.calls();
    assert.equal(calls.length, 4);
    assert.ok(!calls.some((c) => c[3]?.endsWith("/comments")), JSON.stringify(calls));
    assert.deepEqual(calls.slice(2), [["api", RUNS(w.head), "--jq", calls[2][3]], DISPATCH]);
    assert.match(out, /skipped asking CodeRabbit to review \(OPEN_PR_SKIP_CR=1\)\nstarted CI on [0-9a-f]{8}: /);
    assert.match(out, /#41 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/41\n$/);
    // Any value other than 1 keeps the CodeRabbit ask active.
    const optIn = world("open-skip-cr-zero");
    const zero = optIn.openWith({ OPEN_PR_SKIP_CR: "0" }, "feat/x", "34", "[71] Lane diff", optIn.body);
    assert.equal(zero.status, 0, zero.out);
    assert.ok(optIn.calls().some((c) => c[3]?.endsWith("/issues/41/comments")));
  });

  it("skips CI dispatch on new and existing pull requests when OPEN_PR_SKIP_CI=1, and stays opt-in", () => {
    // New pull request with OPEN_PR_SKIP_CI=1 still asks CodeRabbit unless OPEN_PR_SKIP_CR=1 is also set.
    const fresh = world("open-skip-ci-new");
    writeFileSync(join(fresh.gh, "dispatch.fail"), "");
    const f = fresh.openWith({ OPEN_PR_SKIP_CI: "1" }, "feat/x", "34", "[71] Lane diff", fresh.body);
    assert.equal(f.status, 0, f.out);
    assert.equal(fresh.calls().length, 3);
    assert.ok(!fresh.calls().some((c) => c.some((arg) => arg.includes("/actions/workflows/ci.yml/"))), JSON.stringify(fresh.calls()));
    assert.match(f.out, /asked CodeRabbit to review it\nskipped CI dispatch \(OPEN_PR_SKIP_CI=1\): train-only CI will check this branch\n#41 /);
    // Existing pull request with OPEN_PR_SKIP_CI=1 skips start_ci as well.
    const existing = world("open-skip-ci-existing");
    setOpen(existing.gh, [pullRequest({ number: 12, sha: existing.head, draft: true })]);
    setPull(existing.gh, 12, { body: "Lane diff.\n\nCloses #34" });
    writeFileSync(join(existing.gh, "dispatch.fail"), "");
    const e = existing.openWith({ OPEN_PR_SKIP_CI: "1" }, "feat/x", "34", "[71] Lane diff", existing.body);
    assert.equal(e.status, 0, e.out);
    assert.equal(existing.calls().length, 2);
    assert.ok(!existing.calls().some((c) => c.some((arg) => arg.includes("/actions/workflows/ci.yml/"))), JSON.stringify(existing.calls()));
    assert.match(e.out, /skipped CI dispatch \(OPEN_PR_SKIP_CI=1\): train-only CI will check this branch\n$/);
    // Both flags together open the draft with neither a CodeRabbit comment nor a CI dispatch.
    const both = world("open-skip-both");
    const b = both.openWith({ OPEN_PR_SKIP_CR: "1", OPEN_PR_SKIP_CI: "1" }, "feat/x", "34", "[71] Lane diff", both.body);
    assert.equal(b.status, 0, b.out);
    assert.equal(both.calls().length, 2);
    assert.match(b.out, /skipped asking CodeRabbit to review \(OPEN_PR_SKIP_CR=1\)\nskipped CI dispatch \(OPEN_PR_SKIP_CI=1\): train-only CI will check this branch\n#41 /);
    // Any value other than 1 still dispatches CI.
    const optIn = world("open-skip-ci-zero");
    const zero = optIn.openWith({ OPEN_PR_SKIP_CI: "0" }, "feat/x", "34", "[71] Lane diff", optIn.body);
    assert.equal(zero.status, 0, zero.out);
    assert.deepEqual(optIn.calls().at(-1), DISPATCH);
  });
});

describe("open-pr.sh for a stacked pull request (item 299f)", () => {
  /** open-pr.sh's world with feat/parent on GitHub, its open pull request #30, and feat/x branched from it. */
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
    git(env, work, "checkout", "-q", "-b", "feat/parent");
    const parent = commit(env, work, "parent.txt", "parent\n");
    git(env, work, "push", "-q", "-u", "origin", "feat/parent");
    git(env, work, "checkout", "-q", "-b", "feat/x");
    const head = commit(env, work, "item.txt", "item\n");
    git(env, work, "push", "-q", "-u", "origin", "feat/x");
    const gh = standInGh(join(home, "gh"));
    // The first read is feat/x's own open pull requests (none), the second feat/parent's.
    setOpen(gh, [pullRequest({ number: 30, branch: "feat/parent", sha: parent })], 2);
    const body = join(home, "body.md");
    writeFileSync(body, "Lane diff b.\n\nNeeds the owner: nothing.\n");
    const open = (...args) => run(join(scripts, "open-pr.sh"), args, { cwd: work, env: { ...env, PATH: `${gh}:${process.env.PATH}` } });
    return { env, work, head, gh, body, open, calls: () => ghCalls(gh) };
  }

  it("opens a draft based on the parent's branch, its body first saying which pull request it is stacked on", () => {
    const w = world("open-stacked");
    const { status, out } = w.open("feat/x", "34", "[72] Lane diff b", w.body, "feat/parent");
    assert.equal(status, 0, out);
    const calls = w.calls();
    assert.deepEqual(calls.slice(0, 2).map((c) => c[1]), [
      `repos/${REPO}/pulls?head=mygogocash:feat/x&state=open&per_page=100`,
      `repos/${REPO}/pulls?head=mygogocash:feat/parent&state=open&per_page=100`,
    ]);
    assert.deepEqual(fields(calls[2]), {
      title: "[72] Lane diff b", head: "feat/x", base: "feat/parent", draft: "true",
      body: "Stacked on #30\n\nLane diff b.\n\nNeeds the owner: nothing.\n\nCloses #34",
    });
    assert.match(out, /opened #41, a draft from feat\/x into feat\/parent for #34\n/);
    // alpha named is the same as none
    const a = world("open-stacked-alpha");
    assert.equal(a.open("feat/x", "-", "t", a.body, "alpha").status, 0);
    assert.equal(fields(a.calls()[1]).base, "alpha");
  });

  it("refuses a base that is main, a pilot branch, the branch itself, not plain, not on GitHub, or without exactly one open pull request", () => {
    const w = world("open-stacked-refused");
    for (const base of ["main", "pilot/week-1", "refs/heads/alpha"]) {
      assert.match(w.open("feat/x", "-", "t", w.body, base).out, new RegExp(`open-pr refused: ${base} is never a stacked pull request's base`));
    }
    assert.match(w.open("feat/x", "-", "t", w.body, "feat/x").out, /open-pr refused: feat\/x cannot be its own base/);
    assert.match(w.open("feat/x", "-", "t", w.body, "feat/a&b").out, /feat\/a&b is not a plain branch name/);
    assert.match(w.open("feat/x", "-", "t", w.body, "feat/gone").out, /open-pr refused: feat\/gone, the base named, is not on GitHub/);
    assert.deepEqual(w.calls(), [], "all refused before asking GitHub anything");
    const none = world("open-stacked-orphan");
    setOpen(none.gh, [], 2);
    const n = none.open("feat/x", "-", "t", none.body, "feat/parent");
    assert.equal(n.status, 1);
    assert.match(n.out, /feat\/parent must have exactly one open pull request to stack on; with none, open this one into alpha/);
    assert.ok(!none.calls().some((c) => c[2] === "POST"));
  });

  it("takes a branch's open pull request into the base named, and says so when it is into another", () => {
    const w = world("open-stacked-exists");
    setOpen(w.gh, [pullRequest({ number: 12, base: "feat/parent", sha: w.head })], 1);
    assert.equal(w.open("feat/x", "-", "t", w.body, "feat/parent").status, 0);
    const other = world("open-stacked-exists-alpha");
    setOpen(other.gh, [pullRequest({ number: 12, base: "feat/parent", sha: other.head })], 1);
    const o = other.open("feat/x", "-", "t", other.body);
    assert.equal(o.status, 1);
    assert.match(o.out, /#12 https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/12 \(into feat\/parent\)\nfinish-item\.sh merges an item only through exactly one open pull request into alpha/);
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
    for (const f of ["finish-item.sh", "item-pr.sh", "auto-merge.sh"]) copyFileSync(join(scripts, f), join(bin, f));
    writeFileSync(join(bin, "ci-wait.sh"), `#!/bin/bash
printf 'ci-wait\\037%s\\037%s\\037\\036' "$1" "$2" >> "${gh}/calls"
[ -n "\${WAIT_DIRTIES:-}" ] && echo stray > "${lead}/stray.txt"
[ -n "\${WAIT_CLOSES:-}" ] && echo "[]" > "${gh}/open.json"
[ -n "\${WAIT_COMMITS:-}" ] && git -C "${item}" commit -q --allow-empty -m late
exit "\${WAIT_VERDICT:-0}"
`);
    chmodSync(join(bin, "ci-wait.sh"), 0o755);
    const message = join(home, "message");
    writeFileSync(message, "Merge item 1\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n");
    const finish = (extra = {}, ...args) =>
      run(join(bin, "finish-item.sh"), [...args, item, message], { env: { ...env, PATH: `${gh}:${process.env.PATH}`, LEAD_WORKTREE: lead, ...extra } });
    const autoMerge = () => run(join(bin, "auto-merge.sh"), [item, message], { env: { ...env, PATH: `${gh}:${process.env.PATH}`, LEAD_WORKTREE: lead } });
    /** The calls in order, shortened: "read" for a read of the open pull requests, "ci-wait", "pr ready <n>". */
    const steps = () => ghCalls(gh).map((c) => (c[0] === "ci-wait" ? "ci-wait" : c[0] === "pr" ? `pr ${c[1]} ${c[2]}` : c[1].startsWith(`repos/${REPO}/pulls?`) ? "read" : c.join(" ")));
    const leadHead = () => git(env, lead, "rev-parse", "HEAD");
    const onGitHub = () => git(env, repo, "ls-remote", "origin", "refs/heads/feat/x");
    return { env, lead, item, head, gh, finish, autoMerge, steps, leadHead, onGitHub };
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

  it("reads the item's branch on GitHub by its own ref, never another whose name ends in it", () => {
    // git ls-remote matches the end of a ref (CodeRabbit on #150, 2 Dec 2026): with feat/x gone from GitHub,
    // refs/heads/archive/refs/heads/feat/x at the same commit answered for it.
    const w = world("fin-archive");
    git(w.env, w.item, "push", "-q", "origin", `${w.head}:refs/heads/archive/refs/heads/feat/x`, ":refs/heads/feat/x");
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1, out);
    assert.equal(out, `GitHub has feat/x at nothing, the worktree at ${w.head}: push it, so CI checks the commit that merges\n`);
    assert.deepEqual(w.steps(), []);
    assert.equal(w.leadHead(), before);
    assert.ok(existsSync(w.item));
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

  it("refuses a stacked pull request until its base is alpha, saying what it waits for (item 299f)", () => {
    const w = world("fin-stacked", { base: "feat/parent" });
    const before = w.leadHead();
    const { status, out } = w.finish({}, "--ci");
    assert.equal(status, 1);
    assert.match(out, /#41 \(https:\/\/github\.com\/mygogocash\/manut-ai\/pull\/41\) is stacked on feat\/parent, not into alpha: it merges after feat\/parent's pull request does/);
    assert.deepEqual(w.steps(), ["read"]);
    untouched(w, before);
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
    // Marked after every check, and the pull request read once more after that, right before the merge.
    assert.deepEqual(w.steps(), ["read", "ci-wait", "read", "pr ready 41", "read"]);
    assert.deepEqual(ghCalls(w.gh).at(-2), ["pr", "ready", "41", "--repo", REPO]);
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
    // The helper pushed again while CI ran: the entry is kept for the queue's next pass (75), not held (CodeRabbit on #727).
    const pushed = world("fin-draft-pushed", { draft: true });
    const leadBefore = pushed.leadHead();
    const p = pushed.finish({ WAIT_COMMITS: "1" }, "--ci");
    assert.equal(p.status, 75, p.out);
    assert.match(p.out, /feat\/x moved here while CI ran: nothing merged/);
    assert.equal(pushed.leadHead(), leadBefore);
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

  it("checks the pull request, the item's head and the lead's worktree again after marking a draft ready, right before the merge", () => {
    // gh pr ready is a call to GitHub that can take a while. In the lead's review of #150 (2 Dec 2026) a lead's worktree
    // switched to another branch during it took the merge, while the script said it merged into the first. The stand-in
    // gh runs each case's commands during that call.
    const cases = {
      switched: (w) => [`git -C "${w.lead}" checkout -q -b other-session`, /the lead's worktree is no longer on feat\/continue-alpha: nothing merged, though #41 is now marked ready for review\n/],
      detached: (w) => [`git -C "${w.lead}" checkout -q --detach`, /the lead's worktree is no longer on feat\/continue-alpha: nothing merged, though #41 is now marked ready for review\n/],
      dirtied: (w) => [`echo stray > "${w.lead}/stray.txt"`, /the lead's worktree has uncommitted files: nothing merged, though #41 is now marked ready for review\n/],
      closed: (w) => [`echo "[]" > "${w.gh}/open.json"`, /feat\/x has no open pull request[\s\S]*\nnothing merged, though #41 is now marked ready for review\n/],
      replaced: (w) => [`echo '${JSON.stringify([pullRequest({ number: 42, sha: w.head })])}' > "${w.gh}/open.json"`, /feat\/x's open pull request is now #42, not #41: nothing merged, though #41 is now marked ready for review\n/],
      // A push to the item's branch that GitHub does not show on the pull request yet.
      pushed: (w) => [`git -C "${w.item}" push -q origin "$(git -C "${w.item}" commit-tree "${w.head}^{tree}" -p "${w.head}" -m late):refs/heads/feat/x"`, /feat\/x moved on GitHub: nothing merged, though #41 is now marked ready for review\n/],
      // The same push once GitHub shows it on the pull request: pr_require sees the head move, which is 75 as well (CodeRabbit on #727).
      pushedShown: (w) => {
        const sha = "1".repeat(40);
        return [`echo '${JSON.stringify([pullRequest({ sha })])}' > "${w.gh}/open.json"`, /#41's head on GitHub is 1{40}, not [0-9a-f]{40}[\s\S]*nothing merged, though #41 is now marked ready for review\n/];
      },
      // A commit in the item's worktree, which the merge would not hold and the clean-up would remove.
      committed: (w) => [`git -C "${w.item}" commit -q --allow-empty -m late`, /feat\/x moved here: nothing merged, though #41 is now marked ready for review\n/],
    };
    for (const [name, made] of Object.entries(cases)) {
      const w = world(`fin-after-ready-${name}`, { draft: true });
      const [during, said] = made(w);
      writeFileSync(join(w.gh, "on-ready"), `${during}\n`);
      const before = w.leadHead();
      const { status, out } = w.finish({}, "--ci");
      // The item's own branch moving is 75, which the queue keeps queued for its next pass; every other refusal is held
      // (CodeRabbit on #727).
      assert.equal(status, name === "pushed" || name === "committed" || name === "pushedShown" ? 75 : 1, `${name}: ${out}`);
      assert.match(out, said, name);
      assert.deepEqual(w.steps(), ["read", "ci-wait", "read", "pr ready 41", "read"], name);
      // Nothing merged anywhere: not on the lead's branch, nor on the branch or detached head its worktree went to, and
      // the item's worktree and its branch on GitHub are kept.
      assert.equal(git(w.env, w.lead, "rev-parse", "feat/continue-alpha"), before, name);
      assert.equal(w.leadHead(), before, name);
      assert.ok(existsSync(w.item), name);
      assert.notEqual(w.onGitHub(), "", name);
    }
  });

  it("refuses a branch name git takes but GitHub's lookup cannot, the auto-merge way too, before asking GitHub anything", () => {
    const w = world("fin-unplain");
    const before = w.leadHead();
    for (const name of UNPLAIN) {
      // On GitHub at the head, so only its name stops either script before its lookup.
      git(w.env, w.item, "checkout", "-q", "-b", name);
      git(w.env, w.item, "push", "-q", "origin", `HEAD:refs/heads/${name}`);
      const f = w.finish({}, "--ci");
      assert.equal(f.status, 1, f.out);
      assert.equal(f.out, `${name} is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes): nothing merged or removed\n`);
      const a = w.autoMerge();
      assert.equal(a.status, 1, a.out);
      assert.equal(a.out, `auto-merge refused: ${name} is not a plain branch name (letters, digits, dots, underscores, hyphens and slashes)\n`);
    }
    assert.deepEqual(w.steps(), []);
    assert.equal(w.leadHead(), before);
    assert.ok(existsSync(w.item));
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
  /** Runs the script on #41 with a stand-in git first on PATH that runs `before(git)`, a bash line given the real git's
   *  path, when the script deletes feat/x, then passes every call on to git itself: what GitHub or another push does
   *  between the script's read of the branch and its deletion. */
  function deleting(w, before) {
    const realGit = execFileSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const shim = join(w.home, "git-shim");
    mkdirSync(shim);
    writeFileSync(join(shim, "git"), ["#!/bin/bash", `case "$*" in *" origin :refs/heads/feat/x") ${before(realGit)} ;; esac`, `exec "${realGit}" "$@"`, ""].join("\n"));
    chmodSync(join(shim, "git"), 0o755);
    return run(join(scripts, "delete-merged.sh"), ["41"], { env: { ...w.env, PATH: `${shim}:${w.gh}:${process.env.PATH}`, ITEM_PR_TRIES: "3" } });
  }

  it("deletes the branch once GitHub shows the pull request merged, reading again until it does", () => {
    const w = world("del-merged");
    setPull(w.gh, 41, pullState({ merged: false, open: true, sha: w.head }), 1);
    setPull(w.gh, 41, pullState({ sha: w.head }));
    const { status, out } = w.remove("41");
    assert.equal(status, 0, out);
    assert.match(out, /deleted feat\/x, #41's branch, on GitHub; #41 shows merged/);
    assert.equal(w.onGitHub(), "");
    // Who the scripts act as, read once, then #41 until it shows merged, then the pull requests stacked on its branch.
    assert.deepEqual(w.calls().map((c) => c.filter((a, i) => a !== "--jq" && c[i - 1] !== "--jq").slice(1).join(" ")),
      ["user", `repos/${REPO}/pulls/41`, `repos/${REPO}/pulls/41`, `--paginate repos/${REPO}/pulls?base=feat/x&state=open&per_page=100`]);
  });

  it("bases the pull requests stacked on the merged branch on alpha before deleting it, and keeps it when it cannot (item 299f)", () => {
    const w = world("del-stacked");
    setPull(w.gh, 41, pullState({ sha: w.head }));
    setBased(w.gh, "feat/x", [50, 51]);
    const { status, out } = w.remove("41");
    assert.equal(status, 0, out);
    assert.match(out, /#50 was stacked on feat\/x: its base is now alpha\n#51 was stacked on feat\/x: its base is now alpha\ndeleted feat\/x/);
    assert.deepEqual(w.calls().filter((c) => c[2] === "PATCH"), [50, 51].map((n) => ["api", "-X", "PATCH", `repos/${REPO}/pulls/${n}`, "-f", "base=alpha", "--silent"]));
    assert.equal(w.onGitHub(), "");
    // one GitHub would not change: the branch stays, or deleting it would close that one unmerged
    const refused = world("del-stacked-refused");
    setPull(refused.gh, 41, pullState({ sha: refused.head }));
    setBased(refused.gh, "feat/x", [50, 51]);
    writeFileSync(join(refused.gh, "retarget-51.fail"), "");
    const r = refused.remove("41");
    assert.equal(r.status, 1);
    assert.match(r.out, /feat\/x is still the base of #51, whose base GitHub would not change to alpha: it is kept/);
    assert.notEqual(refused.onGitHub(), "");
    // and when GitHub cannot say which are stacked on it
    const blind = world("del-stacked-unread");
    setPull(blind.gh, 41, pullState({ sha: blind.head }));
    writeFileSync(join(blind.gh, "based.fail"), "");
    const b = blind.remove("41");
    assert.equal(b.status, 1);
    assert.match(b.out, /could not read which pull requests are stacked on feat\/x: it is kept/);
    assert.notEqual(blind.onGitHub(), "");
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
    const d = deleting(during, (g) => `"${g}" --git-dir "${during.origin}" update-ref -d refs/heads/feat/x`);
    assert.equal(d.status, 0, d.out);
    assert.match(d.out, /#41 shows merged, and its branch feat\/x is gone: GitHub deleted it meanwhile/);
    assert.doesNotMatch(d.out, /could not delete/);
    assert.equal(during.onGitHub(), "");
  });

  it("reads the branch on GitHub by its own ref, never another whose name ends in it", () => {
    // With feat/x gone, git ls-remote's match of the end of a ref took refs/heads/archive/refs/heads/feat/x for it, at the
    // merged commit, and the script then said it could not delete a branch that was already gone (CodeRabbit on #150).
    const w = world("del-archive");
    setPull(w.gh, 41, pullState({ sha: w.head }));
    git(w.env, w.repo, "push", "-q", "origin", `${w.head}:refs/heads/archive/refs/heads/feat/x`, ":refs/heads/feat/x");
    const { status, out } = w.remove("41");
    assert.equal(status, 0, out);
    assert.match(out, /#41 shows merged, and its branch feat\/x is already gone\n/);
    assert.doesNotMatch(out, /could not delete/);
    assert.notEqual(git(w.env, w.repo, "ls-remote", "origin", "refs/heads/archive/refs/heads/feat/x"), "");
  });

  it("keeps the branch of a pull request GitHub has not shown merged, or that was closed unmerged", () => {
    const open = world("del-open");
    setPull(open.gh, 41, pullState({ merged: false, open: true, sha: open.head }));
    const o = open.remove("41");
    assert.equal(o.status, 1);
    assert.match(o.out, /#41 is not merged on GitHub yet: its branch feat\/x is kept/);
    assert.equal(open.calls().length, 4);
    assert.notEqual(open.onGitHub(), "");
    const closed = world("del-closed");
    setPull(closed.gh, 41, pullState({ merged: false, sha: closed.head }));
    const c = closed.remove("41");
    assert.equal(c.status, 1);
    assert.match(c.out, /#41 was closed without merging: its branch feat\/x is kept/);
    assert.equal(closed.calls().length, 2);
    assert.notEqual(closed.onGitHub(), "");
  });

  it("keeps the branch of a pull request another person or a bot opened, and deletes nothing without knowing who it acts as", () => {
    // CLAUDE.md leaves deleting a branch someone else made to the owner: only a pull request the account these scripts
    // act as opened (open-pr.sh's) has its branch deleted here.
    const w = world("del-author");
    setPull(w.gh, 41, pullState({ sha: w.head, by: "someone-else" }));
    setPull(w.gh, 42, pullState({ sha: w.head, by: "dependabot[bot]" }));
    const { status, out } = w.remove("41", "42");
    assert.equal(status, 1);
    assert.ok(out.includes(`#41 was opened by someone-else, not ${ME}, the account these scripts act as: its branch feat/x is theirs, which the owner deletes, so it is kept\n`), out);
    assert.ok(out.includes(`#42 was opened by dependabot[bot], not ${ME}`), out);
    assert.notEqual(w.onGitHub(), "");
    assert.deepEqual(w.calls().map((c) => c[1]), ["user", `repos/${REPO}/pulls/41`, `repos/${REPO}/pulls/42`]);
    const blind = world("del-no-user");
    setPull(blind.gh, 41, pullState({ sha: blind.head }));
    writeFileSync(join(blind.gh, "user.fail"), "");
    const b = blind.remove("41");
    assert.equal(b.status, 1);
    assert.match(b.out, /could not read from GitHub which account this acts as: nothing deleted\n/);
    assert.notEqual(blind.onGitHub(), "");
    assert.equal(blind.calls().length, 1);
  });

  it("deletes with the merged head as its lease, so a commit pushed during the deletion keeps the branch", () => {
    // The read of the branch and its deletion are two connections. A stand-in git pushes a late commit to feat/x at
    // origin just before passing the deletion on to git itself; with the lease, git refuses the deletion.
    const w = world("del-lease");
    setPull(w.gh, 41, pullState({ sha: w.head }));
    const late = git(w.env, w.repo, "commit-tree", `${w.head}^{tree}`, "-p", w.head, "-m", "late");
    // At origin under another name first, so the stand-in can move feat/x to it there.
    git(w.env, w.repo, "push", "-q", "origin", `${late}:refs/heads/late-commit`);
    const d = deleting(w, (g) => `"${g}" --git-dir "${w.origin}" update-ref refs/heads/feat/x ${late}`);
    assert.equal(d.status, 1, d.out);
    assert.ok(d.out.includes(`feat/x moved while it was being deleted (it is at ${late.slice(0, 7)}, ${w.head.slice(0, 7)} merged): it is kept, since its newer commits are in no merge\n`), d.out);
    assert.doesNotMatch(d.out, /deleted feat\/x/);
    assert.equal(w.onGitHub().split("\t")[0], late);
  });

  it("keeps a merged pull request's branch whose name git takes but the lookup could not", () => {
    const w = world("del-unplain");
    const numbers = UNPLAIN.map((name, i) => {
      git(w.env, w.repo, "push", "-q", "origin", `HEAD:refs/heads/${name}`);
      setPull(w.gh, 51 + i, pullState({ branch: name, sha: w.head }));
      return String(51 + i);
    });
    const { status, out } = w.remove(...numbers);
    assert.equal(status, 1);
    UNPLAIN.forEach((name, i) => {
      assert.ok(out.includes(`#${51 + i}'s branch ${name} is not a plain name: nothing deleted\n`), out);
      assert.notEqual(w.onGitHub(name), "", name);
    });
  });

  it("keeps a branch that moved after the merge, and never deletes main, alpha, a pilot or cloud branch, or another base's", () => {
    const w = world("del-guards");
    setPull(w.gh, 41, pullState({ sha: "e".repeat(40) }));
    const moved = w.remove("41");
    assert.equal(moved.status, 1);
    assert.match(moved.out, /feat\/x moved after #41 merged .*: it is kept/);
    const cases = { 42: { branch: "pilot/week-1" }, 43: { branch: "cloud/night" }, 44: { branch: "main" }, 45: { base: "main" }, 46: { from: "someone/fork" }, 47: { branch: "alpha" }, 48: { branch: "refs/heads/alpha" } };
    for (const [n, s] of Object.entries(cases)) setPull(w.gh, n, pullState({ sha: w.head, ...s }));
    const { status, out } = w.remove("42", "43", "44", "45", "46", "47", "48", "x");
    assert.equal(status, 1);
    assert.match(out, /#42's branch is pilot\/week-1, which is never deleted here/);
    assert.match(out, /#43's branch is cloud\/night, which is never deleted here/);
    assert.match(out, /#44's branch is main, which is never deleted here/);
    assert.match(out, /#45 went into main, not alpha: only an item's branch is deleted here/);
    assert.match(out, /#46's branch is in someone\/fork, not mygogocash\/manut-ai: nothing deleted/);
    assert.match(out, /#47's branch is alpha, which is never deleted here/);
    assert.match(out, /#48's branch is refs\/heads\/alpha, which is never deleted here/);
    assert.match(out, /x is not a pull request number: nothing deleted/);
    assert.notEqual(w.onGitHub(), "");
    assert.notEqual(w.onGitHub("alpha"), "");
  });
});

describe("item-pr.sh's working branch", () => {
  it("is never main or a pilot branch, by any name: open-pr.sh and finish-item.sh stop before anything else if it says one", () => {
    const named = readFileSync(join(scripts, "item-pr.sh"), "utf8");
    assert.equal(named.split("\npr_base=alpha\n").length, 2);
    // refs/heads/main and heads/main are main to git push, and refs/heads/alpha would make every script's comparison
    // with the branch's own name miss.
    for (const base of ["main", "pilot/week-1", "refs/heads/main", "heads/main", "refs/heads/alpha", "refs/heads/pilot/week-1", ""]) {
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
        assert.equal(out, `item-pr.sh names '${base}' as the working branch, which is never main or a pilot/ branch, by any name: nothing done\n`);
      }
      assert.deepEqual(ghCalls(gh), []);
    }
  });
});

describe("item-pr.test.mjs's own git", () => {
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

describe("start-item.sh for a stacked item (item 299f)", () => {
  /** HOME holds the clone the script works in (Developer/manut-ai) of an origin with alpha and feat/parent, fetched. */
  function world(name) {
    const home = join(scratch, name);
    const env = gitEnv(home);
    const origin = join(home, "origin.git");
    mkdirSync(join(home, "Developer"), { recursive: true });
    git(env, home, "init", "-q", "--bare", origin);
    const repo = join(home, "Developer", "manut-ai");
    git(env, home, "clone", "-q", origin, repo);
    commit(env, repo, "base.txt", "base\n");
    git(env, repo, "push", "-q", "origin", "HEAD:refs/heads/alpha");
    git(env, repo, "checkout", "-q", "-b", "feat/parent");
    commit(env, repo, "parent.txt", "parent\n");
    git(env, repo, "push", "-q", "-u", "origin", "feat/parent");
    git(env, repo, "checkout", "-q", "alpha");
    const gh = standInGh(join(home, "gh"));
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "pnpm"), "#!/bin/bash\nexit 0\n");
    chmodSync(join(bin, "pnpm"), 0o755);
    const start = (...args) => run(join(scripts, "start-item.sh"), args, { cwd: home, env: { ...env, PATH: `${bin}:${gh}:${process.env.PATH}` } });
    return { env, home, origin, repo, start };
  }

  it("starts from the parent that is on GitHub", () => {
    const w = world("start-parent");
    const { status, out } = w.start("72", "b", "feat/b", "feat/parent");
    assert.equal(status, 0, out);
    assert.ok(existsSync(join(w.home, ".t3", "worktrees", "manut-ai", "cc-item72-b", "parent.txt")), "the worktree has the parent's work");
  });

  it("refuses a parent GitHub deleted, though a fetch that does not prune still holds its tracking ref", () => {
    const w = world("start-stale");
    assert.ok(git(w.env, w.repo, "rev-parse", "--verify", "refs/remotes/origin/feat/parent"), "the clone has the tracking ref");
    git(w.env, w.origin, "update-ref", "-d", "refs/heads/feat/parent");
    const { status, out } = w.start("72", "b", "feat/b", "feat/parent");
    assert.equal(status, 1, out);
    assert.match(out, /feat\/parent is not on GitHub \(origin\/feat\/parent\): no worktree made/);
    assert.ok(!existsSync(join(w.home, ".t3", "worktrees", "manut-ai", "cc-item72-b")), "no worktree");
  });
});
