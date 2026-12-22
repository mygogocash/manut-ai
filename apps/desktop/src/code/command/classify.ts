// One simple command's words as a step: `classify`, and the readers that call it and are called back by it (`packageManager`, `tool`, `find`, which read a command inside their own).
// These live together, in one file, because each calls `classify` and `classify` calls each, and a file may not import the one that imports it.
import { type Where } from "./types";
import { has, hasIn, live, noOptions, operands, optName, say, sends, strictest, takesWord, textAfter, thisMac, unknownProgram, v, type Verdict } from "./verdict";
import { pkgAddress, PM_OWN, pmNext, script, strangePmOption } from "./packages";
import { knownOptions, optionsOf } from "./options";
import { checker, CHECKERS, checkOptions, FRAMEWORKS, RUNNER_FLAGS, RUNNER_JOINED, RUNNER_VALUES } from "./checkers";
import { parts, resolve, SCP_LIKE, URL_LIKE, within } from "./paths";
import { git } from "./git";
import { gh } from "./gh";
import { search } from "./search";
import { CHANGES, DELETES, ONLY_TEXT, OPAQUE_PROGRAMS, READS, RUNS_PROGRAM, RUNTIMES, SAFE_VAR, SED_FLAGS, sedSafe, SENDS, THIS_MAC, WRITES_UNNAMED } from "./programs";
import { JQ_ONE_VALUE, JQ_TWO_VALUES, jqOperands, jqOptions, printsEnv } from "./jq";
import { LISTED_READS, readKind, readOperands } from "./reads";
import { changeFolder } from "./cd";
import { guardedPath } from "./protected";
import { lang, pip, python } from "./languages";
import { fileOptions } from "./writes";
import { deployer, docker, web } from "./deploy";
import { phoneTool } from "./phone";

