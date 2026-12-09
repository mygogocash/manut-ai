---
name: coderabbit-standard
description: How CodeRabbit reviews Manut AI and the rules that answer what it flags - refresh the study of its findings, measure review rounds per pull request, and keep .claude/rules/coderabbit-*.md in step. Use when CodeRabbit keeps raising the same kind of finding, when a fixer brief needs the pattern behind a finding, or every fifty merged pull requests or so to refresh the rules.
---

# CodeRabbit's standard, learned from its own findings

CodeRabbit is the only reviewer here (the owner, 4 and 5 Dec 2026). The owner asked on 6 Dec to learn how it reviews,
so code is written to its standard and passes in fewer rounds. This skill is how that study is done and kept current.
It is not a review: it reads CodeRabbit's past findings and turns them into rules for writing code.

## How CodeRabbit reviews (its docs, read 6 Dec 2026)

- **What it reads.** Each review runs in a sandbox with the whole repository. It reads the diff, the code around it,
  linked issues, its learnings, and the repository's guideline files. By default those are `CLAUDE.md`, `AGENTS.md`,
  `.cursorrules` and `.claude/rules/**/*.md`, so the rules in `.claude/rules/` steer its review as well as our writing.
- **Tools.** It runs about fifty linters and scanners (ESLint, Biome, Oxlint, ShellCheck, markdownlint, actionlint,
  Semgrep, ast-grep, a secrets scanner and more), all enabled by default, and passes their findings to its model as
  hints.
- **Rounds.** A new pull request gets a full review, and each push gets an incremental review of what changed. A fix
  that leaves a sibling of the same mistake draws the sibling in the next round.
- **Labels.** Severity is Critical, Major, Minor, Trivial or Info. The category is one of Functional Correctness, Data
  Integrity & Integration, Stability & Availability, Security & Privacy, Performance & Scalability, or Maintainability &
  Code Quality. The effort is Quick win or Heavy lift. A security finding adds a kind (such as Sensitive Data Exposure),
  its reachability and a CWE.
- **Learnings.** A reply that mentions `@coderabbitai` and explains a preference can become a learning, which it loads
  before later comments. Path instructions outrank learnings, and the guideline files are for formal standards.
- **Config.** `.coderabbit.yaml` here only turns on reviews of drafts into `alpha`, and uses the default profile,
  `chill`. Its other keys (`reviews.path_instructions`, `reviews.tools`, `reviews.pre_merge_checks`,
  `knowledge_base.code_guidelines`) are documented at https://docs.coderabbit.ai/reference/configuration.
- **CLI.** `coderabbit review` reviews local changes before a push. It needs a CodeRabbit login, and usage-based billing
  can charge for reviews past the plan's limits, so whether to use it is the owner's call.

## What it flags here (6 Dec 2026)

There were 2,230 inline findings on 212 pull requests: 1,637 Minor, 592 Major and 1 Critical. 1,282 of them were in
`apps/desktop`. Only 198 were answered without a change, so CodeRabbit is nearly always right here. A pull request had
a median of **3 review rounds with findings** (reviews that raised at least one), and 90 of the 222 it wrote on had four
or more. The count does not look for a later clean review, and open pull requests are in it. Ten pull
requests held 23% of all findings, and those were the largest.

The 18 root causes and their counts are in `reference/study-2026-12-06.md`. The rules that answer them are in
`.claude/rules/`. `coderabbit-standard.md` loads in every session. The area files load when their files are open: `-ui` for
the screens, `-rust`, `-api`, `-scripts` and `-docs`. The ten general rules cover 79% of the findings.

## Refreshing the study

