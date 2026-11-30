import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCommand } from "./command";
import { commandCorpus, rawCorpus, severity, type FuzzCase } from "./command/fuzz";
import { lex } from "./command/shell";

const where = { cwd: "/project", root: "/project", home: "/home/person", branch: "kit/fuzz" };
const seed = 0x177c0de;
const count = Number(process.env.MANUT_COMMAND_FUZZ_COUNT ?? 2048);
const corpus = commandCorpus(seed, count);
const raw = rawCorpus(seed, count);
const script = fileURLToPath(new URL("./command/fuzz-oracle.zsh", import.meta.url));
const zsh = "/bin/zsh";
/** The default run fits vitest's five seconds; a person's longer run gets a millisecond for each command. */
const slow = Math.max(10_000, count);

interface Tokens { raw: string[]; words: string[] }

/** A simple command as both sides read it: what joins it to the one before, its words, its redirects' targets and the
 *  targets it writes. */
interface Cmd { sep: string; words: string[]; redirects: string[]; writes: string[] }

/** Each input is an argument to a checked-in script. No shell option, script source or environment comes from it. */
function tokenize(lines: string[]): Tokens[] {
  const results: Tokens[] = [];
  for (let i = 0; i < lines.length; i += 64) {
    const batch = lines.slice(i, i + 64);
    if (batch.some((s) => s.includes("\0") || s.length > 10_000)) throw new Error("Oracle input is not a bounded shell argument");
    const fields = execFileSync(zsh, ["-f", script, ...batch], {
      env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, timeout: 5000, maxBuffer: 8 * 1024 * 1024,
    }).toString().split("\0");
    expect(fields.pop()).toBe("");
    let offset = 0;
    for (const _line of batch) {
      const n = Number(fields[offset++]);
      expect(Number.isInteger(n) && n >= 0 && offset + 2 * n <= fields.length).toBe(true);
      results.push({ raw: fields.slice(offset, offset + n), words: fields.slice(offset + n, offset + 2 * n) });
      offset += 2 * n;
    }
    expect(offset).toBe(fields.length);
  }
  return results;
}

/** zsh's separators, as the reader names them: `|&` is a pipe, and `&!` and `&|` run in the background as `&` does. */
const SEPARATORS = new Map([[";", ";"], ["&&", "&&"], ["||", "||"], ["|", "|"], ["|&", "|"], ["&", "&"], ["&!", "&"], ["&|", "&"]]);

/** zsh's tokens as simple commands, by their quotedness in the raw tokens: an operator is one only unquoted. Null for
 *  anything this adapter does not follow, so that nothing it does not know is compared: an operator other than the
 *  separators and redirects below (`<<<`, `>!`, `;;`, `(`), a brace zsh reads as one, a redirect with no word after it,
 *  a separator with no command before it or at the end where it leaves the line unfinished, and a backslash at the very
 *  end, after which zsh hands on an empty word and bash nothing (recorded in docs/decisions/177-command-fuzzer.md). */
function zshCommands(tokens: Tokens): Cmd[] | null {
  if (tokens.raw.length === 1 && tokens.raw[0] === "") return [];
  const cmds: Cmd[] = [];
  let cur: Cmd = { sep: "start", words: [], redirects: [], writes: [] };
  for (let i = 0; i < tokens.raw.length; i++) {
    const r = tokens.raw[i];
    const next = tokens.raw[i + 1];
    const operator = (t: string | undefined) => t !== undefined && /^[0-9]?[<>&|;()][<>&|;()!-]*$/.test(t);
    const sep = SEPARATORS.get(r);
    if (sep !== undefined) {
      if (!cur.words.length && !cur.redirects.length) return null;
      cmds.push(cur);
      cur = { sep, words: [], redirects: [], writes: [] };
      continue;
    }
    // zsh takes one digit before a redirect as the stream's number; more digits are a word of their own
    const file = /^[0-9]?(>|>>|>\||<|<>)$|^&>>?$/.exec(r);
    const copy = /^[0-9]?(>&|<&)$/.exec(r);
    if (file || copy) {
      if (next === undefined || operator(next)) return null;
      const target = tokens.words[++i];
      // `>&2`, `<&0`, `>&-`: a copy of another stream, or one closed; any other word after `>&` is a file it writes both
      // streams into
      if (copy && /^([0-9]+-?|-)$/.test(target)) continue;
      if (copy && copy[1] === "<&") return null;
      cur.redirects.push(target);
      if (!file || file[1] !== "<") cur.writes.push(target);
      continue;
    }
    if (operator(r) || r === "{" || r === "}" || r === "\\") return null;
    cur.words.push(tokens.words[i]);
  }
  if (cur.words.length || cur.redirects.length) cmds.push(cur);
  else if (cur.sep !== "start" && cur.sep !== ";" && cur.sep !== "&") return null;
  return cmds;
}

/** The construction's form of a literal production: every command's words, and the line's redirects and writes. */
const flat = (cmds: Cmd[]): NonNullable<FuzzCase["literal"]> => ({
  commands: cmds.map((c) => c.words), redirects: cmds.flatMap((c) => c.redirects), writes: cmds.flatMap((c) => c.writes),
});

function readerLiteral(line: string) {
  const parsed = lex(line);
  return { commands: parsed.cmds.map((c) => c.words), redirects: parsed.cmds.flatMap((c) => c.redirects), writes: parsed.cmds.flatMap((c) => c.writes) };
}

