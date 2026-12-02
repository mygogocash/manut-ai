# Item 177's oracle: zsh's own tokenizer reads each generated command, and nothing in it is ever run or expanded.
# The generated strings arrive only as positional arguments to this fixed script (zsh -f <this file> <line>...), never as
# shell source. Every expansion below is quoted, so no word is split, globbed or substituted again.
# emulate -R resets every option to zsh's defaults, so nothing /etc/zshenv sets changes how a line is read.
emulate -R zsh
for sample in "$@"; do
  # (Z+C+) splits the value into words with the shell's lexer, comments removed; (Q) then removes one level of quotes.
  # Neither runs, substitutes or expands the text (man zshexpn, Parameter Expansion Flags).
  tokens=("${(@Z+C+)sample}")
  # Only %s consumes input, so even arithmetic-looking text and percent escapes stay data.
  printf '%s\0' "${#tokens}" "${tokens[@]}" "${(@Q)tokens}"
done
