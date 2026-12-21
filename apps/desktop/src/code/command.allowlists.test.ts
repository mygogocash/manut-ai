// Item 287b: what item 287 left (`docs/decisions/287b-command-allowlists.md`). The owner answered on 6 Dec 2026 that only
// listed options go without an ask, and none widens what goes without one (item 112's question). Item 287 held the plain
// reads to lists from their own manuals; this holds the rest of what can go alone at any level of Kit's dial: grep, rg, ag,
// sort, jq and yq, and the commands that change, install, delete or push. Each list was read from the program's own manual
// or `--help` on this Mac (macOS 27.3). A program that is not installed here takes no option at all, as tree and fd did in
// item 287. Every row is a command and the dial's answer for it, read end to end (`readAsk`, then `decideAsk`), so the
// key-file refusal (item 309b) and the outside-the-folder stop hold with every listed option too.
import { describe, expect, it } from "vitest";
import type { KitAction, KitLevel } from "@manut/member-grants";
import { decideAsk, readAsk, type AskWords } from "./ask";
import { emptyProject } from "./project";
import { readCommand, type Where } from "./command";

const root = "/Users/fon/northlight-portal";
const at: Where = { cwd: root, root, home: "/Users/fon", branch: "kit/promptpay-qr" };
/** The same machine read as a Linux one, whose programs are GNU's (item 234b). */
const linux: Where = { ...at, gnu: true };

/** A command, as Claude Code's Bash asks it. */
const bash = (line: string): AskWords => ({ title: "Run this command?", command: line, cwd: root, tool: { kind: "command", name: "Bash", line, cwd: root } });

type Answer = "alone" | "ask" | "blocked" | "refused";

/** The dial's answer for `line` at `level`, as a word. */
function answer(line: string, level: KitLevel = "asks_every_time", where: Where = at): Answer {
  const r = readAsk(bash(line), where);
  if (r === null) return "ask";
  const d = decideAsk(r, { ...emptyProject(), level }, []);
  if (d.answer === "refused") return "refused";
  if (d.answer === "alone" || d.answer === "blocked") return d.answer;
  return "ask";
}

type Row = [line: string, want: Answer];

/** Every row that does not get its answer, so one run names them all. */
const wrong = (rows: Row[], level: KitLevel = "asks_every_time", where: Where = at) =>
  rows.filter(([line, want]) => answer(line, level, where) !== want).map(([line, want]) => `${line}: ${answer(line, level, where)}, not ${want}`);

/** The step a line is read as, for the commands that go alone only at the higher levels. */
type Step = [line: string, action: KitAction];

const misread = (rows: Step[], where: Where = at) =>
  rows.filter(([line, want]) => readCommand(line, where).action !== want).map(([line, want]) => `${line}: ${readCommand(line, where).action}, not ${want}`);

describe("grep, egrep and fgrep (BSD grep 2.6.0, `man grep`)", () => {
  it("lets the listed options go alone, the value options too", () => {
    expect(
      wrong([
        ["grep -rn foo src", "alone"],
        ["grep -rniw --include='*.ts' --exclude-dir=node_modules foo src", "alone"],
        ["grep -A 2 -B2 -C 3 -m 5 foo src/a.ts", "alone"],
        ["grep --after-context=2 --before-context 1 --max-count 3 foo src/a.ts", "alone"],
        ["grep -E -e 'a|b' -e c src/a.ts", "alone"],
        ["grep --regexp=foo --label=stdin -H src/a.ts", "alone"],
        ["grep -f patterns.txt src", "alone"],
        ["grep -c --colour=always -o foo src/a.ts", "alone"],
        ["grep -lZ foo src/a.ts.gz", "alone"],
        ["grep --binary-files=text -d skip -D read foo src", "alone"],
        ["egrep -n 'a|b' src/a.ts", "alone"],
        ["fgrep -x foo src/a.ts", "alone"],
        ["grep -- -n src/a.ts", "alone"],
      ]),
    ).toEqual([]);
  });

  it("asks for any option it does not list: GNU's, a shortened name, digits, an unknown letter in a bundle", () => {
    expect(
      wrong([
        ["grep --exclude-from=list.txt foo src", "ask"],
        ["grep -P 'a(?=b)' src/a.ts", "ask"],
        ["grep -T foo src/a.ts", "ask"],
        ["grep --definitely-unknown foo src", "ask"],
        ["grep -rnQ foo src", "ask"],
        ["grep --recur foo src", "ask"],
        ["grep -3 foo src/a.ts", "ask"],
        ["grep --context=2 --perl-regexp foo src", "ask"],
      ]),
    ).toEqual([]);
  });

  it("reads `--context`, `--colour` and `--color` as grep does: their value only joined, so the next word is the pattern", () => {
    // BSD grep takes `--context 2 x f` as the pattern 2 and the files x and f (tried on this Mac): the file after the pattern
    // is checked as the path it is, and before item 287b it was read as the pattern
    expect(
      wrong([
        ["grep --context 2 /Users/fon/.zshenv src/a.ts", "blocked"],
        ["grep --colour always /etc/hosts src/a.ts", "blocked"],
        ["grep --color never ../other/a.ts src/a.ts", "blocked"],
        ["grep --context=2 foo src/a.ts", "alone"],
        ["grep -C 2 /Users/fon/.zshenv src/a.ts", "alone"],
      ]),
    ).toEqual([]);
  });

  it("checks a pattern file named by `-f`, joined or bundled, as the path it is, and refuses a key file wherever it stands", () => {
    expect(
      wrong([
        ["grep -f /Users/fon/notes.txt src", "blocked"],
        ["grep -rf/Users/fon/notes.txt src", "blocked"],
        ["grep --file=../other/p.txt src", "blocked"],
        ["grep -rfpatterns.txt /Users/fon/projects", "blocked"],
        ["grep -A 2 KEY .env", "refused"],
        ["grep --context=2 KEY apps/api/.dev.vars", "refused"],
        ["grep -e KEY -f .env src", "refused"],
        ["grep --label=x -H KEY ~/.aws/credentials", "refused"],
        ["grep -m 1 --include=.env -r KEY .", "refused"],
      ]),
    ).toEqual([]);
  });

  it("takes no option on a Linux machine, whose grep is GNU's and was not read here", () => {
    expect(wrong([["grep foo src", "alone"], ["grep -rn foo src", "ask"], ["egrep -i foo src", "ask"]], "asks_every_time", linux)).toEqual([]);
  });
});

