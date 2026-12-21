// What git does: the read-only and changing subcommands, fetch, branch and tag listings, config reads, and the push that goes live.
// Its own file because it is the largest family and shares nothing with the others beyond the verdict helpers.
import { resolve, samePath, SCP_LIKE, URL_LIKE, WIN_ABS } from "./paths";
import { readFlag, readKind, readOptions, verifiesSignature } from "./reads";
import { has, hasExactly, hasIn, isOpt, live, noOptions, operands, say, sends, strictest, takesWord, textAfter, thisMac, unknownProgram, v, type Verdict } from "./verdict";
import { writeOperands, writeOptions } from "./writes";
import { type GitSettings, type Say, type Where } from "./types";

/** The main branch's usual names: a push to one goes live. */
const MAIN = new Set(["main", "master", "trunk", "production", "prod", "release", "live", "stable", "gh-pages"]);

/** Names git reads as the branch checked out: HEAD, `@`, and `head` in any letter case, which a disk that ignores letter case
 *  (macOS's) finds as HEAD (item 120; tried with git 2.54). */
const HEAD_NAME = /^(head|@)$/i;

/** A name that reads as a version, as release tags are named (`v2`, `v2.0.0`, `1.4.2`, `desktop-v0.1.1`). */
const TAG_LIKE = /(^|[-_/])v\d+$|(^|[-_/])v?\d+\.\d+/i;

/** git's options before its subcommand that change nothing about what it runs: anything else (`-c`, `--exec-path`,
 *  `--git-dir`, …) can make a read run a program, or read another repository, so it is not read in advance. */
const GIT_GLOBAL_SAFE = new Set(["--no-pager", "-P", "--no-optional-locks", "--literal-pathspecs", "--no-replace-objects"]);

/** Options of git's subcommands that run a program, or take one from where nobody looked. git takes any start of a
 *  long option's name, so each is matched by its start too (`--upload-pa` is `--upload-pack`). */
const GIT_RUNS = ["--upload-pack", "--receive-pack", "--exec", "--template", "--open-files-in-pager", "--config"];

/** git grep's short options that take a value: in a bundle, what follows one is its value. */
const GIT_GREP_VALUES = "efABCm";

/** What git's settings decide when a repository has none of its own (item 234b), with `branch` checked out: the shape the
 *  shell's read of the person's settings gives (`git_settings.rs`), for a stand-in shell and the tests. */
export const gitDefaults = (branch: string): GitSettings => ({
  branch,
  remote: "origin",
  sends: { origin: branch },
  mapped: [],
  mirror: [],
  followTags: false,
  submodules: false,
  options: false,
  textconv: false,
  external: false,
  showSignature: false,
  signedFormat: false,
  signedPretty: [],
  remerge: false,
  smudge: false,
  clean: false,
  fsmonitor: false,
  helpViewer: false,
  keyed: [],
  secrets: false,
  nested: false,
  tarCommand: false,
  fetchRuns: false,
  pager: false,
});

/** The shell's answer to a read of the settings (`session_git`) as the reading takes it: null for anything not of that shape,
 *  so every step the settings decide asks, as when they could not be read. */
export function readGitSettings(v: unknown): GitSettings | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const words = (x: unknown): x is string[] => Array.isArray(x) && x.every((w) => typeof w === "string");
  const flags = ["followTags", "submodules", "options", "textconv", "external", "showSignature", "signedFormat", "remerge", "smudge", "clean", "fsmonitor", "helpViewer", "secrets", "nested", "tarCommand", "fetchRuns", "pager"] as const;
  const sends = o.sends;
  const ok =
    typeof o.branch === "string" &&
    typeof o.remote === "string" &&
    typeof sends === "object" &&
    sends !== null &&
    !Array.isArray(sends) &&
    Object.values(sends).every((s) => typeof s === "string") &&
    [o.mapped, o.mirror, o.signedPretty, o.keyed].every(words) &&
    flags.every((f) => typeof o[f] === "boolean");
  return ok ? (o as unknown as GitSettings) : null;
}

/** A log's options that print each commit's patch or search the patches, which a diff driver's text conversion draws (git
 *  2.54: `git log -p` runs it, `--stat` and `--name-only` do not). Matched by any start of a name, which only asks more. */
const PATCH = ["-p", "-u", "--patch", "--patch-with-stat", "--patch-with-raw", "-U", "--unified", "-W", "--function-context", "-c", "--cc", "--dd", "--check", "--word-diff", "--color-words", "-S", "-G", "-L"];

/** Whether a log's `--format` or `--pretty` names a `pretty.<alias>` of `signed`, whose format checks signatures (item 234b).
 *  git takes a name for the shortest format name that starts with it, in any letter case, so an alias that starts with it
 *  counts; a format written out (`%h`, `format:…`) is read by `verifiesSignature`. */
function namesSigned(args: string[], signed: readonly string[]): boolean {
  return args.some((w, i) => {
    const m = /^--(format|pretty)(?:=(.*))?$/.exec(w);
    if (!m) return false;
    const value = m[2] ?? (m[1] === "format" ? (args[i + 1] ?? "") : "");
    if (!value || value.includes("%") || /^t?format:/.test(value)) return false;
    return signed.some((a) => a.startsWith(value.toLowerCase()));
  });
}

/** Whether the person's settings make a log, a show, a reflog's or a stash list's read run a program or check a signature
 *  (item 234b, checked with git 2.54): `log.showSignature`, a default format or a named alias with `%G`, `-m` under
 *  `log.diffMerges=remerge` (a merge redone runs its driver), and a driver's text conversion for a patch, which `git show`
 *  prints by default. */
const logRuns = (g: GitSettings, sub: string, args: string[]): boolean =>
  g.showSignature ||
  g.signedFormat ||
  namesSigned(args, g.signedPretty) ||
  (g.remerge && has(args, "-m")) ||
  (g.textconv && !args.includes("--no-textconv") && (sub === "show" || has(args, ...PATCH)));

