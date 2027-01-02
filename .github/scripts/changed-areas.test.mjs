// Tests for changed-areas.mjs, run by `node --test` (the root `pnpm test` does, and CI's first job). A wrong answer
// here would skip a check without anyone seeing, so the rules that keep the skipping safe are each pinned.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { AREAS, MOST_FILES, MOST_TRIES, RUST_LEGS, areasOf, canRunRustMacosCheck, decide, integrates, needsRustMacosCheck, pushRuns, rustLegs } from "./changed-areas.mjs";

const on = (areas) => AREAS.filter((area) => areas[area]).sort();
const every = [...AREAS].sort();
const REPO = "mygogocash/manut-ai";
const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const files = (...names) => names.map((filename) => ({ filename }));
/** GitHub as a push run asks it: the last green run's commit on the branch, then the files changed since. A branch with
 *  no green run of its own asks for the newest green runs of every branch (`elsewhere`, newest first), and compares
 *  them with its head in turn (`statuses`, by commit; `status` for any other), each comparison listing `changed`, or a
 *  commit's own list in `changedBy`. A push to main or a pilot branch also reads that list for a nearer commit. */
/** The branch's own green runs are `own` when given (each [event, sha], newest first), else one push run of `green`.
 *  `sameTrees` names the commits whose tree GitHub's comparison shows is the head's own (item 299b); any other compared
 *  commit has a tree of its own. `elsewhere` entries may name [head_branch, head_sha, event = "push", conclusion = "success", id].
 *  `jobsByRunId`, `pullsByCommit`, and `prRunsByHead` back Path 1 / Path 2 main-push verification tests. */
const github = ({
  green = BASE,
  own,
  status = "ahead",
  changed = files("docs/plan.md"),
  elsewhere = [],
  statuses = {},
  changedBy = {},
  sameTrees = [],
  jobsByRunId = {},
  pullsByCommit = {},
  prRunsByHead = {},
  commitsBySha = {},
} = {}) => {
  const asked = [];
  const api = async (path) => {
    asked.push(path);
    if (path.includes("/actions/workflows/ci.yml/runs?branch=")) {
      const runs = own ?? (green ? [["push", green]] : []);
      return { workflow_runs: runs.map(([event, head_sha], i) => ({ id: 1000 + i, event, head_sha, conclusion: "success" })) };
    }
    const prRuns = /\/actions\/workflows\/ci\.yml\/runs\?event=pull_request&status=success&head_sha=([0-9a-f]+)&per_page=30$/.exec(path);
    if (prRuns) {
      const entry = prRunsByHead[prRuns[1]];
      if (entry instanceof Error) throw entry;
      return { workflow_runs: entry ?? [] };
    }
    if (path.includes("/actions/workflows/ci.yml/runs?")) {
      return {
        workflow_runs: elsewhere.map(([head_branch, head_sha, event = "push", conclusion = "success", id], i) => ({
          id: id ?? (2000 + i),
          head_branch,
          head_sha,
          event,
          conclusion,
        })),
      };
    }
    const jobsMatch = /\/actions\/runs\/(\d+)\/jobs\?per_page=100&filter=latest$/.exec(path);
    if (jobsMatch) {
      const entry = jobsByRunId[Number(jobsMatch[1])];
      if (entry instanceof Error) throw entry;
      if (entry !== undefined) return entry;
      throw new Error(`unexpected jobs run ${jobsMatch[1]}`);
    }
    const pullsMatch = /\/commits\/([0-9a-f]+)\/pulls\?per_page=100$/.exec(path);
    if (pullsMatch) {
      const entry = pullsByCommit[pullsMatch[1]];
      if (entry instanceof Error) throw entry;
      return entry ?? [];
    }
    const commitMatch = /\/commits\/([0-9a-f]+)$/.exec(path);
    if (commitMatch) {
      const entry = commitsBySha[commitMatch[1]];
      if (entry instanceof Error) throw entry;
      if (entry !== undefined) return entry;
      throw new Error(`unexpected commit ${commitMatch[1]}`);
    }
    const compare = /\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(path);
    if (compare) {
      const [, from, to] = compare;
      return {
        status: statuses[from] ?? status, files: changedBy[from] ?? changed,
        base_commit: { sha: from, commit: { tree: { sha: "e".repeat(40) } } },
        commits: [{ sha: to, commit: { tree: { sha: sameTrees.includes(from) ? "e".repeat(40) : "f".repeat(40) } } }],
      };
    }
    throw new Error(`unexpected ${path}`);
  };
  return { api, asked };
};
const push = { event: "push", repository: REPO, sha: HEAD, branch: "pilot/week-1" };

describe("what a changed file needs", () => {
  it("runs only the jobs that can see it", () => {
    assert.deepEqual(on(areasOf(["apps/api/src/feed.ts"])), ["api", "typecheck"]);
    assert.deepEqual(on(areasOf(["apps/web/src/App.tsx"])), ["api", "phones", "typecheck", "web"]);
    assert.deepEqual(on(areasOf(["apps/desktop/src/sessions/newMenu.ts"])), ["desktop", "e2e", "typecheck"]);
    assert.deepEqual(on(areasOf(["apps/desktop/e2e/kit-lanes.spec.ts"])), ["e2e", "typecheck"]);
    assert.deepEqual(on(areasOf(["apps/desktop/src-tauri/src/lib.rs"])), ["desktop", "rust"]);
    assert.deepEqual(on(areasOf(["apps/desktop/src-tauri/icons/icon.png"])), ["desktop", "rust"]);
  });

  it("runs the phone app's type check and its tests, which are in the web job, for any of its files, shell included", () => {
    for (const path of ["apps/phone/src/PhoneApp.tsx", "apps/phone/test/keychain.test.ts", "apps/phone/package.json",
      "apps/phone/src-tauri/vault/ios/Sources/VaultPlugin.swift", "apps/phone/src-tauri/gen/apple/project.yml"]) {
      assert.deepEqual(on(areasOf([path])), ["typecheck", "web"], path);
    }
  });

  it("also runs the desktop's job, which tests the lockfile floors, for the phone app's Cargo.lock", () => {
    assert.deepEqual(on(areasOf(["apps/phone/src-tauri/Cargo.lock"])), ["desktop", "typecheck", "web"]);
  });

  it("runs every app's jobs for a shared package, and Rust only for packages embedded into the desktop shell via include_str!", () => {
    assert.deepEqual(on(areasOf(["packages/approval-core/src/index.ts"])), ["api", "desktop", "e2e", "packages", "phones", "typecheck", "web"]);
    for (const path of [
      "packages/mask-secrets/src/secrets.json",
      "packages/mask-secrets/test/secrets.cases.json",
      "packages/mask-secrets/src/index.ts",
      "packages/step-risk/src/words.json",
      "packages/step-risk/test/names.cases.json",
      "packages/step-risk/src/index.ts",
      "packages/connection-catalog/src/catalog.json",
      "packages/connection-catalog/test/catalog.cases.json",
      "packages/connection-catalog/src/index.ts",
      "packages/approval-core/test/cases.json",
    ]) {
      assert.deepEqual(on(areasOf([path])), ["api", "desktop", "e2e", "packages", "phones", "rust", "typecheck", "web"], path);
    }
    for (const sibling of ["packages/step-risk-extra/src/index.ts", "packages/connection-catalog-extra/src/index.ts"]) {
      assert.deepEqual(on(areasOf([sibling])), ["api", "desktop", "e2e", "packages", "phones", "typecheck", "web"], sibling);
    }
  });

  it("runs the phone's and the web's jobs for the shared mobile views, and none of the desktop's (item 335b)", () => {
    for (const path of ["packages/mobile-ui/src/frame/PhoneFrame.tsx", "packages/mobile-ui/src/frame/frame.css",
      "packages/mobile-ui/test/boundaries.test.ts", "packages/mobile-ui/package.json"]) {
      assert.deepEqual(on(areasOf([path])), ["api", "packages", "phones", "typecheck", "web"], path);
    }
    // A package the desktop imports still runs the desktop's jobs, beside the mobile views or alone.
    for (const path of ["packages/ui-kit/src/marks.tsx", "packages/format/src/index.ts", "packages/machine-client/src/remote.ts"]) {
      assert.deepEqual(on(areasOf([path])), ["api", "desktop", "e2e", "packages", "phones", "typecheck", "web"], path);
      assert.deepEqual(on(areasOf(["packages/mobile-ui/src/index.ts", path])), ["api", "desktop", "e2e", "packages", "phones", "typecheck", "web"], path);
    }
    // A name that only starts like it is another package.
    assert.deepEqual(on(areasOf(["packages/mobile-ui-extra/src/index.ts"])), ["api", "desktop", "e2e", "packages", "phones", "typecheck", "web"]);
  });

  it("runs the two jobs whose tests read the docs for a change of words, and nothing heavy", () => {
    for (const path of ["docs/handoff.md", "docs/plan.md", "README.md", "CLAUDE.md", "apps/desktop/README.md", "apps/api/NOTES.md"]) {
      assert.deepEqual(on(areasOf([path])), ["api", "desktop"], path);
    }
  });

  it("runs the jobs that test the other scripts and workflows for a change to one", () => {
    assert.deepEqual(on(areasOf([".github/workflows/release-desktop.yml"])), ["api", "desktop"]);
    assert.deepEqual(on(areasOf([".github/scripts/check-dev-deploys.mjs"])), ["api", "desktop"]);
    assert.deepEqual(on(areasOf([".github/scripts/e2e-timings.mjs"])), ["api", "desktop"]);
  });

  it("runs the browser jobs too for the scripts they run: the shards' split and the summary that passes them", () => {
    for (const path of [".github/scripts/e2e-shards.mjs", ".github/scripts/playwright-summary.mjs"]) {
      assert.deepEqual(on(areasOf([path])), ["api", "desktop", "e2e", "phones"], path);
    }
    // New timings move files between shards, so the shards run on them.
    assert.deepEqual(on(areasOf(["apps/desktop/e2e/timings.json"])), ["e2e", "typecheck"]);
  });

  it("runs everything for CI's own parts and for what every package installs from", () => {
    for (const path of [".github/workflows/ci.yml", ".github/actions/setup-workspace/action.yml", ".github/scripts/changed-areas.mjs",
      "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"]) {
      assert.deepEqual(on(areasOf([path])), every, path);
    }
  });

  it("runs everything for a file no rule names, so a new folder is never skipped by default", () => {
    assert.deepEqual(on(areasOf(["apps/kiosk/src/main.ts"])), every);
    assert.deepEqual(on(areasOf(["scripts/release.sh"])), every);
    assert.deepEqual(on(areasOf(["docs/plan.md", "something-new.toml"])), every);
  });

  it("runs nothing for files no job reads", () => {
    assert.deepEqual(on(areasOf([".gitignore", ".claude/settings.json", ".github/dependabot.yml", "LICENSE"])), []);
  });

  it("runs the desktop's job, where their tests are, for the lead's merge scripts", () => {
    assert.deepEqual(on(areasOf([".claude/skills/lead-merge/scripts/ci-wait.sh"])), ["desktop"]);
    assert.deepEqual(on(areasOf([".claude/skills/lead-merge/SKILL.md"])), ["api", "desktop"]);
    assert.deepEqual(on(areasOf([".claude/skills/helper/scripts/x.sh"])), []);
  });

  it("adds up what several files need", () => {
    assert.deepEqual(on(areasOf(["docs/plan.md", "apps/desktop/src-tauri/Cargo.toml"])), ["api", "desktop", "rust"]);
    assert.deepEqual(on(areasOf([])), []);
  });
});

