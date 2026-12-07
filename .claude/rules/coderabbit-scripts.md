---
paths:
  - "**/*.sh"
  - "**/*.py"
  - "**/*.mjs"
  - ".github/**"
  - ".claude/skills/**"
---

# Scripts and CI: what CodeRabbit flags here

These add to `coderabbit-standard.md` for shell, Python and Node scripts, the workflows and the skills' scripts (75
findings, 26 of them on one skills pull request).

- Start a shell script with `set -euo pipefail` where its callers allow it, and check the exit status of every command
  that matters (`gh`, `sed`, a write). Stop with a message; never report success after a failure.
- Quote every variable. Build commands as arrays. When text goes into a generated command, a `sed` expression or a
  brief, quote it for that context (`printf '%q'`, a single-quote escaper, or a JSON encoder).
- Read lines with `while IFS= read -r line || [ -n "$line" ]`, so a last line without a newline is read.
- Refuse a state folder or file that is a symlink, or that the user does not own, before reading or writing it. Strip a
  trailing slash before taking a basename. Write kept records to a temporary file in the same folder, then `mv`.
- Page `gh` listings (`--paginate`) and treat a failed read as a failure, never as an empty list or a partial one.
- Mark launchers executable in Git, and put each script's tests where `pnpm test` runs them.
- macOS has bash 3.2: no associative arrays and no `mapfile`.
