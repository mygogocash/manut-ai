You are a Claude helper (Opus) writing plan item 207 of Manut AI for the lead (Claude Opus): a design study for the session core in Rust. No product code changes: a document and proposed plan rows. The owner, 2 Dec 2026, noted that many leading AI tools move their engines to Rust (OpenAI's Codex CLI moved from TypeScript to Rust as `codex-rs`), and agreed to study it here. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item207-session-core (branch `docs/session-core-rust`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 207 in `docs/plan.md` is your spec (issue #168). Today the desktop is Tauri: about 118,000 lines of Rust in `apps/desktop/src-tauri` (terminals through `term_daemon`, git, lanes, agents through `acp_*`, the remote door, previews, simulators) and about 181,000 lines of TypeScript in the page, where the session and runtime logic still lives: `src/sessions/sessions.ts` (about 3,100 lines), `src/runtime/http/host.ts` and `session.ts`, `src/state/createStore.ts` and `reducer.ts`, and the phone's host (`src/remote/serve.ts`, `host.ts`; row 206 moves that one).

Write `docs/session-core-rust.md`:
1. What the page owns today that is engine, not view: who owns a session's state, an agent's process and its stream, approvals waiting for an answer, and what is lost or redone when the page reloads or crashes (read the 163 series' decisions on reloads and the second window: `docs/second-window.md`, `docs/decisions/163*.md`).
2. The shape of a Rust session core: what moves (with the files), what stays in the page as a view, the protocol between them (Tauri commands and events; what the `windows/bridge.ts` and approval paths become), and how approvals still settle once through `packages/approval-core`'s rules (that package stays TypeScript, shared by the web app and the API; say how the core and the page keep one rule set).
3. Reuse first: which parts of `codex-rs` (Apache-2.0) are worth lifting, for example its process and sandbox handling or its protocol types; read it only through `gh api repos/openai/codex/contents/codex-rs/...` (public), never clone it into the worktree, and confirm its licence file before naming anything to lift. Say what Orca and the project's other lift sources already give.
4. The order of moves, each a ticket of its own that ships alone behind tests that pin today's behaviour, and what to measure before and after (a page reload mid-turn, memory, start time, a phone's session with the window closed).
5. Risks and what would make the move not worth it.

End the document with proposed plan rows (number them 212 onward), in the plan's table format, for the lead to add; do not edit `docs/plan.md` yourself.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin docs/session-core-rust`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh docs/session-core-rust 168 "207: a design study for the session core in Rust" <body file>` (end the body with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh docs/session-core-rust "$(git rev-parse HEAD)"` (the full SHA). Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): the recommendation in short, the proposed rows, what to lift, the pull request's number and the CI run.
