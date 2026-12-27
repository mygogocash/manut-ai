// Decides which of CI's jobs a run needs, so a change is checked by the jobs that can see it and no others (the owner,
// 25 Nov 2026: skip what is not used, so CI is faster). ci.yml's first job runs this and every other job reads its
// answer. It prints one `area=true|false` line for each area, for $GITHUB_OUTPUT.
//
// Two rules keep the skipping safe:
//
// - What changed is measured from the last commit CI passed on this branch, not from the push before this one. A run
//   that was cancelled by a newer push, or that failed, checked nothing for good, so its files are still in the next
//   run's list. Skipping a job therefore never skips a file that no green run has seen.
// - Whenever the answer is not certain, every job runs: no green run to measure from, a history that was rewritten, a
//   list too long for one answer from GitHub, a file no rule names, a request that failed.
//
// A branch CI has not passed on yet (a helper's, at its first run: the owner, 26 Nov 2026, wanted many agents' branches
// checked at once) is measured from the newest commit CI passed on main, alpha or a pilot branch that is in its history, as
// GitHub's comparison says ("ahead": that commit is an ancestor of the head). That commit's green run saw every file
// up to it, so only the branch's own changes are new. When none of the last few such commits is an ancestor, every job
// runs.
//
// A push to main or alpha (or a pilot branch, frozen since 2 Dec 2026) is measured from nearer still when it can be:
// from a commit another branch's green run checked that the push holds, when fewer files changed since it. That is the
// head of an item the lead just merged, so the branch it went into does not check the item again (the owner, 30 Nov
// 2026). Any green commit in a head's history is as safe a starting point as the branch's own.
//
// A merge whose tree CI already passed runs nothing (item 299b, the lead's CI review, 4 Dec 2026). The queue's merge of an
// item into alpha leaves a tree byte for byte the item's green head, so measured from that head GitHub lists no file. An
// empty list is otherwise read as not knowing, so it is taken only from a commit CI passed on, and only when GitHub's own
// answer shows the two commits' trees are the same object.
//
// Only what merges spends minutes (item 299b): CI runs on a push of main and alpha alone. A helper's branch is checked by a
// run started by hand (workflow_dispatch), which the helper's open-pr.sh starts once on its pushed head and the merge
// queue starts for its front entry; such a run is measured as a push is. A draft pull request's run checks nothing: its
// branch is checked by that started run, and a run on each push of a draft was most of the minutes spent on 4 Dec 2026.
// A pull request that is not a draft is checked by its own run, unless its branch is main or alpha, whose push run checks
// it. A pull request into main runs every job, whatever its branch: main's ruleset requires that run's CI result (item 194).

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The areas ci.yml's jobs are tied to. `phones` is Web on phones and `e2e` the desktop's Playwright shards. `typecheck`
 *  is the type check and, since item 208, the lint job too: type-aware oxlint reads the same sources and tsconfig files, so
 *  narrowing this area narrows the lint (changed-areas.test.mjs holds it to every file oxlint reads). */
export const AREAS = ["typecheck", "api", "web", "phones", "desktop", "e2e", "rust", "packages"];

const flags = (on) => Object.fromEntries(AREAS.map((area) => [area, on]));
const only = (...areas) => ({ ...flags(false), ...Object.fromEntries(areas.map((area) => [area, true])) });

/** The branches ci.yml runs on a push of (its `on.push.branches`): the two that items merge into, and nothing a helper
 *  pushes (item 299b). */
export const pushRuns = (branch) => branch === "main" || branch === "alpha";

/** The events whose green runs checked a commit's tree: a push's, and one started by hand, which is measured as a push is.
 *  A pull request's run is never one, as a draft's is green without checking anything. */
const CHECKED = new Set(["push", "workflow_dispatch"]);

/** The green runs a list of GitHub's holds, newest first, that checked their commit's tree. */
const checkedRuns = (list) => (list?.workflow_runs ?? []).filter((each) => CHECKED.has(each?.event));