/** pnpm, npm, yarn and bun. */
function packageManager(words: string[], where: Where): Verdict {
  const pm = words[0];
  if (has(words, "-g", "--global", "--location")) return thisMac();
  // Only the options this manager reads the next word for step over it (item 287b, the third review of #1221): a shared
  // list stepped over `publish` in `pnpm -w publish`, which publishes, and read the line as a read.
  const ops = operands(words, 1, pmNext(pm));
  if (strangePmOption(words, 1, ops.length ? ops[0] : words.length, pm, true) || (pm === "npm" && strangePmOption(words, 1, words.length, pm, true))) return unknownProgram(pm);
  if (!ops.length) return pm === "yarn" ? v("install", say("kit.say.installAll"), 1) : v("read", say("kit.say.read"));
  const at = ops[0];
  const sub = words[at];
  const head = at + 1;
  const rest = ops.slice(1).map((i) => words[i]);
  // What a script is handed after its name goes to whatever the script runs. A check reads it with the runners' lists. A
  // build, a format or a dev server, which go alone at a level, takes no option, since what the script runs is not known
  // and so no list of its options is (item 287b): `pnpm build --config ./other.js` hands the bundler a program to load.
  const handed = (from: number, s: Verdict): Verdict => {
    if (s.action === "change") return optionsOf({ literal: true }, words.slice(from), true) === null ? s : unknownProgram(pm);
    if (s.action !== "check") return s;
    const known = knownOptions("", words.slice(from), true);
    if (known === "unknown") return unknownProgram(pm);
    return checkOptions("", words.slice(from)) ?? (known === "change" ? v("change", say("kit.say.format"), head) : s);
  };
  if (pm === "yarn" && sub === "global") return thisMac();
  // A package manager's own subcommand reads the options after it as its own, as npm reads every option, so each must be
  // one it is read with (item 287b): `pnpm install --config.script-shell=./x.sh` runs every install script through the
  // shell it names. exec, x and dlx hand theirs to the tool they run, which `tool` reads, and config asks on any below.
  // pnpm hands view, info and show to npm (`pnpm view --help` prints npm's), so their options are read with npm's lists.
  // It does so only for its first word (a `switch` on it in pnpm's own code): after an option it runs a program of that
  // name (item 287b, the fifth review of #1221), and `pnpm --silent view '+!touch pwned' +q package.json` runs vim's
  // `view`, which runs the command. explain is npm's alone: pnpm, bun and yarn 1 have none, and run a script or a
  // program of that name (the sixth review).
  const toNpm = pm === "pnpm" && ["view", "info", "show"].includes(sub) && at === 1;
  const asProgram = (sub === "explain" && pm !== "npm") || (pm === "pnpm" && ["view", "info", "show"].includes(sub) && at !== 1);
  const lists = toNpm ? "npm" : pm;
  if (PM_OWN.has(sub) && !["exec", "x", "dlx", "config"].includes(sub) && strangePmOption(words, head, words.length, lists, false)) return unknownProgram(pm);
  if (["add", "install", "i", "in", "ci"].includes(sub)) {
    if (sub === "ci" || !rest.length) return v("install", say("kit.say.installAll"), head);
    return v("install", rest.length === 1 ? say("kit.say.add1") : say("kit.say.addN", { n: rest.length }), head);
  }
  if (["remove", "rm", "uninstall", "un", "unlink"].includes(sub)) {
    if (!rest.length) return unknownProgram(pm);
    return v("install", rest.length === 1 ? say("kit.say.remove1") : say("kit.say.removeN", { n: rest.length }), head);
  }
  if (["update", "up", "upgrade", "dedupe", "prune"].includes(sub)) return v("install", say("kit.say.update"), head);
  if (sub === "audit") return has(words, "fix", "--fix") ? v("install", say("kit.say.update"), head) : v("check", say("kit.say.check"));
  // bun's `test` is its own runner, which takes a program to load first (`--preload`)
  if (["test", "t", "tst"].includes(sub)) return handed(head, v("check", say("kit.say.test")));
  if (sub === "run" || sub === "run-script") {
    const name = rest[0];
    // the options between `run` and the script's name are the package manager's own (item 287b), read as the subcommands'
    // are: `pnpm run --config.script-shell=./x.sh build` runs the build through the shell it names
    if (strangePmOption(words, head, ops.length > 1 ? ops[1] : words.length, pm, true)) return unknownProgram(pm);
    return name ? handed(words.indexOf(name, head) + 1, script(name, head + 1)) : v("read", say("kit.say.read"));
  }
  // dlx fetches the tool from the registry every time; exec (and bun's x) runs the project's own
  if (sub === "dlx") return v("unknown", say("kit.say.opaque"));
  if (["exec", "x"].includes(sub)) return at$(tool(words.slice(head), where, pm === "npm" ? NPX_FLAGS : undefined), head);
  if (["publish", "deploy"].includes(sub)) return live();
  if (sub === "pack") return v("change", say("kit.say.build"), head);
  // its settings can name the shell every script runs in, so only reading them is a read
  // A key, a token or a password in its settings is printed by `get` of it, and by a listing; an option after the
  // subcommand (yarn's `--no-redacted`) is not read here.
  if (sub === "config") {
    const after = words.slice(at + 1);
    if (rest[0] !== "get" || after.some((w) => w.startsWith("-")) || rest.slice(1).some((w) => /auth|token|passw|secret|cert|key/i.test(w))) return thisMac();
    return v("read", say("kit.say.read"));
  }
  if (!asProgram && ["ls", "list", "why", "outdated", "view", "info", "show", "root", "bin", "help", "doctor", "explain", "licenses", "--version", "-v"].includes(sub)) {
    // Asking a registry the agent named, or about a package by its address, reaches that computer. The address counts in
    // any word after the subcommand, and joined to an option, whoever reads that option's value (item 287b, the fourth
    // review of #1221): pnpm hands `view` to npm, which reads `--filter` as a flag, so `pnpm view --filter
    // git@host:x/y.git` asked that host for the address, while pnpm's own list had stepped over it as the filter's value.
    // An option joined to its value counts by the value alone (the sixth review): read whole, `--filter=@manut/desktop`
    // looked like the name `--filter=` followed by the address `manut/desktop`. After `--` npm reads no option, so a word
    // there counts whole (the seventh review): `-- --x=@github.com:owner/repo` is a package, read as an scp address.
    const dd = words.indexOf("--", head);
    const named = words.slice(head).map((w, i) => ((dd < 0 || head + i < dd) && /^-[^=]*=/.test(w) ? w.slice(w.indexOf("=") + 1) : w));
    if (has(words, "--registry") || words.some((w) => /^--@[^=\s]*:registry/.test(w)) || named.some(pkgAddress)) return sends();
    return v("read", say("kit.say.read"));
  }
  if (["create", "init", "link"].includes(sub)) return unknownProgram(pm);
  if (pm === "bun" && /[./]/.test(sub)) return unknownProgram(pm);
  if (pm === "npm" && !["start", "stop", "restart"].includes(sub)) return unknownProgram(pm);
  // pnpm, yarn and bun run a tool of the project's by its name when no script has that name
  const asTool = classify(words.slice(at), where);
  if (!(asTool.action === "unknown" && asTool.say.key === "kit.say.unknown")) return at$(asTool, at);
  return handed(head, script(sub, head));
}

/** npx's (and npm exec's) own options that only answer its question about fetching the tool, or say less. npm reads any
 *  other option before the tool as one of its settings: `--node-options` loads a program into the tool, `--registry`
 *  fetches the tool from another computer, `--userconfig` and `--script-shell` change what runs. */
const NPX_FLAGS: ReadonlySet<string> = new Set(["-y", "--yes", "--no", "-q", "--quiet", "-s", "--silent"]);

/** A tool run by name, through npx or a package manager's exec as much as directly. Its runner's own options come before
 *  the tool, and only those in `flags` are read: any other (`--env-file`, `--shell-mode`, a setting) is not read in
 *  advance. One that names the package to fetch (`-p`, `--package`, `-c`) runs what that package holds, not the
 *  project's own tool of that name. */
function tool(words: string[], where: Where, flags: ReadonlySet<string> = new Set()): Verdict {
  let i = 0;
  for (; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "--") {
      i++;
      break;
    }
    if (!flags.has(words[i])) return v("unknown", say("kit.say.opaque"));
  }
  if (words.slice(i).some((w) => ["-p", "--package", "-c", "--call"].includes(w) || w.startsWith("--package=") || w.startsWith("--call="))) return v("unknown", say("kit.say.opaque"));
  return i < words.length ? at$(classify(words.slice(i), where), i) : v("unknown", say("kit.say.opaque"));
}

