You are a Claude helper (Sonnet) building plan item 163g of Manut AI for the lead (Claude Opus). Read
`.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item163g-lane-view (branch `feat/lane-view`, from the lead's train 14,
which holds 163f; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in
another folder. This Mac has 18 cores and 64 GB, so the helper skill's 8 GB limits do not bind. Rust is installed (cargo
1.100.1; `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-163g`, `CARGO_BUILD_JOBS=12`) if you touch the shell.
Never start the app or open its window, and never trigger a macOS permission prompt.

Row 163g in `docs/plan.md` (read it whole): move the lane transcript and the owner-held composer into the second window using
the display state machine; add scoped send, interrupt and draft actions and More and palette Return actions, with words in all
four languages (English first, the same keys in `ja`, `ko`, `zh`, in the area file named after the key's prefix as
`apps/desktop/src/i18n/README.md` says). Leave the pane beside a lane to 163h. Done when lane-view browser tests prove one
transcript and one card, a message sent once, a draft retained, and a return to main when the window could not be made. Not
enabled for a person yet: no button, menu or key opens the window (163n's gate).

Design: `docs/second-window.md`, above all "One store, owned by main", "A small shell bridge, not arbitrary remote method
calls", "An ask appears once and settles once", "Page start-up and the lane view implemented in 163d", "Asks settled once,
implemented in 163e", "Focus, keys, menus and closing" and "Threat model and evidence required". What came before:
`docs/decisions/163b-window-protocol.md` to `163f-second-window.md`; the code in `apps/desktop/src/windows/` (163b's protocol,
163d's view client and `bindOwnerLane`, 163f's secondary page) and the shell's `windows_open_secondary` (`src-tauri/src/windows.rs`).

## The rules

- Main stays the only owner of the store, the runtime and every approval path. The second window is a view: it sends checked
  intents through the shell's mailbox for main to perform, never a raw command, never `chat.send` itself.
- An ask shows its live buttons in one window only, and settles once, through `settleApproval` alone (163e); a second press
  anywhere hears who settled it.
- A message is sent once: an intent replayed or delivered twice runs once (163b's ledger), and a draft typed in either window
  survives a move back to main.
- When the window cannot be made, or closes, the lane returns to main with nothing lost and nothing sent twice.

## Tests

Unit tests beside what you change; the lane-view browser tests the row names (a spec in `apps/desktop/e2e/` driving the
secondary's page against the stand-in shell, whose stub must answer `windows_bootstrap`), run from `apps/desktop` with
`MANUT_E2E_WORKERS=4 pnpm exec playwright test <files>`; any spec that asserts the chat box, an ask's card or a lane's life
(`grep -rl` in `apps/desktop/e2e`). Mutation-check the send-once rule and the one-window ask; name the mutants. Then the
desktop unit suite and the type check, and the i18n snapshot written again (`UPDATE_I18N_SNAPSHOT=1`).

Commit (message in a file from `mktemp -d`, `git commit -F <file>`; end it with `Co-Authored-By: Claude Sonnet 5.5
<noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, run again what the merge touched,
push with `git push -u origin feat/lane-view`, and wait for CI on that exact commit:
`.claude/skills/lead-merge/scripts/ci-wait.sh feat/lane-view "$(git rev-parse HEAD)"` (the full SHA; exit 0 only when green;
if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours.

Docs: what 163g built in `docs/second-window.md`; rows in a new `docs/decisions/163g-lane-view.md` (By "Claude Sonnet, for the
lead"). Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`,
`docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what a person would see once it is enabled; what you built (files); how each rule is enforced and its
test; the mutants; the commands with counts; the CI run and its result; and what the lead should read closely.
