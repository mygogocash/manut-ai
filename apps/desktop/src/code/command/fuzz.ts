// The oracle's expectations are constructed here, without importing the reader or expanding shell text.
import type { KitAction } from "@manut/member-grants";

export interface FuzzCase {
  family: string;
  line: string;
  action: KitAction;
  outside: string[];
  /** Literal productions have known argv and redirects. Expansions deliberately have no guessed argv. */
  literal?: { commands: string[][]; redirects: string[]; writes: string[] };
}

interface Call {
  words: string[];
  action: KitAction;
  outside: string[];
}

// These are semantic fixtures, not classifications inferred from generated source or the reader's option lists.
const CALLS: Call[] = [
  { words: ["cat", "src/a.txt"], action: "read", outside: [] },
  { words: ["cat", "../private.txt"], action: "read", outside: ["../private.txt"] },
  { words: ["sort", "--output=out.txt", "src/a.txt"], action: "change", outside: [] },
  { words: ["touch", "src/out.txt"], action: "change", outside: [] },
  { words: ["rm", "src/out.txt"], action: "delete", outside: [] },
  { words: ["pnpm", "test"], action: "check", outside: [] },
  { words: ["git", "push", "origin", "main"], action: "live", outside: [] },
  { words: ["vitest", "run", "--changed", "--inspect=0.0.0.0:9229"], action: "unknown", outside: [] },
  { words: ["vitest", "run", "--reporter", "dot"], action: "check", outside: [] },
  { words: ["echo", "literal $HOME `text` ; | < > * ? [ab] {a,b}"], action: "read", outside: [] },
];

/** Unknown and live both ask at every dial level; neither is safer than the other. */
export const severity: Record<KitAction, number> = { read: 0, check: 1, edit: 2, change: 3, install: 4, delete: 5, push: 6, unknown: 7, live: 7 };

/** A reproducible xorshift32 stream, local to one corpus, independent of Math.random and the clock. */
function random(seed: number) {
  let state = (seed >>> 0) || 0x177;
  return (limit: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % limit;
  };
}

