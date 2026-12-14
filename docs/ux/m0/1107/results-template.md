# Results template: one row a run

`results-template.csv` is the empty sheet: one header line, then one row for each run of one path. A run is one participant on
one path, one facilitator walkthrough of one path, one comparison tool on one path, or one automated run. The runner
(`baseline/run.mjs`) writes the same columns in `runs.csv`, with every row nobody has observed already filled in as `UNMEASURED`,
so a facilitator can copy that file and replace the rows they observe. `baseline/lib.test.mjs` keeps the template's header and
the runner's columns equal.

Write `unmeasured` in a cell nobody observed and `n/a` in a cell that does not apply. Never leave a measured cell empty, and never
copy a value from another run.

## Columns

| Column | What it holds | Automated run | Facilitator or participant run |
| --- | --- | --- | --- |
| `run_id` | A unique id: path, method and number or participant | `first-reply-auto-1` | `first-reply-P3`, `parallel-walkthrough-1` |
| `date_utc` | When the run started, ISO 8601 in UTC | written by the runner | from the facilitator's clock |
| `revision` | The app code measured: the base's short id when the app code is the base's, else the checkout's, with `+uncommitted` when the app code has uncommitted changes | `7b3b0ee71` | from "Before each session" in script.md |
| `client` | What ran the app, with versions | Chromium, Playwright and Vite versions, Practice mode | the browser or app, and its version |
| `viewport` | The window's size in CSS pixels | `1280x820` | the size used |
| `locale` | The browser's language and time zone | `th-TH, Asia/Bangkok` | the participant's machine |
| `role` | Who the run plays | from `baseline/paths.mjs` | the same |
| `task_group` | `first-time user` or `engineer` (#1107 asks for both) | from `baseline/paths.mjs` | the same |
| `path` | `first-reply`, `owner-engineer` or `parallel` | the path | the path |
| `method` | `automated check`, `facilitator walkthrough`, `participant observation` or `comparison` | `automated check` | one of the other three |
| `participant` | An id, never a name | `none (runner)` | `P1` to `P5`, `E1` to `E5`, or `F1` for a walkthrough |
| `starting_state` | The fixture and the state the run began in | from `baseline/paths.mjs` | the same, or what differed |
| `steps` | How many steps the run had | `13 actions, 11 checks` | the cards done, for example `A-1 to A-5` |
| `expected_outcome` | What the path should end in | from `baseline/paths.mjs` | the same |
| `observed_outcome` | What did happen, in a sentence | the runner's reading of the screen | the facilitator's words and the participant's answers |
| `completed` | `yes`, `no` or `unmeasured` | `yes` when no action failed | `yes` when the path's last card was done, cap or not |
| `result` | `PASS`, `PARTIAL`, `FAIL` or `UNMEASURED` | below | below |
| `elapsed_ms` | The run's time in milliseconds | the sum of the actions' times, each from the input to the app's answer | the stopwatch, from the first card's start to the last card's stop |
| `errors` | How many errors | the app's own errors: page errors and console errors | wrong actions and wrong answers (script.md, "Errors and recoveries") |
| `error_notes` | Each error, in a few words | the first error messages, cut to 400 characters | the time, the action and what it led to |
| `context_switches` | How many switches, by script.md's rule | counted from the page, panel, mode and window after each action | counted by watching |
| `next_action_within_5s` | `yes`, `no`, `n/a` or `unmeasured` | `n/a (automated)` | path A's card A-2; `n/a` on paths B and C |
| `help` | How many helps (script.md, "What counts as help") | `n/a (automated)` | the count, `0` when there was none |
| `help_notes` | Each help with its time and exact words | empty | for example `03:10 H1` |
| `recovery` | `none`, `self`, `with help`, or what the runner retried | the runner's own retries, or `none` | for each error |
| `unsupported_steps` | The steps the app cannot do at the revision, by id | from the checks | the same ids, from what the participant met |
| `evidence` | Where the run's detail is | `runs.json` and the run's id | the notes' file; a recording only if consented, and never published |
| `notes` | Anything else that a reader needs | the wall time, the untimed setup, the failed checks, the stopped requests and sockets, and how many went past the destinations kept; whether the app code differs from the base, and whether the runner's own files had uncommitted changes | the participant's words that matter, with no name |

### The result column

- `PASS`: the run reached its end and every step was as expected.
- `PARTIAL`: the run reached its end, but at least one step is `UNSUPPORTED` at the revision or one check was not as expected.
- `FAIL`: the run did not reach its end (an action failed, or a step was skipped because one did).
- `UNMEASURED`: nobody has observed this run.

A run's result describes the app at the revision, not the participant: a participant who meets an unsupported step and stops has
a `PARTIAL` run with that step in `unsupported_steps`, not a failure of their own.

### Times

An automated run's `elapsed_ms` counts only what the app took to answer each scripted action, and it includes the stand-in hosts'
own scripted delays (the Practice reply's, the preview's start), so it is not a person's time and is not compared with one. Its
wall time, in the notes, adds the runner's reading of the screen between actions. Times on a shared machine are an upper bound
(`docs/perf-baseline.md`).

## A filled automated row

The first automated run of path A at 7b3b0ee71, as `results/7b3b0ee71/runs.csv` holds it, with the long cells shortened here:

| Column | Value |
| --- | --- |
| `run_id` | `first-reply-auto-1` |
| `revision` | `7b3b0ee71` |
| `method` | `automated check` |
| `completed` | `yes` |
| `result` | `PARTIAL` |
| `errors` | `0` |
| `next_action_within_5s` | `n/a (automated)` |
| `help` | `n/a (automated)` |
| `unsupported_steps` | `A1 A11 A15 A16 A19` |

Its time, context switches and observed outcome are in `results/7b3b0ee71/runs.csv`, and README.md lists every run's.

## An empty participant row

The runner writes this one already, so a facilitator only replaces the cells they observe:

| Column | Value |
| --- | --- |
| `run_id` | `first-reply-P1` |
| `revision` | `7b3b0ee71` |
| `method` | `participant observation` |
| `participant` | `P1` |
| `result` | `UNMEASURED` |
| `elapsed_ms` | `unmeasured` |
| `next_action_within_5s` | `unmeasured` |
| `help` | `unmeasured` |
| `notes` | Not run: no participant has been observed. Consented research only (PRD #1165, section 6). |