describe("rg (ripgrep 16.0.0, `rg --help`) and ag (not installed here)", () => {
  it("lets the listed options go alone", () => {
    expect(
      wrong([
        ["rg -n foo src", "alone"],
        ["rg -i -g '*.ts' -t ts -T md foo src", "alone"],
        ["rg --hidden --no-ignore -u foo src", "alone"],
        ["rg -C 2 -A1 -B 1 --max-count 3 -j 4 foo src", "alone"],
        ["rg --json --stats --sort path foo src", "alone"],
        ["rg -l --files-without-match foo src", "alone"],
        ["rg -r bar -o foo src/a.ts", "alone"],
        ["rg --type-add 'web:*.{html,css}' -t web foo", "alone"],
        ["rg -f patterns.txt --ignore-file .rgignore src", "alone"],
        ["rg --files src", "alone"],
        ["rg --no-config --no-pre --no-search-zip foo src", "alone"],
        ["rg -e foo -e bar src", "alone"],
      ]),
    ).toEqual([]);
  });

  it("asks for an option that runs a program, reads a list of files, or that it does not list", () => {
    expect(
      wrong([
        ["rg --pre ./decode.sh foo src", "ask"],
        ["rg --pre-glob '*.gz' foo src", "ask"],
        ["rg -z foo src", "ask"],
        ["rg --search-zip foo src", "ask"],
        ["rg --hostname-bin=./x --hyperlink-format=default foo", "ask"],
        ["rg --in=list.txt foo", "ask"],
        ["rg --in0 list.txt foo", "ask"],
        ["rg --definitely-unknown foo", "ask"],
        ["rg -niZ foo src", "ask"],
        ["rg --hidd foo src", "ask"],
      ]),
    ).toEqual([]);
  });

  it("checks every path `--files` lists and every file an option reads, and refuses a key file", () => {
    expect(
      wrong([
        ["rg --files /Users/fon/.config", "blocked"],
        ["rg --files ../other", "blocked"],
        ["rg -f /Users/fon/patterns.txt src", "blocked"],
        ["rg --ignore-file=/Users/fon/.rgignore foo src", "blocked"],
        ["rg -C 2 foo /Users/fon/notes.txt", "blocked"],
        ["rg --hidden -g .env KEY", "refused"],
        ["rg -t ts KEY apps/api/.dev.vars", "refused"],
        ["rg -e KEY -f .env src", "refused"],
      ]),
    ).toEqual([]);
  });

  it("is read from the same list on Linux, where rg is the same program", () => {
    expect(wrong([["rg -n foo src", "alone"], ["rg -z foo src", "ask"]], "asks_every_time", linux)).toEqual([]);
  });

  it("takes no option for ag, which is not installed here", () => {
    expect(wrong([["ag foo src", "alone"], ["ag -i foo src", "ask"], ["ag --pager=less foo", "ask"]])).toEqual([]);
  });
});