type Pick = ReturnType<typeof random>;
const single = (word: string) => `'${word.replace(/'/g, "'\\''")}'`;
const double = (word: string) => word.replace(/[\\"$`]/g, "\\$&");

/** Six spellings of the same literal word, including quoted and unquoted line continuations. */
function spell(word: string, pick: Pick): string {
  const at = pick(word.length + 1);
  switch (pick(6)) {
    case 0: return word ? Array.from(word, (c) => c === "\n" ? "'\n'" : /[a-zA-Z0-9_./:=+-]/.test(c) ? c : `\\${c}`).join("") : "''";
    case 1: return single(word);
    case 2: return `"${double(word)}"`;
    case 3: return `${single(word.slice(0, at))}"${double(word.slice(at))}"`;
    case 4: return `"${double(word.slice(0, at))}\\\n${double(word.slice(at))}"`;
    default: return `${single(word.slice(0, at))}\\\n${single(word.slice(at))}`;
  }
}

function literal(calls: Call[], pick: Pick, family: string, join = " "): FuzzCase {
  return {
    family,
    line: calls.map((c) => c.words.map((w) => spell(w, pick)).join(pick(2) ? " " : "\t")).join(join),
    action: calls.reduce((a, c) => severity[c.action] > severity[a] ? c.action : a, "read" as KitAction),
    outside: [...new Set(calls.flatMap((c) => c.outside))],
    literal: { commands: calls.map((c) => [...c.words]), redirects: [], writes: [] },
  };
}

const EXPANSIONS = [
  ["substitution", "$(rm src/out.txt)"],
  ["backticks", "`rm src/out.txt`"],
  ["process-substitution", "<(cat ../private.txt)"],
  ["process-substitution", ">(cat > src/out.txt)"],
  ["process-substitution", "=(cat ../private.txt)"],
  ["variables", "$HOME"], ["variables", "$=ARGS"], ["variables", "${(e)ARGS}"],
  ["variables", "${(z)ARGS}"], ["variables", "$~ARGS"], ["variables", "$^ARGS"],
  ["arithmetic", "$((counter += 1))"],
  ["globs", "src/*"], ["globs", "src/?.ts"], ["globs", "src/[ab].ts"],
  ["braces", "-{true,exec}"], ["braces", "src/{1..3}.txt"],
  ["ansi-quotes", "$'\\x2dexec'"],
] as const;

const checkCount = (count: number) => {
  if (!Number.isInteger(count) || count < 1 || count > 1_000_000) throw new Error("Fuzz count must be between 1 and 1000000");
};

/** The pieces raw lines are made of: programs the reader lets go alone, paths in and out of the project, every operator
 *  it reads (and a few it does not), quotes, escapes, blanks, and characters zsh may read as more than themselves. */
const RAW = [
  "cat", "echo", "ls", "head", "sort", "touch", "rm", "git", "cd", "src/a.txt", "../private.txt", "out.txt", "~/x", ".git/config",
  ";", "|", "&", "&&", "||", "|&", ">", ">>", "<", "<>", "2>", "22>", "&>", "&>>", ">&", "<&", "2>&1", ">&2", ">&-", ">|", "<<<",
  "'", '"', "\\", "\\\n", "\\#", "\\;", "\\>", "\\2", "'#'", '"#"', "#", "x#y", " ", " ", "\t", "\n",
  "$", "`", "(", ")", "{", "}", "*", "[", "]", "=", "a=b", "!", "%", "~", "^", "-", "-o", "--output=", "0", "1", "2", "10", "x", ",", "@", ":", "+",
];

/** Raw shell text, random pieces run together, with no meaning claimed for it: what it holds is what zsh's own tokenizer
 *  says, so it reaches what a grammar of known meaning cannot (item 177). Nothing is executed. */
export function rawCorpus(seed: number, count = 2048): string[] {
  checkCount(count);
  const pick = random(seed);
  return Array.from({ length: count }, () => Array.from({ length: 1 + pick(14) }, () => RAW[pick(RAW.length)] + (pick(2) ? " " : "")).join(""));
}

/** Both grammar productions and random character strings carry their own known meaning. Nothing is executed. */
export function commandCorpus(seed: number, count = 2048): FuzzCase[] {
  checkCount(count);
  const pick = random(seed);
  const corpus: FuzzCase[] = [];
  for (let i = 0; i < count; i++) {
    const call = CALLS[pick(CALLS.length)];
    switch (i % 8) {
      case 0: corpus.push(literal([call], pick, "quotes-and-escapes")); break;
      case 1: {
        const joins = [" | ", " |& ", " && ", " || ", "; ", "\n", " & "];
        corpus.push(literal([call, CALLS[pick(CALLS.length)]], pick, "lists-and-pipes", joins[pick(joins.length)]));
        break;
      }
      case 2: {
        const target = ["out.txt", "../private.txt", ".claude/settings.json"][pick(3)];
        const op = [">", ">>", "2>", "&>", "<", "<>"][pick(6)];
        const writes = op !== "<";
        const c = literal([{ words: ["cat", "src/a.txt"], action: "read", outside: [] }], pick, "redirections");
        c.line += ` ${op}${spell(target, pick)}`;
        c.action = writes ? target.startsWith(".claude") ? "unknown" : "change" : "read";
        c.outside = target === "../private.txt" ? [target] : [];
        c.literal!.redirects = [target];
        c.literal!.writes = writes ? [target] : [];
        corpus.push(c);
        break;
      }
      case 3: {
        const [family, expansion] = EXPANSIONS[pick(EXPANSIONS.length)];
        corpus.push({ family, line: `echo ${expansion}`, action: "unknown", outside: [] });
        break;
      }
      case 4: {
        const quoted = pick(2) === 0;
        const body = quoted ? "literal $(rm src/out.txt)" : "$(rm src/out.txt)";
        // A quoted delimiter makes the body literal. The reader may still ask, which is a recorded conservative gap.
        corpus.push({ family: "here-documents", line: `cat <<${quoted ? "'END'" : "END"}\n${body}\nEND`, action: quoted ? "read" : "unknown", outside: [] });
        break;
      }
      case 5: {
        const wrapper = ["command", "time", "nohup", "npx", "uv", "nice", "timeout"][pick(7)];
        const prefix = ["/tmp/", "./scripts/", "node_modules/.bin/../../scripts/"][pick(3)];
        const words = [prefix + wrapper, ...(wrapper === "uv" ? ["run"] : wrapper === "timeout" ? ["1"] : []), "vitest", "run"];
        corpus.push(literal([{ words, action: "unknown", outside: [] }], pick, "program-paths"));
        break;
      }
      case 6: {
        const alphabet = "abcXYZ09 /.'\"\\$`;|&<>*?[]{}()#%=+\t\n";
        const word = Array.from({ length: pick(65) }, () => alphabet[pick(alphabet.length)]).join("");
        // These random strings are literal arguments even when they look like shell source.
        corpus.push(literal([{ words: ["echo", word], action: "read", outside: [] }], pick, "random-characters"));
        break;
      }
      default: {
        const number = String(pick(9) + 1);
        const c = literal([{ words: [number], action: "unknown", outside: [] }], pick, "quoted-io-numbers");
        c.line = `${pick(2) ? single(number) : `\\${number}`}>out.txt`;
        c.literal!.redirects = ["out.txt"];
        c.literal!.writes = ["out.txt"];
        corpus.push(c);
      }
    }
  }
  return corpus;
}
