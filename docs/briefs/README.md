# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted by another helper keeps its first brief and gains one that says what
changed (what was left, why the first one stopped). Remove an item's briefs once it merges.

Each item merges through its own pull request into `alpha`, the working branch since 2 Dec 2026 (the owner: `main` is
production, and `pilot/week-1` is frozen at 2e330d38, where alpha started). A brief written before then that says
`pilot/week-1` for the working branch means `alpha`: merge `origin/alpha` into the item's branch, and open its pull
request into alpha (`.claude/skills/lead-merge/scripts/open-pr.sh`).

Helpers run on another signed-in Claude account (Codex was retired by the owner on 1 Dec; a brief named `-codex` is history)
with `claude-run.sh` beside it, each with its brief on standard input.

| Item | Branch | Brief | State (2 Dec 2026, morning) |
| --- | --- | --- | --- |
| 109b | `fix/hooks-review-2` | [109b-opus.md](109b-opus.md) | Opus on sub2, started 13:30 UTC |
| 202 | `fix/codeql-product` | [202-opus.md](202-opus.md) | Opus on sub4, started 16:01 UTC |
| 203 | `fix/scanning-in-tests` | [203-sonnet.md](203-sonnet.md) | Sonnet on sub4, started 16:01 UTC |
| 204 | `fix/dependabot-alerts` | [204-sonnet.md](204-sonnet.md) | Sonnet on sub4, started 16:01 UTC |
| 205 | `fix/mask-in-rust` | [205-opus.md](205-opus.md) | Opus on sub2, started 16:15 UTC |
| 209 | `chore/bun-measure` | [209-sonnet.md](209-sonnet.md) | Sonnet on sub2, started 16:10 UTC |
| 110b | `fix/sims-review-2` | [110b-opus.md](110b-opus.md) | Opus on sub4, started 16:17 UTC |
| 207 | `docs/session-core-rust` | [207-opus.md](207-opus.md) | Opus on sub2, started 16:17 UTC |
| 211 | `fix/oxlint-clean` | [211-sonnet.md](211-sonnet.md) | Sonnet on sub4, started 16:18 UTC |
| 197 | `ci/result-skips` | [197-sonnet.md](197-sonnet.md) | Sonnet on sub2, started 16:40 UTC |
| 208 | `ci/lint-gate` | [208-sonnet.md](208-sonnet.md) | Sonnet on sub4, started 16:40 UTC; finishes after 211 |