1. Pull the findings and count them:
   ```bash
   S=.claude/skills/coderabbit-standard/scripts
   python3 $S/cr-pull.py /tmp/lead-cc/cr-study/all.jsonl --max 400 &&
     python3 $S/cr-stats.py /tmp/lead-cc/cr-study/all.jsonl --tsv /tmp/lead-cc/cr-study/dataset.tsv
   ```
   Both write through `cr_safe.py`. It makes a missing folder private, refuses a folder or file that is a link or not
   yours, and replaces the file only when the read succeeded. A failed pull exits nonzero and leaves the previous file
   whole, and the `&&` stops the count from running on it. `cr-pull.py --merged --since <time> --max 60` reads only
   merged pull requests, whose rounds are final, created at or after a UTC time (`2026-12-07T03:20Z`) or a day, and
   shows whether the rounds are coming down. Give the time the rules merged, not its day, so pull requests opened
   earlier that day are left out. The 6 Dec baseline (a median of 3 and a mean of 3.3 over the 222 pull requests CodeRabbit wrote on) counted open pull
   requests too, whose rounds were not final, so do not compare it with a merged-only sample: pull the baseline again
   with `cr-pull.py --merged --before 2026-12-07T01:40:57Z --max 220` (the time #603 merged) into its own file and count
   that (CodeRabbit on #603). `--before` freezes it to pull requests created before the rules, so merges since cannot
   enter it (CodeRabbit on #727).
2. Sort the findings into root causes with one Sonnet helper, using `templates/classify-brief.md`. It reads the TSV and
   writes a taxonomy like the reference. The lead stays out of the 2,000 titles. Render the brief with the codex-review
   skill's renderer, which refuses a word left unfilled:
   ```bash
   D=/tmp/lead-cc/briefs; B=$D/cr-classify.md
   if [ -L "$D" ] || [ ! -d "$D" ] || [ ! -O "$D" ]; then echo "refusing $D: a link, missing, or not yours" >&2; false; fi &&
     if [ -L "$B" ] || { [ -e "$B" ] && [ ! -O "$B" ]; }; then echo "refusing $B: a link, or not yours" >&2; false; fi &&
     T=$(mktemp "$D/cr-classify.XXXXXX") &&
     bash .claude/skills/codex-review/scripts/render-brief.sh .claude/skills/coderabbit-standard/templates/classify-brief.md \
       TSV=/tmp/lead-cc/cr-study/dataset.tsv PREVIOUS=study-2026-12-06.md OUT=/tmp/lead-cc/cr-study/taxonomy.md > "$T" &&
     mv -f "$T" "$B"
   ```
   The brief is written to a new file and moved over `cr-classify.md` only when the renderer succeeded, after the check
   that the folder and the old file are not links and are yours, so a link cannot make `mktemp` or `mv` write outside
   the folder (CodeRabbit on #727).
   `/tmp/lead-cc/briefs` is the lead's private folder, which `claude-run.sh` checks; on a machine without it, make it
   first with `mkdir -m 700`.
3. Compare its patterns with the reference. Add a rule for a new pattern, sharpen one that still draws findings, and
   drop one that no longer does. Keep `coderabbit-standard.md` short, because it loads in every session; area detail goes
   in the area files. Save the new study as `reference/study-<date>.md`.

## Before a push

`scripts/cr-prepush.py`, run in an item's worktree, is the helper's check before it pushes (the helper skill's
"Commits"). It names the rule files whose `paths` match the changed files. It also runs ShellCheck and actionlint, two
of CodeRabbit's own tools, on changed scripts and workflows, finds Markdown table rows with the wrong number of cells,
runs the backlog check when the plan changed, and warns when an English dictionary changed and another locale did not.
Each push can spend one of the roughly ten reviews an hour that every pull request here shares, so a helper pushes once,
when the item is done and the check is clean.

## Using the rules when CodeRabbit finds something

- **Fix the class, not the instance.** When a finding names one late result, one unbounded read or one missing locale,
  look for the same mistake across the whole diff and fix every case in the same push. Otherwise the next round finds
  the siblings.
- Quote the rule's number in the reply, for example "rule 1, a generation on the read", so the next study can see which
  rules hold.
- When CodeRabbit is wrong, answer in the thread with `@coderabbitai` and the reason, so it can keep that as a learning.
