// The package managers' words: scripts by name, options that take a value, options that are harmless, and the subcommands that run none of the project's scripts.
// Its own file so the lists are read apart from the code that follows a `pnpm`, `npm`, `yarn` or `bun` line (`packageManager`, in classify.ts).
import { live, say, takesWord, v, type Verdict } from "./verdict";

/** A package.json script, a make target or a task, by its name. Known names only: any other may do anything. */
export function script(name: string, head: number): Verdict {
  const n = name.toLowerCase();
  if (/deploy|release|publish|ship|(^|[:._-])prod(uction)?($|[:._-])/.test(n)) return live();
  // A name that only looks says so: "check" anywhere in it ("format:check", "prettier-check"), or "lint" at its end. One
  // that also fixes or writes ("lint:fix") still changes files. A name kept from this rule is read below as a check, or as
  // unknown, which asks every time, so it is never let through as anything freer than what it says.
  const onlyLooks = n.includes("check") || n.endsWith("lint");
  if (/fix|write|format|fmt|prettier/.test(n) && !onlyLooks) return v("change", say("kit.say.format"), head);
  if (/^(test|tests|spec|e2e|coverage|cover)([:._-].*)?$/.test(n) || /[:._-](test|tests|spec|e2e)$/.test(n)) return v("check", say("kit.say.test"));
  if (/^(check|checks|lint|typecheck|type-check|types|tsc|verify|validate|ci)([:._-].*)?$/.test(n) || /[:._-](check|lint|typecheck)$/.test(n))
    return v("check", say("kit.say.check"));
  if (/^(build|compile|bundle|generate|gen|codegen|prepare)([:._-].*)?$/.test(n)) return v("change", say("kit.say.build"), head);
  if (/^(dev|start|serve|preview|watch|storybook)([:._-].*)?$/.test(n)) return v("change", say("kit.say.run"), head);
  return v("unknown", say("kit.say.script", { name }));
}

/** The options a package manager takes a value for. One its manager reads the next word as the value of (`pmNext`) steps
 *  over that word, and goes joined to its value; any other asks before the subcommand and between `run` and the script's
 *  name, where the word after it may be the subcommand, and after an own subcommand goes only written apart, its value
 *  counted among the subcommand's words. */
const PM_VALUE = new Set(["--filter", "-F", "-C", "--dir", "--prefix", "--workspace", "--cwd", "--reporter", "--loglevel", "--workspace-dir", "--depth", "--audit-level", "--workspace-concurrency", "--resume-from", "--test-pattern", "--omit", "--include", "--tag"]);

/** The options each package manager reads the next word as the value of when it is written apart (item 287b, the third
 *  review of #1221). Each was tried on this Mac by writing it before two script names and seeing which one ran, before the
 *  subcommand and after `run`. pnpm 12.23.0 reads `--tag`, `--depth`, `--workspace` and `-w` alone, so `pnpm --tag release
 *  test` runs `release` and `pnpm -w publish` publishes, where npm 11.21.3 runs `test`; bun 1.4.5 takes the next word only
 *  for `--filter` and `--cwd`. pnpm here takes it for `--workspace-concurrency` and `--resume-from` and not for
 *  `--workspace-dir`, the opposite of what the review found, so all three ask written apart, which is right either way.
 *  yarn is not installed here, so it reads no option of its own (`strangePmOption`). */
const PM_NEXT: Readonly<Record<string, ReadonlySet<string>>> = {
  pnpm: new Set(["--filter", "-F", "-C", "--dir", "--prefix", "--reporter", "--loglevel", "--test-pattern"]),
  npm: new Set(["-C", "--prefix", "-w", "--workspace", "--loglevel", "--depth", "--audit-level", "--omit", "--include", "--tag"]),
  bun: new Set(["--filter", "-F", "--cwd"]),
};

const NO_OPTIONS: ReadonlySet<string> = new Set();

/** The options `pm` reads the next word as the value of, for `operands` to step over. */
export const pmNext = (pm: string): ReadonlySet<string> => PM_NEXT[pm] ?? NO_OPTIONS;