describe("sort (sort 2.3-Apple, `man sort`)", () => {
  it("lets the listed options go alone, the value options too", () => {
    expect(
      wrong([
        ["sort src/a.txt", "alone"],
        ["sort -nru src/a.txt", "alone"],
        ["sort -k2,2n -t, src/a.csv", "alone"],
        ["sort -k 2 -t ',' -S 1M --parallel 2 src/a.csv", "alone"],
        ["sort --key=2 --field-separator=, --buffer-size=1M src/a.csv", "alone"],
        ["sort --numeric-sort --reverse --unique --stable src/a.txt", "ask"],
        ["sort -s -b -d -f -i -M -h -g -V -R -z src/a.txt", "alone"],
        ["sort --check src/a.txt", "alone"],
        ["sort --check=quiet src/a.txt", "alone"],
        ["sort -c -m src/a.txt src/b.txt", "alone"],
        ["sort --sort=numeric --batch-size=16 --debug src/a.txt", "alone"],
      ]),
    ).toEqual([]);
  });

  it("asks for an option that writes elsewhere, runs a program, reads a list of files, or that it does not list", () => {
    expect(
      wrong([
        ["sort -T tmp src/a.txt", "ask"],
        ["sort --temporary-directory=tmp src/a.txt", "ask"],
        ["sort --compress-program=gzip src/a.txt", "ask"],
        ["sort --random-source=seed.txt src/a.txt", "ask"],
        ["sort --files0-from=list.txt", "ask"],
        ["sort --definitely-unknown src/a.txt", "ask"],
        ["sort -nQ src/a.txt", "ask"],
        ["sort --out=out.txt src/a.txt", "ask"],
        ["sort --numeric src/a.txt", "ask"],
      ]),
    ).toEqual([]);
  });

  it("reads `-o` and `--output` as the change they are, with the file they write checked as a path", () => {
    expect(misread([["sort -o out.txt src/a.txt", "change"], ["sort -nro out.txt src/a.txt", "change"], ["sort --output=out.txt src/a.txt", "change"], ["sort -oout.txt src/a.txt", "change"]])).toEqual([]);
    expect(
      wrong(
        [
          ["sort -o src/sorted.txt src/a.txt", "alone"],
          ["sort -o /Users/fon/sorted.txt src/a.txt", "blocked"],
          ["sort --output=../sorted.txt src/a.txt", "blocked"],
          ["sort -r -S 1M .env.local", "refused"],
          ["sort -k 2 .env", "refused"],
          ["sort -t, -k2 src/a.txt /Users/fon/b.txt", "blocked"],
        ],
        "edits_and_safe_commands",
      ),
    ).toEqual([]);
  });

  it("takes no option on a Linux machine, whose sort is GNU's", () => {
    expect(wrong([["sort src/a.txt", "alone"], ["sort -n src/a.txt", "ask"], ["sort -o out.txt src/a.txt", "ask"]], "everything_in_project", linux)).toEqual([]);
  });
});

describe("the reads whose listed options write a file (less, more, file), and the ones that write by a second file (uniq, xxd)", () => {
  it("reads less's and more's `-o` and `-O`, and file's `-C`, as changes, and their long forms and unlisted options as asks", () => {
    expect(
      misread([
        ["less -o log.txt src/a.ts", "change"],
        ["less -So log.txt src/a.ts", "change"],
        ["more -Olog.txt src/a.ts", "change"],
        ["file -C", "change"],
        ["file -bC", "change"],
        ["file --compile", "change"],
        ["less --log-file=log.txt src/a.ts", "unknown"],
        ["less --LOG-FILE=log.txt src/a.ts", "unknown"],
        ["file -C -m magic", "unknown"],
        ["file -Cm magic", "unknown"],
        ["less -S src/a.ts", "read"],
        ["file -b src/logo.png", "read"],
      ]),
    ).toEqual([]);
    expect(wrong([["less -o /Users/fon/log.txt src/a.ts", "blocked"], ["less -N .env", "refused"]], "everything_in_project")).toEqual([]);
  });

  it("asks for tree's `-o` and lsof's device cache, which no list has", () => {
    expect(misread([["tree -o out.txt", "unknown"], ["tree -oout.txt", "unknown"], ["lsof -Db", "unknown"], ["lsof -D r", "unknown"], ["tree src", "read"], ["lsof -i :3000", "read"]])).toEqual([]);
  });

  it("counts the second file uniq and xxd write only once their options are on the list", () => {
    expect(
      misread([
        ["uniq a.txt b.txt", "change"],
        ["uniq -c -f 1 a.txt b.txt", "change"],
        ["uniq -D a.txt b.txt", "change"],
        ["xxd -r dump.hex out.bin", "change"],
        ["xxd -c 8 a.bin a.hex", "change"],
        ["uniq -w 3 a.txt b.txt", "unknown"],
        ["uniq -z a.txt b.txt", "unknown"],
        ["xxd -s 8 a.bin a.hex", "unknown"],
        // xxd reads `-cols 8` as `-c 8`, and the list as `-c ols` and a file 8: one more file only ever asks more
        ["xxd -cols 8 a.bin", "change"],
        ["uniq -c a.txt", "read"],
        ["xxd -c 8 a.bin", "read"],
      ]),
    ).toEqual([]);
  });
});