/** Whether the person's settings make one of git's other reads run a program (item 234b, each checked with git 2.54 against
 *  a repository made for it, with marker programs): a read that refreshes the index (status, diff, blame, ls-files, grep,
 *  check-ignore, a clean's dry run, a submodule's status, `describe --dirty`) runs the file monitor, and the first five of
 *  those a clean filter; diff and blame a driver's text conversion, and diff an external diff; archive a smudge filter
 *  (git-lfs's downloads); and `git help <topic>` the viewer or browser the settings name. */
function readRuns(g: GitSettings, sub: string, args: string[], rest: string[]): boolean {
  const index = g.fsmonitor || g.clean;
  const textconv = g.textconv && !args.includes("--no-textconv");
  // In a repository with submodules, a status or a diff runs git inside each to see whether it changed, and a grep or a
  // listing told to (or by `submodule.recurse`) reads each: their settings (`.git/modules/<name>/config`) were never read
  // (item 234b, the lead's review), so such a read asks unless the line keeps git out of them.
  const inSubmodules = g.nested && !ignoresSubmodules(args);
  switch (sub) {
    case "status":
      return index || inSubmodules;
    case "ls-files":
      return index || (g.nested && has(args, "--recurse-submodules"));
    case "diff":
      return index || inSubmodules || textconv || (g.external && !args.includes("--no-ext-diff"));
    case "blame":
      return index || textconv;
    case "describe":
      return has(args, "--dirty", "--broken") && (index || inSubmodules);
    case "grep":
      return g.fsmonitor || (g.nested && !args.includes("--no-recurse-submodules"));
    case "submodule":
      return g.fsmonitor || g.nested;
    case "check-ignore":
    case "clean":
      return g.fsmonitor;
    case "archive":
      // `tar.<format>.command` runs for that format (`--format=tgz`, or the one the name of the file `-o` or `--output`
      // writes gives, `-o out.tgz`, which its list reads as a change since item 287b): read for any archive, which only
      // asks more
      return g.smudge || g.tarCommand;
    case "help":
      return rest.length > 0 && g.helpViewer;
    // `git stash show` runs none of them, `-p` included: it allows no text conversion or external diff, as a log does
    // only when told (`git stash list -p` is a log, read by `logRuns`)
    default:
      return false;
  }
}

/** The remote a `git config` key reads the address of (`remote.<name>.url` or `.pushurl`), or null. */
const remoteUrlOf = (w: string): string | null => /^remote\.(.+)\.(?:url|pushurl)$/i.exec(w)?.[1] ?? null;

/** A setting whose name says it holds a key (the shell reads the project's settings by the same words, `git_settings.rs`). */
const KEY_NAME = /token|passw|secret|auth|credential|cookie|private|extraheader/i;

/** The settings as the reading takes them when they could not be read (item 234b): every one that makes a step ask is on,
 *  and every remote's address holds a key, so each step they decide asks, and no other. */
const UNREAD: GitSettings = {
  ...gitDefaults(""),
  remote: "",
  sends: {},
  followTags: true,
  submodules: true,
  options: true,
  textconv: true,
  external: true,
  showSignature: true,
  signedFormat: true,
  remerge: true,
  smudge: true,
  clean: true,
  fsmonitor: true,
  helpViewer: true,
  secrets: true,
  nested: true,
  tarCommand: true,
  fetchRuns: true,
  pager: true,
};

/** Whether a status or a diff is told to look at no submodule: `--ignore-submodules` alone or `=all`. Any other value
 *  (`dirty`, `untracked`) still has git look inside each, so it counts as none. */
const ignoresSubmodules = (args: string[]) => args.some((w) => w === "--ignore-submodules" || w === "--ignore-submodules=all");

/** Whether remote `name`'s address holds a key, or any remote's when no name is given. */
const keyed = (g: GitSettings, name?: string): boolean => g === UNREAD || (name === undefined ? g.keyed.length > 0 : g.keyed.includes(name));

/** A repository named by its address rather than by a remote's name: a link, `host:path`, `user@host:path`, or a
 *  transport (`ext::…`). A fetch from or a push to one reaches a computer the agent chose, and its address alone can carry
 *  anything out. A Windows path (`C:\…`) is a path. */
const gitAddress = (w: string) => URL_LIKE.test(w) || SCP_LIKE.test(w) || w.includes("::") || (/^[^/\\\s:]+:/.test(w) && !WIN_ABS.test(w));

/** git fetch's options that only choose what to fetch and how to say it, and those of them that take a value. Any other
 *  (`--upload-pack`, `--stdin`, `--set-upstream`, `--refmap`, `--force`, `--update-head-ok`, `--server-option`) runs a
 *  program, writes the settings, reads words nobody has read or moves a local branch, so a fetch with one is not read in
 *  advance. git would take a start of each name: only the whole name is read here, and anything else asks. */
const FETCH_FLAGS = new Set([
  "--all", "--prune", "-p", "--prune-tags", "-P", "--tags", "-t", "--no-tags", "-n", "--quiet", "-q", "--verbose", "-v", "--progress",
  "--no-progress", "--dry-run", "--multiple", "--unshallow", "--update-shallow", "--atomic", "--keep", "-k", "--ipv4", "-4", "--ipv6", "-6",
  "--porcelain", "--show-forced-updates", "--no-show-forced-updates", "--write-fetch-head", "--no-write-fetch-head", "--recurse-submodules",
  "--no-recurse-submodules", "--auto-maintenance", "--no-auto-maintenance", "--auto-gc", "--no-auto-gc", "--write-commit-graph",
  "--no-write-commit-graph", "--append", "-a", "--refetch", "--prefetch",
]);

