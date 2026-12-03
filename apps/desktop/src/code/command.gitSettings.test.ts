// Item 234b: a git step read by what the person's git settings make it do, as the shell reads them (`git_settings.rs`):
// a push by what it sends, a read by the program it runs or the signature it checks, and a read that prints a remote's
// address that holds a key. Each row is a command, the settings it is read with, and what it must read as; the same
// command with git's own defaults beside it reads as before item 234b, and with settings that could not be read, every
// step they decide asks and no other. What each setting does was checked with git 2.54 (`docs/decisions/234b-ask-holes-2.md`).
import { describe, expect, it } from "vitest";
import { gitDefaults, readCommand, type GitSettings, type Where } from "./command";

const root = "/Users/fon/baanmali-preorder";
const BRANCH = "kit/promptpay-qr";
const at = (git?: Partial<GitSettings> | null): Where => ({
  cwd: root,
  root,
  home: "/Users/fon",
  branch: BRANCH,
  ...(git === undefined ? {} : { git: git === null ? null : { ...gitDefaults(BRANCH), ...git } }),
});

const read = (line: string, git?: Partial<GitSettings> | null) => {
  const c = readCommand(line, at(git));
  return c.action === "unknown" ? `unknown:${c.say.key}` : c.action;
};

type Row = [line: string, git: Partial<GitSettings>, want: string, plain: string];

/** Every row whose line does not read as it must, with its settings and with git's defaults. */
const wrong = (rows: Row[]) =>
  rows.flatMap(([line, git, want, plain]) => {
    const got = [read(line, git), read(line, {}), read(line)];
    return got[0] === want && got[1] === plain && got[2] === plain ? [] : [`${line} ${JSON.stringify(git)}: ${got.join(" / ")}, not ${want} / ${plain}`];
  });

const RUNS = "unknown:kit.say.gitRuns";
const KEY = "unknown:kit.say.gitKey";

const PUSH: Row[] = [
  // push.default=upstream: a push that names no branch sends the one checked out to the branch it tracks
  ["git push", { sends: { origin: "main" } }, "live", "push"],
  ["git push -u origin", { sends: { origin: "main" } }, "live", "push"],
  // one that names its branch is read by its own words, as before (git maps HEAD to its own name: checked with a dry run)
  ["git push origin HEAD", { sends: { origin: "main" } }, "push", "push"],
  [`git push origin ${BRANCH}`, { sends: { origin: "main" } }, "push", "push"],
  // matching, or a mode git refuses, cannot be said
  ["git push", { sends: { origin: "*" } }, "live", "push"],
  // the remote the settings choose (remote.pushDefault, branch.<b>.pushRemote), and what goes there
  ["git push", { remote: "fork", sends: { origin: BRANCH, fork: "main" } }, "live", "push"],
  ["git push", { remote: "fork", sends: { origin: "main", fork: BRANCH } }, "push", "push"],
  // a default the settings name that is no remote of the project's is read by what it sends
  ["git push", { remote: "", sends: { "": BRANCH, origin: BRANCH } }, "push", "push"],
  // a remote that mirrors, and one whose own refspecs send a branch written alone elsewhere
  [`git push origin ${BRANCH}`, { mirror: ["origin"] }, "live", "push"],
  [`git push origin ${BRANCH}`, { mapped: ["origin"] }, "live", "push"],
  [`git push origin ${BRANCH}:${BRANCH}`, { mapped: ["origin"] }, "push", "push"],
  // the tags of what it sends, the submodules' commits and the server's options, unless the line takes them back
  [`git push origin ${BRANCH}`, { followTags: true }, "live", "push"],
  [`git push --no-follow-tags origin ${BRANCH}`, { followTags: true }, "push", "push"],
  [`git push origin ${BRANCH}`, { submodules: true }, "live", "push"],
  [`git push --recurse-submodules=check origin ${BRANCH}`, { submodules: true }, "push", "push"],
  [`git push --no-recurse-submodules origin ${BRANCH}`, { submodules: true }, "push", "push"],
  [`git push origin ${BRANCH}`, { options: true }, "live", "push"],
  [`git push --no-push-option origin ${BRANCH}`, { options: true }, "push", "push"],
  // only as written: a start of the name may be another option, and git refuses one that is
  [`git push --no-f origin ${BRANCH}`, { followTags: true }, "live", "push"],
  // settings read with another branch say nothing of this one's push
  ["git push", { branch: "other", sends: { origin: "other" } }, "live", "push"],
];