describe("a push", () => {
  it("is measured from the last commit CI passed on this branch, so a cancelled or failed run's files are still counted", async () => {
    const { api, asked } = github({ changed: files("docs/plan.md", "apps/api/src/feed.ts") });
    const { areas, why } = await decide(push, {}, api);
    assert.deepEqual(on(areas), ["api", "desktop", "typecheck"]);
    assert.match(asked[0], /\/actions\/workflows\/ci\.yml\/runs\?branch=pilot%2Fweek-1&status=success&per_page=30$/);
    assert.equal(asked[1], `/repos/${REPO}/compare/${BASE}...${HEAD}`);
    assert.match(why, /since aaaaaaa, the last commit CI passed on/);
  });

  it("counts a renamed file where it was and where it is", async () => {
    const { api } = github({ changed: [{ filename: "docs/old-notes.md", previous_filename: "apps/desktop/src-tauri/src/notes.rs" }] });
    assert.deepEqual(on((await decide(push, {}, api)).areas), ["api", "desktop", "rust"]);
  });

  it("runs everything when CI has never passed on the branch, nor lately on main, alpha or a pilot branch", async () => {
    const { api, asked } = github({ green: null, elsewhere: [["feat/other", "c".repeat(40)], ["cloud/format", "d".repeat(40)]] });
    const { areas, why } = await decide(push, {}, api);
    assert.deepEqual(on(areas), every);
    assert.equal(asked.length, 2);
    assert.match(asked[1], /\/actions\/workflows\/ci\.yml\/runs\?status=success&per_page=100$/);
    assert.match(why, /^Every job runs: CI has not passed on pilot\/week-1 yet, nor on main, alpha or a pilot branch lately/);
  });

  it("runs everything when history was rewritten or the list may be cut short or is empty", async () => {
    for (const status of ["diverged", "behind", "identical"]) {
      assert.deepEqual(on((await decide(push, {}, github({ status }).api)).areas), every, status);
    }
    const many = files(...Array.from({ length: MOST_FILES }, (_, i) => `docs/note-${i}.md`));
    assert.deepEqual(on((await decide(push, {}, github({ changed: many }).api)).areas), every);
    assert.deepEqual(on((await decide(push, {}, github({ changed: files(...many.slice(1).map((f) => f.filename)) }).api)).areas), ["api", "desktop"]);
    assert.deepEqual(on((await decide(push, {}, github({ changed: [] }).api)).areas), every);
    assert.deepEqual(on((await decide(push, {}, github({ changed: null }).api)).areas), every);
  });

  it("runs everything when GitHub cannot be read, and when the same commit is run again", async () => {
    const failing = async () => { throw new Error("GitHub answered 503"); };
    const { areas, why } = await decide(push, {}, failing);
    assert.deepEqual(on(areas), every);
    assert.match(why, /could not be read \(GitHub answered 503\)/);
    assert.deepEqual(on((await decide(push, {}, github({ green: HEAD }).api)).areas), every);
  });
});

describe("a push to main or a pilot branch after the lead merged an item", () => {
  const ITEM = "c".repeat(40);

  it("is measured from the item's green commit it holds, so the item is not checked again", async () => {
    const { api, asked } = github({
      changed: files("apps/desktop/src/sessions/termOwner.ts", "apps/desktop/src/sessions/terminals.ts", "docs/plan.md"),
      changedBy: { [ITEM]: files("docs/plan.md", "docs/handoff.md") },
      elsewhere: [["pilot/week-1", BASE], ["refactor/terminal-owner", ITEM]],
    });
    const { areas, why } = await decide(push, {}, api);
    assert.deepEqual(on(areas), ["api", "desktop"]);
    assert.match(why, /since ccccccc, the commit CI passed on refactor\/terminal-owner that pilot\/week-1 holds, nearer than its own last green one\.$/);
    // its own green run and comparison, the list of green runs, and the one other commit; its own is not compared twice
    assert.deepEqual(asked.slice(1), [
      `/repos/${REPO}/compare/${BASE}...${HEAD}`,
      `/repos/${REPO}/actions/workflows/ci.yml/runs?status=success&per_page=100`,
      `/repos/${REPO}/compare/${ITEM}...${HEAD}`,
    ]);
  });

  // An item branch's run checks Rust on Linux alone (item 201), so a Rust change it carried is new to the macOS halves on
  // the branch it went into, measured from that branch's own last green commit (CodeRabbit's finding on #191).
  it("still runs Rust when Rust changed since its own last green commit, though the nearer item's run checked it", async () => {
    const { api } = github({
      // fewer files since the item than since its own, so the item is the nearer starting point
      changed: files("apps/desktop/src-tauri/src/lane.rs", "docs/plan.md", "docs/handoff.md"),
      changedBy: { [ITEM]: files("docs/plan.md") },
      elsewhere: [["pilot/week-1", BASE], ["feat/lane", ITEM]],
    });
    const { areas, why } = await decide(push, {}, api);
    assert.ok(areas.rust, why);
    assert.match(why, /nearer than its own last green one\. Rust runs too: Rust changed since aaaaaaa, its own last green commit, whose run checked every leg/);
  });

  it("keeps its own last green commit when no other green commit it holds has fewer files since it", async () => {
    const C = "c".repeat(40);
    const D = "d".repeat(40);
    const E = "e".repeat(40);
    // C and E list fewer files, but are not in its history; D is, with more files than its own
    const { api } = github({
      changed: files("apps/api/src/feed.ts", "apps/api/src/chat.ts"),
      changedBy: { [C]: files("docs/plan.md"), [D]: files("apps/api/src/feed.ts", "apps/api/src/chat.ts", "apps/web/src/App.tsx"), [E]: files("docs/plan.md") },
      statuses: { [C]: "diverged", [E]: "behind" },
      elsewhere: [["feat/a", C], ["feat/b", D], ["feat/c", E]],
    });
    const { areas, why } = await decide(push, {}, api);
    assert.deepEqual(on(areas), ["api", "typecheck"]);
    assert.match(why, /since aaaaaaa, the last commit CI passed on\.$/);
  });

  it("never takes as nearer a commit GitHub lists nothing for, and compares only a few", async () => {
    const many = Array.from({ length: MOST_TRIES + 5 }, (_, i) => [`feat/x${i}`, i.toString(16).padStart(40, "c")]);
    const { api, asked } = github({
      changed: files("docs/plan.md", "apps/api/src/feed.ts"),
      changedBy: Object.fromEntries(many.map(([, sha]) => [sha, []])),
      elsewhere: many,
    });
    assert.deepEqual(on((await decide(push, {}, api)).areas), ["api", "desktop", "typecheck"]);
    assert.equal(asked.filter((path) => path.includes("/compare/")).length, 1 + MOST_TRIES);
  });

  // Item 299b: the queue merges an item whose head already holds alpha, so alpha's merge commit has the item's green tree
  // exactly (0 files for 616fdcc5, 1edddc41 and 4e9db3d5), and its run re-tested ~15 jobs of it.
  it("runs nothing when its tree is the very tree of an item's green commit it holds (only the result and What changed)", async () => {
    const alpha = { ...push, branch: "alpha" };
    const { api } = github({
      changed: files("apps/desktop/src/sessions/termOwner.ts", "docs/plan.md"),
      changedBy: { [ITEM]: [] },
      sameTrees: [ITEM],
      elsewhere: [["alpha", BASE], ["feat/owner-lane", ITEM, "workflow_dispatch"]],
    });
    const { areas, why } = await decide(alpha, {}, api);
    assert.deepEqual(on(areas), []);
    assert.equal(why, "No job runs: bbbbbbb has the very tree of ccccccc, the commit CI passed on feat/owner-lane that alpha holds, nearer than its own last green one, so nothing in it is new.");
  });

  it("still runs Rust on its every leg when the tree is the item's but Rust changed since its own last green commit", async () => {
    const { api } = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs"),
      changedBy: { [ITEM]: [] },
      sameTrees: [ITEM],
      elsewhere: [["feat/lane", ITEM, "workflow_dispatch"]],
    });
    const { areas, why } = await decide({ ...push, branch: "alpha" }, {}, api);
    assert.deepEqual(on(areas), ["rust"]);
    assert.match(why, /Rust runs too/);
  });

  it("runs nothing when its own last green commit has its very tree, and everything when it is the same commit", async () => {
    const same = github({ changed: [], sameTrees: [BASE] });
    assert.deepEqual(on((await decide({ ...push, branch: "alpha" }, {}, same.api)).areas), []);
    assert.deepEqual(on((await decide({ ...push, branch: "alpha" }, {}, github({ green: HEAD }).api)).areas), every);
  });

  it("refuses an empty list that GitHub does not show is the same tree, or from a run that was not a push's or a hand-started one", async () => {
    // an empty list with two different trees: not certain, so the item's commit is not taken and its own stays
    const notSame = github({ changed: files("docs/plan.md", "apps/api/src/feed.ts"), changedBy: { [ITEM]: [] }, elsewhere: [["feat/x", ITEM]] });
    assert.deepEqual(on((await decide(push, {}, notSame.api)).areas), ["api", "desktop", "typecheck"]);
    // its own comparison empty, trees not shown to be one: everything
    assert.deepEqual(on((await decide(push, {}, github({ changed: [] }).api)).areas), every);
    // the head is not the comparison's last commit (the list was cut short): everything
    const cut = async (path) => path.includes("/compare/")
      ? { status: "ahead", files: [], base_commit: { commit: { tree: { sha: "e".repeat(40) } } }, commits: [{ sha: "9".repeat(40), commit: { tree: { sha: "e".repeat(40) } } }] }
      : { workflow_runs: [{ event: "push", head_sha: BASE }] };
    assert.deepEqual(on((await decide(push, {}, cut)).areas), every);
    // a green pull request's run is never a starting point: a draft's is green with every job skipped
    const prOnly = github({ changed: files("docs/plan.md", "apps/api/src/feed.ts"), changedBy: { [ITEM]: [] }, sameTrees: [ITEM], elsewhere: [["feat/x", ITEM, "pull_request"]] });
    assert.deepEqual(on((await decide(push, {}, prOnly.api)).areas), ["api", "desktop", "typecheck"]);
  });

  it("looks no further when its own last green commit is not in its history, and runs everything", async () => {
    const { api, asked } = github({ status: "diverged", elsewhere: [["refactor/terminal-owner", ITEM]] });
    assert.deepEqual(on((await decide(push, {}, api)).areas), every);
    assert.equal(asked.length, 2);
  });
});