/** One simple command's words as a step, wrappers taken off. Word numbers in the result (the rule's head, the words
 *  that are text) count from the program. */
export function classify(words: string[], where: Where): Verdict {
  if (!words.length) return v("read", say("kit.say.read"));
  const raw = words[0];
  const name = raw.split(/[\\/]/).pop() ?? raw;
  const from = (k: number) => at$(classify(words.slice(k), where), k);

  // Check the path before recognizing wrappers too: `./scripts/nice` can run anything, regardless of its basename.
  // Only a tool in the project's own node_modules/.bin is read by its name once `..` is taken out (item 116).
  if (/[\\/]/.test(raw)) {
    const abs = resolve(raw, where.cwd || where.root, where.home);
    const p = abs === null ? null : parts(abs).list;
    const inBin = p !== null && p.length >= 3 && p[p.length - 3] === "node_modules" && p[p.length - 2] === ".bin";
    if (inBin && abs !== null && within(abs, where.root)) return classify([p[p.length - 1], ...words.slice(1)], where);
    // A script of the project's own is known by name only when it deploys.
    const base = name.replace(/\.[A-Za-z0-9]+$/, "");
    return /deploy|release|publish/i.test(base) ? live() : unknownProgram(raw);
  }

  // wrappers: the program after them speaks
  if (["time", "nohup", "command", "builtin", "exec", "stdbuf", "caffeinate"].includes(name)) return from(1);
  if (name === "nice") return from(words[1] === "-n" ? 3 : 1);
  if (name === "timeout") {
    // Its options from macOS's manual (item 287b), GNU's among them, which end at the duration: what follows is the
    // program's. Any other asks, bundled short ones too.
    let i = 1;
    for (; i < words.length && words[i].startsWith("-") && words[i] !== "-"; i++) {
      const w = words[i];
      if (w === "--") {
        i++;
        break;
      }
      if (["-f", "--foreground", "-p", "--preserve-status", "-v", "--verbose"].includes(w)) continue;
      if (["-k", "--kill-after", "-s", "--signal"].includes(w)) {
        i++;
        continue;
      }
      if (/^(-[ks].|--(kill-after|signal)=.)/.test(w)) continue;
      return unknownProgram(name);
    }
    return i + 1 < words.length ? from(i + 1) : unknownProgram(name);
  }
  // xargs adds the words it reads to the program's: options (`--pre=sh`), paths outside the project, anything. What it
  // runs is not known until it runs.
  if (name === "xargs") return v("unknown", say("kit.say.opaque"));
  // pnpx is `pnpm dlx`, which fetches the tool from the registry every time; bunx's own options are not read here
  if (name === "pnpx") return v("unknown", say("kit.say.opaque"));
  if (name === "npx" || name === "bunx") return at$(tool(words.slice(1), where, name === "npx" ? NPX_FLAGS : undefined), 1);
  if (name === "uv" || name === "poetry" || name === "pipenv" || name === "bundle") {
    const sub = words[1];
    if ((sub === "run" || sub === "exec") && words.length > 2) return from(2);
    // None of their own options was read into a list (item 287b): uv's help gives each subcommand scores of them, an index
    // to fetch from, a file of settings and a Python to run among them; poetry and pipenv are not installed on the Mac that
    // read the lists; and macOS's bundler was left for later. So what goes alone takes none, and the reads of `uv pip` keep
    // their own lists.
    if (name === "uv" && sub === "pip") {
      // `sync` installs and removes packages to match a list, and `compile` writes one
      if (["install", "uninstall", "sync"].includes(words[2] ?? "")) return noOptions(words.slice(3)) ? v("install", say("kit.say.update"), 3) : unknownProgram(name);
      if (words[2] === "compile") return noOptions(words.slice(3)) ? v("change", say("kit.say.change"), 3) : unknownProgram(name);
      // read only with its own options known to change nothing (`--python` runs the program it names)
      return ["list", "show", "freeze", "tree", "check"].includes(words[2] ?? "") && !knownOptions(`uv pip ${words[2]}`, words.slice(3)) ? v("read", say("kit.say.read")) : unknownProgram(name);
    }
    if (name === "uv" && sub === "tool") return thisMac();
    if (sub === "publish") return live();
    if (!noOptions(words.slice(2))) return unknownProgram(name);
    if (["add", "remove", "sync", "lock", "install", "update"].includes(sub ?? "")) return v("install", say("kit.say.update"), 2);
    if (sub === "build") return v("change", say("kit.say.build"), 2);
    if (["show", "check", "tree", "list"].includes(sub ?? "")) return v("read", say("kit.say.read"));
    return unknownProgram(name);
  }

  if (["pnpm", "npm", "yarn", "bun"].includes(name)) return packageManager(words, where);
  if (name === "git") return (git(words, where));
  if (name === "gh") return gh(words, where);
  // `glab mr create` opens a merge request as `gh pr create` opens a pull request (item 100b): a push, in its words. With an
  // address among its words, or another project named (`-R`, `--repo`, as item 120 reads `gh pr create -R`), it may go
  // anywhere, and every other glab is a program the dial has not read.
  if (name === "glab") {
    if (words[1] !== "mr" || words[2] !== "create" || words.some((w) => URL_LIKE.test(w) || /^(-R|--repo)(=|$)/.test(w) || /^-R./.test(w))) return unknownProgram(name);
    const text = textAfter(words, ["-t", "--title", "-d", "--description", "-m", "--message"]);
    // glab is not installed on the Mac that read the lists (item 287b), so none of its options is on one: with any, it asks
    // every time and is never kept as a rule (live, as `gh pr create` from another folder is), in a merge request's words,
    // so the chat still links the request it opens
    return noOptions(words.slice(3)) ? v("push", say("kit.say.mr"), 3, { saves: true, text }) : v("live", say("kit.say.mr"), undefined, { saves: true, text });
  }
  // each by its own list (item 287b, `search.ts`)
  if (["grep", "egrep", "fgrep", "rg", "ag"].includes(name)) return search(words, where.gnu === true);
  if (name === "find") return find(words, where);
  // A list of files read from a file (`--files0-from`, `--files-from`, tar's `-T`, zip's `-@`): the files it reads, or
  // packs into the project, are named nowhere in the command, so whether they are outside it is not known.
  if (
    words.slice(1).some((w) => ["files0-from", "files-from"].includes(optName(w))) ||
    (name === "tar" && (hasIn("fCbTXKNLHV", words.slice(1), "-T") || /^[A-Za-z]*T/.test(words[1] ?? ""))) ||
    (name === "zip" && words.slice(1).some((w) => /^-[^-]*@/.test(w)))
  )
    return unknownProgram(name);
  if (RUNS_PROGRAM[name] && hasIn(RUNS_PROGRAM[name].values, words.slice(1), ...RUNS_PROGRAM[name].opts)) return unknownProgram(name);
  if ((name === "less" || name === "more") && words.some((w) => w.startsWith("+") && /[!|]/.test(w))) return unknownProgram(name);
  if (name === "sed") {
    // Its options are read from a short list. A script given any other way (`-e…` joined, `-ne`, a file) could hide a
    // command that runs a program, so a sed with any other option is not read in advance.
    const scripts: string[] = [];
    const text = new Set<number>();
    const ops: number[] = [];
    let inPlace = false;
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      if (w === "--") {
        for (let j = i + 1; j < words.length; j++) ops.push(j);
        break;
      }
      if (w === "-e" || w === "--expression") {
        scripts.push(words[i + 1] ?? "");
        text.add(++i);
      } else if (w.startsWith("--expression=")) {
        scripts.push(w.slice("--expression=".length));
        text.add(i);
      } else if (w === "-i" || w === "--in-place") {
        inPlace = true;
        // macOS's `sed -i ''`: the empty word is the backup's suffix, not the script
        if (w === "-i" && words[i + 1] === "") text.add(++i);
      } else if (/^-i\.[A-Za-z0-9]+$/.test(w) || w.startsWith("--in-place=")) inPlace = true;
      else if (SED_FLAGS.has(w)) continue;
      else if (w.startsWith("-") && w !== "-") return unknownProgram(name);
      else ops.push(i);
    }
    if (!scripts.length && ops.length) {
      scripts.push(words[ops[0]]);
      text.add(ops[0]);
    }
    if (!scripts.every(sedSafe)) return unknownProgram(name);
    return inPlace ? v("change", say("kit.say.change"), 1, { text }) : v("read", say("kit.say.read"), undefined, { text });
  }
  if (name === "awk" || name === "gawk") {
    // Its options are read from a short list: a program from a file or a library (`-f`, `-i`, `-l`, `-e`, `--source`)
    // is not read in advance, nor is one that runs a command, pipes, writes or includes another.
    const ops: number[] = [];
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      if (w === "--") {
        for (let j = i + 1; j < words.length; j++) ops.push(j);
        break;
      }
      if (w === "-F" || w === "-v") i++;
      else if (/^-[Fv]./.test(w)) continue;
      else if (w.startsWith("-") && w !== "-") return unknownProgram(name);
      else ops.push(i);
    }
    // The program is not parsed. A print that writes or pipes is looked for as any `>` or `|` after the first print,
    // wherever it is: a `}` or a `;` inside a string must not end the search early. `@` is gawk's (`@include`, and
    // `@f()`, which calls whatever function `f` names, `system` among them). ARGV and ARGC name the files it reads, so a
    // program that sets them reads what the command never said, and ENVIRON and PROCINFO hold the keys set for it.
    const prog = ops.length ? words[ops[0]] : "";
    const printAt = prog.search(/\bprintf?\b/);
    if ((printAt >= 0 && /[>|]/.test(prog.slice(printAt))) || /system\s*\(|getline|\|&|@|\bARGV\b|\bARGC\b|\bENVIRON\b|\bPROCINFO\b/.test(prog)) return unknownProgram(name);
    return v("read", say("kit.say.read"), undefined, { text: new Set(ops.slice(0, 1)) });
  }
  if (name === "export") {
    // It takes no option (item 287b): bash's `-p` prints every exported variable, keys among them, `-f` exports a function
    // to the programs it starts, and `-n` takes a variable back, none of them a value set for the next commands.
    if (words.slice(1).some((w) => w.startsWith("-"))) return v("unknown", say("kit.say.opaque"));
    // a value set for the next commands is read in advance only when it is a harmless one
    // with nothing after it, it prints every variable set, keys among them, as printenv does
    const ops = operands(words, 1);
    return ops.length && ops.every((i) => !words[i].includes("=") || SAFE_VAR.test(words[i])) ? v("read", say("kit.say.read"), undefined, { text: new Set(ops) }) : v("unknown", say("kit.say.opaque"));
  }
  // unset takes no option either (item 287b): bash's `-f` and `-v` and zsh's `-m`, which takes away every variable a
  // pattern matches, are read nowhere, so with one it asks
  if (name === "unset" && words.slice(1).some((w) => w.startsWith("-"))) return v("unknown", say("kit.say.opaque"));
  if (name === "hostname" && operands(words, 1).length) return thisMac();
  if (name === "jq" || name === "yq") {
    // Only the options on jq's list go without an ask (item 287b, `jq.ts`), and yq, which is not installed on the Mac that
    // read the lists, takes none. Writing in place (`-i`, `--inplace`), yq's files split out by an expression (`-s`,
    // `--split-exp`), a filter read from a file (`-f`, `--from-file`, which may print the environment or, in yq, load any
    // file, item 120), a folder of modules (`-L`) and a file read into a variable (`--slurpfile`, `--rawfile`) are none
    // of them on it, so each asks, as every option the list does not know does.
    if (!jqOptions(words, name)) return unknownProgram(name);
    const all = jqOperands(words);
    // yq takes its expression after `eval` or `eval-all` (`e`, `ea`) when one is written
    const ops = name === "yq" && ["eval", "e", "eval-all", "ea"].includes(words[all[0]] ?? "") ? all.slice(1) : all;
    // Which word is the filter is not read from every option of theirs (yq's `-o json`, `-I 4` and `--expression=` put it
    // elsewhere), so every word but an option's name is looked at, a value joined to one (`--expression=…`) included
    // (item 120). A file named like an operator only asks more.
    const looked: string[] = [];
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      // jq's `--arg NAME VALUE` and the like name a variable and give it text, which the filter only reads
      if (JQ_TWO_VALUES.has(w)) i += 2;
      else if (JQ_ONE_VALUE.has(w)) i++;
      else if (!w.startsWith("-")) looked.push(w);
      else if (w.includes("=")) looked.push(w.slice(w.indexOf("=") + 1));
    }
    // a module a filter imports or includes is read from a folder of jq's own, `~/.jq` among them, or one `-L` names
    if (name === "jq" && looked.some((w) => /\b(import|include)\b/.test(w))) return unknownProgram(name);
    // `env` and `$ENV` (jq), `env(NAME)` and `strenv(NAME)` (yq) print the variables set for this program, keys among them,
    // as printenv does, so they are read as it is. A field or a key called env (`.env`, `{env: 1}`) and jq's own `$env`
    // variable are only names. yq's `load` and its kinds (`load_str`, `load_xml`) read any file the expression names,
    // which no word shows as a path (item 116), and yq's `eval` runs an expression built from strings as it runs (item 120).
    if (looked.some(printsEnv)) return thisMac();
    if (name === "yq" && looked.some((w) => /(?:^|[^.\w$])load(_\w+)?\s*\(/.test(w))) return thisMac();
    if (name === "yq" && looked.some((w) => /(?:^|[^.\w$])eval\s*\(/.test(w))) return unknownProgram(name);
    return (v("read", say("kit.say.read"), undefined, { text: new Set(ops.slice(0, 1)) }));
  }
  if (name === "sort") {
    // read from its list (item 287b, `reads.ts`): `-o` and `--output` write the file they name, and any option the list
    // does not have asks, the folder for its temporary files and the program it compresses them with among them
    const kind = readKind(where.gnu ? "sort (GNU)" : "sort", words.slice(1));
    if (kind === "unknown") return unknownProgram(name);
    return kind === "change" ? v("change", say("kit.say.change"), 1) : v("read", say("kit.say.read"));
  }
  // what writes, deletes or packs files is read from its own list too (item 287b, `writes.ts`): any other option asks
  if (name === "tee") return fileOptions(name, words.slice(1), where.gnu === true) ? v("change", say("kit.say.change"), 1) : unknownProgram(name);
  if (name === "cd" || name === "chdir") return changeFolder(words, where);
  // the folder stack, a script read into this shell and text run as a command can each move the shell anywhere
  if (["pushd", "popd", "source", ".", "eval"].includes(name)) return { ...unknownProgram(name), lost: true };
  // bash's and zsh's printf take one option, `-v NAME`, which puts its text into a variable instead of printing it: into
  // PATH, it decides which program every later word of the line runs
  if (name === "printf" && /^-./.test(words[1] ?? "") && words[1] !== "--") return v("unknown", say("kit.say.opaque"));
  // ps prints every program's environment, keys among them, with `-E`, or with `e` in BSD's form without a dash (ps(1));
  // `-e` alone is every process, outside legacy mode
  if (name === "ps" && words.slice(1).some((w, i) => (w.startsWith("-") ? w.slice(1).includes("E") : i === 0 && /^[a-df-zA-Z]*e[a-zA-Z]*$/.test(w)))) return thisMac();
  if (ONLY_TEXT.has(name)) return v("read", say("kit.say.read"), undefined, { text: new Set(words.map((_, i) => i).slice(1)) });
  // cat and ls are read from a list of the options this Mac's manuals give them (item 234), or GNU's on Linux (item
  // 234b): any other option asks, as one nobody has read may write, run a program or read what the words do not show.
  // Since item 287 (the owner, 6 Dec 2026: only listed options go without an ask) every other read is too, and one with
  // no list takes no option
  if (LISTED_READS.has(name) || READS.has(name)) {
    const key = where.gnu ? `${name} (GNU)` : name;
    const kind = readKind(key, words.slice(1));
    if (kind === "unknown") return unknownProgram(name);
    // An option on its list that writes a file (item 287b): less's `-o` and `-O`, which copy what it shows into the file
    // they name, and file's `-C`, which writes a magic.mgc. Their long forms, tree's `-o` and lsof's device cache (`-D`)
    // are on no list, so they ask.
    if (kind === "change") return v("change", say("kit.say.change"), 1);
    // uniq and xxd write their output into a second file they are given, counted once their options are read with their
    // own list, so an option the list does not know never hides the file it writes
    if ((name === "uniq" || name === "xxd") && readOperands(key, words.slice(1)).length > 1) return v("change", say("kit.say.change"), 1);
    return v("read", say("kit.say.read"));
  }
  if (DELETES.has(name)) return fileOptions(name, words.slice(1), where.gnu === true) ? v("delete", say("kit.say.delete"), "exact") : unknownProgram(name);
  if (WRITES_UNNAMED.has(name)) return unknownProgram(name);
  // cp's links (`-s`, `-l`) write a file the command does not name as `ln` does: they are on no list, so they ask below
  // an archive names its own files, links and folders, `..` among them
  if (name === "tar" && (hasIn("fCbTXKNLHV", words.slice(1), "-x", "--extract", "--get") || /^[a-wyzA-Z]*x/.test(words[1] ?? ""))) return unknownProgram(name);
  // it lists, tests or describes the archive: `-p` prints what it holds, a key file's text among it, which the key-file
  // refusal does not read through a change (item 287b), so it asks
  if (name === "unzip" && !["-l", "-t", "-v", "-Z"].includes(words[1] ?? "")) return unknownProgram(name);
  // gunzip writes the file named after the archive, its ending taken off. `--uncompress` is gzip's other name for `-d`
  // (`gzip -h` on this Mac, item 287b). `-r` is on no list (`writes.ts`): the files it writes are named by no word. This
  // Mac's gzip takes off `.bz2`, `.xz`, `.lz`, `.zst` and more as well as `.gz` (item 287b, the second review of #1221:
  // `gzip -df package.json.xz` wrote package.json), so each name is checked with its last ending taken off, with gzip's
  // endings that have no dot (`-gz`, `-z`, `_z`) taken off, and with a `.tgz` and the like read as the `.tar` it writes.
  // A word after `--` is a file whatever it starts with.
  if (name === "gunzip" || (name === "gzip" && has(words.slice(1), "-d", "--decompress", "--uncompress"))) {
    const end = words.indexOf("--");
    const files = end < 0 ? words.slice(1).filter((w) => !w.startsWith("-")) : [...words.slice(1, end).filter((w) => !w.startsWith("-")), ...words.slice(end + 1)];
    const written = (w: string) => [w.replace(/\.[^./\\]+$/, ""), w.replace(/(-gz|-z|_z)$/i, ""), w.replace(/\.t(gz|az|bz2?|xz|zst)$/i, ".tar")];
    if (files.some((w) => written(w).some((x) => guardedPath(x, where)))) return unknownProgram(name);
  }
  if (CHANGES.has(name)) return fileOptions(name, words.slice(1), where.gnu === true) ? v("change", say("kit.say.change"), 1) : unknownProgram(name);
  if (name === "rsync") {
    if (words.slice(1).some((w) => SCP_LIKE.test(w) || /^[^/\s]+:/.test(w))) return sends();
    return fileOptions(name, words.slice(1), where.gnu === true) ? v("change", say("kit.say.change"), 1) : unknownProgram(name);
  }
  if (THIS_MAC.has(name)) return thisMac();
  if (SENDS.has(name)) return sends();
  if (OPAQUE_PROGRAMS.has(name)) return unknownProgram(name);
  if (CHECKERS.has(name)) return (checker(name, words));
  if (name === "go" || name === "cargo") return (lang(name, words));
  if (["python", "python3", "py"].includes(name)) return (python(words));
  if (name === "pip" || name === "pip3") return pip(words);
  if (name === "gem") return words[1] === "push" ? live() : words[1] === "install" ? thisMac() : unknownProgram(name);
  if (name === "twine") return words[1] === "upload" ? live() : unknownProgram(name);
  // composer is not installed on the Mac that read the lists (item 287b), so it takes no option: `-d` and `--working-dir`
  // name another project, and a plugin adds options of its own
  if (name === "composer") return ["require", "install", "update", "remove"].includes(words[1] ?? "") && noOptions(words.slice(2)) ? v("install", say("kit.say.update"), 2) : unknownProgram(name);
  if (["make", "just", "task"].includes(name)) {
    // Read only with its own options that choose how many run at once and how much it says. Any other can name another
    // file of recipes (`-f`, `--justfile`, `-t`), text to read as recipes (`--eval`), the shell they run in (`just
    // --shell`) or a folder to include; and `NAME=value` after it replaces that word in every recipe, `SHELL` among them.
    const values = RUNNER_VALUES[name];
    const targets: number[] = [];
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      if (!w.startsWith("-") || w === "-") {
        if (w.includes("=")) return unknownProgram(name);
        targets.push(i);
        continue;
      }
      if (RUNNER_FLAGS[name].has(w) || RUNNER_JOINED[name].test(w)) continue;
      if (values.has(w.split("=")[0])) {
        // make's `-j` and `-l` take a number after them only when one is there (GNU make's manual: `-j [jobs]`), so the
        // option after them is read as one (item 120: `make -j --file=other.mk test` runs the other file's test, and asks).
        // Every other value option needs its value and takes the next word whatever it is (getopt, pflag) or refuses to
        // start (clap), so one that starts with `-`, or none, asks (item 287b, the second review of #1221: `make -C -n
        // deploy` runs deploy in a folder named `-n`, which was read as a dry run).
        const optional = name === "make" && ["-j", "--jobs", "-l", "--load-average"].includes(w);
        if (!w.includes("=")) {
          if (optional) {
            if (/^[0-9.]+$/.test(words[i + 1] ?? "")) i++;
          } else if (!takesWord(words[i + 1])) return unknownProgram(name);
          else i++;
        }
        continue;
      }
      return unknownProgram(name);
    }
    if (!targets.length) return unknownProgram(name);
    return (strictest(targets.map((i) => script(words[i], i + 1))));
  }
  if (FRAMEWORKS.has(name)) {
    const sub = words[1] && !words[1].startsWith("-") ? words[1] : "";
    if (name === "turbo" || name === "nx") {
      const task = sub === "run" ? 2 : 1;
      if (!sub || !words[task] || words[task].startsWith("-")) return unknownProgram(name);
      const s = script(words[task], task + 1);
      // what asks every time asks whatever its options
      if (s.action === "live" || s.action === "unknown") return s;
      // Its own options are read from its list (nx's from none), for a build's task as for a check's since item 287b, and
      // the words after `--` as a script's. A task that is no check hands them to a program nobody read, so it takes none.
      const rest = words.slice(task + 1);
      const dash = rest.indexOf("--");
      const own = dash >= 0 ? rest.slice(0, dash) : rest;
      if (knownOptions(name, own)) return unknownProgram(name);
      if (dash < 0) return s;
      if (s.action !== "check") return optionsOf({ literal: true }, rest.slice(dash + 1), true) === null ? s : unknownProgram(name);
      const handed = knownOptions("", rest.slice(dash + 1), true);
      return handed === "unknown" ? unknownProgram(name) : (checkOptions("", rest.slice(dash + 1)) ?? (handed === "change" ? v("change", say("kit.say.format"), task + 1) : s));
    }
    if (sub === "deploy") return live();
    // a framework's lint hands its options to the linter, and no list of them was read: with any, it asks
    if (sub === "lint") return words.slice(2).some((w) => w.startsWith("-")) ? unknownProgram(name) : v("check", say("kit.say.check"));
    // No framework's or bundler's options were read into a list (item 287b; vite, esbuild and rollup are in this
    // repository's packages, the rest are not installed on the Mac that read the lists), so a build and a run take none:
    // `vite --config` and `webpack --config` load the program they name.
    if (!noOptions(words.slice(sub ? 2 : 1))) return unknownProgram(name);
    if (sub === "build" || ["webpack", "rollup", "esbuild", "tsup", "parcel"].includes(name)) return (v("change", say("kit.say.build"), sub ? 2 : 1));
    return (v("change", say("kit.say.run"), sub ? 2 : 1));
  }
  // installing an app on a real phone or sending one to a store goes live (item 110); the rest of those tools asks below
  const phone = phoneTool(name, words);
  if (phone) return phone;
  const d = deployer(name, words);
  if (d) return (d);
  if (["docker", "podman"].includes(name)) return (docker(words));
  if (name === "curl" || name === "wget") return (web(name, words));
  // the version alone: nothing else rides on it (item 287b)
  if (RUNTIMES.has(name)) return words.length === 2 && (words[1] === "--version" || words[1] === "-v") ? v("read", say("kit.say.read")) : unknownProgram(name);
  return unknownProgram(name);
}

