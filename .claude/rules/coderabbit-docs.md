---
paths:
  - "docs/**/*.md"
  - "**/README.md"
---

# Docs, decisions and the plan: what CodeRabbit flags here

These add to `coderabbit-standard.md` for the docs (153 findings on docs that no longer matched the code, and 69 on plan
and backlog rows).

- Write a guarantee with its exceptions in the same sentence. Before writing "every", "never", "all" or "nothing", find
  the cap, the timeout and the refusal in the code.
- Describe what the code observes: "authorised", not "sent"; "was not confirmed", not "nothing changed".
- For an undo or rollback in a decision, list what it touches (imports, tests, fixtures), and follow it once to check it.
- A plan row has exactly four cells. Marking a row done moves every part left over into a new open row in the same
  commit, because the backlog is written only from open rows. Run `python3 .claude/skills/lead-merge/scripts/backlog.py`
  before committing, and see that the row appears. A row that depends on another names it.
- In a Markdown table, count each row's cells and escape a pipe inside a cell.
