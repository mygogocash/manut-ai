// The languages' own tools: go and the other languages' programs, python and pip.
// Its own file because they are one family and call only the checkers and the option lists.
import { has, hasExactly, hasNamed, live, noOptions, say, sends, thisMac, unknownProgram, v, type Verdict } from "./verdict";
import { knownOptions } from "./options";
import { checker, checkOptions } from "./checkers";
import { writeOperands, writeOptions } from "./writes";

export function lang(name: string, words: string[]): Verdict {
  const [, sub, third] = words;
  if (name === "go") {
    // a test or a vet built with another program (`-exec`, `-toolexec`, `-vettool`), or writing a file, is not a check
    if (["test", "vet"].includes(sub) && knownOptions(`go ${sub}`, words.slice(2))) return unknownProgram(name);
    if (["test", "vet", "list"].includes(sub)) {
      const opts = checkOptions("go", words.slice(2));
      if (opts) return opts;
    }
    if (["test", "vet"].includes(sub)) return v("check", sub === "test" ? say("kit.say.test") : say("kit.say.check"));
    // a module at a version, its versions, its updates or its retractions are looked up through the module proxy, which
    // fetches them from the host the module's name begins with
    if (sub === "list" && (words.slice(2).some((w) => !w.startsWith("-") && w.includes("@")) || hasNamed(words.slice(2), "versions", "u", "retracted"))) return sends();
    // Every module of the build (`-m all`) needs each one's go.mod, which go fetches through the module proxy when it is not
    // in the cache yet: a step that reaches the network is not a read (the owner, 6 Dec 2026, item 293), so it asks.
    if (sub === "list" && hasNamed(words.slice(2), "m") && words.slice(2).includes("all")) return sends();
    if (sub === "install") return thisMac();
    if (sub === "env" && has(words, "-w", "-u")) return thisMac();
    // `go list -m` alone names the main module, which item 293 keeps a read. go was not installed on the Mac that read the
    // lists (item 287b), so that is the one option its other subcommands take: `go build -toolexec`, `go generate -run`,
    // `go list -export` and the like ask.
    if (sub === "list" && words.length === 3 && words[2] === "-m") return v("read", say("kit.say.read"));
    if (!noOptions(words.slice(2))) return unknownProgram(name);
    if (["build", "generate"].includes(sub)) return v("change", say("kit.say.build"), 2);
    if (sub === "fmt") return v("change", say("kit.say.format"), 2);
    if (sub === "get" || (sub === "mod" && ["tidy", "download", "vendor"].includes(third))) return v("install", say("kit.say.update"), sub === "mod" ? 3 : 2);
    if (["version", "env", "list", "doc"].includes(sub)) return v("read", say("kit.say.read"));
    return unknownProgram(name);
  }
  // cargo: `--config` sets what runs a test binary (`target.<triple>.runner`), and `-Z` turns on what is not settled yet
  if (["test", "check", "bench", "clippy"].includes(sub)) {
    if (has(words.slice(2), "--config", "-Z")) return unknownProgram(name);
    const known = knownOptions(`cargo ${sub}`, words.slice(2));
    if (known === "unknown") return unknownProgram(name);
    const opts = checkOptions("cargo", words.slice(2));
    if (opts) return opts;
  }
  if (["test", "check", "bench"].includes(sub)) return v("check", sub === "test" ? say("kit.say.test") : say("kit.say.check"));
  if (sub === "clippy") return has(words, "--fix") ? v("change", say("kit.say.format"), 2) : v("check", say("kit.say.check"));
  // Every other subcommand that goes alone is read from its list too (item 287b, `writes.ts`, cargo 1.100.1's `--help`),
  // none of which has `--config` or `-Z`. What `cargo fmt` hands rustfmt after `--` is read from rustfmt's own list.
  const args = words.slice(2);
  if (sub === "fmt") {
    const dash = args.indexOf("--");
    const own = dash < 0 ? args : args.slice(0, dash);
    const handed = dash < 0 ? [] : args.slice(dash + 1);
    if (!writeOptions("cargo fmt", own) || !writeOptions("rustfmt", handed)) return unknownProgram(name);
    // a check only when cargo's own `--check` or rustfmt's is an option (item 287b): rustfmt reads what follows its own
    // `--` as files, so `cargo fmt -- src/main.rs -- --check` rewrites src/main.rs and looks for a file named `--check`
    // (tried on this Mac), and `hasExactly` looks only before the first `--` of the words it is given
    return hasExactly(own, "--check") || hasExactly(handed, "--check") ? v("check", say("kit.say.check")) : v("change", say("kit.say.format"), 2);
  }
  if (["build", "doc", "add", "remove", "update", "clean"].includes(sub) && !writeOptions(`cargo ${sub}`, args)) return unknownProgram(name);
  if (["build", "doc"].includes(sub)) return v("change", say("kit.say.build"), 2);
  if (["add", "remove", "update"].includes(sub)) {
    // the packages it names, counted once the values its options take are stepped over (`-F derive` names no package, and
    // `-p web` names the member it adds to, `writes.ts`)
    const n = writeOperands(`cargo ${sub}`, args).length;
    if (sub === "update") return v("install", say("kit.say.update"), 2);
    return v("install", sub === "add" ? (n === 1 ? say("kit.say.add1") : say("kit.say.addN", { n })) : n === 1 ? say("kit.say.remove1") : say("kit.say.removeN", { n }), 2);
  }
  if (sub === "install") return thisMac();
  if (sub === "publish") return live();
  if (sub === "clean") return v("delete", say("kit.say.delete"), "exact");
  return unknownProgram(name);
}

export function python(words: string[]): Verdict {
  const [, flag, mod] = words;
  // the version alone: nothing else rides on it (item 287b)
  if ((flag === "--version" || flag === "-V") && words.length === 2) return v("read", say("kit.say.read"));
  if (flag !== "-m" || !mod) return unknownProgram(words[0]);
  if (mod === "pytest") return checker("pytest", words.slice(2));
  // no list of unittest's options was read: with any, it asks
  if (mod === "unittest") return words.slice(3).some((w) => w.startsWith("-")) ? unknownProgram(words[0]) : v("check", say("kit.say.test"));
  if (["mypy", "black", "isort", "ruff", "flake8", "pylint"].includes(mod)) return checker(mod, words.slice(2));
  if (mod === "pip") return pip(words.slice(2));
  // by its list (item 287b, Python 3.9.6's `python3 -m venv --help`): `--clear` deletes what the folder holds, and
  // `--upgrade-deps` fetches pip and setuptools from the network
  if (mod === "venv") return writeOptions("python -m venv", words.slice(3)) ? v("change", say("kit.say.change"), 3) : unknownProgram(words[0]);
  return unknownProgram(words[0]);
}

export function pip(words: string[]): Verdict {
  const sub = words[1];
  if (words.length === 2 && ["--version", "-V"].includes(sub)) return v("read", say("kit.say.read"));
  // read only with its own options known to change nothing: `--log` appends to a file, `--python` names a program
  if (["list", "show", "freeze", "check"].includes(sub)) return knownOptions(`pip ${sub}`, words.slice(2)) ? unknownProgram(words[0]) : v("read", say("kit.say.read"));
  if (["install", "uninstall"].includes(sub)) return thisMac();
  return unknownProgram(words[0]);
}