/** A verdict read from the words from `by` on, with its word numbers counted from the whole command again. */
function at$(r: Verdict, by: number): Verdict {
  if (!by) return r;
  const head = typeof r.head === "number" ? r.head + by : r.head;
  const text = r.text ? new Set([...r.text].map((i) => i + by)) : undefined;
  return { ...r, ...(head === undefined ? {} : { head }), ...(text ? { text } : {}) };
}

/** find's (BSD's and GNU's) options and tests that only choose where it looks, match a file, or print to its own output.
 *  Any other word starting with `-` is not read in advance: it may be one that deletes, writes a file, or reads its list of
 *  files from one (`-files0-from`), or one this list has not met. */
const FIND_FLAGS = new Set([
  "-E", "-H", "-L", "-P", "-X", "-d", "-s", "-x", "-O0", "-O1", "-O2", "-O3", "-depth", "-empty", "-executable", "-readable",
  "-writable", "-false", "-true", "-follow", "-ignore_readdir_race", "-noignore_readdir_race", "-ls", "-mount", "-xdev", "-noleaf",
  "-nogroup", "-nouser", "-print", "-print0", "-prune", "-quit", "-sparse", "-xattr", "-acl", "-not", "-a", "-and", "-o", "-or",
  "-daystart", "-warn", "-nowarn", "-help", "--help", "-version", "--version",
]);