/**
 * Whether a comparison that lists no file is GitHub's word that the head's tree is the base's: the base commit's tree
 * and the head's (the last of the comparison's commits, which must be the head itself) are the same object. Anything
 * else, a list of commits cut short included, is not certain.
 */
function sameTree(diff, head) {
  const commits = diff?.commits;
  const last = Array.isArray(commits) ? commits[commits.length - 1] : undefined;
  const baseTree = diff?.base_commit?.commit?.tree?.sha;
  const headTree = last?.commit?.tree?.sha;
  return last?.sha === head && typeof baseTree === "string" && COMMIT.test(baseTree) && baseTree === headTree;
}

/** The branches items are merged into: a commit CI passed on here is where a new helper's branch is measured from. Items
 *  go into alpha since 2 Dec 2026 (the owner: main is production, alpha the early access before it); the pilot branches
 *  before it are frozen, and alpha holds their green commits, so they stay starting points. */
export const integrates = (branch) => branch === "main" || branch === "alpha" || branch.startsWith("pilot/");

/** The Desktop Rust job's legs, which ci.yml's `rust` job reads from What changed's `rust_matrix`: Linux runs every test
 *  in one job, and macOS runs them in two halves side by side (item 180). */
export const RUST_LEGS = [
  { label: "Linux", os: "ubuntu-latest", half: "all" },
  { label: "macOS, 1 of 2", os: "macos-latest", half: "named" },
  { label: "macOS, 2 of 2", os: "macos-latest", half: "rest" },
];

/** The legs a run checks Rust on (item 201, the owner, 2 Dec 2026). Every leg runs on a push to main, alpha or a pilot
 *  branch, or a run started by hand on one, and on a pull request into main. Linux alone runs anywhere else: an item
 *  branch's run (started by hand since item 299b, as its pushes start none), or a pull request into alpha. GitHub often
 *  never gave the macOS halves a runner, so an item's run waited 15 minutes and then failed. A Mac-only break still shows
 *  on alpha's own push run, and on every pull request into main, before anything reaches production. A job's `if` cannot
 *  read its matrix, and a macOS leg whose steps are all skipped still waits for a runner, so the legs themselves are
 *  chosen here. */
export function rustLegs(run, payload) {
  const everyLeg = (CHECKED.has(run.event) && integrates(run.branch)) ||
    (run.event === "pull_request" && payload?.pull_request?.base?.ref === "main");
  return everyLeg ? RUST_LEGS : RUST_LEGS.filter((leg) => leg.os === "ubuntu-latest");
}

/** What one changed file needs, or null for a file no rule names, which needs everything. The first rule that matches
 *  decides. */