/** Words of PM_FLAGS that are no flag to one manager (tried on this Mac). npm's `-L` is its `--location`, which takes the
 *  next word; bun's `-r` is its `--preload`, which loads the module it names first, and its `--parallel` and `--sequential`
 *  run every word after them as a script, so `bun --parallel test release` runs `release` too. */
const PM_NOT_FLAGS: Readonly<Record<string, ReadonlySet<string>>> = {
  npm: new Set(["-L"]),
  bun: new Set(["-r", "--parallel", "--sequential"]),
};

/** A package manager's own options that choose where and how it works and nothing more. Any other may set what it runs
 *  every script with (`--script-shell`, `--node-options`, `--config.script-shell`, `--userconfig`, a settings file): so a
 *  command with one is not read in advance. pnpm, yarn and bun hand the words after a script's name to the script; npm reads
 *  every option before `--` as its own. */
const PM_FLAGS = new Set([
  "-r", "--recursive", "-w", "--workspace-root", "--silent", "-s", "--if-present", "--parallel", "--stream", "--no-bail", "--bail",
  "--aggregate-output", "--sequential", "--frozen-lockfile", "--no-frozen-lockfile", "--prefer-frozen-lockfile", "--prefer-offline", "--offline",
  "--prod", "--production", "-P", "--dev", "-D", "--save-dev", "-E", "--save-exact", "--exact", "-O", "--save-optional", "--save-peer",
  "--save-prod", "--no-optional", "--optional", "--peer", "--ignore-scripts", "-y", "--yes", "--json", "--long", "--version", "-v", "-h",
  "--help", "--color", "--no-color", "-q", "--quiet", "--verbose", "--workspaces", "--include-workspace-root", "--fix", "--latest", "-L",
  "--no-save", "--save", "-S", "--legacy-peer-deps", "--lockfile-only", "--fix-lockfile", "--strict-peer-dependencies", "--no-lockfile",
  "--pure-lockfile", "--immutable", "--non-interactive", "--no-audit", "--no-fund", "--no-package-lock", "--no-progress", "--reverse",
  "--fail-if-no-match", "--report-summary", "--interactive", "-i", "--dry-run",
]);

/** The first of the package manager `pm`'s own options that is not one it is read with, or null. `ahead` is true before
 *  the subcommand and between `run` and the script's name, where the word after an option that does not take it is the
 *  subcommand or the script; after an own subcommand, a value written apart is counted among the subcommand's words. */
export function strangePmOption(words: string[], from: number, to: number, pm: string, ahead: boolean): string | null {
  const next = pmNext(pm);
  for (let i = from; i < to; i++) {
    const w = words[i];
    if (w === "--") break;
    if (!w.startsWith("-") || w === "-") continue;
    // yarn is not installed here, so none of its options could be tried, and a tool that is not installed takes no option
    // (item 287b, the third review of #1221)
    if (pm === "yarn") return w;
    const name = w.split("=")[0];
    if (next.has(name)) {
      // a value it needs is the next word, and one that starts with `-`, or none, makes the option strange, as `optionsOf`
      // reads it (item 287b, the second review of #1221): the word after it cannot be told an option from a value
      if (!w.includes("=")) {
        if (!takesWord(words[i + 1])) return w;
        i++;
      }
      continue;
    }
    if (PM_NOT_FLAGS[pm]?.has(w)) return w;
    if (PM_FLAGS.has(w)) {
      // pnpm and npm take a `true` or `false` after a flag as its value (tried on this Mac): `pnpm -w true release` runs
      // `release`, where the word after the flag would be read as the program run
      if (words[i + 1] === "true" || words[i + 1] === "false") return w;
      continue;
    }
    // Joined to its value, only an option its manager takes a value for goes (item 287b, the fourth review of #1221): to
    // pnpm `--include` is a start of the flag `--include-workspace-root`, and nopt hands a flag's joined value on as a word
    // of its own, so `pnpm --include=release test` runs `release` (pnpm 12.23.0 on this Mac, and 9 and 10).
    if (PM_VALUE.has(name) && !w.includes("=") && !ahead) continue;
    return w;
  }
  return null;
}

const SCHEME = /^(?:git\+)?[a-z][a-z0-9+.-]*:/i;
const ARCHIVE = /\.(?:tgz|tar\.gz|tar)$/i;
/** npm-package-arg's folder and file forms that the slash and scheme checks miss (its `isPosixFile`): `.`, `..`, `.foo`
 *  and `~/`. `~1.2.3` is a range. */