/** Its tests whose value is text: a pattern, a number, a type, a format printed to its own output. */
const FIND_TEXT = new Set([
  "-name", "-iname", "-path", "-ipath", "-regex", "-iregex", "-wholename", "-iwholename", "-lname", "-ilname", "-type", "-xtype",
  "-perm", "-user", "-group", "-uid", "-gid", "-size", "-mtime", "-mmin", "-atime", "-amin", "-ctime", "-cmin", "-Btime", "-Bmin",
  "-used", "-maxdepth", "-mindepth", "-links", "-inum", "-fstype", "-flags", "-printf", "-regextype", "-context", "-xattrname", "-D",
]);

/** Its tests that look at another file's times or identity: the file is a path like any other, checked against the project. */
const FIND_FILE = new Set(["-newer", "-anewer", "-cnewer", "-mnewer", "-Bnewer", "-samefile", "-f"]);

const FIND_FILTERS = new Set(["-name", "-iname", "-path", "-ipath", "-regex", "-iregex", "-wholename", "-iwholename", "-newer", "-mtime", "-mmin", "-size"]);

/** Its actions that run a program for each file: each one's command runs, however many there are. */
const FIND_RUNS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

/** A find, read word by word. Every command it runs (each `-exec`, `-execdir`, `-ok` and `-okdir`, not only the first) is
 *  read as a command of its own, and the find is as strict as the strictest of them. A command ends at `;`, or at a `+`
 *  right after `{}` (a `+` anywhere else is one of its words, as find reads it). `-ok` asks on its input, which a pipe can
 *  answer, so it is read as `-exec` is. */