function areasOfPath(path) {
  // CI's own parts and what every package installs from: everything.
  if (path === ".github/workflows/ci.yml" || path.startsWith(".github/actions/") ||
      path === ".github/scripts/changed-areas.mjs" ||
      ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc", ".nvmrc", ".node-version"].includes(path) ||
      /^tsconfig[^/]*\.json$/.test(path)) return flags(true);
  // Words. The desktop's and the API's tests read the docs (a test walks every file for a retired name, others quote
  // docs/pilot-api.md), so those two run; nothing else can see a doc.
  if (path.endsWith(".md") || path.startsWith("docs/")) return only("desktop", "api");
  // The scripts the browser jobs run: the shards' split and the Playwright summary, which decides whether the shards
  // pass. Their tests are in the first job and the desktop's.
  if (path === ".github/scripts/e2e-shards.mjs" || path === ".github/scripts/playwright-summary.mjs") return only("desktop", "api", "e2e", "phones");
  // The other scripts and workflows are read by tests in the API's job (the deploy check) and the desktop's (the
  // release workflow's rules, the Playwright summary, the spec timings).
  if (path.startsWith(".github/scripts/") || path.startsWith(".github/workflows/")) return only("desktop", "api");
  // The lead's merge reads CI through these scripts, and their tests (.github/scripts/lead-merge.test.mjs) run in the
  // desktop's job.
  if (path.startsWith(".claude/skills/lead-merge/scripts/")) return only("desktop");
  if (path.startsWith(".github/") || path.startsWith(".claude/") || path.startsWith(".vscode/") ||
      [".gitignore", ".gitattributes", ".editorconfig", "LICENSE", "NOTICE"].includes(path)) return flags(false);
  // The one masker's package reaches the shell too: mask.rs reads its patterns and its table of cases with include_str!.
  // So does step-risk's word list (computer/risk.rs reads src/words.json and test/names.cases.json with include_str!,
  // item 392) and approval-core's one case file (session_core/asks.rs reads it with include_str!). Its rules and tests
  // reach the shell only through that file, which the package's own job fails on when it is not current (item 215).
  if (path.startsWith("packages/mask-secrets/") || path.startsWith("packages/step-risk/") || path === "packages/approval-core/test/cases.json") {
    return only("typecheck", "packages", "api", "web", "phones", "desktop", "e2e", "rust");
  }
  // The shared mobile views (item 335b) reach only the iPhone app and the web's `/app/`: the desktop never imports them
  // (packages/mobile-ui/test/boundaries.test.ts holds it to that), so a change there runs its own tests, the web job (which
  // runs the phone's tests too) and Web on phones, and not the desktop's jobs, its shards or Rust. The API's job runs too:
  // it starts the pages Worker on the web app's production build (its one-origin contract), and that build bundles MacTab,
  // which imports this package (item 335d, answering a review on #501).
  if (path.startsWith("packages/mobile-ui/")) return only("typecheck", "packages", "api", "web", "phones");
  // A shared package reaches every app that imports it.
  if (path.startsWith("packages/")) return only("typecheck", "packages", "api", "web", "phones", "desktop", "e2e");
  if (path.startsWith("apps/api/")) return only("typecheck", "api");
  // The API's job starts the pages Worker on the web app's build (its one-origin contract), so it sees the web app too.
  if (path.startsWith("apps/web/")) return only("typecheck", "web", "phones", "api");
  // The shell: Rust, and the desktop's unit tests, which read tauri.conf.json. Playwright runs the pages in a browser
  // and never the shell.
  if (path.startsWith("apps/desktop/src-tauri/")) return only("rust", "desktop");
  if (path.startsWith("apps/desktop/e2e/")) return only("typecheck", "e2e");
  if (path.startsWith("apps/desktop/")) return only("typecheck", "desktop", "e2e");
  // The iPhone and iPad app: its type check, and its tests, which run in the web job because they host the web app's
  // pages. No job builds its shell (docs/decisions/240-iphone-app.md), so a change there runs the same two. Its
  // Cargo.lock is also held to the lockfile floors, whose test runs in the desktop's job.
  if (path === "apps/phone/src-tauri/Cargo.lock") return only("typecheck", "web", "desktop");
  if (path.startsWith("apps/phone/")) return only("typecheck", "web");
  return null;
}

/** What a list of changed files needs: each area any of them needs, and everything for a file no rule names. */
export function areasOf(paths) {
  const need = flags(false);
  for (const path of paths) {
    const one = areasOfPath(path);
    if (one === null) return flags(true);
    for (const area of AREAS) need[area] ||= one[area];
  }
  return need;
}

/** A commit's own name: 40 hexadecimal characters, or 64 in a repository that names its commits with SHA-256. */
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** GitHub answers a comparison with 300 files at most; at this many the list may be cut short, so everything runs. */
export const MOST_FILES = 100;

/** How many green runs a new branch reads to find its starting point, and how many of their commits it compares. The
 *  newest runs include other helpers' branches, so the read is wide; each comparison is a request, so the tries are
 *  few. A branch made from an older pilot commit than these is run in full. */
