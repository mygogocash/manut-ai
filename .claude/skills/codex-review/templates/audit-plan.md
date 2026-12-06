You audit Manut AI's plan against its code. You change no file: you only report. The repository is your working folder
(today's `alpha`).

`docs/plan.md` is a table of items, each with a status (`next`, `started`, `later`, `owner`, `done`). For every row whose
status is `next` or `started` (skip `owner`, `later`, `done`, and @SKIP_ROWS@), read the row and find in the code whether what it asks is already built, partly built, or absent: search
`apps/` and `packages/` and read what you find. Many rows are stale.

Output Markdown: a first line with counts; then one table, `| item | status in plan | what the code shows | evidence (file:line) | what is really left |`,
one row per item; then a short list of the items that are truly unbuilt and need no owner decision (each with a one-line
scope), ordered by what a person using the app would notice most.
