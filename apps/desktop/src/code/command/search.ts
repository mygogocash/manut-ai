// grep, rg and ag: the options each takes harmlessly (item 287b), which words are the pattern, and which name a file it reads.
// Its own file because it is one family's reading.
import { optionNames, optionsOf, type Known } from "./options";
import { say, unknownProgram, v, type Verdict } from "./verdict";

// ---- the searches' options (item 287b) ----------------------------------------------------------------------------------
//
// The owner answered on 6 Dec 2026 that only listed options go without an ask (item 287, item 112's question). Until item
// 287b a search went alone with any option but the few its reading looked for (`rg --pre`, `--pre-glob`, `--hostname-bin`),
// so each is now read from a list taken from its own documentation on this Mac (macOS 27.3): BSD grep 2.6.0-FreeBSD's
// `man grep`, which egrep and fgrep share, and ripgrep 16.0.0's `rg --help`. Which options take their value only when it is
// joined was tried on this Mac rather than read: grep's `--context`, `--colour` and `--color` take the next word as the
// pattern, not as their value, though the manual writes `--context=num`. Left out, so they ask: rg's `--pre`, `--pre-glob`
// and `--hostname-bin`, which run a program; its `-z` (`--search-zip`), which runs the decompression programs on the PATH;
// and its `--in` and `--in0`, which read the files to search from a file that no path check reaches. grep decompresses with
// `-J`, `-M`, `-X` and `-Z` inside itself (it links libbz2, liblzma and libz), so those run nothing. ag is not installed
// here, so nothing was read for it and it takes no option, as tree and fd did in item 287. A GNU system (`where.gnu`) has
// no list for grep, whose GNU options were not read here, so there every option of grep's asks; rg is the same program
// there and keeps its list.

const SEARCH_OPTIONS: Record<string, Known> = {
  grep: {
    flags: [
      "-a --text -b --byte-offset -c --count -E --extended-regexp -F --fixed-strings -G --basic-regexp -H -h --no-filename",
      "--help -I -i --ignore-case -J --bz2decompress -L --files-without-match -l --files-with-matches --mmap -M --lzma -n",
      "--line-number --null -O -o --only-matching -p -q --quiet --silent -R -r --recursive -S -s --no-messages -U --binary -u",
      "-V --version -v --invert-match -w --word-regexp -x --line-regexp -y -z --null-data -X --xz -Z --decompress",
      "--line-buffered",
    ].join(" "),
    values: [
      "-A --after-context -B --before-context -C -D --devices -d --directories -e --regexp --exclude --exclude-dir -f --file",
      "--include --include-dir --label -m --max-count --binary-files",
    ].join(" "),
    optional: "--context --colour --color",
  },
  rg: {
    flags: [
      "-s --case-sensitive --crlf -F --fixed-strings -i --ignore-case -v --invert-match -x --line-regexp --mmap -U --multiline",
      "--multiline-dotall --no-unicode --null-data -P --pcre2 -S --smart-case --stop-on-nonmatch -a --text -w --word-regexp",
      "--auto-hybrid-regex --no-pcre2-unicode --binary -L --follow --glob-case-insensitive -. --hidden",
      "--ignore-file-case-insensitive --no-ignore --no-ignore-dot --no-ignore-exclude --no-ignore-files --no-ignore-global",
      "--no-ignore-parent --no-ignore-vcs --no-require-git --one-file-system -u --unrestricted --block-buffered -b",
      "--byte-offset --column --heading -h --help --include-zero --line-buffered -n --line-number -N --no-line-number",
      "--max-columns-preview -0 --null -o --only-matching --passthru -p --pretty -q --quiet --trim --vimgrep -H",
      "--with-filename -I --no-filename --sort-files -c --count --count-matches -l --files-with-matches --files-without-match",
      "--json --debug --no-ignore-messages --no-messages --stats --trace --files --no-config --pcre2-version --type-list -V",
      "--version",
      // the `--no-` forms its help names, each of which turns one of the above off
      "--no-auto-hybrid-regex --no-binary --no-block-buffered --no-byte-offset --no-column --no-context-separator --no-crlf",
      "--no-encoding --no-fixed-strings --no-follow --no-glob-case-insensitive --no-heading --no-hidden",
      "--no-ignore-file-case-insensitive --no-include-zero --no-invert-match --no-json --no-line-buffered",
      "--no-max-columns-preview --no-mmap --no-multiline --no-multiline-dotall --no-one-file-system --no-pcre2 --no-pre",
      "--no-search-zip --no-sort-files --no-stats --no-text --no-trim",
    ].join(" "),
    values: [
      "-e --regexp -f --file --dfa-size-limit -E --encoding --engine --max-bytes -m --max-count --regex-size-limit -j",
      "--threads -g --glob -G --glob-not --iglob --ignore-file -d --max-depth --max-filesize -t --type -T --type-not",
      "--type-add --type-clear -A --after-context -B --before-context --color --colors -C --context --context-separator",
      "--field-context-separator --field-match-separator --hyperlink-format -M --max-columns --path-separator -r --replace",
      "--sort --sortr --generate",
    ].join(" "),
  },
};

/** The value options that name a file the search reads (a file of patterns, a file of globs to leave out): their value is
 *  checked as a path. Every other value is text (a pattern, a glob, a number, a name), which names no file. */
const READS_FILE = optionNames("-f --file --ignore-file");

/** The options that give the pattern, so that no operand is one. */
const GIVES_PATTERN = optionNames("-e --regexp -f --file");

/** grep, egrep, fgrep, rg and ag, read from their lists (item 287b): any option not on its program's list asks, as one nobody
 *  has read may run a program, write, or read what the words do not show. The first operand is the pattern, unless an
 *  option gave one or rg only lists files (`--files`), and every other operand is a path the search reads. `gnu` says the
 *  machine's grep is GNU's. */
export function search(words: string[], gnu = false): Verdict {
  const name = words[0].split(/[\\/]/).pop() ?? words[0];
  const key = name === "rg" ? "rg" : name === "ag" ? "ag" : gnu ? "grep (GNU)" : "grep";
  const text = new Set<number>();
  const ops: number[] = [];
  let given = false;
  const known = optionsOf(
    { ...SEARCH_OPTIONS[key], literal: true },
    words.slice(1),
    false,
    (option, _value, at) => {
      if (GIVES_PATTERN.has(option)) given = true;
      // the words are counted from the program, one more than `optionsOf` counts them
      if (at >= 0 && !READS_FILE.has(option)) text.add(at + 1);
    },
    (_word, at) => ops.push(at + 1),
  );
  if (known !== null) return unknownProgram(name);
  // rg reads its options anywhere among the operands, up to `--`: `rg /abs --files` lists /abs, and has no pattern
  const end = words.indexOf("--");
  const files = key === "rg" && words.slice(1, end < 0 ? undefined : end).includes("--files");
  if (!given && !files && ops.length) text.add(ops[0]);
  return v("read", say("kit.say.read"), undefined, { text });
}
