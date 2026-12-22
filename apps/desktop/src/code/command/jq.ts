// jq's operands: which words of a jq line are its filter or its files and which are values of its options, the options it
// may have, and what in a jq filter prints the environment.
// Its own file because it is one program's reading, used by `classify` and by gh's `--jq`, which runs a jq of its own.
import { optionsOf, type Known } from "./options";

/** What in a jq (or yq) filter prints the variables set for the program, keys among them, as printenv does: jq's `env` and
 *  `$ENV`, yq's `env(NAME)`, `strenv(NAME)` and `envsubst`, and gojq's `$__prog_args`. A field or a key called env (`.env`,
 *  `{env: 1}`) and jq's own `$env` variable are only names. gh's `--jq` is gojq with the environment loaded (go-gh's
 *  `pkg/jq`, `WithEnvironLoader`, in gh 2.103.3), so it is read with the same words (item 234). */
const PRINTS_ENV = /(?:^|[^.\w$])(?:env|strenv|envsubst)\b(?!\s*:)|\$ENV\b|\$__prog_args\b/;

export const printsEnv = (filter: string) => PRINTS_ENV.test(filter);

/** jq's operands (and yq's, which takes jq's options): `--arg`, `--argjson`, `--slurpfile` and `--rawfile` each take a name and
 *  then a value, where its other options with a value take one. Read as one-value options, `--arg x 1 '<filter>'` made `1` the
 *  filter and left the real filter unread. */
export const JQ_TWO_VALUES = new Set(["--arg", "--argjson", "--slurpfile", "--rawfile"]);

export const JQ_ONE_VALUE = new Set(["--indent", "-L", "--library-path", "--seq-prefix", "--stream-errors-to"]);

// ---- the options jq may have (item 287b) ------------------------------------------------------------------------------
//
// jq 1.7.1-apple, as macOS 27.3 has it (`jq --help`). Its parser reads every letter of a short option as an option of its
// own and stops at any it does not know, and reads a long one only as written, never joined to its value by `=`. Left out,
// so they ask: `-f` and `--from-file` (the filter comes from a file, which no word shows), `-L` (a folder its modules are
// read from), `--slurpfile` and `--rawfile` (a file read into a variable), and the options it takes that `--help` does not
// list (`-0`, `--debug-dump-disasm`, `--debug-trace`, each tried on that Mac). It refuses `--argfile`, `--run-tests` and
// `--indent=2` as unknown options. yq is not installed on that Mac, so it has no list and takes no option at all.
const JQ_OPTIONS: Known = {
  flags: [
    "-n --null-input -R --raw-input -s --slurp -c --compact-output -r --raw-output --raw-output0 -j --join-output -a",
    "--ascii-output -S --sort-keys -C --color-output -M --monochrome-output --tab --unbuffered --stream --stream-errors",
    "--seq --args --jsonargs -e --exit-status -V --version --build-configuration -h --help",
  ].join(" "),
  values: "--indent",
  literal: true,
};

/** jq's options that take a name and then a value, the value only text the filter reads: they are stepped over before the
 *  rest is read with the list, since the list reads an option with one value. */
const JQ_NAMED = new Set(["--arg", "--argjson"]);

/** Whether every option of a jq or yq line is on its program's list (item 287b): jq's, with `--arg` and `--argjson`
 *  stepped over with the name and value each takes, and yq's, which has none. */
export function jqOptions(words: readonly string[], name: string): boolean {
  if (name !== "jq") return optionsOf({ literal: true }, words.slice(1)) === null;
  const rest: string[] = [];
  for (let i = 1; i < words.length; i++) {
    if (words[i] === "--") {
      rest.push(...words.slice(i));
      break;
    }
    if (JQ_NAMED.has(words[i])) i += 2;
    else rest.push(words[i]);
  }
  return optionsOf(JQ_OPTIONS, rest) === null;
}

export function jqOperands(words: string[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === "--") {
      for (let j = i + 1; j < words.length; j++) out.push(j);
      break;
    }
    if (w.startsWith("-") && w !== "-") {
      if (JQ_TWO_VALUES.has(w)) i += 2;
      else if (JQ_ONE_VALUE.has(w)) i++;
      continue;
    }
    out.push(i);
  }
  return out;
}