describe("a helper's branch that CI has not passed on yet", () => {
  // A helper's branch is checked by a run started by hand since item 299b, measured as a push is.
  const helper = { event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "feat/lane-diff" };
  const P1 = "1".repeat(40);
  const P2 = "2".repeat(40);
  const M1 = "3".repeat(40);

  it("is measured from the newest commit CI passed on a pilot branch or main that its history holds", async () => {
    // The newest green runs: another helper's, then pilot's newest (not in this branch: it was made earlier), then an
    // older pilot commit it was made from, then main.
    const { api, asked } = github({
      green: null,
      elsewhere: [["feat/other", "9".repeat(40)], ["pilot/week-1", P2], ["pilot/week-1", P2], ["pilot/week-1", P1], ["main", M1]],
      statuses: { [P2]: "diverged", [P1]: "ahead" },
      changed: files("apps/web/src/App.tsx"),
    });
    const { areas, why } = await decide(helper, {}, api);
    assert.deepEqual(on(areas), ["api", "phones", "typecheck", "web"]);
    // Its own green run first, then the list, then pilot's newest (diverged), then the one it holds. A commit listed
    // twice is compared once, and another helper's run is never a starting point.
    assert.deepEqual(asked.slice(2), [`/repos/${REPO}/compare/${P2}...${HEAD}`, `/repos/${REPO}/compare/${P1}...${HEAD}`]);
    assert.equal(asked.length, 4);
    assert.match(why, /since 1111111, the newest commit CI passed on pilot\/week-1 that feat\/lane-diff holds\.$/);
  });

  it("uses main's green commit when no pilot one is in its history", async () => {
    const { api } = github({ green: null, elsewhere: [["pilot/week-1", P1], ["main", M1]], statuses: { [P1]: "diverged", [M1]: "ahead" } });
    const { areas, why } = await decide(helper, {}, api);
    assert.deepEqual(on(areas), ["api", "desktop"]);
    assert.match(why, /since 3333333, the newest commit CI passed on main that feat\/lane-diff holds/);
  });

  it("runs everything when none of the commits it tries is in its history, and tries only a few", async () => {
    const many = Array.from({ length: MOST_TRIES + 5 }, (_, i) => ["pilot/week-1", i.toString(16).padStart(40, "a")]);
    const { api, asked } = github({ green: null, elsewhere: many, status: "diverged" });
    const { areas, why } = await decide(helper, {}, api);
    assert.deepEqual(on(areas), every);
    assert.equal(asked.filter((path) => path.includes("/compare/")).length, MOST_TRIES);
    assert.match(why, new RegExp(`none of the last ${MOST_TRIES} commits CI passed on main, alpha or a pilot branch is in its history`));
  });

  it("runs everything when its head is the very commit CI passed on a pilot branch, or the list cannot be read", async () => {
    const same = github({ green: null, elsewhere: [["pilot/week-1", HEAD]] });
    const { areas, why } = await decide(helper, {}, same.api);
    assert.deepEqual(on(areas), every);
    assert.match(why, /this commit is one CI passed on pilot\/week-1, asked for again here/);
    let calls = 0;
    const failing = async () => { if (++calls === 2) throw new Error("GitHub answered 502"); return { workflow_runs: [] }; };
    assert.match((await decide(helper, {}, failing)).why, /could not be read \(GitHub answered 502\)/);
  });

  it("keeps every rule of a measured run: a long list or an empty one still runs everything", async () => {
    const many = files(...Array.from({ length: MOST_FILES }, (_, i) => `docs/n-${i}.md`));
    assert.deepEqual(on((await decide(helper, {}, github({ green: null, elsewhere: [["pilot/week-1", P1]], changed: many }).api)).areas), every);
    assert.deepEqual(on((await decide(helper, {}, github({ green: null, elsewhere: [["pilot/week-1", P1]], changed: [] }).api)).areas), every);
  });

  it("passes over its draft pull request's green runs, which skip every job, to its last hand-started or pushed one", async () => {
    const DRAFT = "d".repeat(40);
    const { api, asked } = github({ own: [["pull_request", DRAFT], ["workflow_dispatch", BASE], ["push", P1]] });
    await decide(helper, {}, api);
    assert.match(asked[0], /runs\?branch=feat%2Flane-diff&status=success&per_page=30$/);
    assert.equal(asked[1], `/repos/${REPO}/compare/${BASE}...${HEAD}`);
    // only pull requests' runs: measured as a new branch is
    const prsOnly = github({ own: [["pull_request", DRAFT]], elsewhere: [["alpha", P1]] });
    const { why } = await decide(helper, {}, prsOnly.api);
    assert.match(why, /since 1111111, the newest commit CI passed on alpha that feat\/lane-diff holds/);
  });

  it("is measured from its own last green run once it has one, as every branch is", async () => {
    const { api, asked } = github({ green: BASE, elsewhere: [["pilot/week-1", P1]] });
    await decide(helper, {}, api);
    assert.equal(asked[1], `/repos/${REPO}/compare/${BASE}...${HEAD}`);
    assert.equal(asked.length, 2);
  });
});