function find(words: string[], where: Where): Verdict {
  const text = new Set<number>();
  const parts: Verdict[] = [];
  /** Its own `-delete`. */
  const own = v("delete", say("kit.say.delete"), "exact");
  let filtered = false;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (FIND_RUNS.has(w)) {
      let end = i + 1;
      while (end < words.length && words[end] !== ";" && !(words[end] === "+" && words[end - 1] === "{}")) end++;
      const inner = at$(classify(words.slice(i + 1, end), where), i + 1);
      parts.push({ ...inner, head: inner.action === "read" || inner.action === "check" ? undefined : "exact" });
      i = end;
      continue;
    }
    // a place to start from, or an operator (`!`, `(`, `)`, `,`)
    if (!w.startsWith("-") || w === "-") continue;
    if (FIND_FILTERS.has(w)) filtered = true;
    if (FIND_FLAGS.has(w) || /^-[EHLPXdsx]+$/.test(w)) continue;
    if (FIND_TEXT.has(w)) {
      if (i + 1 < words.length) text.add(i + 1);
      i++;
      continue;
    }
    // `-newermt 2026-01-01` and the like compare with a time or a file: a value that is a path is checked as one
    if (FIND_FILE.has(w) || /^-newer[aBcmt][aBcmt]$/.test(w)) {
      i++;
      continue;
    }
    if (w === "-delete") {
      parts.push(own);
      continue;
    }
    // each writes its list into the file it names; `-fprintf`'s format, after the file, is text
    if (["-fprint", "-fprint0", "-fls", "-fprintf"].includes(w)) {
      parts.push(v("change", say("kit.say.change"), "exact"));
      if (w === "-fprintf" && i + 2 < words.length) text.add(i + 2);
      i += w === "-fprintf" ? 2 : 1;
      continue;
    }
    return unknownProgram("find");
  }
  // the words of each command it runs that are text stay text
  for (const p of parts) for (const i of p.text ?? []) text.add(i);
  const whole = strictest([v("read", say("kit.say.read")), ...parts]);
  // `-delete` with a test on the name or the age, wherever it comes in the words, deletes only what matches: its folders
  // are where it looks, not what it deletes
  return { ...whole, text, ...(whole === own && filtered ? { filtered: true as const } : {}), ...(parts.some((p) => p.moves) ? { moves: true as const } : {}) };
}