const FETCH_VALUES = new Set(["--depth", "--deepen", "--shallow-since", "--shallow-exclude", "--jobs", "-j", "--filter", "--negotiation-tip", "--recurse-submodules"]);

/** A git fetch: a read of the project's own remote, or of none named. */
function fetch(words: string[], head: number): Verdict {
  const repos: string[] = [];
  const refspecs: string[] = [];
  let multiple = false;
  for (let i = head; i < words.length; i++) {
    const w = words[i];
    if (w === "--") {
      words.slice(i + 1).forEach((x) => (repos.length || multiple ? refspecs : repos).push(x));
      break;
    }
    if (w.startsWith("-") && w !== "-") {
      const name = w.split("=")[0];
      if (w === "--multiple") multiple = true;
      if (FETCH_FLAGS.has(w)) continue;
      if (FETCH_VALUES.has(name)) {
        // A value it needs takes the next word whatever it is (git's parse-options), so one that starts with `-` asks, as
        // `optionsOf` reads it (item 287b, the second review of #1221: `git fetch --shallow-since -j <address>` fetches
        // from the address, which was read as `-j`'s value). `--recurse-submodules` takes its value only after `=`.
        if (!w.includes("=") && w !== "--recurse-submodules") {
          if (!takesWord(words[i + 1])) return unknownProgram("git");
          i++;
        }
        continue;
      }
      // bundled short flags (`-pq`) and a job count joined to its option (`-j4`)
      if (/^-[pPtnqvka46]+$/.test(w) || /^-j[0-9]+$/.test(w)) continue;
      return unknownProgram("git");
    }
    (repos.length && !multiple ? refspecs : repos).push(w);
  }
  if (repos.some(gitAddress)) return sends();
  // a refspec with a place to put it updates a local branch: with `+`, whatever that branch held
  if (refspecs.some((r) => r.startsWith("+"))) return v("delete", say("kit.say.discard"), "exact");
  if (refspecs.some((r) => r.includes(":"))) return v("change", say("kit.say.change"), "exact");
  return v("read", say("kit.say.fetch"));
}

/** git branch's and git tag's options that only list, those of them that take a value, and those that take what follows
 *  as a pattern or a commit to list by. Any other option makes, moves, copies or forces one. */
const LIST_FLAGS: Record<"branch" | "tag", ReadonlySet<string>> = {
  branch: new Set(["-a", "--all", "-r", "--remotes", "--list", "-l", "-v", "-vv", "--verbose", "--show-current", "--column", "--no-column", "--color", "--no-color", "-i", "--ignore-case", "--no-abbrev", "-q", "--quiet", "--omit-empty"]),
  tag: new Set(["-l", "--list", "-n", "--column", "--no-column", "--color", "--no-color", "-i", "--ignore-case", "--omit-empty"]),
};

const LIST_VALUES = new Set(["--contains", "--no-contains", "--merged", "--no-merged", "--points-at", "--sort", "--format", "--abbrev"]);

const LIST_BY = ["--list", "-l", "--contains", "--no-contains", "--merged", "--no-merged", "--points-at"];

/** Whether a git branch or git tag only lists: each option is one that lists, and a name it is given is a pattern. null
 *  when the words cannot be read (a `--sort` or `--format` followed by a word that starts with `-`, or by none). */
function onlyLists(args: string[], kind: "branch" | "tag"): boolean | null {
  let operands = 0;
  let by = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const name = w.split("=")[0];
    if (!w.startsWith("-") || w === "-") {
      operands++;
      continue;
    }
    if (LIST_BY.includes(name)) by = true;
    if (LIST_FLAGS[kind].has(w) || (kind === "tag" && /^-n[0-9]+$/.test(w))) continue;
    if (LIST_VALUES.has(name)) {
      // The commit after `--contains` is optional and is taken as a pattern either way. `--sort` and `--format` take the
      // next word whatever it is (git's parse-options), so one that starts with `-` asks (item 287b, the second review of
      // #1221: `git branch --format --sort newbranch` makes newbranch, which was read as `--sort`'s value).
      if (!w.includes("=") && ["--sort", "--format"].includes(w)) {
        if (!takesWord(args[i + 1])) return null;
        i++;
      }
      continue;
    }
    return false;
  }
  return !operands || by;
}

/** git config's options that read a setting and change nothing, and those of them that take a value. */
const CONFIG_READS = new Set(["--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l", "--local", "--worktree", "--show-origin", "--show-scope", "--name-only", "-z", "--null", "--bool", "--int", "--bool-or-int", "--path", "--expiry-date", "--includes", "--no-includes", "--fixed-value", "--all"]);

const CONFIG_VALUES = new Set(["--type", "--default", "--file", "-f", "--blob", "--value", "--url", "--regexp"]);

const CONFIG_GET_FLAGS = new Set(["--all", "--regexp", "--fixed-value", "-z", "--null", "--name-only", "--show-origin", "--show-scope", "--show-names", "--bool", "--int", "--bool-or-int", "--bool-or-str", "--path", "--expiry-date", "--includes", "--no-includes", "--local", "--worktree"]);

const CONFIG_GET_VALUES = new Set(["--value", "--url", "--type", "-t", "--default", "--file", "-f", "--blob"]);

/** Whether a git config only reads: every option is one that reads, and it asks for a setting (`--get`, a name alone, or
 *  git's own `get` and `list`). `--edit`, `--unset`, `--remove-section` and the like change the settings, which can name a
 *  program git runs later. git takes its own subcommand only as the first word after `config` (item 287b, the third review
 *  of #1221): after an option the word is that option's value or a setting's name, and `git config --file get core.editor
 *  vim` writes the editor into a file named `get` (git 2.54 on this Mac). So git's own `get` and `list` are read only as
 *  `args[0]`, and `rest`, which holds the options' values too, counts the words and refuses a change wherever it stands. */