export const GREEN_RUNS_READ = 100;
export const MOST_TRIES = 10;
/** How many of a branch's own green runs are read to find its last checked commit: its draft pull request's runs are
 *  green too and are passed over, so one is not enough (item 299b). With none among them, the branch is measured as a
 *  new one is. */
export const OWN_RUNS_READ = 30;

/**
 * The answer for one run. `api(path)` reads GitHub's REST API as JSON and throws when it cannot.
 *
 * @param {{ event: string, repository: string, sha: string, branch: string }} run
 * @param {any} payload the event's payload (GITHUB_EVENT_PATH)
 * @param {(path: string) => Promise<any>} api
 * @returns {Promise<{ areas: Record<string, boolean>, why: string }>}
 */
export async function decide(run, payload, api) {
  const all = (why) => ({ areas: flags(true), why: `Every job runs: ${why}.` });
  try {
    let base;
    let head = run.sha;
    // A comparison already made while looking for a new branch's starting point, and where that point is.
    let known;
    // On a push to main or alpha, the comparison with the branch's own last green commit, kept when a nearer one is taken.
    let own;
    let ownBase = "";
    let from = "the last commit CI passed on";
    if (run.event === "pull_request") {
      const pr = payload?.pull_request;
      // The event's file is the runner's copy of GitHub's own payload, and the two commits are all of it that go into an
      // address on GitHub's API, so each is taken only as a commit's name: anything else there would reach the request
      // as it stands (CodeQL #12, item 202).
      if (!COMMIT.test(pr?.head?.sha ?? "") || !COMMIT.test(pr?.base?.sha ?? "")) return all("the pull request's commits could not be read");
      // A pull request into main runs every job. main's ruleset requires this run's CI result (item 194), so the run
      // must stand on its own. It can't be left to the push run of its branch: GitHub reads the checks of a pull
      // request's test merge commit before its head's, so a run that skipped every job here would pass the rule
      // whether or not the push run did (CodeRabbit's finding on #145). Nor can it be measured from main's commit: an
      // area already failing on main would then count as passed (the lead's review, 2 Dec 2026, when main's tip was red).
      if (pr.base.ref === "main") return all("a pull request into main runs every job, since main's ruleset requires its CI result");
      if (pr.head.repo?.full_name === run.repository && pushRuns(pr.head.ref ?? "")) {
        return { areas: flags(false), why: `No job runs here: the push to ${pr.head.ref} runs CI for this commit, and this run would repeat it.` };
      }
      // A draft is a helper's item still being built, pushed many times: its branch is checked by the run its helper or
      // the merge queue starts by hand on the head that may merge (item 299b), so a run on every push here would spend
      // minutes on heads that never merge. Only a pull request into main may be a draft and still run, above.
      if (pr.draft === true) {
        return { areas: flags(false), why: "No job runs here: a draft is checked by the run started by hand on its branch (open-pr.sh, or the merge queue), not on each push." };
      }
      base = pr.base.sha;
      head = pr.head.sha;
    } else if (CHECKED.has(run.event)) {
      // A run started by hand is measured as a push is (item 299b): it is how a helper's branch and the merge queue's front
      // entry are checked now that their pushes start no run, and measuring it keeps a docs-only item to a few jobs.
      const green = await api(`/repos/${run.repository}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(run.branch)}&status=success&per_page=${OWN_RUNS_READ}`);
      base = checkedRuns(green)[0]?.head_sha;
      if (!base) {
        const start = await startingPoint(run, api);
        if (typeof start === "string") return all(start);
        ({ base, diff: known, from } = start);
      } else if (base === head) return all("this commit is the one CI last passed on, and it was asked for again");
      else if (integrates(run.branch)) {
        known = await api(`/repos/${run.repository}/compare/${base}...${head}`);
        if (known?.status === "ahead") {
          own = known;
          ownBase = base;
          const closer = await closerPoint(run, base, known, api);
          if (closer) ({ base, diff: known, from } = closer);
        }
      }
    } else {
      return all(`it was started as ${run.event}`);
    }
    const diff = known ?? await api(`/repos/${run.repository}/compare/${base}...${head}`);
    if (diff?.status !== "ahead") return all(`${head.slice(0, 7)} does not simply follow ${base.slice(0, 7)} (history was rewritten or merged back)`);
    const files = diff.files;
    if (!Array.isArray(files)) return all("GitHub listed no changed file");
    // No file changed since a commit CI passed on: a merge of a green item leaves its tree, so nothing is new (item 299b).
    // Taken only from a push's or a hand-started run's base, which is always a green commit (a pull request's is the base
    // branch's tip, which may never have passed), and only when the two trees are the same object.
    const unchanged = files.length === 0;
    if (unchanged && (!CHECKED.has(run.event) || !sameTree(diff, head))) return all("GitHub listed no changed file");
    if (files.length >= MOST_FILES) return all(`${files.length} or more files changed, more than one answer is trusted to list`);
    // A renamed file changed where it was as well as where it is.
    const paths = files.flatMap((file) => [file.filename, file.previous_filename].filter((name) => typeof name === "string"));
    const areas = areasOf(paths);
    // Rust is still measured from the branch's own last green commit when a nearer one was taken (item 201). An item
    // branch's run checks Rust on Linux alone, so a Rust change it carried is new to the macOS halves here, where every leg
    // runs (CodeRabbit's finding on #191). A list too long to trust counts as a change.
    let rustSinceOwn = "";
    if (own && own !== diff && !areas.rust) {
      const ownFiles = own.files;
      const ownPaths = Array.isArray(ownFiles) ? ownFiles.flatMap((file) => [file.filename, file.previous_filename].filter((name) => typeof name === "string")) : [];
      if (!Array.isArray(ownFiles) || ownFiles.length >= MOST_FILES || areasOf(ownPaths).rust) {
        areas.rust = true;
        rustSinceOwn = ` Rust runs too: Rust changed since ${ownBase.slice(0, 7)}, its own last green commit, whose run checked every leg, and the nearer commit's run checked Linux alone.`;
      }
    }
    const on = AREAS.filter((area) => areas[area]);
    const since = unchanged
      ? `${head.slice(0, 7)} has the very tree of ${base.slice(0, 7)}, ${from}`
      : `${paths.length} path${paths.length === 1 ? "" : "s"} changed since ${base.slice(0, 7)}, ${from}`;
    const said = on.length === AREAS.length ? `Every job runs: ${since}, and they reach every area.` : on.length ? `Runs ${on.join(", ")}: ${since}.` : `No job runs: ${since}${unchanged ? ", so nothing in it is new" : ", and no job can see them"}.`;
    return { areas, why: said + rustSinceOwn };
  } catch (error) {
    return all(`what changed could not be read (${error instanceof Error ? error.message : "an error"})`);
  }
}