describe("a pull request", () => {
  const pr = (head, base = { sha: BASE, repo: { full_name: REPO } }) => ({ pull_request: { head, base } });
  const run = { event: "pull_request", repository: REPO, sha: "c".repeat(40), branch: "1/merge" };

  it("skips every job when its branch is one CI runs on a push of, main or alpha: that run checks the same commit", async () => {
    for (const ref of ["main", "alpha"]) {
      const { api, asked } = github();
      const { areas, why } = await decide(run, pr({ sha: HEAD, ref, repo: { full_name: REPO } }), api);
      assert.deepEqual(on(areas), [], ref);
      assert.equal(asked.length, 0);
      assert.match(why, new RegExp(`the push to ${ref} runs CI for this commit`));
    }
  });

  // Item 299b: a helper's push starts no run, so a pull request that is not a draft is checked by its own run, measured as
  // before from the base's commit; this is what a pull request into alpha from a helper's branch now does.
  it("is checked by its own run when no push run covers it: a helper's branch, another branch, or a fork", async () => {
    const changed = files("apps/web/src/App.tsx");
    for (const ref of ["feat/lane-diff", "chore/deps", "ci/many-agents", "pilot/week-1", "cloud/format", "spike/x", "dependabot/npm_and_yarn/x"]) {
      const own = github({ changed });
      const into = { sha: BASE, ref: "alpha", repo: { full_name: REPO } };
      assert.deepEqual(on((await decide(run, pr({ sha: HEAD, ref, repo: { full_name: REPO } }, into), own.api)).areas), ["api", "phones", "typecheck", "web"], ref);
      assert.deepEqual(own.asked, [`/repos/${REPO}/compare/${BASE}...${HEAD}`], ref);
    }
    const fork = github({ changed });
    assert.deepEqual(on((await decide(run, pr({ sha: HEAD, ref: "alpha", repo: { full_name: "someone/manut-ai" } }), fork.api)).areas), ["api", "phones", "typecheck", "web"]);
  });

  it("runs everything when GitHub lists no file between the base and its head, even with one tree: the base never had to pass", async () => {
    const { api } = github({ changed: [], sameTrees: [BASE] });
    assert.deepEqual(on((await decide(run, pr({ sha: HEAD, ref: "feat/x", repo: { full_name: REPO } }), api)).areas), every);
  });

  it("skips every job for a draft, whose branch is checked by the run started by hand on it, and asks GitHub nothing", async () => {
    const { api, asked } = github();
    const draft = { pull_request: { draft: true, head: { sha: HEAD, ref: "feat/lane-diff", repo: { full_name: REPO } }, base: { sha: BASE, ref: "alpha", repo: { full_name: REPO } } } };
    const { areas, why } = await decide(run, draft, api);
    assert.deepEqual(on(areas), []);
    assert.deepEqual(asked, []);
    assert.match(why, /a draft is checked by the run started by hand on its branch/);
    // a draft into main still runs every job: main's ruleset reads this run
    draft.pull_request.base.ref = "main";
    assert.deepEqual(on((await decide(run, draft, api)).areas), every);
  });

  it("runs everything when its commits cannot be read", async () => {
    assert.deepEqual(on((await decide(run, {}, github().api)).areas), every);
  });

  // The event's file goes into an address on GitHub's API only as the two commits' names, so nothing else in it can
  // change what is asked for (CodeQL #12, item 202).
  it("takes from the event's file only a commit's own name for each end, and otherwise asks GitHub nothing", async () => {
    for (const [head, base] of [["../../../user", BASE], [HEAD, `${BASE}?per_page=1`], [`${HEAD}/x`, BASE], [HEAD.toUpperCase(), BASE], ["b".repeat(39), BASE], [7, BASE], [HEAD, undefined]]) {
      const { api, asked } = github();
      const { areas, why } = await decide(run, pr({ sha: head, ref: "spike/x", repo: { full_name: REPO } }, { sha: base, repo: { full_name: REPO } }), api);
      assert.deepEqual(on(areas), every, `${head} ${base}`);
      assert.deepEqual(asked, [], `${head} ${base}`);
      assert.match(why, /the pull request's commits could not be read/);
    }
    // a repository that names its commits with SHA-256 is read as before
    const { api, asked } = github({ changed: files("apps/web/src/App.tsx") });
    assert.deepEqual(on((await decide(run, pr({ sha: "b".repeat(64), ref: "spike/x", repo: { full_name: REPO } }, { sha: "a".repeat(64), repo: { full_name: REPO } }), api)).areas), ["api", "phones", "typecheck", "web"]);
    assert.deepEqual(asked, [`/repos/${REPO}/compare/${"a".repeat(64)}...${"b".repeat(64)}`]);
  });

  // main's ruleset requires this run's CI result (item 194). Left to the push run, a run that skipped everything would pass
  // the rule whatever the push run did (GitHub reads a pull request's test merge commit first: CodeRabbit on #145). Measured
  // from main's commit, an area already failing on main would count as passed (the lead's review, 2 Dec 2026).
  it("into main, runs every job, from any branch, with nothing measured", async () => {
    const changed = files("apps/web/src/App.tsx");
    for (const [ref, owner] of [["alpha", REPO], ["pilot/week-1", REPO], ["feat/lane-diff", REPO], ["spike/x", REPO], ["alpha", "someone/manut-ai"]]) {
      const { api, asked } = github({ changed });
      const { areas, why } = await decide(run, pr({ sha: HEAD, ref, repo: { full_name: owner } }, { sha: BASE, ref: "main", repo: { full_name: REPO } }), api);
      assert.deepEqual(on(areas), every, `${owner}:${ref}`);
      assert.deepEqual(asked, [], `${owner}:${ref}`);
      assert.match(why, /a pull request into main runs every job/, `${owner}:${ref}`);
    }
    // into any other branch alpha's push run still checks it, so this run does not repeat the work
    const { api } = github({ changed });
    assert.deepEqual(on((await decide(run, pr({ sha: HEAD, ref: "alpha", repo: { full_name: REPO } }, { sha: BASE, ref: "pilot/week-1", repo: { full_name: REPO } }), api)).areas), []);
  });
});

describe("any other start", () => {
  it("measures a run started by hand as a push is (item 299b): the helper's and the merge queue's runs", async () => {
    const { api, asked } = github({ changed: files("docs/plan.md") });
    const { areas, why } = await decide({ ...push, event: "workflow_dispatch", branch: "feat/x" }, {}, api);
    assert.deepEqual(on(areas), ["api", "desktop"]);
    assert.equal(asked[1], `/repos/${REPO}/compare/${BASE}...${HEAD}`);
    assert.match(why, /since aaaaaaa, the last commit CI passed on/);
  });

  it("runs everything when started by anything else", async () => {
    const { api, asked } = github();
    assert.deepEqual(on((await decide({ ...push, event: "schedule" }, {}, api)).areas), every);
    assert.equal(asked.length, 0);
  });
});

describe("ci.yml and this script agree", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");

  it("names the branches a push runs on as pushRuns does", () => {
    const branches = /\n {2}push:\n {4}branches: \[([^\]\n]+)\]\n/.exec(ci)?.[1].split(", ").map((name) => name.replace(/"/g, ""));
    // only what merges (item 299b): a helper's branch is checked by a run started by hand
    assert.deepEqual(branches, ["main", "alpha"]);
    for (const branch of branches) assert.equal(pushRuns(branch), true, branch);
    assert.deepEqual(["main", "alpha", "pilot/week-1", "feat/x", "ci/many-agents", "chore/x", "mainline", "alphabet", "alpha/x", "spike/x"].map(pushRuns),
      [true, true, false, false, false, false, false, false, false, false]);
    // a run can still be started by hand on any branch, and a pull request still starts one
    assert.match(ci, /\non:\n {2}pull_request:\n {2}push:\n {4}branches: \[main, alpha\]\n {2}workflow_dispatch:\n/);
    // items go into alpha since 2 Dec 2026 (item 195); the frozen pilot branches stay, as alpha holds their green commits
    assert.deepEqual(["main", "alpha", "pilot/week-1", "cloud/format", "feat/x", "mainline", "alphabet", "alpha/x"].map(integrates),
      [true, true, true, false, false, false, false, false]);
  });

  // Item 299b: a pull request's scan was mostly cancelled, and alpha, where every item lands, was never scanned.
  it("scans with CodeQL what merges, on pushes to main and alpha and weekly, and never a pull request", () => {
    const codeql = readFileSync(join(root, ".github/workflows/codeql.yml"), "utf8");
    const on = /\non:\n([\s\S]*?)\n(?=[a-z])/.exec(codeql)?.[1] ?? "";
    assert.match(on, /\n {2}push:\n {4}branches: \[main, alpha\]\n/);
    assert.match(on, /\n {2}schedule:\n {4}- cron: "[^"]+"/);
    assert.doesNotMatch(on, /pull_request/);
  });

  it("saves the Rust cache from pushes to main, alpha and the pilot branches only, which every helper branch cannot fill", () => {
    assert.match(ci, /\n {10}save-if: \$\{\{ github\.event_name == 'push' && \(github\.ref == 'refs\/heads\/main' \|\| github\.ref == 'refs\/heads\/alpha' \|\| startsWith\(github\.ref, 'refs\/heads\/pilot\/'\)\) \}\}\n/);
  });

  it("saves the Playwright browser packages from pushes to main, alpha and the pilot branches only, as the Rust cache", () => {
    const action = readFileSync(join(root, ".github/actions/playwright-browser/action.yml"), "utf8");
    assert.match(action, /\n {6}if: >-\n {8}steps\.restore\.outputs\.cache-hit != 'true' && github\.event_name == 'push' &&\n {8}\(github\.ref == 'refs\/heads\/main' \|\| github\.ref == 'refs\/heads\/alpha' \|\| startsWith\(github\.ref, 'refs\/heads\/pilot\/'\)\)\n/);
  });

  // 10 Dec 2026: Depot's one Ubuntu mirror answered 403 to every list in four runs, and both tries failed with nowhere
  // else to go. The second try reads from Ubuntu's own archive alone.
  it("tries the browser's packages a second time from Ubuntu's own archive", () => {
    const action = readFileSync(join(root, ".github/actions/playwright-browser/action.yml"), "utf8");
    assert.match(action, /\n {8}mirrors=\/etc\/apt\/apt-mirrors\.txt\n/);
    const retry = action.slice(action.indexOf("|| {"), action.indexOf("\n        }\n"));
    assert.match(retry, /\n {12}echo "http:\/\/archive\.ubuntu\.com\/ubuntu\/" \| sudo tee "\$mirrors" > \/dev\/null\n/);
    assert.ok(retry.indexOf("archive.ubuntu.com") < retry.lastIndexOf("playwright install"), "the list is changed before the second try");
  });

  it("never cancels a run on main, alpha or a pilot branch, and cancels a superseded one anywhere else", () => {
    assert.match(ci, /\nconcurrency:\n {2}group: ci-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' && github\.ref != 'refs\/heads\/alpha' && !startsWith\(github\.ref, 'refs\/heads\/pilot\/'\) \}\}\n/);
    assert.doesNotMatch(ci, /\n {2}queue: max/);
  });

  it("ties every job but the first, rust-macos-check, and the last (the run's result, item 194) to an area this script answers, and hands every area on", () => {
    const jobs = ci.slice(ci.indexOf("\njobs:\n") + "\njobs:\n".length).split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/)
      .map((text) => ({ name: /^ {2}([a-z][a-z0-9-]*):/.exec(text)[1], text: `\n${text}` }));
    assert.deepEqual(
      jobs.map((job) => job.name),
      ["changes", "static-and-unit", "api", "web-phones", "desktop", "rust", "rust-macos-check", "e2e", "e2e-summary", "result"],
    );
    const used = new Set();
    // rust-macos-check is intentionally outside AREAS (an early-warning heuristic gated on its own output flag).
    // The last job sums up the run and reads no area: it always runs, and ci-result.test.mjs holds it to every job here.
    for (const job of jobs.slice(1, -1)) {
      if (job.name === "rust-macos-check") {
        assert.match(job.text, /\n {4}needs: changes\n/, "rust-macos-check waits for changes");
        assert.match(job.text, /\n {4}if: needs\.changes\.outputs\.rust_macos_check == 'true'\n/, "rust-macos-check reads rust_macos_check");
        assert.match(job.text, /\n {4}runs-on: macos-latest\n/, "rust-macos-check runs on macos-latest");
        assert.match(job.text, /\n {4}permissions:\n {6}contents: read\n/, "rust-macos-check has contents: read");
        assert.match(job.text, /\n {10}persist-credentials: false\n/, "rust-macos-check disables persisted checkout credentials");
        assert.match(job.text, /\n {10}save-if: false\n/, "rust-macos-check never writes the Rust cache");
        assert.match(job.text, /- name: cargo check\n {8}working-directory: apps\/desktop\/src-tauri\n {8}env:\n {10}RUSTFLAGS: "-D warnings"\n {8}run: cargo check --locked\n/, "rust-macos-check runs cargo check --locked with -D warnings");
        assert.match(job.text, /- name: cargo check --tests\n {8}working-directory: apps\/desktop\/src-tauri\n {8}env:\n {10}RUSTFLAGS: ""\n {8}run: cargo check --locked --tests\n/, "rust-macos-check runs cargo check --locked --tests");
        continue;
      }
      const condition = /\n {4}if: ([^\n]+)\n/.exec(job.text)?.[1] ?? "";
      const read = [...condition.matchAll(/needs\.changes\.outputs\.([a-z0-9]+) == 'true'/g)].map((m) => m[1]);
      assert.ok(read.length > 0 && read.every((area) => AREAS.includes(area)), `${job.name} reads valid area(s)`);
      assert.match(job.text, /\n {4}needs: (changes|\[changes, e2e\])\n/, `${job.name} waits for the first job`);
      for (const area of read) used.add(area);
    }
    assert.deepEqual([...used].sort(), every);
    for (const area of AREAS) assert.match(jobs[0].text, new RegExp(`\\n {6}${area}: \\$\\{\\{ steps\\.areas\\.outputs\\.${area} \\}\\}\\n`), area);
    assert.match(jobs[0].text, /\n {6}rust_macos_check: \$\{\{ steps\.areas\.outputs\.rust_macos_check \}\}\n/);
  });

  // The lint step (item 208) sits inside static-and-unit and has no area of its own: it reads the type check's. That is
  // safe only while this area reaches every file `pnpm lint` reads and every file that decides its answer, so each is
  // named here, and a rule that left one out would fail this test instead of skipping a lint that could have turned the
  // tree red. Only files in the `changes` job's sparse checkout can be read here (the scripts, the workflows and the
  // spec folder), so the paths are only named.
  it("runs the lint step in static-and-unit under the type check's area, which reaches every file oxlint reads and every file that decides its answer", () => {
    const jobText = /\n {2}static-and-unit:\n[\s\S]*?(?=\n {2}[a-z][a-z0-9-]*:\n)/.exec(ci)?.[0];
    assert.ok(jobText, "ci.yml has a static-and-unit job");
    assert.match(jobText, /\n {4}if: [^\n]*needs\.changes\.outputs\.typecheck == 'true'/);
    assert.match(jobText, /- name: Lint\n {8}if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.typecheck == 'true' \}\}\n {8}run: pnpm lint\n/);
    // what `pnpm lint` reads: the three apps' sources, the packages, and the tsconfig files its type information comes from
    for (const path of ["apps/desktop/src/code/useLaneFolder.test.ts", "apps/web/src/App.tsx", "apps/api/src/feed.ts", "packages/approval-core/src/index.ts", "apps/desktop/tsconfig.json"]) {
      assert.equal(areasOf([path]).typecheck, true, path);
    }
    // what decides its answer besides: its config, its version, and the install it runs on. A change to any of them runs
    // every job, since no rule names the config and the others are CI's own parts.
    for (const path of [".oxlintrc.json", "package.json", "pnpm-lock.yaml", ".github/actions/setup-workspace/action.yml"]) {
      assert.deepEqual(on(areasOf([path])), every, path);
    }
    // a push of words or of the shell's Rust has nothing for it to read
    for (const path of ["docs/plan.md", "README.md", "apps/desktop/src-tauri/src/lib.rs"]) assert.equal(areasOf([path]).typecheck, false, path);
  });
});