describe("jq (jq 1.7.1-apple, `jq --help`) and yq (not installed here)", () => {
  it("lets jq's listed options go alone, `--arg` and `--argjson` with the name and value each takes", () => {
    expect(
      wrong([
        ["jq . package.json", "alone"],
        ["jq -r .version package.json", "alone"],
        ["jq -nr '1 + 1'", "alone"],
        ["jq -cSe --tab .scripts package.json", "alone"],
        ["jq --indent 4 --sort-keys . package.json", "alone"],
        ["jq --raw-output0 --unbuffered --seq --stream '.' package.json", "alone"],
        ["jq -n --arg env prod '$env'", "alone"],
        ["jq --argjson a 1 --arg b -x '.[$b]' package.json", "alone"],
        ["jq -n --args '$ARGS' a b", "alone"],
        ["jq -- . package.json", "alone"],
      ]),
    ).toEqual([]);
  });

  it("asks for each option the list leaves out, and for any it does not know", () => {
    expect(
      wrong([
        ["jq -f filter.jq package.json", "ask"],
        ["jq --from-file filter.jq package.json", "ask"],
        ["jq -rf filter.jq package.json", "ask"],
        ["jq -L lib -n 'import \"a\" as $a; $a'", "ask"],
        ["jq -Llib -n '1'", "ask"],
        ["jq --slurpfile k more.json '$k' package.json", "ask"],
        ["jq -n --rawfile k notes.txt '$k'", "ask"],
        ["jq --argfile k more.json '$k' package.json", "ask"],
        ["jq -i '.a = 1' package.json", "ask"],
        ["jq -0 . package.json", "ask"],
        ["jq --debug-trace . package.json", "ask"],
        ["jq --definitely-unknown . package.json", "ask"],
        ["jq -nZ '1'", "ask"],
        ["jq --arg=x 1 . package.json", "ask"],
      ]),
    ).toEqual([]);
  });

  it("keeps the environment, module and key-file rules with every listed option", () => {
    expect(misread([["jq -n env", "unknown"], ["jq -nr '$ENV.HOME'", "unknown"], ["jq --arg x 1 -n 'env'", "unknown"], ["jq -n 'import \"k\" as $k; $k'", "unknown"]])).toEqual([]);
    expect(wrong([["jq -r . .env", "refused"], ["jq --arg k 1 . ~/.aws/credentials", "refused"], ["jq --indent 2 . /Users/fon/notes.json", "blocked"], ["jq -n --arg p 1 '$p' ../other.json", "blocked"]])).toEqual([]);
  });

  it("takes no option for yq, so its in-place write, its split files and its filter from a file ask", () => {
    expect(
      wrong([
        ["yq '.a' a.yaml", "alone"],
        ["yq e '.a' a.yaml", "alone"],
        ["yq -i '.a = 1' a.yaml", "ask"],
        ["yq --inplace '.a = 1' a.yaml", "ask"],
        ["yq -s '\"out_\" + $index' a.yaml", "ask"],
        ["yq --split-exp .name a.yaml", "ask"],
        ["yq --from-file expr.yq a.yaml", "ask"],
        ["yq --front-matter=process '.a' a.md", "ask"],
        ["yq -P '.a' a.yaml", "ask"],
        ["yq -o json '.a' a.yaml", "ask"],
        ["yq '.a = strenv(AWS_SECRET_ACCESS_KEY)' a.yaml", "ask"],
      ]),
    ).toEqual([]);
  });
});

describe("export and unset take no option", () => {
  it("asks for any option, and leaves their plain forms as they were", () => {
    expect(
      misread([
        ["export -p", "unknown"],
        ["export -p TZ=UTC", "unknown"],
        ["export -f build", "unknown"],
        ["export -n CI", "unknown"],
        ["export -- CI=1", "unknown"],
        ["unset -f cd", "unknown"],
        ["unset -m 'A*'", "unknown"],
        ["export CI=1", "read"],
        ["unset NODE_ENV", "read"],
        ["echo -n done", "read"],
      ]),
    ).toEqual([]);
  });
});