/**
 * Where a branch CI has not passed on yet is measured from: the newest commit CI passed on main, alpha or a pilot branch that
 * is an ancestor of the head, with GitHub's comparison of the two, or why every job runs instead.
 *
 * @returns {Promise<string | { base: string, diff: any, from: string }>}
 */
async function startingPoint(run, api) {
  const none = `CI has not passed on ${run.branch} yet`;
  const green = await api(`/repos/${run.repository}/actions/workflows/ci.yml/runs?status=success&per_page=${GREEN_RUNS_READ}`);
  const seen = new Set();
  const candidates = [];
  for (const each of checkedRuns(green)) {
    const sha = each?.head_sha;
    if (typeof sha !== "string" || seen.has(sha) || !integrates(each?.head_branch ?? "") || each.head_branch === run.branch) continue;
    seen.add(sha);
    candidates.push({ sha, branch: each.head_branch });
  }
  if (candidates.length === 0) return `${none}, nor on main, alpha or a pilot branch lately, so there is nothing to measure from`;
  for (const { sha, branch } of candidates.slice(0, MOST_TRIES)) {
    if (sha === run.sha) return `${none}, and this commit is one CI passed on ${branch}, asked for again here`;
    const diff = await api(`/repos/${run.repository}/compare/${sha}...${run.sha}`);
    // "ahead": the commit is in the head's history and the head has more. Anything else ("diverged", "behind") means
    // it is not a starting point, and an older one is tried.
    if (diff?.status === "ahead") return { base: sha, diff, from: `the newest commit CI passed on ${branch} that ${run.branch} holds` };
  }
  return `${none}, and none of the last ${Math.min(candidates.length, MOST_TRIES)} commits CI passed on main, alpha or a pilot branch is in its history`;
}