const FROM_DISK = /^(?:\.|~[\\/])/;
/** A scope's package name: one `/`, the characters `encodeURIComponent` leaves alone, and neither part starting with `.`
 *  (stricter than npm, which takes `@.x/y`). */
const SCOPED_NAME = /^@(?!\.)[\w.~!*'()-]+\/(?!\.)[\w.~!*'()-]+$/;

/** A word as a URL parser reads it, which hosted-git-info's `new URL` is: every tab and newline dropped, and the spaces
 *  and control characters at either end (the WHATWG URL standard), so `' gist:abc'` and `'gi<tab>st:abc'` name gist. */
const asUrlReads = (word: string) => word.replace(/[\t\n\r]/g, "").replace(/^[\p{Cc}\s]+|[\p{Cc}\s]+$/gu, "");

function addressAsWritten(word: string): boolean {
  if (word.includes("://") || SCHEME.test(word) || /^[^@]+@[^:.]+\.[^:]+:.+$/i.test(word)) return true;
  const end = word.indexOf("@", word.startsWith("@") ? 1 : 0);
  const name = end > 0 ? word.slice(0, end) : word;
  // A name that starts with `@` is a scope's only when validate-npm-package-name takes it; npm-package-arg hands any other
  // to hosted-git-info or reads it as a folder (the seventh review): `@github.com:owner/repo` asks GitHub by git.
  if (name.startsWith("@") ? !SCOPED_NAME.test(name) : /[\\/]/.test(name) || ARCHIVE.test(name) || FROM_DISK.test(name)) return true;
  if (end <= 0) return false;
  // No registry version, range or tag holds a `/`, `\`, `:` or `@` (a tag must survive `encodeURIComponent`), so any of
  // them after the name is an address: `x@1:p@gist.github.com:abc123` asks gist by git.
  const spec = asUrlReads(word.slice(end + 1));
  return /[\\/:@]/.test(spec) || ARCHIVE.test(spec) || FROM_DISK.test(spec);
}

/** A package named by where it is fetched from rather than by its name: asking it reaches a computer the words name, and
 *  the address can carry anything out. Read as npm-package-arg reads a package's words (item 287b, the fifth and sixth
 *  reviews of #1221, where `pnpm view a@attacker.example:x/y.git`, `pnpm view x@gitlab:a/b`, `pnpm view owner/repo` and
 *  `pnpm view ' gist:abc'` each asked a host by git, and `pnpm view x@..` read the folder above the project): a scheme
 *  (`git+ssh:`, `gitlab:`, `sourcehut:`), a host after any user (`a@host.example:x/y.git`), a slash, an archive or a
 *  folder in a name that is not a scope's (`owner/repo` is GitHub's short form), or a slash, `:`, `@`, an archive or a
 *  folder after the `@` that ends a name (`x@gitlab:a/b`, `x@owner/repo`, `x@..`), or a name that starts with `@` and is
 *  not a scope's valid `@scope/pkg` (`@github.com:owner/repo`, `@a/..`, the seventh review). A valid scope's own `@`, and
 *  a version or a tag after a name (`@scope/pkg@1.2.3`, `react@~1.2.3`), are none. Each word is read both as written, as
 *  npm-package-arg reads it first (`' @host.example:x'` is the scp form), and as a URL parser reads it. */
export function pkgAddress(word: string): boolean {
  return addressAsWritten(word) || addressAsWritten(asUrlReads(word));
}

/** A package manager's own subcommands: none of them runs a script of the project's by its name. */
export const PM_OWN = new Set([
  "add", "install", "i", "in", "ci", "remove", "rm", "uninstall", "un", "unlink", "update", "up", "upgrade", "dedupe", "prune", "audit", "dlx",
  "exec", "x", "publish", "deploy", "pack", "config", "ls", "list", "why", "outdated", "view", "info", "show", "root", "bin", "help", "doctor",
  "explain", "licenses", "create", "init", "link", "global", "store", "env", "setup", "import", "patch", "rebuild", "fetch", "server", "pkg",
]);
