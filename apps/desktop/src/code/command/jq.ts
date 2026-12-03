// jq's operands: which words of a jq line are its filter or its files and which are values of its options, and what in a
// jq filter prints the environment.
// Its own file because it is one program's reading, used by `classify` and by gh's `--jq`, which runs a jq of its own.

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