describe("Depot runner assignments (ticket 490)", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const workflow = (name) => readFileSync(join(root, `.github/workflows/${name}.yml`), "utf8");
  const job = (text, name) => {
    const block = new RegExp(`\\n {2}${name}:\\n[\\s\\S]*?(?=\\n {2}[a-z][a-z0-9-]*:\\n|$)`).exec(text)?.[0];
    assert.ok(block, `the workflow has a ${name} job`);
    return block;
  };
  const runner = (text) => /\n {4}runs-on: ([^\n]+)/.exec(text)?.[1];
  const restoresCache = (steps) => /\buses:\s*["']?(?:actions\/cache(?:\/(?:restore|save))?@|Swatinem\/rust-cache@|\.\/\.github\/actions\/setup-workspace\b)|^\s+cache:/mi.test(steps);
  const secretCacheJobsOnDepot = (text) => {
    // Ignore comments and inspect each job separately so a cache in another job cannot taint a secret-only job.
    const jobs = text.replace(/^\s*#.*$/gm, "").split("\njobs:\n")[1] ?? "";
    return jobs.split(/\n(?= {2}[\w-]+:\n)/).flatMap((block) => {
      // `steps:` is a four-space key whose body is every following line indented deeper (or blank). Everything else in
      // the job's own block is its settings, wherever they sit, so a `runs-on` or `matrix` written after `steps:` still
      // counts. The split is per job, so it never reads into the next one.
      const stepLines = [];
      const settingLines = [];
      let inSteps = false;
      for (const line of block.split("\n")) {
        // A trailing comment may follow the key, and YAML lets the sequence's own `- ` sit at the key's indent.
        if (/^ {4}steps:\s*(?:#.*)?$/.test(line)) inSteps = true;
        else if (/^ {0,4}\S/.test(line) && !(inSteps && /^ {4}-(?:\s|$)/.test(line))) inSteps = false;
        (inSteps ? stepLines : settingLines).push(line);
      }
      const header = settingLines.join("\n");
      const steps = stepLines.join("\n");
      // Secrets in job-level env or other keys carry the same cache risk as secrets in steps.
      const secrets = [...block.matchAll(/\bsecrets\.([\w]+)/gi)].map((match) => match[1].toUpperCase());
      // The header includes matrix labels as well as runs-on, so a matrix cannot hide a Depot runner.
      return secrets.some((name) => name !== "GITHUB_TOKEN") && restoresCache(steps) && /\bdepot-/.test(header)
        ? [/^\s*([\w-]+):/.exec(block)[1]] : [];
    });
  };

  it("keeps every job with a non-GITHUB_TOKEN secret and a cache restore off Depot's repository-wide cache", () => {
    const unsafe = readdirSync(join(root, ".github/workflows")).filter((name) => name.endsWith(".yml"))
      .flatMap((name) => secretCacheJobsOnDepot(readFileSync(join(root, ".github/workflows", name), "utf8"))
        .map((job) => `${name}: ${job}`));
    assert.deepEqual(unsafe, [], "Secrets plus cache restores must use GitHub's branch-scoped cache (ticket 490).");
  });

  it("recognises all guarded cache paths, direct and matrix runners, and the GITHUB_TOKEN exception", () => {
    const example = (runner, steps) => `\njobs:\n  guarded:\n${runner}\n    steps:\n${steps}\n`;
    const secret = "      - run: sign\n        env:\n          KEY: ${{ secrets.SIGNING_KEY }}";
    const depot = "    runs-on: depot-ubuntu-24.04";
    for (const cache of [
      "      - uses: actions/cache@v5",
      "      - uses: actions/cache/restore@v5",
      "      - uses: Swatinem/rust-cache@v2",
      "      - uses: ./.github/actions/setup-workspace",
      "      - uses: pnpm/action-setup@v6\n        with:\n          cache: true",
    ]) {
      assert.deepEqual(secretCacheJobsOnDepot(example(depot, `${cache}\n${secret}`)), ["guarded"], cache);
      assert.deepEqual(secretCacheJobsOnDepot(example("    runs-on: ubuntu-latest", `${cache}\n${secret}`)), [], cache);
      assert.deepEqual(secretCacheJobsOnDepot(example(depot, `${cache}\n${secret.replace("SIGNING_KEY", "GITHUB_TOKEN")}`)), [], cache);
      assert.deepEqual(secretCacheJobsOnDepot(example(depot, `${secret}\n  cached:\n${depot}\n    steps:\n${cache}`)), [], cache);
    }
    assert.deepEqual(secretCacheJobsOnDepot(example("    runs-on: ${{ matrix.os }}\n    strategy:\n      matrix:\n        os: [macos-latest, depot-macos-latest]", `      - uses: Swatinem/rust-cache@v2\n${secret}`)), ["guarded"]);
  });

  it("finds the runner and matrix wherever they sit in the job, without reading into the next job", () => {
    const steps = "    steps:\n      - uses: actions/cache/restore@v5\n      - run: sign\n        env:\n          KEY: ${{ secrets.SIGNING_KEY }}";
    const after = (runs) => `\njobs:\n  guarded:\n${steps}\n${runs}\n`;
    assert.deepEqual(secretCacheJobsOnDepot(after("    runs-on: depot-ubuntu-24.04")), ["guarded"]);
    assert.deepEqual(secretCacheJobsOnDepot(after("    runs-on: ${{ matrix.os }}\n    strategy:\n      matrix:\n        os: [depot-macos-latest]")), ["guarded"]);
    assert.deepEqual(secretCacheJobsOnDepot(after("    runs-on: ubuntu-latest")), []);
    // a Depot label in the next job, or only in a step's text, does not taint this one
    assert.deepEqual(secretCacheJobsOnDepot(`${after("    runs-on: ubuntu-latest")}  other:\n    runs-on: depot-ubuntu-24.04\n    steps:\n      - run: ls\n`), []);
    assert.deepEqual(secretCacheJobsOnDepot(`\njobs:\n  guarded:\n    runs-on: ubuntu-latest\n${steps}\n      - run: echo depot-ubuntu\n`), []);
  });

  it("reads steps written with a trailing comment or with entries at the key's own indent", () => {
    const entries = "- uses: actions/cache/restore@v5\n    - run: sign\n      env:\n        KEY: ${{ secrets.SIGNING_KEY }}";
    for (const key of ["    steps:", "    steps: # signing steps"]) {
      assert.deepEqual(secretCacheJobsOnDepot(`\njobs:\n  guarded:\n    runs-on: depot-ubuntu-24.04\n${key}\n      ${entries.replace(/\n    - /, "\n      - ")}\n`), ["guarded"], key);
      assert.deepEqual(secretCacheJobsOnDepot(`\njobs:\n  guarded:\n    runs-on: depot-ubuntu-24.04\n${key}\n    ${entries}\n`), ["guarded"], key);
      assert.deepEqual(secretCacheJobsOnDepot(`\njobs:\n  guarded:\n    runs-on: ubuntu-latest\n${key}\n    ${entries}\n`), [], key);
    }
  });

  it("guards secrets in any job-level key and retains the GITHUB_TOKEN exception", () => {
    for (const settings of [
      "    env:\n      KEY: ${{ secrets.SIGNING_KEY }}",
      "    container:\n      image: private/image\n      credentials:\n        password: ${{ secrets.SIGNING_KEY }}",
    ]) {
      for (const afterSteps of [false, true]) {
        const steps = "    steps:\n      - uses: actions/cache/restore@v5";
        const example = (runner, secret) => `\njobs:\n  guarded:\n    runs-on: ${runner}\n${afterSteps ? `${steps}\n${secret}` : `${secret}\n${steps}`}\n`;
        assert.deepEqual(secretCacheJobsOnDepot(example("depot-ubuntu-24.04", settings)), ["guarded"], settings);
        assert.deepEqual(secretCacheJobsOnDepot(example("ubuntu-latest", settings)), [], settings);
        assert.deepEqual(secretCacheJobsOnDepot(example("depot-ubuntu-24.04", settings.replace("SIGNING_KEY", "GITHUB_TOKEN"))), [], settings);
      }
    }
  });

  it("runs every non-Rust CI job on GitHub-hosted ubuntu-latest, with Rust and macOS check choosing their own runners", () => {
    const ci = workflow("ci");
    for (const name of ["changes", "static-and-unit", "e2e-summary", "result"]) {
      assert.equal(runner(job(ci, name)), "ubuntu-latest", name);
    }
    for (const name of ["api", "desktop", "e2e", "web-phones"]) {
      assert.equal(runner(job(ci, name)), "ubuntu-latest", name);
    }
    assert.equal(runner(job(ci, "rust")), "${{ matrix.os }}");
    assert.equal(runner(job(ci, "rust-macos-check")), "macos-latest");
    assert.match(job(ci, "e2e"), /shard: \[1, 2, 3, 4, 5, 6, 7, 8\]/);
    assert.match(job(ci, "e2e"), /MANUT_E2E_WORKERS: "3"/);
    assert.match(job(ci, "web-phones"), /playwright test[^\n]*--workers=3\b/);
  });

  it("warms the main-scoped macOS debug Rust cache in a dedicated read-only workflow matching ci.yml's cache key", () => {
    const ci = workflow("ci");
    const warmer = workflow("warm-macos-cache");
    const onBlock = /\non:\n([\s\S]*?)\n(?=[a-z])/.exec(warmer)?.[1] ?? "";
    assert.match(onBlock, /^ {2}schedule:\n {4}- cron: "[^"]+"/m);
    assert.match(onBlock, /^ {2}workflow_dispatch:/m);
    assert.doesNotMatch(onBlock, /\b(pull_request|push)\b/);
    assert.match(warmer, /\npermissions:\n {2}contents: read\n/);
    assert.doesNotMatch(warmer, /\bwrite\b/);
    assert.doesNotMatch(warmer, /\bsecrets\./);
    const warmJob = job(warmer, "warm-macos-rust-cache");
    assert.equal(runner(warmJob), "macos-latest");
    assert.match(warmJob, /\n {10}persist-credentials: false\n/);
    assert.match(warmJob, /\n {10}save-if: \$\{\{ github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\) \}\}\n/);
    // Must install the same pinned nextest binary as ci.yml and compile full test artifacts via nextest --no-run.
    const nextestPin = /uses: (taiki-e\/install-action@[0-9a-f]{40})\b/.exec(job(ci, "rust"))?.[1];
    assert.ok(nextestPin, "ci.yml rust pins taiki-e/install-action");
    assert.ok(warmJob.includes(`uses: ${nextestPin}`), "warm-macos-cache uses matching taiki-e/install-action SHA");
    assert.match(warmJob, /\n {10}tool: nextest@0\.9\.154\n/);
    assert.match(warmJob, /\n {10}fallback: none\n/);
    assert.match(warmJob, /- name: cargo check\n {8}working-directory: apps\/desktop\/src-tauri\n {8}env:\n {10}RUSTFLAGS: "-D warnings"\n {8}run: cargo check --locked\n/);
    assert.match(warmJob, /- name: Warm debug Cargo and nextest cache\n {8}working-directory: apps\/desktop\/src-tauri\n {8}env:\n {10}RUSTFLAGS: ""\n {8}run: cargo nextest run --locked --no-run\n/);
    // All three Rust cache consumers share the exact same action SHA, shared-key, and workspaces layout.
    const cachePin = /uses: (Swatinem\/rust-cache@[0-9a-f]{40})\b/.exec(job(ci, "rust"))?.[1];
    assert.ok(cachePin, "ci.yml rust pins Swatinem/rust-cache");
    for (const [label, block] of [["ci rust", job(ci, "rust")], ["ci rust-macos-check", job(ci, "rust-macos-check")], ["warm-macos-cache", warmJob]]) {
      assert.ok(block.includes(`uses: ${cachePin}`), `${label} uses matching Swatinem/rust-cache SHA`);
      assert.match(block, /\n {10}shared-key: desktop-rust\n/, `${label} shares desktop-rust key`);
      assert.match(block, /\n {10}workspaces: apps\/desktop\/src-tauri -> target\n/, `${label} matches workspaces`);
    }
  });

  it("runs every CodeQL language on ubuntu-latest without omitting a language", () => {
    const analyze = job(workflow("codeql"), "analyze");
    assert.equal(runner(analyze), "${{ matrix.os }}");
    assert.deepEqual([...analyze.matchAll(/- language: ([^\n]+)\n {12}os: ([^\n]+)/g)].map((m) => [m[1], m[2]]), [
      ["actions", "ubuntu-latest"],
      ["javascript-typescript", "ubuntu-latest"],
      ["rust", "ubuntu-latest"],
    ]);
  });

  it("keeps promotion, the nightly decision and feed, and secret-holding cached jobs on GitHub", () => {
    assert.equal(runner(job(workflow("deploy-dev"), "deploy")), "ubuntu-latest");
    // Promotion and the feed must not depend on a third-party runner being up.
    assert.equal(runner(job(workflow("promote-alpha"), "promote")), "ubuntu-latest");
    const nightly = workflow("nightly-desktop");
    for (const name of ["decide", "feed"]) {
      assert.equal(runner(job(nightly, name)), "ubuntu-latest", name);
    }
    assert.equal(runner(job(nightly, "build")), "${{ matrix.os }}");
    assert.deepEqual([...job(nightly, "build").matchAll(/- label: ([^\n]+)\n {12}os: ([^\n]+)/g)].map((m) => [m[1], m[2]]), [
      ["Mac (Apple silicon)", "macos-latest"],
      ["Mac (Intel)", "macos-latest"],
      ["Linux", "ubuntu-22.04"],
      ["Windows", "windows-latest"],
    ]);
  });

  it("keeps the owner's stable release jobs on GitHub runners", () => {
    const release = workflow("release-desktop");
    for (const [name, os] of [["mac", "macos-latest"], ["linux", "ubuntu-22.04"], ["windows", "windows-latest"]]) {
      assert.equal(runner(job(release, name)), os, name);
    }
  });
});

describe("the Rust legs a run checks (item 201)", () => {
  const legs = (run, payload = {}) => rustLegs({ repository: "o/r", sha: "c".repeat(40), ...run }, payload).map((leg) => leg.label);
  const every = RUST_LEGS.map((leg) => leg.label);
  const linux = ["Linux"];
  const into = (ref) => ({ pull_request: { base: { ref } } });

  it("are every leg on a push to main or a pilot branch or a run started by hand there, and on a pull request into main", () => {
    for (const branch of ["main", "pilot/week-1"]) {
      assert.deepEqual(legs({ event: "push", branch }), every, branch);
      assert.deepEqual(legs({ event: "workflow_dispatch", branch }), every, branch);
    }
    assert.deepEqual(legs({ event: "pull_request", branch: "1/merge" }, into("main")), every);
  });

  it("are Linux alone on alpha, on an item branch's run (pushed or started by hand), and on a pull request into anything but main", () => {
    for (const branch of ["alpha", "feat/lane-diff", "fix/x", "ci/alpha", "chore/deps", "cloud/format", "alphabet"]) {
      assert.deepEqual(legs({ event: "push", branch }), linux, branch);
      // item 299b: a helper's branch is checked by a run started by hand, which is still an item's run
      assert.deepEqual(legs({ event: "workflow_dispatch", branch }), linux, branch);
    }
    assert.deepEqual(legs({ event: "pull_request", branch: "1/merge" }, into("alpha")), linux);
    assert.deepEqual(legs({ event: "pull_request", branch: "1/merge" }, {}), linux);
  });

  it("reach $GITHUB_OUTPUT as one line of JSON, beside the areas and rust_macos_check", () => {
    const script = join(dirname(fileURLToPath(import.meta.url)), "changed-areas.mjs");
    // A schedule run asks GitHub nothing (a run started by hand is measured since item 299b, and would ask), and is
    // checked on Linux alone without rust_macos_check.
    const env = { ...process.env, GITHUB_EVENT_NAME: "schedule", GITHUB_REF_NAME: "alpha", GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "c".repeat(40) };
    delete env.GITHUB_EVENT_PATH;
    const out = spawnSync(process.execPath, [script], { env, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    const lines = out.stdout.split("\n");
    const line = lines.find((l) => l.startsWith("rust_matrix="));
    assert.ok(line, out.stdout);
    assert.deepEqual(JSON.parse(line.slice("rust_matrix=".length)), RUST_LEGS.filter((leg) => leg.os === "ubuntu-latest"));
    assert.ok(lines.includes("rust_macos_check=false"), out.stdout);
  });
});

describe("push to main: Path 1, Path 2, and macOS cache refresh", () => {
  const mainPush = { event: "push", repository: REPO, sha: HEAD, branch: "main" };
  const PR_HEAD = "c".repeat(40);
  const allRustJobs = (extra = []) => {
    const jobs = [
      { name: "Desktop Rust (Linux)", status: "completed", conclusion: "success" },
      { name: "Desktop Rust (macOS, 1 of 2)", status: "completed", conclusion: "success" },
      { name: "Desktop Rust (macOS, 2 of 2)", status: "completed", conclusion: "success" },
      ...extra,
    ];
    return { total_count: jobs.length, jobs };
  };
  const releasePrJobs = (extra = []) => allRustJobs([
    { name: "CI result", status: "completed", conclusion: "success" },
    ...extra,
  ]);
  const mergedReleasePr = (overrides = {}) => ({
    number: 1425,
    state: "closed",
    merged_at: "2026-12-30T00:00:00Z",
    merge_commit_sha: HEAD,
    draft: false,
    base: { ref: "main", repo: { full_name: REPO } },
    head: { sha: PR_HEAD, ref: "alpha", repo: { full_name: REPO } },
    ...overrides,
  });
  const prRun = (overrides = {}) => ({
    id: 9001,
    head_sha: PR_HEAD,
    head_branch: "alpha",
    head_repository: { full_name: REPO },
    event: "pull_request",
    conclusion: "success",
    created_at: "2026-12-30T00:00:00Z",
    pull_requests: [{ number: 1425 }],
    ...overrides,
  });
  const releaseCommits = ({ firstParent = BASE, secondParent = PR_HEAD, firstParentDate = "2026-12-29T23:00:00Z" } = {}) => ({
    [HEAD]: { sha: HEAD, parents: [{ sha: firstParent }, { sha: secondParent }] },
    [firstParent]: { sha: firstParent, commit: { committer: { date: firstParentDate } } },
  });

  it("Path 1 skips redundant Rust on main when closerPoint's integrating push run passed all three Rust legs on the exact tree", async () => {
    const { api } = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs"),
      changedBy: { [PR_HEAD]: [] },
      sameTrees: [PR_HEAD],
      elsewhere: [["pilot/week-1", PR_HEAD, "push", "success", 5001]],
      jobsByRunId: { 5001: allRustJobs() },
    });
    const { areas, rustMacosCheck, why } = await decide(mainPush, {}, api);
    assert.deepEqual(on(areas), []);
    assert.equal(rustMacosCheck, false);
    assert.match(why, /Every Rust leg already passed/);
  });

  it("Path 1 fails closed on non-success conclusion, missing/incomplete/duplicate jobs, overflow, non-integrating branch, or API error", async () => {
    // closerPoint ignores runs whose conclusion is not "success"
    const badConclusion = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs"),
      changedBy: { [PR_HEAD]: [] },
      sameTrees: [PR_HEAD],
      elsewhere: [["pilot/week-1", PR_HEAD, "push", "failure", 5001]],
      jobsByRunId: { 5001: allRustJobs() },
    });
    assert.deepEqual(on((await decide(mainPush, {}, badConclusion.api)).areas), ["desktop", "rust"]);

    // Non-integrating branch never qualifies for Path 1
    const nonIntegrating = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs"),
      changedBy: { [PR_HEAD]: [] },
      sameTrees: [PR_HEAD],
      elsewhere: [["feat/lane", PR_HEAD, "workflow_dispatch", "success", 5002]],
    });
    assert.deepEqual(on((await decide(mainPush, {}, nonIntegrating.api)).areas), ["rust"]);

    const brokenPayloads = [
      ["missing macOS leg", { total_count: 1, jobs: [{ name: "Desktop Rust (Linux)", status: "completed", conclusion: "success" }] }],
      ["skipped leg", { total_count: 3, jobs: [
        { name: "Desktop Rust (Linux)", status: "completed", conclusion: "success" },
        { name: "Desktop Rust (macOS, 1 of 2)", status: "completed", conclusion: "skipped" },
        { name: "Desktop Rust (macOS, 2 of 2)", status: "completed", conclusion: "success" },
      ] }],
      ["in_progress status", { total_count: 3, jobs: [
        { name: "Desktop Rust (Linux)", status: "in_progress", conclusion: "success" },
        { name: "Desktop Rust (macOS, 1 of 2)", status: "completed", conclusion: "success" },
        { name: "Desktop Rust (macOS, 2 of 2)", status: "completed", conclusion: "success" },
      ] }],
      ["duplicate Rust job", allRustJobs([{ name: "Desktop Rust (Linux)", status: "completed", conclusion: "success" }])],
      ["total_count mismatch", { total_count: 4, jobs: allRustJobs().jobs }],
      ["total_count > 100 overflow", { total_count: 101, jobs: allRustJobs().jobs }],
      ["API error", new Error("GitHub answered 503")],
    ];
    for (const [label, payload] of brokenPayloads) {
      const mock = github({
        changed: files("apps/desktop/src-tauri/src/lane.rs"),
        changedBy: { [PR_HEAD]: [] },
        sameTrees: [PR_HEAD],
        elsewhere: [["pilot/week-1", PR_HEAD, "push", "success", 5003]],
        jobsByRunId: { 5003: payload },
      });
      const { areas } = await decide(mainPush, {}, mock.api);
      assert.deepEqual(on(areas), ["rust"], label);
    }
  });

  it("Path 2 skips redundant jobs on main when alpha's push ran Linux alone but the merged release PR passed CI result and every Rust leg", async () => {
    const { api } = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs", "apps/web/src/App.tsx"),
      changedBy: { [PR_HEAD]: [] },
      sameTrees: [PR_HEAD],
      elsewhere: [["alpha", PR_HEAD, "push", "success", 5010]],
      pullsByCommit: { [HEAD]: [mergedReleasePr()] },
      commitsBySha: releaseCommits(),
      prRunsByHead: { [PR_HEAD]: [prRun()] },
      jobsByRunId: {
        // alpha's push ran Linux Rust only -> Path 1 fails -> Path 2 verifies the merged Release PR!
        5010: { total_count: 1, jobs: [{ name: "Desktop Rust (Linux)", status: "completed", conclusion: "success" }] },
        9001: releasePrJobs(),
      },
    });
    const { areas, rustMacosCheck, why } = await decide(mainPush, {}, api);
    assert.deepEqual(on(areas), []);
    assert.equal(rustMacosCheck, false);
    assert.match(why, /Pull request #1425 into main already passed CI result and every Rust leg/);
  });

  it("Path 2 also skips redundant jobs on main when no closer push run exists, using pull_requests match", async () => {
    const { api } = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs", "apps/web/src/App.tsx"),
      changedBy: { [PR_HEAD]: [] },
      sameTrees: [PR_HEAD],
      elsewhere: [],
      pullsByCommit: { [HEAD]: [mergedReleasePr({ head: { sha: PR_HEAD, ref: "release/v1", repo: { full_name: REPO } } })] },
      commitsBySha: releaseCommits(),
      prRunsByHead: { [PR_HEAD]: [prRun({ head_branch: "other-ref", pull_requests: [{ number: 1425 }] })] },
      jobsByRunId: { 9001: releasePrJobs() },
    });
    const { areas, rustMacosCheck, why } = await decide(mainPush, {}, api);
    assert.deepEqual(on(areas), []);
    assert.equal(rustMacosCheck, false);
    assert.match(why, /checked by pull request #1425 into main/);
  });

  it("Path 2 fails closed on draft/fork/unmerged/invalid-SHA/tree-mismatch/bad-run/bad-jobs/ambiguity/add-then-revert", async () => {
    // Malformed pr.head.sha must never reach /compare/ or /runs
    const badSha = github({
      changed: files("apps/desktop/src-tauri/src/lane.rs"),
      pullsByCommit: { [HEAD]: [mergedReleasePr({ head: { sha: "../bad?x=1", ref: "alpha", repo: { full_name: REPO } } })] },
    });
    assert.deepEqual(on((await decide(mainPush, {}, badSha.api)).areas), ["desktop", "rust"]);
    assert.ok(!badSha.asked.some((path) => path.includes("../bad")), badSha.asked.join("\n"));

    const cases = [
      ["draft PR", { pullsByCommit: { [HEAD]: [mergedReleasePr({ draft: true })] } }],
      ["unmerged PR", { pullsByCommit: { [HEAD]: [mergedReleasePr({ merged_at: null })] } }],
      ["wrong merge_commit_sha", { pullsByCommit: { [HEAD]: [mergedReleasePr({ merge_commit_sha: "d".repeat(40) })] } }],
      ["non-main base", { pullsByCommit: { [HEAD]: [mergedReleasePr({ base: { ref: "alpha", repo: { full_name: REPO } } })] } }],
      ["wrong base repo", { pullsByCommit: { [HEAD]: [mergedReleasePr({ base: { ref: "main", repo: { full_name: "other/manut-ai" } } })] } }],
      ["missing base repo", { pullsByCommit: { [HEAD]: [mergedReleasePr({ base: { ref: "main" } })] } }],
      ["fork head repo", { pullsByCommit: { [HEAD]: [mergedReleasePr({ head: { sha: PR_HEAD, ref: "alpha", repo: { full_name: "fork/manut-ai" } } })] } }],
      ["ambiguous multiple PRs", { pullsByCommit: { [HEAD]: [mergedReleasePr({ number: 1 }), mergedReleasePr({ number: 2 })] } }],
      ["truncated /pulls page (100 items)", { pullsByCommit: { [HEAD]: [mergedReleasePr(), ...Array.from({ length: 99 }, (_, i) => mergedReleasePr({ number: 2000 + i, merge_commit_sha: "d".repeat(40) }))] } }],
      ["merge commit not 2-parent", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: { [HEAD]: { sha: HEAD, parents: [{ sha: BASE }] } }, prRunsByHead: { [PR_HEAD]: [prRun()] } }],
      ["merge commit second parent mismatch", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits({ secondParent: "d".repeat(40) }), prRunsByHead: { [PR_HEAD]: [prRun()] } }],
      ["merge commit invalid firstParent SHA", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: { [HEAD]: { sha: HEAD, parents: [{ sha: "../bad" }, { sha: PR_HEAD }] } }, prRunsByHead: { [PR_HEAD]: [prRun()] } }],
      ["add-then-revert on main (firstParentDate > runCreatedAt)", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits({ firstParentDate: "2026-12-30T01:00:00Z" }), prRunsByHead: { [PR_HEAD]: [prRun({ created_at: "2026-12-30T00:00:00Z" })] } }],
      ["missing firstParent committer date", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits({ firstParentDate: "" }), prRunsByHead: { [PR_HEAD]: [prRun()] } }],
      ["missing PR run created_at", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun({ created_at: undefined })] } }],
      ["prDiff non-empty files", { changedBy: { [PR_HEAD]: files("docs/plan.md") }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits() }],
      ["prDiff not sameTree", { changedBy: { [PR_HEAD]: [] }, sameTrees: [], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits() }],
      ["prDiff not ahead", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], statuses: { [PR_HEAD]: "diverged" }, pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits() }],
      ["run wrong event", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun({ event: "push" })] } }],
      ["run wrong conclusion", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun({ conclusion: "failure" })] } }],
      ["run missing head_repository", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun({ head_repository: undefined })] } }],
      ["run fork head_repository", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun({ head_repository: { full_name: "fork/manut-ai" } })] } }],
      ["run unbound branch and PR", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun({ head_branch: "other", pull_requests: [{ number: 999 }] })] } }],
      ["missing CI result job", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun()] }, jobsByRunId: { 9001: allRustJobs() } }],
      ["duplicate CI result job", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun()] }, jobsByRunId: { 9001: releasePrJobs([{ name: "CI result", status: "completed", conclusion: "success" }]) } }],
      ["incomplete job status", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun()] }, jobsByRunId: { 9001: { total_count: 4, jobs: [
        { name: "CI result", status: "in_progress", conclusion: "success" },
        ...allRustJobs().jobs,
      ] } } }],
      ["total_count overflow", { changedBy: { [PR_HEAD]: [] }, sameTrees: [PR_HEAD], pullsByCommit: { [HEAD]: [mergedReleasePr()] }, commitsBySha: releaseCommits(), prRunsByHead: { [PR_HEAD]: [prRun()] }, jobsByRunId: { 9001: { total_count: 101, jobs: releasePrJobs().jobs } } }],
      ["pulls API error", { pullsByCommit: { [HEAD]: new Error("GitHub answered 500") } }],
    ];
    for (const [label, opts] of cases) {
      const mock = github({
        changed: files("apps/desktop/src-tauri/src/lane.rs"),
        jobsByRunId: { 9001: releasePrJobs() },
        ...opts,
      });
      const { areas } = await decide(mainPush, {}, mock.api);
      assert.ok(areas.rust, label);
    }
  });

  it("forces full macOS Rust legs on main push when own.files touches cache-defining Rust files or is truncated, even if Path 1 or Path 2 matches", async () => {
    const many = Array.from({ length: MOST_FILES }, (_, i) => ({ filename: `docs/note-${i}.md` }));
    for (const [label, ownFiles] of [
      ["Cargo.lock via Path 2 (no closer)", files("apps/desktop/src-tauri/Cargo.lock")],
      ["Cargo.toml via Path 2 (no closer)", files("apps/desktop/src-tauri/Cargo.toml")],
      ["src-tauri/.cargo/config.toml via Path 2 (no closer)", files("apps/desktop/src-tauri/.cargo/config.toml")],
      ["root .cargo/config.toml via Path 2 (no closer)", files(".cargo/config.toml")],
      ["rust-toolchain.toml via Path 2 (no closer)", files("rust-toolchain.toml")],
      ["rust-toolchain via Path 2 (no closer)", files("rust-toolchain")],
      ["renamed Cargo.lock via Path 2 (no closer)", [{ filename: "docs/plan.md", previous_filename: "apps/desktop/src-tauri/Cargo.lock" }]],
      ["truncated own.files >= MOST_FILES via Path 2", many],
    ]) {
      const mock = github({
        changed: ownFiles,
        changedBy: { [PR_HEAD]: [] },
        sameTrees: [PR_HEAD],
        elsewhere: [],
        pullsByCommit: { [HEAD]: [mergedReleasePr()] },
        commitsBySha: releaseCommits(),
        prRunsByHead: { [PR_HEAD]: [prRun()] },
        jobsByRunId: { 9001: releasePrJobs() },
      });
      const { areas, why } = await decide(mainPush, {}, mock.api);
      assert.deepEqual(on(areas), ["rust"], label);
      assert.match(why, /refresh the macOS Rust cache/, label);
    }

    // Non-array own.files fails closed to every job (including full macOS Rust legs)
    const nonArrayMock = github({
      changed: null,
      changedBy: { [PR_HEAD]: [] },
      sameTrees: [PR_HEAD],
      elsewhere: [],
      pullsByCommit: { [HEAD]: [mergedReleasePr()] },
      commitsBySha: releaseCommits(),
      prRunsByHead: { [PR_HEAD]: [prRun()] },
      jobsByRunId: { 9001: releasePrJobs() },
    });
    const nonArrayRes = await decide(mainPush, {}, nonArrayMock.api);
    assert.deepEqual(on(nonArrayRes.areas), every);
    assert.equal(nonArrayRes.areas.rust, true);

    // Also when closerPoint matched with empty diff.files (Path 1 or Path 2)
    for (const file of [
      "apps/desktop/src-tauri/Cargo.lock",
      "apps/desktop/src-tauri/Cargo.toml",
      "apps/desktop/src-tauri/.cargo/config.toml",
      ".cargo/config.toml",
      "rust-toolchain.toml",
      "rust-toolchain",
    ]) {
      const mock = github({
        changed: files(file),
        changedBy: { [PR_HEAD]: [] },
        sameTrees: [PR_HEAD],
        elsewhere: [["pilot/week-1", PR_HEAD, "push", "success", 5020]],
        jobsByRunId: { 5020: allRustJobs() },
      });
      const { areas, why } = await decide(mainPush, {}, mock.api);
      assert.deepEqual(on(areas), ["rust"], file);
      assert.match(why, /refreshes the macOS Rust cache/, file);
    }
  });

  it("never lets main or pilot/* baseline startingPoint() off Linux-only alpha when they have no own green run", async () => {
    for (const branch of ["main", "pilot/week-2"]) {
      const mock = github({
        green: null,
        elsewhere: [["alpha", PR_HEAD, "push", "success", 6001]],
        changed: files("docs/plan.md"),
      });
      const { areas, why } = await decide({ event: "push", repository: REPO, sha: HEAD, branch }, {}, mock.api);
      assert.deepEqual(on(areas), every, branch);
      assert.equal(areas.rust, true, branch);
      assert.ok(!mock.asked.some((path) => path.includes(`/compare/${PR_HEAD}...`)), `${branch} must not compare against alpha`);
      assert.match(why, /^Every job runs:/, branch);
    }
  });

  it("validates commit SHAs before any /compare/ request on push or workflow_dispatch", async () => {
    const badHead = github({ green: BASE });
    const badHeadRes = await decide({ event: "push", repository: REPO, sha: "../bad?x=1", branch: "alpha" }, {}, badHead.api);
    assert.deepEqual(on(badHeadRes.areas), every);
    assert.deepEqual(badHead.asked, []);

    const badBase = github({ own: [["push", "../badbase"]] });
    const badBaseRes = await decide({ event: "push", repository: REPO, sha: HEAD, branch: "alpha" }, {}, badBase.api);
    assert.deepEqual(on(badBaseRes.areas), every);
    assert.ok(!badBase.asked.some((path) => path.includes("/compare/")), badBase.asked.join("\n"));

    const badStart = github({ green: null, elsewhere: [["main", "../badstart", "push", "success"]] });
    const badStartRes = await decide({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "feat/x" }, {}, badStart.api);
    assert.deepEqual(on(badStartRes.areas), every);
    assert.ok(!badStart.asked.some((path) => path.includes("/compare/")), badStart.asked.join("\n"));
  });
});

