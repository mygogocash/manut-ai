---
name: codex-review
description: Read-only reviews and audits by Codex on the ChatGPT sign-in - the wording review of a branch's words, applying it, and audits of the redesign spec or the plan against the code. Use when the owner wants non-Thai wording reviewed by Codex, or a second reader to find gaps between a spec or the plan and the code.
---

# Codex reviews

Codex reads a worktree and writes a report; it changes no file. A Claude helper then applies what is accepted. Read
`helper` and `lead-merge` first.

## Run one

```bash
.claude/skills/codex-review/scripts/codex-review.sh <worktree> <brief file> <name> [base ref]
```

Writes `$LEAD_STATE/codex/<name>.md` (default `/tmp/lead-cc/codex/`) and `<name>.log`, and exits with Codex's own status.
It always runs `-s read-only` with approvals never asked, on the sign-in in `~/.codex` (`CODEX_HOME` to use another),
with the sign-in's default model: no `-m`, because the ChatGPT account refuses `gpt-6.1-sol`, the model `codex-run.sh`
names. It refuses, starting nothing, a missing brief, worktree or sign-in, and a brief with an `@UPPER_CASE@` word still
in it (`@BASE@` is filled from the base ref, `origin/alpha` by default). Run it detached for a long audit.

`scripts/render-brief.sh <template> KEY=value...` fills a template's words (`@STATE@` is filled by itself) and refuses to
print one with a word left over. Templates in `templates/`:

| Template | Use |
| --- | --- |
| `words-brief.md` | The wording review: the words a branch adds or changes (everything but Thai, which the owner reviews), judged against the product's rules. Name the run `words-<item>`; give the branch's base as the base ref. |
| `words-apply.md` | Brief for a Claude helper (not Codex) that applies the review of `words-<item>`: `PR`, `ITEM`, `WT`, `BRANCH`, `BASE`. It applies what follows the rules and skips what would make a sentence untrue or break what a test protects. |
| `audit-redesign.md` | The redesign spec (`docs/design/redesign/`) against the code, flow by flow. Needs a worktree of today's `alpha`. |
| `audit-plan.md` | The plan's `next` and `started` rows against the code. `SKIP_ROWS=` names rows to leave out (those whose work is in open pull requests). |
| `build-from-audit.md` | Brief for building one gap an audit found; it starts with "confirm the gap first". |

For an audit, make a detached worktree of `alpha` for Codex (`git worktree add --detach <folder> origin/alpha`) and remove
it afterwards.

## What 5 Dec 2026 showed

- The **wording review was useful**: its findings were mostly right, and applying them took one small helper.
- The **audits were not reliable**: they leaned on the plan's stale statuses, and several of their claims were false (a
  "missing" feature that existed, a "partial" one that was whole). So **every audit finding is checked in the code before
  anyone builds on it**, and the brief that builds one starts with "confirm the gap first" (`build-from-audit.md`): the
  helper finds the code, decides whether the gap is real, and stops with evidence if it is not.
- Codex's review is advice from a reader that cannot run the app. It does not replace CodeRabbit on pull requests.

## Tests

`node --test .claude/skills/codex-review/scripts/codex-review.test.mjs` (the root `pnpm test` runs it): a stand-in `codex`
records its arguments, so the tests check the sandbox is read-only, no model is named, the base is filled in, and a missing
brief, worktree, sign-in or an unrendered word is refused.