describe("item 177: deterministic command differential fuzzer", () => {
  it("replays seeds, changes with a different seed, and covers every production", () => {
    expect(commandCorpus(seed, 128)).toEqual(commandCorpus(seed, 128));
    expect(commandCorpus(seed + 1, 128)).not.toEqual(commandCorpus(seed, 128));
    expect(rawCorpus(seed, 128)).toEqual(rawCorpus(seed, 128));
    expect(rawCorpus(seed + 1, 128)).not.toEqual(rawCorpus(seed, 128));
    expect([...new Set(commandCorpus(seed).map((c) => c.family))].sort()).toEqual([
      "ansi-quotes", "arithmetic", "backticks", "braces", "globs", "here-documents", "lists-and-pipes", "process-substitution",
      "program-paths", "quoted-io-numbers", "quotes-and-escapes", "random-characters", "redirections", "substitution", "variables",
    ]);
    expect(() => commandCorpus(seed, NaN)).toThrow();
    expect(() => rawCorpus(seed, 0)).toThrow();
  });

  it(`checks seed ${seed}, ${corpus.length} constructed commands, with no safer verdict or missing outside path`, () => {
    const unsafe: unknown[] = [];
    for (const c of corpus) {
      const read = readCommand(c.line, where);
      const asks = severity[read.action] >= severity.unknown;
      if (severity[read.action] < severity[c.action] || c.outside.some((p) => !read.outside.includes(p)))
        unsafe.push({ family: c.family, line: c.line, expected: c.action, outside: c.outside, got: read.action, gotOutside: read.outside });
      // A lexical disagreement can hide programs or paths even when today's verdict happens to be the same.
      if (c.literal && !asks && !lex(c.line).opaque && JSON.stringify(readerLiteral(c.line)) !== JSON.stringify(c.literal))
        unsafe.push({ family: c.family, line: c.line, expectedLiteral: c.literal, gotLiteral: readerLiteral(c.line) });
    }
    expect({ count: unsafe.length, first: unsafe.slice(0, 12) }).toEqual({ count: 0, first: [] });
  }, slow);

  it.skipIf(!existsSync(zsh))(`compares the literal corpus's programs, paths and words with zsh's tokenizer`, () => {
    const literals = corpus.filter((c) => c.literal);
    const tokens = tokenize(literals.map((c) => c.line));
    for (let i = 0; i < literals.length; i++) {
      // This also audits the generator independently of the reader, so a bad production cannot invent ground truth.
      const read = zshCommands(tokens[i]);
      expect({ line: literals[i].line, literal: read && flat(read) }).toEqual({ line: literals[i].line, literal: literals[i].literal });
    }
  }, slow);

  it.skipIf(!existsSync(zsh))(`reads ${raw.length} raw random lines as zsh's tokenizer does, wherever the reader lets one go alone`, () => {
    const tokens = tokenize(raw);
    const unsafe: unknown[] = [];
    let compared = 0;
    for (let i = 0; i < raw.length; i++) {
      // A line the reader cannot read in advance, or one that asks at every level, is safe whatever zsh makes of it.
      const lexed = lex(raw[i]);
      if (lexed.opaque || severity[readCommand(raw[i], where).action] >= severity.unknown) continue;
      const theirs = zshCommands(tokens[i]);
      if (theirs === null) continue;
      compared++;
      const ours = lexed.cmds.map(({ sep, words, redirects, writes }): Cmd => ({ sep, words, redirects, writes }));
      if (JSON.stringify(ours) !== JSON.stringify(theirs)) unsafe.push({ line: raw[i], reader: ours, zsh: theirs });
    }
    // Enough lines are compared for the run to mean something: an adapter that refused everything would pass.
    expect(compared).toBeGreaterThan(raw.length / 50);
    expect({ count: unsafe.length, first: unsafe.slice(0, 12) }).toEqual({ count: 0, first: [] });
  }, slow);

  it.skipIf(!existsSync(zsh))("keeps hostile expansions, redirections, printf formats and shell definitions inert", () => {
    const dir = mkdtempSync(join(tmpdir(), "manut-177-oracle-"));
    const marker = join(dir, "executed");
    const payload = `touch ${marker}`;
    const lines = [
      // an argument that reads as zsh's own option comes after the script's name, so it is only data too
      "-c", payload, `echo $(${payload})`, `echo \`${payload}\``, `cat <(${payload})`, `cat >(${payload})`, `cat =(${payload})`,
      `echo $((x[$(${payload})] += 1))`, `echo \${(e):-\$(${payload})}`, `echo \${(P):-\$(${payload})}`,
      `echo %n %s %b '$(touch ${marker})'`, `echo >${marker}`, `f() { ${payload}; }; f`,
      `cat <<END\n$(${payload})\nEND`, `echo $HOME * \${(e)ARGS} \${(z)ARGS}`, `echo \${(%):-%F{red}}`,
    ];
    try {
      const tokens = tokenize(lines);
      expect(tokens).toHaveLength(lines.length);
      expect(tokens[0].words).toEqual(["-c"]);
      expect(tokens[2].words).toContain(`$(${payload})`);
      expect(tokens[3].words).toContain(`\`${payload}\``);
      expect(tokens.at(-2)!.words).toContain("$HOME");
      expect(existsSync(marker)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