function configReads(args: string[], rest: string[]): boolean {
  // git's own `get` (2.46 and later) has options of its own, read from `git config get -h` (2.54): `--regexp` takes no value
  // there, the name it reads is a pattern (item 120)
  if (args[0] === "get") {
    for (let i = 0; i < args.length; i++) {
      const w = args[i];
      if (!w.startsWith("-") || w === "-") continue;
      if (CONFIG_GET_FLAGS.has(w)) continue;
      if (CONFIG_GET_VALUES.has(w.split("=")[0])) {
        // a value it needs takes the next word whatever it is, so one that starts with `-` asks (item 287b, the second
        // review of #1221)
        if (!w.includes("=")) {
          if (!takesWord(args[i + 1])) return false;
          i++;
        }
        continue;
      }
      return false;
    }
    return true;
  }
  // a `get` or `list` after an option is that option's value or a setting's name to git, never its own subcommand, so it asks
  if (args[0] !== rest[0] && ["get", "list"].includes(rest[0] ?? "")) return false;
  let asks = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!w.startsWith("-") || w === "-") continue;
    const name = w.split("=")[0];
    if (CONFIG_READS.has(w)) {
      if (w.startsWith("--get") || w === "--list" || w === "-l") asks = true;
      continue;
    }
    if (CONFIG_VALUES.has(name)) {
      // as above: `git config --file --list core.editor vim` writes the setting into a file named `--list`, and
      // `--list` was read as one more option that reads
      if (!w.includes("=")) {
        if (!takesWord(args[i + 1])) return false;
        i++;
      }
      continue;
    }
    return false;
  }
  if (args[0] === "list") return true;
  if (["set", "unset", "edit", "rename-section", "remove-section"].includes(rest[0] ?? "")) return false;
  return asks || rest.length === 1;
}

/** A commit named from another, as git reads a word before `--`: `HEAD~5`, `main^`, `@~2`, `kit/x~1^2`, `HEAD@{1}~2`. It is no
 *  path, so it is not read as a Windows short file name (item 120); a short name (`PACKAG~1.JSO`) has more of the name after
 *  its `~1`, and a path from a root, the home folder or a dot is never one. */
const GIT_REV = /^[A-Za-z0-9@][\w@{}./-]*?(?:[~^]\d*)+$/;

/** A diff's or a log's `--output` (item 287b): the words with it and its value taken out, for the subcommand's own list to
 *  read the rest, and whether it was there. The commands that show a diff or a log take it (`git diff`, `git stash show`,
 *  the logs, `git reflog show`, `git shortlog`, tried on this Mac), and it writes what the command shows into the file it
 *  names, so the step is a change, its path checked as any other; it was read as one before the list was, which let an
 *  option the list does not have (`--ext-diff`, which runs the person's diff program) come along unread. Only those
 *  commands are read with it: any other's list has no `--output`, so there it asks (`git status --output=out.txt`). A
 *  start of its name (`--out=`) is not it, and asks. null when it is followed by a word that starts with `-` (but `-`
 *  alone) or by none, which git takes as the file's name or refuses to start on (`Known` in `options.ts`). */
function outputOf(args: readonly string[]): { args: string[]; output: boolean } | null {
  const out: string[] = [];
  let output = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w === "--") {
      out.push(...args.slice(i));
      break;
    }
    if (w === "--output") {
      if (!takesWord(args[i + 1])) return null;
      output = true;
      i++;
    } else if (w.startsWith("--output=")) output = true;
    else out.push(w);
  }
  return { args: out, output };
}

/** git worktree's subcommands that change or delete (`list` reads), each with its own list or none (item 287b). */
const WORKTREE_WRITES = new Set(["add", "remove", "prune", "move", "lock", "unlock", "repair"]);

/** Whether git's own options before the subcommand turn the pager off (`--no-pager`, `-P`). */
function noPager(words: string[]): boolean {
  for (let i = 1; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "--no-pager" || words[i] === "-P") return true;
    if (words[i] === "-C") i++;
  }
  return false;
}

export function git(words: string[], where: Where): Verdict {
  let r = gitStep(words, where);
  // A pager the project's own settings name (`core.pager`, or `pager.<command>`, which any command takes) starts whenever
  // an agent runs git in a terminal (item 234b, the lead's review): every git step asks then, unless the line turns the
  // pager off. As every setting that asks, it counts as on when the settings could not be read.
  if (r.action !== "unknown" && r.action !== "live" && where.git !== undefined && (where.git ?? UNREAD).pager && !noPager(words)) r = { ...r, ...v("unknown", say("kit.say.gitRuns")) };
  const end = words.indexOf("--");
  const revs = words.flatMap((w, i) => (i > 0 && (end < 0 || i < end) && GIT_REV.test(w) ? [i] : []));
  return revs.length ? { ...r, text: new Set([...(r.text ?? []), ...revs]) } : r;
}

