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

| Item | Branch | Brief | State (3 Dec 2026, 00:00 UTC) |
| --- | --- | --- | --- |
| 205 | `fix/mask-in-rust` | [205-opus.md](205-opus.md) | Done (#197), green; waits for alpha to be merged in (202 and 109b changed its files) |
| 208 | `ci/lint-gate` | [208-sonnet.md](208-sonnet.md) | Done (#178); alpha merged in by the lead after 204, in CI |
| 197 | `ci/result-skips` | [197-sonnet.md](197-sonnet.md) | Pushed (#179), stopped at a limit; waits for alpha to be merged in after 204 |
| 240 | `feat/iphone-app` | [240-opus.md](240-opus.md) | Done (#195), green; waits for alpha to be merged in after 204 |
| 241 | `feat/iphone-push` | [241-opus.md](241-opus.md) | Done (#193); its helper merges alpha in (conflicts with 109b in three files), Opus on it, 3 Dec 00:10 UTC |
| 230 | `feat/owner-link-code` | [230-sonnet.md](230-sonnet.md) | Sonnet on sub2, started 3 Dec 00:00 UTC |
| 235 | `fix/workflow-holes` | [235-opus.md](235-opus.md) | Opus on sub2, started 3 Dec 00:00 UTC |
| 234 | `fix/ask-holes` | [234-opus.md](234-opus.md) | Opus on sub20, started 3 Dec 00:00 UTC (slice 1 of 2) |
| 245 | `fix/panel-max-flake` | [245-sonnet.md](245-sonnet.md) | Sonnet on sub20, started 3 Dec 00:00 UTC |
| 236 | `docs/docs-to-code` | [236-sonnet.md](236-sonnet.md) | Sonnet on it, started 3 Dec 00:00 UTC |
| 212 | `feat/core-measures` | [212-sonnet.md](212-sonnet.md) | Sonnet on it, started 3 Dec 00:00 UTC |
| 231 | `feat/sign-in-where` | [231-sonnet.md](231-sonnet.md) | Sonnet on sub2, started 3 Dec 00:05 UTC |
| 238 | `docs/connected-writes` | [238-opus.md](238-opus.md) | Opus on sub20, started 3 Dec 00:05 UTC (a design, no code) |
| 232 | `feat/cloud-consent` | [232-opus.md](232-opus.md) | Opus on sub20, started 3 Dec 00:15 UTC (the approval link's words; one new sentence for the owner) |
| 320 | `feat/redesign-words` | [320-redesign.md](320-redesign.md) | Redesign, Sonnet; ticket #448; depends on: none (4 Dec 2026) |
| 321 | `feat/redesign-tokens` | [321-redesign.md](321-redesign.md) | Redesign, Opus; ticket #449; depends on: none (4 Dec 2026) |
| 322 | `feat/redesign-faces` | [322-redesign.md](322-redesign.md) | Redesign, Opus; ticket #450; depends on: none (4 Dec 2026) |
| 323 | `feat/redesign-sidebar` | [323-redesign.md](323-redesign.md) | Redesign, Opus; ticket #451; depends on: none (4 Dec 2026) |
| 324 | `feat/redesign-chat` | [324-redesign.md](324-redesign.md) | Redesign, Opus; ticket #452; depends on: 321, 323 (4 Dec 2026) |
| 325 | `feat/redesign-canvas` | [325-redesign.md](325-redesign.md) | Redesign, Opus; ticket #453; depends on: 324, 238f, 238g (4 Dec 2026) |
| 326 | `feat/redesign-settings` | [326-redesign.md](326-redesign.md) | Redesign, Sonnet; ticket #454; depends on: 321 (4 Dec 2026) |
| 327 | `feat/redesign-team` | [327-redesign.md](327-redesign.md) | Redesign, Sonnet; ticket #455; depends on: 322, 323 (4 Dec 2026) |
| 328 | `feat/redesign-code` | [328-redesign.md](328-redesign.md) | Redesign, Opus; ticket #456; depends on: 323 (4 Dec 2026) |
| 329 | `feat/redesign-first-run` | [329-redesign.md](329-redesign.md) | Redesign, Sonnet; ticket #457; depends on: 324 (4 Dec 2026) |
| 330 | `feat/redesign-phone` | [330-redesign.md](330-redesign.md) | Redesign, Opus; ticket #458; depends on: 322 (4 Dec 2026) |
| 331 | `feat/redesign-web-links` | [331-redesign.md](331-redesign.md) | Redesign, Sonnet; ticket #459; depends on: none (4 Dec 2026) |
| 332 | `feat/redesign-console` | [332-redesign.md](332-redesign.md) | Redesign, Sonnet; ticket #460; depends on: none (4 Dec 2026) |