/**
 * A nearer starting point for a push to main, alpha or a pilot branch: a commit another branch's green run checked that this
 * push holds, with fewer files changed since it than since the branch's own last green commit. This is the lead's merge
 * (.claude/skills/lead-merge): an item's branch holds the lead's newest commit and CI passed on its head, and merging it
 * leaves a tree CI already checked, so measured from that head only what came after it (the plan marked, the handoff) is
 * new, where measured from the branch's own last green commit the whole item counted again (the owner, 30 Nov 2026:
 * do not check a tree CI already passed). Any commit CI passed on that the head holds is as safe a starting point as the
 * branch's own: its run saw every file up to it, and the comparison lists everything after it. The newest green runs are
 * tried, a few at most, and the one with the fewest changed files wins; with none nearer, the branch's own stays.
 *
 * @returns {Promise<null | { base: string, diff: any, from: string }>}
 */
async function closerPoint(run, own, ownDiff, api) {
  if (!Array.isArray(ownDiff.files) || ownDiff.files.length === 0) return null;
  const green = await api(`/repos/${run.repository}/actions/workflows/ci.yml/runs?status=success&per_page=${GREEN_RUNS_READ}`);
  const seen = new Set([own, run.sha]);
  const candidates = [];
  for (const each of checkedRuns(green)) {
    const sha = each?.head_sha;
    if (typeof sha !== "string" || seen.has(sha) || each?.head_branch === run.branch) continue;
    seen.add(sha);
    candidates.push({ sha, branch: each.head_branch });
  }
  let best = null;
  let fewest = ownDiff.files.length;
  for (const { sha, branch } of candidates.slice(0, MOST_TRIES)) {
    const diff = await api(`/repos/${run.repository}/compare/${sha}...${run.sha}`);
    // "ahead": that commit is in the head's history. An empty list says nothing changed only when GitHub's answer also
    // shows the two trees are one (item 299b: the queue's merge of a green item, 0 files for 616fdcc5, 1edddc41 and
    // 4e9db3d5); otherwise every rule here reads it as not knowing, and it is never taken as nearer.
    if (diff?.status !== "ahead" || !Array.isArray(diff.files) || diff.files.length >= fewest) continue;
    if (diff.files.length === 0 && !sameTree(diff, run.sha)) continue;
    best = { base: sha, diff, from: `the commit CI passed on ${branch} that ${run.branch} holds, nearer than its own last green one` };
    fewest = diff.files.length;
    if (fewest === 0) break;
  }
  return best;
}

/** GitHub's REST API with the run's own token, which reads this repository only. */
async function github(path) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${process.env.GH_TOKEN}`, "x-github-api-version": "2022-11-28" },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response.json();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const env = process.env;
  const payload = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) : {};
  const run = { event: env.GITHUB_EVENT_NAME ?? "", repository: env.GITHUB_REPOSITORY ?? "", sha: env.GITHUB_SHA ?? "", branch: env.GITHUB_REF_NAME ?? "" };
  const { areas, why } = await decide(run, payload, github);
  // The answer for $GITHUB_OUTPUT on stdout, and why on stderr, where the job's log and its summary step read it.
  for (const area of AREAS) console.log(`${area}=${areas[area]}`);
  console.log(`rust_matrix=${JSON.stringify(rustLegs(run, payload))}`);
  console.error(why);
}
