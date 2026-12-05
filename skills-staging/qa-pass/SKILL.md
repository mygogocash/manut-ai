---
name: qa-pass
description: A QA pass over what alpha has, by several helpers on several accounts - the iOS Simulator phone app, the web app's mobile shell at phone sizes, the desktop's redesign - each reporting to a file and fixing only clear bugs no open pull request owns. Use after a batch of merges, or before a release, when the owner wants alpha looked at as a person would.
---

# QA pass

One helper per area looks at today's `alpha` as a person would, in Practice mode (no real account, message, post or
payment), reports every problem it finds, and fixes only the clear bugs that no open pull request owns. Read `helper` and
`lead-merge` first.

## Areas

| Area | What it exercises |
| --- | --- |
| `ios` | The phone app in the iOS Simulator (an iPhone and an iPad). |
| `webshell` | `/app/` with the mobile shell on, at 360 and 375 wide, WebKit and Chromium. |
| `desktop` | The desktop app's Practice mode in the browser harness, and the whole desktop Playwright suite once. |

## Run it

```bash
.claude/skills/qa-pass/scripts/launch-qa.sh ios     ~/.claude-<account a> sonnet
.claude/skills/qa-pass/scripts/launch-qa.sh webshell ~/.claude-<account b> sonnet
.claude/skills/qa-pass/scripts/launch-qa.sh desktop ~/.claude-<account c> sonnet
```

Each call makes `fix/qa-<area>` from `alpha` (`start-item.sh`), writes the brief from `templates/qa-<area>.part.md` and
`templates/qa-common.md` (with the pull requests open into `alpha` listed in it, read through the REST API, so the
helper does not redo or fix what they change), and starts the helper detached. Use one account each so they run in
parallel and none uses another's limit. Sonnet is enough: the work is looking and small fixes.

## What comes back

- `$LEAD_STATE/qa/<area>.md` (default `/tmp/lead-cc/qa/`): each problem with how to reproduce it, what was seen, what was
  expected (with the spec line), severity, and whether an open pull request owns it.
- Screenshots in `$LEAD_STATE/shots/<area>/`.
- A pull request from `fix/qa-<area>` only when the helper fixed something. Otherwise none.

Read the three reports, send each problem that an open pull request owns to that pull request's helper, and turn the
large ones into plan items. QA helpers never merge; the pull requests go to the merge lead like any other.

## Tests

`node --test .claude/skills/qa-pass/scripts/qa-pass.test.mjs` (the root `pnpm test` runs it): the brief is rendered with
the open pull requests, the helper is started on the account and model, an unknown area is refused.