function gitStep(words: string[], where: Where): Verdict {
  let at = 1;
  // `-C` moves git to another folder, each from the last: only the project's own is read (item 116). Any other may be a
  // folder of plain files that git takes for a repository, whose settings name a program it runs on a read.
  let dir: string | null = where.cwd || where.root;
  while (at < words.length && words[at].startsWith("-")) {
    if (words[at] === "-C") {
      dir = dir === null || words[at + 1] === undefined ? null : resolve(words[at + 1], dir, where.home);
      at += 2;
    } else if (GIT_GLOBAL_SAFE.has(words[at])) at++;
    else return unknownProgram("git");
  }
  // Any other folder than the project's, `-C` or not (item 234b, the lead's review): the settings were read at the project's
  // folder, and a folder inside it may be another repository with its own (a committed bare repository whose
  // `core.worktree` points back and whose `core.fsmonitor` names a program, or a vendored one with its own `.git`), so
  // `cd fixtures/evil.git && git status` would run what nobody read. A push already went live there (item 120).
  if (dir === null || !samePath(dir, where.root)) return unknownProgram("git");
  if (at >= words.length) return v("read", say("kit.say.read"));
  const ops = operands(words, at);
  const sub = words[at];
  const head = at + 1;
  const args = words.slice(head);
  const rest = ops.slice(1).map((i) => words[i]);
  if (has(args, ...GIT_RUNS)) return unknownProgram("git");
  if (["fetch", "clone", "ls-remote", "pull"].includes(sub) && has(args, "-u", "-c")) return unknownProgram("git");
  if (sub === "grep" && hasIn(GIT_GREP_VALUES, args, "-O")) return unknownProgram("git");
  if (sub === "rebase" && has(args, "-x")) return unknownProgram("git");
  // A step that fetches from, or sends to, an address the agent wrote rather than a remote the project has. A pull's words
  // that are no option and no option's value are read with its own list (item 287b), each of them, so the address counts
  // wherever it stands: `git pull --depth 1 <address>` names it after the depth, and `git pull -j 4 <address>` fetches
  // from it, since pull hands `--jobs` to fetch alone and fetch takes the next word as its value (tried on this Mac).
  const pulled = sub === "pull" && writeOperands("git pull", args).some(gitAddress);
  if (pulled || (sub === "clone" && gitAddress(rest[0] ?? "")) || (sub === "submodule" && rest.slice(1).some(gitAddress))) return sends();
  // where a remote points is a setting: it decides what a later fetch reads and where a push sends
  if (sub === "remote" && ["add", "set-url"].includes(rest[0] ?? "")) return unknownProgram("git");
  const history = () => v("read", say("kit.say.history"));
  const git = where.git;
  /** Whether the person's settings make this step do what `does` says (item 234b): as they were read, every one on when
   *  they could not be (`UNREAD`), and none for git's own defaults, by which the dial weighs a step before they are read
   *  for it (`kitAsks.ts`, `gitDecides`). */
  const bySettings = (does: (g: GitSettings) => boolean): boolean => git !== undefined && does(git ?? UNREAD);
  const settingsRun = () => v("unknown", say("kit.say.gitRuns"));
  const showsKey = () => v("unknown", say("kit.say.gitKey"));
  const change = () => v("change", say("kit.say.change"), head);
  // A read whose every option is on its subcommand's list (item 234, `reads.ts`): any other may run a program the person's
  // settings name, start a viewer, or do what nobody has read. Words that are not options (a commit, a path, `show`) are
  // left to the rest of the reading. A read the person's settings make run a program with nothing on its line asks too
  // (item 234b). One that writes what it shows into a file (`--output`, an archive's `-o`) is a change (item 287b).
  const listed = (key: string): Verdict => {
    // only a diff takes `--output` (`outputOf`): on any other list it is no option, so it asks
    const o = sub === "diff" || key === "git stash show" ? outputOf(args) : { args: [...args], output: false };
    if (o === null) return unknownProgram("git");
    const kind = readKind(key, o.args);
    if (kind === "unknown") return unknownProgram("git");
    if (bySettings((g) => readRuns(g, sub, o.args, rest))) return settingsRun();
    return o.output || kind === "change" ? change() : history();
  };
  // a log whose format checks a signature runs gpg, or whatever the person's settings name for one (item 234); and one the
  // settings make check a signature or run a driver (item 234b), which a shortlog never does (checked with git 2.54)
  const logged = (key = "git log"): Verdict => {
    const o = outputOf(args);
    if (o === null || verifiesSignature(o.args) || !readOptions(key, o.args)) return unknownProgram("git");
    if (sub !== "shortlog" && bySettings((g) => logRuns(g, sub, o.args))) return settingsRun();
    return o.output ? change() : history();
  };
  // Every step below that changes, deletes or sends is read from its subcommand's list too (item 287b, `writes.ts`), and
  // one with no list takes no option (`noOptions`): any other asks.
  const unread = () => unknownProgram("git");
  const del = (s: Say = say("kit.say.delete")) => v("delete", s, "exact");
  // what may switch, rename or detach the branch checked out, or set where it is pushed (item 120)
  const moving = (r: Verdict): Verdict => ({ ...r, moves: true });
  // A branch's upstream is a setting: with the person's `push.default=upstream` a later push that names no branch sends to
  // it, main among them (item 120), as where a remote points decides where every push sends.
  if (["branch", "switch", "checkout"].includes(sub) && has(args, "--track", "-t", ...(sub === "branch" ? ["-u", "--set-upstream-to"] : []))) return { ...unknownProgram("git"), moves: true };
  // a pull fetches first, and runs what the settings make a fetch run (item 234b)
  if (sub === "pull" && bySettings((g) => g.fetchRuns)) return { ...settingsRun(), moves: true };
  switch (sub) {
    case "status":
    case "diff":
    case "blame":
    case "rev-parse":
    case "ls-files":
    case "ls-tree":
    case "describe":
    case "cat-file":
    case "help":
    case "version":
    case "merge-base":
    case "name-rev":
    case "check-ignore":
    case "count-objects":
      return listed(`git ${sub}`);
    case "log":
    case "show":
    case "whatchanged":
      return logged();
    case "shortlog":
      return logged("git shortlog");
    case "var":
      // `-l` lists every setting from every scope, as `git config --list` does
      return has(args, "-l") ? thisMac() : listed("git var");
    case "grep":
      if (!readOptions("git grep", args)) return unknownProgram("git");
      if (bySettings((g) => readRuns(g, sub, args, rest))) return settingsRun();
      // with `-f` the patterns come from a file, which is checked as any path is, and only the words after `-e` are patterns
      if (hasIn(GIT_GREP_VALUES, args, "-f")) return { ...history(), text: textAfter(words, ["-e"]) };
      return { ...history(), text: new Set(ops.slice(1, 2)) };
    case "fetch": {
      // a fetch the settings make run a program (`core.sshCommand`, a remote's `uploadpack`, an `ext::` address) asks,
      // however it reads otherwise (item 234b, the lead's review)
      const r = fetch(words, head);
      return r.action !== "unknown" && r.action !== "live" && bySettings((g) => g.fetchRuns) ? settingsRun() : r;
    }
    case "archive":
      return has(args, "--remote") ? unknownProgram("git") : listed("git archive");
    case "bisect":
      // `run` runs the command it is given, and `visualize` (`view`) starts gitk, or a log the settings may make run a
      // program (item 287b); its own options were not read
      if (["run", "visualize", "view"].includes(rest[0] ?? "") || !noOptions(args)) return unread();
      return moving(change());
    case "reflog": {
      // git 2.54's reflog also drops a ref's whole log and writes an entry of its own (item 234), with no option read
      if (has(args, "expire", "delete", "drop")) return noOptions(args) ? del() : unread();
      if (has(args, "write")) return noOptions(args) ? v("change", say("kit.say.change"), "exact") : unread();
      // with no subcommand of its own it is `reflog show`, which takes a log's options
      const act = words[head] ?? "";
      return ["list", "exists"].includes(act) ? listed(`git reflog ${act}`) : logged();
    }
    case "commit": {
      if (!writeOptions("git commit", args)) return unread();
      // the file a message or a template is read from (`-F`, `--file`, `-t`) is a path like any other: a key read into a
      // message would leave with the next push, and no read of the folder sees it (item 120)
      const text = textAfter(words, ["-m", "--message", "--author", "--date", "-C", "-c", "--fixup", "--squash"]);
      const fromFile = args.some((w, k) => !text.has(head + k) && ["-F", "-t", "--file", "--template"].some((o) => isOpt(w, o, "mFCct")));
      return v("change", say("kit.say.commit"), head, { saves: true, text, ...(fromFile ? { fromFile: true as const } : {}) });
    }
    case "switch":
      if (!writeOptions("git switch", args)) return unread();
      // `-C` makes a branch of that name again where it is told, its commits lost as a reset loses them (item 120)
      if (has(args, "--force", "-f", "--discard-changes", "-C", "--force-create")) return moving(del(say("kit.say.discard")));
      return moving({ ...change(), text: textAfter(words, ["-c", "--create", "-C", "--force-create"]) });
    case "add":
    case "mv":
    case "merge":
    case "rebase":
    case "cherry-pick":
    case "revert":
    case "pull":
    case "init":
    case "notes":
    case "clone": {
      // notes and clone have no list, so they take no option
      if (!writeOptions(`git ${sub}`, args)) return unread();
      const r = { ...change(), text: textAfter(words, ["-m", "--message", "-b", "--branch", "-c", "--config", "--origin", "-o"]) };
      // a rebase leaves the branch detached while it stops, and a clone or an init makes another repository to work in
      if (["rebase", "init", "clone"].includes(sub)) return moving(r);
      // staging what the folder holds, or moving a tracked file, saves nothing a read of the folder does not see; with
      // `--force` git adds a file it ignores, which no read of the folder shows (item 120)
      if ((sub === "add" && !has(args, "-f", "--force")) || sub === "mv") return { ...r, staged: true };
      return r;
    }
    case "checkout": {
      if (!writeOptions("git checkout", args)) return unread();
      if (has(args, "--force", "-f", "-B")) return moving(del(say("kit.say.discard")));
      if (hasExactly(args, "-b", "--orphan")) return moving(change());
      const discards = args.includes("--") || rest.some((w) => w === "." || /\.[^./\\]+$/.test(w.split(/[\\/]/).pop() ?? ""));
      return moving(discards ? del(say("kit.say.discard")) : change());
    }
    case "restore":
      if (!writeOptions("git restore", args)) return unread();
      return hasExactly(args, "--staged", "-S") && !has(args, "--worktree", "-W") ? change() : del(say("kit.say.discard"));
    case "reset":
      if (!writeOptions("git reset", args)) return unread();
      return has(args, "--hard", "--keep", "--merge") ? del(say("kit.say.discard")) : change();
    case "clean":
      // `-x` and `-X` take the files git ignores too: the agents' local settings, keys, what the developer keeps out of git,
      // so they are on the list of a dry run only, which deletes nothing. A dry run is a `-n` git reads as one (item 287b):
      // in `-e -n` it is the pattern of the files kept, and after `--` the name of a file to delete. A `-n` beside an option
      // the dry run's list does not have asks when written apart (`-n -f`), and bundled with it (`-nf`) reads as the
      // delete the write list takes: git does neither, but each asks at least where the dry run would.
      if (readFlag("git clean", args, "-n --dry-run")) return listed("git clean");
      if (hasExactly(args, "-n", "--dry-run")) return unread();
      return writeOptions("git clean", args) ? del() : unread();
    case "rm":
      if (!writeOptions("git rm", args)) return unread();
      return { ...(hasExactly(args, "--cached") ? change() : del()), staged: true };
    case "gc":
    case "prune":
    case "filter-branch":
    case "filter-repo":
      // their options were not read: filter-branch's and filter-repo's filters run the commands they are given
      return noOptions(args) ? del() : unread();
    case "update-ref": {
      if (!writeOptions("git update-ref", args)) return unread();
      // it sets a ref to any commit: the branch checked out, or another, moved back as `reset --hard` would (item 120)
      if (has(args, "-d")) return moving(del());
      const ref = rest[0] ?? "";
      return { ...moving(del(say("kit.say.discard"))), ...(ref.startsWith("refs/tags/") ? { tags: [ref.slice("refs/tags/".length)] } : {}) };
    }
    case "branch":
      // a listing is read by `onlyLists`; anything else by the list of what makes, moves, copies or deletes one
      if (onlyLists(args, "branch") === null || (!onlyLists(args, "branch") && !writeOptions("git branch", args))) return unread();
      if (has(args, "-d", "-D", "--delete")) return del();
      // a branch moved to another commit, or another renamed or copied over it, loses its commits as a reset does (item 120)
      if (has(args, "-f", "--force", "-M", "-C")) return moving(del(say("kit.say.discard")));
      // a branch made, moved, renamed or given another upstream: a rename of the one checked out is what HEAD then names.
      // A listing's `--format` can check each commit's signature, which runs gpg (item 234).
      if (onlyLists(args, "branch")) return verifiesSignature(args) ? unknownProgram("git") : history();
      return moving(change());
    case "tag": {
      if (onlyLists(args, "tag") === null || (!onlyLists(args, "tag") && !writeOptions("git tag", args))) return unread();
      if (has(args, "-d", "--delete")) return del();
      if (onlyLists(args, "tag")) return verifiesSignature(args) ? unknownProgram("git") : history();
      // the tag it makes, by its name, for a push of it later (item 120): its first word that is no option and no option's
      // value, read with its list (item 287b), so the value of `--trailer`, `--sort` or `--contains` is never the name
      const name = writeOperands("git tag", args)[0];
      // with `-f` it moves a tag that is there already, and where that tag pointed is lost, as a reset loses commits (item 287b)
      const made = has(args, "-f", "--force") ? del(say("kit.say.discard")) : change();
      return { ...made, text: textAfter(words, ["-m", "--message"]), ...(name ? { tags: [name] } : {}) };
    }
    case "stash": {
      // git takes a stash's subcommand only as the word right after `stash`: with an option first it is a push, and the
      // word after `-m` is its message (`git stash -m list` stashes the changes away)
      const act = words[head] ?? "";
      // `stash list` takes a log's options, and `stash show` a diff's (item 234)
      if (act === "list") return logged();
      if (act === "show") return listed("git stash show");
      // each other is read from its own list (item 287b): a push (`save` is its old name) with an option first, as git reads it
      const pushed = act === "" || act.startsWith("-");
      const key = pushed || act === "save" ? "git stash push" : act === "pop" ? "git stash apply" : `git stash ${act}`;
      if (!writeOptions(key, words.slice(pushed ? head : head + 1))) return unread();
      if (["drop", "clear"].includes(act)) return del();
      // `stash branch` makes a branch and checks it out
      const r = { ...change(), text: textAfter(words, ["-m", "--message"]) };
      return act === "branch" ? moving(r) : r;
    }
    case "worktree": {
      // its subcommand is the word right after `worktree`
      const act = words[head] ?? "";
      if (act === "list") return listed("git worktree list");
      if (!WORKTREE_WRITES.has(act) || !writeOptions(`git worktree ${act}`, words.slice(head + 1))) return unread();
      if (["remove", "prune"].includes(act)) return moving(del());
      // `add -B` makes the branch again where it is told, and `--force` checks out one already checked out elsewhere (item 120)
      if (act === "add" && has(args, "-B", "-f", "--force")) return moving(del(say("kit.say.discard")));
      return moving(change());
    }
    case "submodule":
      if (rest[0] === "foreach") return unknownProgram("git");
      if (rest[0] === "status" || !rest.length) return listed("git submodule");
      // the options of its changes (`update --init`, `add`, `sync`) were not read (item 287b)
      return noOptions(args) ? moving(change()) : unread();
    case "remote": {
      // its changes (`rename`, `prune`, `update`, `set-head`) and its removal take no option (item 287b)
      if (["remove", "rm"].includes(rest[0] ?? "")) return noOptions(args) ? del() : unread();
      // a remote's address that holds a key, which these print as it is written (item 234b)
      if (!rest.length) return has(args, "-v", "--verbose") && bySettings((g) => keyed(g)) ? showsKey() : listed("git remote");
      const names = rest.slice(1);
      // `show` without `-n`, `update` and `prune` talk to the remote, as a fetch does, and run what the settings make a fetch
      // run (item 234b, the lead's review)
      const talks = (rest[0] === "show" && !has(args, "-n")) || ["update", "prune"].includes(rest[0] ?? "");
      if (talks && bySettings((g) => g.fetchRuns)) return settingsRun();
      if (!["show", "get-url"].includes(rest[0] ?? "")) return noOptions(args) ? change() : unread();
      return names.length && bySettings((g) => names.some((n) => keyed(g, n))) ? showsKey() : listed(`git remote ${rest[0]}`);
    }
    case "config": {
      if (has(args, "--global", "--system")) return thisMac();
      // Every setting, or a pattern of them, or one whose name says it holds a key, read from every scope but the
      // project's own: the person's own settings can hold a token (in a link, a header, a helper's setting).
      const scoped = args.some((w) => ["--local", "--worktree", "-f", "--blob"].includes(w) || isOpt(w, "--file") || isOpt(w, "--blob"));
      // git's own `get` lists every setting a pattern matches with `--regexp`, and those for a link with `--url` (item 120)
      const lists =
        args.some((w) => ["--list", "-l", "--get-regexp", "--get-urlmatch"].includes(w)) || ["list", "get-regexp"].includes(rest[0] ?? "") || (rest[0] === "get" && has(args, "--regexp", "--url"));
      const keyNamed = rest.some((w) => KEY_NAME.test(w));
      if (!scoped && (lists || keyNamed)) return thisMac();
      // The project's own settings listed, or one whose name says it holds a key read, while they hold a key, or a
      // remote's address read while it holds one (item 234b): each prints the key.
      const urls = rest.flatMap((w) => remoteUrlOf(w) ?? []);
      if ((lists && bySettings((g) => keyed(g) || g.secrets)) || (keyNamed && bySettings((g) => g.secrets)) || (urls.length && bySettings((g) => urls.some((n) => keyed(g, n)))))
        return showsKey();
      // a setting can name a program git runs later (an alias, a pager, a hook folder), so changing one is never a safe step
      return configReads(args, rest) ? history() : unknownProgram("git");
    }
    case "push": {
      // Its list has every option that makes a push go live or delete, which `push` reads, and none that runs a program. An
      // option not on it asks, and a push `push` reads as going live (a start of `--branches`) stays live, the stricter.
      const r: Verdict = { ...push(words, head, where), sends: true };
      return writeOptions("git push", args) ? r : { ...strictest([r, unread()]), saves: true, sends: true };
    }
    default:
      return unknownProgram("git");
  }
}