const READS: Row[] = [
  // a diff driver's text conversion: diff, show, blame and a log with a patch draw it; a list of names or a stat does not
  ["git diff", { textconv: true }, RUNS, "read"],
  ["git diff --no-textconv", { textconv: true }, "read", "read"],
  ["git log -p", { textconv: true }, RUNS, "read"],
  ["git log -S needle", { textconv: true }, RUNS, "read"],
  ["git log --stat", { textconv: true }, "read", "read"],
  ["git log --oneline", { textconv: true }, "read", "read"],
  ["git show", { textconv: true }, RUNS, "read"],
  ["git blame src/app.ts", { textconv: true }, RUNS, "read"],
  ["git stash list -p", { textconv: true }, RUNS, "read"],
  // a stash's own diff converts no text and runs no external diff, `-p` or not
  ["git stash show -p", { textconv: true, external: true, fsmonitor: true, clean: true }, "read", "read"],
  ["git stash show", { textconv: true }, "read", "read"],
  // an external diff: only git diff runs it unasked
  ["git diff HEAD~1", { external: true }, RUNS, "read"],
  ["git diff --no-ext-diff", { external: true }, "read", "read"],
  ["git log -p", { external: true }, "read", "read"],
  // gpg, by log.showSignature or a format that checks signatures; a shortlog never checks one
  ["git log", { showSignature: true }, RUNS, "read"],
  ["git show HEAD", { showSignature: true }, RUNS, "read"],
  ["git stash list", { showSignature: true }, RUNS, "read"],
  ["git shortlog -s", { showSignature: true }, "read", "read"],
  ["git log", { signedFormat: true }, RUNS, "read"],
  ["git log --format=sig", { signedPretty: ["sig"] }, RUNS, "read"],
  ["git log --pretty=SI", { signedPretty: ["sig"] }, RUNS, "read"],
  ["git log --format sig", { signedPretty: ["sig"] }, RUNS, "read"],
  ["git log --format=%h", { signedPretty: ["sig"] }, "read", "read"],
  ["git log --format=oneline", { signedPretty: ["sig"] }, "read", "read"],
  // log.diffMerges=remerge: -m redoes each merge
  ["git log -p -m", { remerge: true }, RUNS, "read"],
  ["git log -p", { remerge: true }, "read", "read"],
  // a smudge filter runs as git archive writes each file out
  ["git archive HEAD", { smudge: true }, RUNS, "read"],
  ["git status", { smudge: true }, "read", "read"],
  // a clean filter and the file monitor, by every read that refreshes the index
  ["git status", { clean: true }, RUNS, "read"],
  ["git ls-files -m", { clean: true }, RUNS, "read"],
  ["git describe --dirty", { clean: true }, RUNS, "read"],
  ["git describe --tags", { clean: true }, "read", "read"],
  ["git grep needle", { clean: true }, "read", "read"],
  ["git status --short", { fsmonitor: true }, RUNS, "read"],
  ["git diff --cached", { fsmonitor: true }, RUNS, "read"],
  ["git grep needle", { fsmonitor: true }, RUNS, "read"],
  ["git clean -n", { fsmonitor: true }, RUNS, "read"],
  ["git check-ignore dist", { fsmonitor: true }, RUNS, "read"],
  ["git submodule status", { fsmonitor: true }, RUNS, "read"],
  ["git log", { fsmonitor: true }, "read", "read"],
  ["git rev-parse HEAD", { fsmonitor: true }, "read", "read"],
  // the viewer or browser the settings name, for a topic only
  ["git help push", { helpViewer: true }, RUNS, "read"],
  ["git help -a", { helpViewer: true }, "read", "read"],
];

const KEYS: Row[] = [
  ["git remote -v", { keyed: ["origin"] }, KEY, "read"],
  ["git remote", { keyed: ["origin"] }, "read", "read"],
  ["git remote get-url origin", { keyed: ["origin"] }, KEY, "read"],
  ["git remote get-url --push origin", { keyed: ["origin"] }, KEY, "read"],
  ["git remote get-url fork", { keyed: ["origin"] }, "read", "read"],
  ["git remote show origin", { keyed: ["origin"] }, KEY, "read"],
  ["git config remote.origin.url", { keyed: ["origin"] }, KEY, "read"],
  ["git config --get remote.origin.pushurl", { keyed: ["origin"] }, KEY, "read"],
  ["git config get remote.origin.url", { keyed: ["origin"] }, KEY, "read"],
  ["git config remote.fork.url", { keyed: ["origin"] }, "read", "read"],
  ["git config --local --list", { keyed: ["origin"] }, KEY, "read"],
  ["git config --local --list", { secrets: true }, KEY, "read"],
  ["git config --local --get-regexp user", { secrets: true }, KEY, "read"],
  // one whose name says it holds a key, read from the project's own settings while they hold one
  ["git config --local --get http.extraheader", { secrets: true }, KEY, "read"],
  ["git config --worktree credential.helper", { secrets: true }, KEY, "read"],
  ["git config --local --get http.extraheader", { keyed: ["origin"] }, "read", "read"],
  ["git config user.name", { secrets: true, keyed: ["origin"] }, "read", "read"],
];

describe("item 234b: git steps read by what the person's git settings make them do", () => {
  it("reads a push by what the settings make it send", () => expect(wrong(PUSH)).toEqual([]));
  it("reads a read by the program the settings make it run, or the signature they make it check", () => expect(wrong(READS)).toEqual([]));
  it("reads a read that prints a remote's address that holds a key, or the project's settings that hold one", () => expect(wrong(KEYS)).toEqual([]));

  it("reads a push to a word that is none of the project's remotes as one nobody has read", () => {
    // git takes such a word for a folder or an address (`../mirror` is another repository on this computer); a property name
    // of every object is no remote either
    for (const word of ["../mirror", "upstream", "constructor"]) {
      expect([word, read(`git push ${word} ${BRANCH}`, {})]).toEqual([word, "live"]);
      expect([word, read(`git push ${word} ${BRANCH}`, { sends: { origin: BRANCH, [word]: BRANCH } })]).toEqual([word, "push"]);
    }
  });

  it("with settings that could not be read, asks for every step they decide and no other", () => {
    for (const line of ["git push origin kit/promptpay-qr", "git push", "git status", "git diff", "git log", "git show", "git blame a.ts", "git archive HEAD", "git help push"])
      expect([line, read(line, null)]).toEqual([line, line.startsWith("git push") ? "live" : RUNS]);
    for (const line of ["git remote -v", "git remote get-url origin", "git config remote.origin.url", "git config --local --list", "git config --local --get http.extraheader"])
      expect([line, read(line, null)]).toEqual([line, KEY]);
    for (const line of ["git rev-parse HEAD", "git shortlog -s", "git remote", "git config user.name", "git help", "git branch --list", "git describe --tags", "git ls-tree HEAD", "git stash show -p"])
      expect([line, read(line, null)]).toEqual([line, "read"]);
  });
});
