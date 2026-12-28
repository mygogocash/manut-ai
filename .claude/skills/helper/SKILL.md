---
name: helper
description: The standing rules for a helper building one plan item of Manut AI in its own worktree - tests, Rust, secrets, commits, what never to do, and what to report. Read it first when a lead hands you an item; the brief then only says what to build.
---

# Building one item as a helper

A lead hands you one item, one branch and one worktree. You build it, test it, push your branch, open its pull request,
and report. The lead reviews and merges. Work only in your worktree.

## Before you write

1. Read `CLAUDE.md` (the project's rules), then the docs your brief names, then the code they point at. Write to the
   rules in `.claude/rules/coderabbit-*.md`. They load by themselves, and CodeRabbit reviews by the same files. They are
   the mistakes CodeRabbit found most often here, and a pull request had a median of three review rounds with findings
   before them (the `coderabbit-standard` skill).
2. Reuse first: lift from what is here, and from GoSpark, Oh My Hermes, Orca and T3 Code (all ours or MIT), before
   writing new code. Clone another project read-only into `mktemp -d`, never run its scripts, and credit it in
   `README.md`'s Credits with the commit you read.
3. Do not guess a CLI flag, a file name, an API, a plist key or a JSON field. Read the tool's own `--help` or
   documentation, the installed types in `node_modules`, or the code that already uses it. Say in your report what you
   could not check.
4. For a change a person can see, read `.claude/skills/ui-review/SKILL.md` and go through it before you push. Say in
   your report which lines you did not check.

## The one promise

Anything public, costly or irreversible asks the person first, through the one ask path that settles once
(`packages/approval-core`; `docs/code-editor.md`, "How an ask is read"). Never add a second way round, never start an
agent in a mode that skips its asks, never force a removal or a push.

## Tests are the gate

- A change with no test is not done. Follow the test style next to each file you touch.
- While you work, run only the files you touch:
  `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run <file>`.
- Rust: RUN the tests, a check is not enough.
  `CARGO_BUILD_JOBS=4 CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-<item>" cargo test --locked -- --skip keychain`
  in `apps/desktop/src-tauri`, with your item in the folder's name (or the folder your brief names), so your builds never
  wait on another helper's. Write `$HOME`, never `~`. Leave the keychain tests to CI: run beside another cargo, they put
  a keychain password dialog on the owner's screen on 1 Dec 2026. Never a release build, never `tauri dev`, never open
  the app's window.
- One Rust build at a time on the whole Mac: run every cargo command through the shared lock,
  `lockf -k /tmp/lead-cc/cargo.lock cargo <args>`, and expect to wait while another helper builds (run it in the
  background). On 10 Dec 2026 the Mac Studio, 64 GB of RAM with its disk at 98%, reset itself (a watchdog reset) while two
  helpers' builds ran at once, and every helper and the merge queue were lost with it. If `df -h ~` shows under 8 GB free,
  stop building and report.
- Rust warnings: CI fails on any warning in the crate's own code with `RUSTFLAGS="-D warnings" cargo check --locked`.
  Both platforms check it only on a push to `main` or `alpha` (the workflow's `push` trigger names no other branch), on a
  run started by hand on `main`, `alpha` or a `pilot/` branch, and on a pull request into `main`; an item branch's run,
  pushed or started by hand, and a pull request into `alpha` check Linux alone
  (`rustLegs` in `.github/scripts/changed-areas.mjs`), so a green item run is no macOS check. Run it yourself before you
  push, on this Mac. CI runs no clippy, and the crate has many old clippy findings, so `cargo clippy -- -D warnings`
  fails on lines you never wrote and is no gate (10 Dec 2026: three helpers lost time on it). Code that only macOS uses
  takes `#[cfg(any(target_os = "macos", test))]`, not `allow(dead_code)` (`docs/decisions/rfa5c-rust-warnings-linux.md`):
  the `test` half keeps its logic compiled and tested on Linux. Code that calls a crate only macOS depends on (such as
  `security-framework`, `Cargo.toml`'s macOS-only dependencies) cannot take that gate, because Linux then compiles a call
  to a crate it does not have, in its test build too: gate that code with `#[cfg(target_os = "macos")]` alone and give
  the other platforms a stand-in (#911).
- Playwright: update and run only the specs you change. If you change a menu, a Settings page, the chat box or a
  lane's life, find the specs that assert it (`grep -rl` in `apps/desktop/e2e`) and run those.
- Lint: `pnpm lint` (oxlint, type-aware, the three apps and every package) must exit 0 before you push. It takes about
  3 seconds with a warm cache and about 7 with a cold one, so run it as you go and not only at the end. Every rule that
  is on is an error (item 211, 2 Dec 2026). Fix what it finds in the code, never by weakening a test. Where a finding is
  right but the code should stay as it is, allow that one line with `// oxlint-disable-next-line <rule>` and a sentence
  saying why. A rule that does not fit this codebase is turned off in `.oxlintrc.json` with its reason beside it and a
  row in your item's decisions file, not on a line of your own. CI does not run it yet (row 208 adds the job), so your
  run is the only gate.
- Before you push, unless your brief asks for the whole gate: every test file you touched, `pnpm lint`, the type check
  (`pnpm --config.verify-deps-before-run=false typecheck`, or the desktop's alone when you changed only the desktop),
  the whole Rust suite if you changed Rust, and the Playwright specs you changed or that assert what you changed. Say
  in your report exactly what you ran, with counts. CI then runs the whole check on GitHub when you push (every
  package's tests, the type check, Rust and every browser spec), and the lead merges on its green run (item 126, 26
  Nov 2026): a whole gate from each helper on this Mac kept its one lock busy for most of an hour.
  `.claude/skills/lead-merge/scripts/gate.sh` is for when CI is down. A test that fails only under load and passes
  alone is in `docs/handoff.md`, "Known flaky tests"; anything else is yours.
- Look at what you built. A page or a move that only tests have seen is not checked: take the screenshots your brief
  names, open them, and say in your report what you saw and what you changed because of it.
- This Mac has 8 GB and several helpers are running. Run only the files you touch while you work, and nothing heavy
  beside the gate.

## On this Mac

- The owner is working on it. Do not trigger a macOS permission prompt, open System Settings, capture the screen, or
  click or type in another app. What needs a real microphone, window or sign-in goes behind an interface a test drives
  with a stand-in, and becomes steps for the owner in your report.
- Real messages to a coding agent spend the owner's own plan: at most three very short ones, only when your brief
  allows it, and say exactly what you sent and saw.
- You run unattended, where a command the permission check would ask about is refused. An inline interpreter that
  writes files (`python3 - <<'EOF'` with `open(..., "w")`, `node -e` writing a file) is one: change files with Edit and
  Write. A refused call refuses that call only; Bash itself stays yours for pnpm, vitest, playwright, cargo, git and gh
  (item 248 stopped on 3 Dec believing otherwise).

## Secrets

Never print, log, commit or send to the page a token, a key, a credentials file, an environment value or a URL with a
key. Tests use made-up values in temporary folders. When you look at this Mac's real configuration to learn its shape,
list names only.

## Words and docs

- Every string goes through `apps/desktop/src/i18n/` in all four dictionaries (`en`, `ja`, `ko`, `zh`), in the area
  file named after the key's prefix (`i18n/en/lane.ts` for `lane.*`; a new feature adds its own area file in all four,
  as `src/i18n/README.md` says). There is no dictionary snapshot to write again: item 128 kept one while it split the
  dictionaries and dropped it on 26 Nov 2026 (cc26d09bc), and `src/i18n/i18n.test.ts` checks that every key is in all four, none empty, and `areas.test.ts`
  that each sits in its area's file. No Thai yet. A
  word the app keeps in English everywhere stays so (`src/i18n/i18n.test.ts`); a new Settings page whose name stays
  English joins the names `e2e/i18n-zh.spec.ts` keeps.
- Comments say why, in full sentences. No emojis and no em-dashes anywhere.
- Each reversible call you make is a row in your item's own file, `docs/decisions/<item>-<short-name>.md` (newest
  first, five columns, "By" is "Claude"; `docs/decisions/README.md` has the form). Never add to
  `docs/decisions.md` or `docs/decisions/archive.md`: they are frozen.
  Update the doc that describes what you changed. Do not edit `docs/handoff.md` or the status column of
  `docs/plan.md`: the lead does that at merge.

## Commits

- Small commits, each after its tests pass. `git commit -F -` cannot read stdin here: write the message to a file in
  `mktemp -d` and use `git commit -F <file>`.
- End each message with `Co-Authored-By:` and the model you are, for example
  `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Before the first push, meet CodeRabbit's standard. The owner said on 6 Dec 2026 to use it to the full and to save
  CodeRabbit's reviews.
  1. Run `python3 .claude/skills/coderabbit-standard/scripts/cr-prepush.py` and fix every failure it prints.
  2. Read each rule file it names, and check your diff against every rule. Fix every case, not only the first.
  3. Write the tests the rules name for what you built: the failure path, a late answer, the limit plus one, two
     workspaces, a second delivery, and a keyboard-only pass of a new dialog.
  4. Push when the item is done, not on the way. Every pull request here shares about ten CodeRabbit reviews an hour, and
     a push can spend one.
  5. Name in your report the rules that applied and what you did for each.
  6. Run step 1 again before every later push too, after a review or CI fix: a changed script or table can break what the
     first run passed. Fix every failure it prints and check the new lines against the rule files it names.
- When those checks are green, merge the lead's branch in (`git fetch origin && git merge --no-edit origin/alpha`,
  since the lead pushes each merge to alpha, the working branch since 2 Dec 2026, unless your brief names another), so
  CI checks the very commit the lead will merge, and run your tests again if the merge brought anything in. If the
  merge needed conflicts settled, run `cr-prepush.py` again and check the settled lines against the rules too. Then push
  your branch: `git push -u origin <your branch>`. CI runs on every push of a `feat/`, `fix/`, `refactor/`, `test/`,
  `docs/`, `ci/` or `chore/` branch, measured from your branch's last green commit, or on its first push from the newest
  commit CI passed on `main` or a `pilot/` branch that it holds (`alpha`'s too once row 195 changes `changed-areas.mjs`).
- A stacked item (your brief names a parent branch, and your worktree started from it; the `lead-merge` skill, "Stacked
  pull requests") commits on its own branch only, merges `origin/<parent>` where the step above says `origin/alpha`
  (also whenever the parent changes), never merges or pushes the parent's branch itself, and opens its pull request with
  the parent as a fifth argument to `open-pr.sh`. The merge queue moves it onto alpha once the parent merges.
  Keep the parent argument only while the parent is unmerged: once it has merged (`gh pr view <parent's number>`), the
  queue has retargeted your pull request to `alpha` and may have deleted the parent's branch, so merge `origin/alpha`
  instead and run `open-pr.sh` again, if you must, without a fifth argument.
- Then open your item's pull request, once, from your worktree:
  `.claude/skills/lead-merge/scripts/open-pr.sh <your branch> <issue number> "<title>" <body file>`. The owner asked on
  2 Dec 2026 for one pull request per ticket ("1 pr should match with 1 ticket"), and the lead merges an item only
  through its own. The script opens a draft into `alpha` through GitHub's REST API (never `gh pr create`: every
  session shares the owner's hourly GraphQL limit), with `Closes #<issue>` in its body, and asks CodeRabbit to review it.
  Your brief gives the issue number (the item's GitHub issue, whose title starts with its `[id]`); with none, pass `-`
  and say so in your report rather than guessing one. The title is that issue's; the body file, written in
  `mktemp -d`, says what is done, what is left and what needs the owner. A later push updates the same pull request;
  run the script again and it prints the one you have. CodeRabbit reviews a pull request once, when asked, so after each
  later push of fixes to it, ask again:
  `gh api -X POST repos/mygogocash/manut-ai/issues/<number>/comments -f body='@coderabbitai review'`.
- Wait for the push's CI run: `.claude/skills/lead-merge/scripts/ci-wait.sh <your branch>` prints each job and exits 0
  only when green. A red job is yours: read it (`gh run view <id> --log-failed`), fix it, push, and wait again. Say in
  your report the run's id and that it is green.
- Never push to `main`, `alpha` or `pilot/week-1` (frozen since 2 Dec 2026), never mark your pull request ready, merge,
  deploy, tag, publish a release or change a GitHub setting: the lead marks it ready and merges it.

## If it does not fit

If a part cannot be done safely or well within the item, finish the rest and report exactly what is missing and why. A
safe partial result is better than an unsafe whole one.

## Your report (all the lead sees)

Under 400 words: what a person now sees; what you reused and what you added (files); each decision and why; how the
safety rule is enforced and the test for it; what you verified for real and what only by tests; what you ran, with
counts; the commits, whether the branch is pushed, and its pull request's number; what is left, and what needs the
owner.