describe("targeted rust-macos-check (ready-for-review PRs and manual runs only)", () => {
  const prRun = { event: "pull_request", repository: REPO, sha: "c".repeat(40), branch: "1/merge" };
  const readyPr = (baseRef = "alpha") => ({
    pull_request: {
      draft: false,
      head: { sha: HEAD, ref: "feat/mac-capture", repo: { full_name: REPO } },
      base: { sha: BASE, ref: baseRef, repo: { full_name: REPO } },
    },
  });

  it("matches eligibility strictly: ready-for-review non-main PRs (draft === false) and Linux-only workflow_dispatch only", () => {
    assert.equal(canRunRustMacosCheck(prRun, readyPr("alpha")), true);
    assert.equal(canRunRustMacosCheck(prRun, { pull_request: { ...readyPr("alpha").pull_request, draft: true } }), false);
    assert.equal(canRunRustMacosCheck(prRun, { pull_request: { ...readyPr("alpha").pull_request, draft: undefined } }), false);
    assert.equal(canRunRustMacosCheck(prRun, { pull_request: { ...readyPr("alpha").pull_request, draft: "false" } }), false);
    assert.equal(canRunRustMacosCheck(prRun, readyPr("main")), false);
    assert.equal(canRunRustMacosCheck({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "feat/x" }, {}), true);
    assert.equal(canRunRustMacosCheck({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "alpha" }, {}), true);
    assert.equal(canRunRustMacosCheck({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "main" }, {}), false);
    assert.equal(canRunRustMacosCheck({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "pilot/week-1" }, {}), false);
    assert.equal(canRunRustMacosCheck({ event: "push", repository: REPO, sha: HEAD, branch: "alpha" }, {}), false);
    assert.equal(canRunRustMacosCheck({ event: "push", repository: REPO, sha: HEAD, branch: "main" }, {}), false);
    assert.equal(canRunRustMacosCheck({ event: "schedule", repository: REPO, sha: HEAD, branch: "alpha" }, {}), false);
  });

  it("triggers on macOS-facing Rust patches, renamed .rs files, omitted patches, build/config/plist/included-data files, and >= MOST_FILES", () => {
    for (const path of [
      "apps/desktop/src-tauri/Cargo.toml",
      "apps/desktop/src-tauri/Cargo.lock",
      "apps/desktop/src-tauri/.cargo/config.toml",
      ".cargo/config.toml",
      "apps/desktop/src-tauri/build.rs",
      "apps/desktop/src-tauri/tauri.conf.json",
      "apps/desktop/src-tauri/tauri.appstore.conf.json",
      "apps/desktop/src-tauri/Info.plist",
      "apps/desktop/src-tauri/Entitlements.plist",
      "packages/mask-secrets/src/secrets.json",
      "packages/approval-core/test/cases.json",
      "rust-toolchain.toml",
      "rust-toolchain",
    ]) {
      assert.equal(needsRustMacosCheck([{ filename: path, patch: "@@ -1 +1 @@\n+x" }]), true, path);
    }
    for (const snippet of [
      '#[cfg(target_os = "macos")]',
      '#[cfg(target_vendor = "apple")]',
      'extern "C" fn cb()',
      'extern "C-unwind" fn cb()',
      "use objc2::runtime::AnyObject;",
      "use core_foundation::base::TCFType;",
      "core-foundation = \"0.10\"",
      "use security_framework::passwords;",
      "security-framework = \"3\"",
    ]) {
      assert.equal(needsRustMacosCheck([{ filename: "apps/desktop/src-tauri/src/computer/capture.rs", patch: `@@ -1 +1 @@\n+${snippet}` }]), true, snippet);
    }
    // Renamed .rs (via previous_filename) is inspected just like filename
    assert.equal(needsRustMacosCheck([{ filename: "docs/archived.txt", previous_filename: "apps/desktop/src-tauri/src/mac.rs", patch: '@@ -1 +1 @@\n-#[cfg(target_os = "macos")]' }]), true);
    assert.equal(needsRustMacosCheck([{ filename: "docs/archived.txt", previous_filename: "apps/desktop/src-tauri/src/mac.rs" }]), true);
    assert.equal(needsRustMacosCheck([{ filename: "docs/archived.txt", previous_filename: "apps/desktop/src-tauri/src/plain.rs", patch: "@@ -1 +1 @@\n-let x = 1;" }]), false);
    // Omitted or empty patch on a desktop .rs file fails closed
    assert.equal(needsRustMacosCheck([{ filename: "apps/desktop/src-tauri/src/lib.rs" }]), true);
    assert.equal(needsRustMacosCheck([{ filename: "apps/desktop/src-tauri/src/lib.rs", patch: "" }]), true);
    // Truncated or missing file list fails closed
    const many = Array.from({ length: MOST_FILES }, (_, i) => ({ filename: `docs/n-${i}.md`, patch: "+x" }));
    assert.equal(needsRustMacosCheck(many), true);
    assert.equal(needsRustMacosCheck(null), true);
    // Cross-platform Rust patch or non-Rust files do not trigger
    assert.equal(needsRustMacosCheck([{ filename: "apps/desktop/src-tauri/src/lane.rs", patch: "@@ -1 +1 @@\n-let a = 1;\n+let a = 2;" }]), false);
    assert.equal(needsRustMacosCheck([{ filename: "apps/web/src/App.tsx", patch: "@@ -1 +1 @@\n+const x = 1;" }]), false);
    assert.equal(needsRustMacosCheck([{ filename: "package.json", patch: "@@ -1 +1 @@\n+{}" }]), false);
  });

  it("enables rust_macos_check on ready-for-review PRs and manual runs touching macOS Rust (incl. alpha own.files), and never on Draft PRs or pushes", async () => {
    const macCapture = [{ filename: "apps/desktop/src-tauri/src/computer/capture.rs", patch: '@@ -1 +1 @@\n+extern "C" fn cg_cb() {}' }];
    const plainRust = [{ filename: "apps/desktop/src-tauri/src/lane.rs", patch: "@@ -1 +1 @@\n+let x = 1;" }];

    // Ready-for-review PR into alpha with macOS patch -> true
    const readyMac = await decide(prRun, readyPr("alpha"), github({ changed: macCapture }).api);
    assert.equal(readyMac.areas.rust, true);
    assert.equal(readyMac.rustMacosCheck, true);

    // Ready-for-review PR into alpha with ordinary cross-platform Rust patch -> false
    const readyPlain = await decide(prRun, readyPr("alpha"), github({ changed: plainRust }).api);
    assert.equal(readyPlain.areas.rust, true);
    assert.equal(readyPlain.rustMacosCheck, false);

    // Ready-for-review PR into alpha with >= MOST_FILES -> fails closed to true
    const many = Array.from({ length: MOST_FILES }, (_, i) => ({ filename: `docs/note-${i}.md` }));
    const readyMany = await decide(prRun, readyPr("alpha"), github({ changed: many }).api);
    assert.equal(readyMany.rustMacosCheck, true);

    // Draft PR into alpha touching macOS Rust -> ZERO macOS runs and zero API calls
    const draftMock = github({ changed: macCapture });
    const draftMac = await decide(prRun, { pull_request: { ...readyPr("alpha").pull_request, draft: true } }, draftMock.api);
    assert.deepEqual(on(draftMac.areas), []);
    assert.equal(draftMac.rustMacosCheck, false);
    assert.deepEqual(draftMock.asked, []);

    // Ready-for-review PR into main -> rust already runs full macOS halves, so rust_macos_check stays false
    const intoMain = await decide(prRun, readyPr("main"), github({ changed: macCapture }).api);
    assert.equal(intoMain.areas.rust, true);
    assert.equal(intoMain.rustMacosCheck, false);

    // workflow_dispatch on helper branch -> true for macOS patch, false on main (full macOS legs already run)
    const dispatchFeat = await decide({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "feat/mac" }, {}, github({ changed: macCapture }).api);
    assert.equal(dispatchFeat.rustMacosCheck, true);
    const dispatchMain = await decide({ event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "main" }, {}, github({ changed: macCapture }).api);
    assert.equal(dispatchMain.rustMacosCheck, false);

    // workflow_dispatch on alpha hitting closerPoint (empty diff.files) while own.files carries macOS Rust -> true via own.files
    const ITEM = "c".repeat(40);
    const dispatchAlphaOwn = await decide(
      { event: "workflow_dispatch", repository: REPO, sha: HEAD, branch: "alpha" },
      {},
      github({
        changed: macCapture,
        changedBy: { [ITEM]: [] },
        sameTrees: [ITEM],
        elsewhere: [["feat/mac", ITEM, "workflow_dispatch", "success", 7001]],
      }).api,
    );
    assert.deepEqual(on(dispatchAlphaOwn.areas), ["rust"]);
    assert.equal(dispatchAlphaOwn.rustMacosCheck, true);

    // push to alpha -> false (alpha pushes fast-gate Linux only)
    const pushAlpha = await decide({ event: "push", repository: REPO, sha: HEAD, branch: "alpha" }, {}, github({ changed: macCapture }).api);
    assert.equal(pushAlpha.areas.rust, true);
    assert.equal(pushAlpha.rustMacosCheck, false);
  });
});