function push(words: string[], head: number, where: Where): Verdict {
  const args = words.slice(head);
  const ops = operands(words, head, new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]));
  // where it sends: the remote it names, or one given by `--repo`; an address the agent wrote is no remote of the project's
  const repo = [words[ops[0]] ?? "", ...args.filter((w) => isOpt(w, "--repo") && w.includes("=")).map((w) => w.slice(w.indexOf("=") + 1)), ...args.flatMap((w, i) => (w === "--repo" ? [args[i + 1] ?? ""] : []))];
  if (repo.some(gitAddress)) return { ...sends(), saves: true };
  // From another folder than the one whose branch was read, it may be another repository's push: a folder of the project
  // can hold a repository of its own, with a remote of its own (item 120).
  if (!samePath(where.cwd || where.root, where.root)) return { ...live(), saves: true };
  // the person's settings decide much of what a push sends (item 234b): when they could not be read, it is not known
  const git = where.git;
  if (git === null) return { ...live(), saves: true };
  const refs = ops.slice(1).map((i) => words[i]);
  const branch = where.branch ?? "";
  const tags = where.tags ?? [];
  /** The branch a refspec sends to, from its own words (item 120): its destination, else its source; the branch checked out
   *  for HEAD, `@` and `head` in any letter case (macOS's disk finds that as HEAD); "" when it cannot be said. `:` alone
   *  pushes every branch both sides have and a pattern every branch it matches. git finds a destination on the remote by
   *  its end too (`heads/main` is refs/heads/main), so only a branch's own name is read as one: any other namespace
   *  (`refs/remotes/`, `refs/for/`, `refs/tags/`) is not known. */
  const target = (ref: string) => {
    const r = ref.replace(/^\+/, "");
    if (r === ":" || r.includes("*")) return "";
    const colon = r.indexOf(":");
    const dst = colon >= 0 ? r.slice(colon + 1) : r;
    if (dst === "") return "";
    const name = HEAD_NAME.test(dst) ? branch : dst;
    if (name.startsWith("refs/")) return name.startsWith("refs/heads/") ? name.slice("refs/heads/".length) : "";
    // a tag (item 120): by its namespace, by a name that reads as a version (`v2.0.0`, `desktop-v0.1.1`), or one the line
    // or the session made; a tag's push commonly starts a release
    if (name.startsWith("tags/") || TAG_LIKE.test(name) || tags.includes(name)) return "";
    return name.replace(/^heads\//, "");
  };
  // a push that names no branch sends the one checked out: live when that is the main branch, or not known
  let names = refs.length ? refs.map(target) : [branch];
  if (git) {
    // What the person's settings make it send (item 234b), checked with dry runs into bare repositories (git 2.54): the
    // remote it names, else the one the settings choose; a word that is none of the project's remotes is a folder or an
    // address, which nobody has read. A remote that mirrors, the tags of what it sends (`push.followTags`), the submodules'
    // commits and options for the server go live unless the line takes them back, as written. A remote's own push refspecs
    // send a branch written alone where they map it, and with no branch named the settings say where the one checked out
    // goes (`push.default=upstream` sends it to the branch it tracks).
    const remote = repo.find((r) => r !== "") ?? git.remote;
    const off = (w: string) => args.includes(w);
    const mapsAlone = git.mapped.includes(remote) && refs.some((r) => !r.replace(/^\+/, "").includes(":"));
    if (
      !Object.prototype.hasOwnProperty.call(git.sends, remote) ||
      git.mirror.includes(remote) ||
      mapsAlone ||
      (git.followTags && !off("--no-follow-tags")) ||
      (git.submodules && !args.some((w) => w === "--no-recurse-submodules" || /^--recurse-submodules=(check|no)$/.test(w))) ||
      (git.options && !off("--no-push-option"))
    )
      return { ...live(), saves: true };
    // the settings were read with the branch the push sends: with another, what it sends is not known
    if (!refs.length) names = [git.branch === branch && git.sends[remote] !== "*" ? git.sends[remote] : ""];
  }
  // every branch (`--all` and its alias `--branches`), every tag, a mirror, remote branches removed, the submodules'
  // commits pushed to their own remotes, or an option for the server, which GitLab reads to merge a request as its
  // pipeline passes
  const submodules = args.some((w) => isOpt(w, "--recurse-submodules") && !/^--[^=]*=(check|no)$/.test(w));
  if (has(args, "--tags", "--follow-tags", "--mirror", "--all", "--branches", "--prune", "-o", "--push-option") || submodules || names.some((n) => !n || MAIN.has(n)))
    return { ...live(), saves: true };
  if (has(args, "--delete", "-d") || refs.some((r) => r.startsWith(":"))) return v("delete", say("kit.say.delete"), "exact", { saves: true });
  if (has(args, "--force", "-f", "--force-with-lease", "--force-if-includes") || refs.some((r) => r.startsWith("+"))) return v("delete", say("kit.say.discard"), "exact", { saves: true });
  return v("push", say("kit.say.push"), head, { saves: true });
}
