# The chat-first redesign (approved 4 Dec 2026)

The owner approved this design on 4 Dec 2026 ("ok good let's continue implement"). It is the look and the flows for
every screen of Manut AI, on the desktop app, the phone, the web link pages and the operator console. Plan items 320
to 332 build it; each has a row in `docs/plan.md`, a ticket, and a brief in `docs/briefs/<item>-redesign.md`.

This folder is a copy of the published design, so a helper in a worktree can read it without the network. The
published pages stay the source: when the two differ, the published page is newer.

## What is here

| Folder | What it is | Published |
| --- | --- | --- |
| `flows/index.html` | The map: 69 features, each linked to its flow | https://claude.ai/artifact/XD6bGFx4QCvzYT7Up1mHJP |
| `flows/states.html` | The control matrix (17 controls by six states), the nine state patterns, timing | https://claude.ai/artifact/HZy9xWTbfmqF7kmHBgoBTA |
| `flows/chat.html`, `.md` | Chat: new chat, the box, answers, search, shortcuts | https://claude.ai/artifact/QpWdCRhaEEmV1hxpaS5Ah1 |
| `flows/approvals.html`, `.md` | Needs you: every kind of approval and its endings | https://claude.ai/artifact/BD7mbsxi4SCYdFHF6CyYcY |
| `flows/team.html`, `.md` | My team, members, jobs, people who help | https://claude.ai/artifact/XZG9WwYApbmcWrvAk8nHfW |
| `flows/more.html`, `.md` | More: Artifacts, Customize, Activity, Automations | https://claude.ai/artifact/7NZhBWQZBvqhuko47nudSH |
| `flows/code.html`, `.md` | The Code room, simple and developer views | https://claude.ai/artifact/Qxr3NMNtktP6DTk2P7JEJo |
| `flows/machines.html`, `.md` | Machines, pairing, the phone | https://claude.ai/artifact/U54Y1An1B3ki45ktC88Fpt |
| `flows/account.html`, `.md` | Sign in, first run, workspaces, the Settings window | https://claude.ai/artifact/5WB45iqtAzFmxvaJXRiz6Y |
| `flows/weblinks.html`, `.md` | Web link pages and the operator console | https://claude.ai/artifact/J4xh8MJUBGyZp97ThVHAWg |
| `flows/words.html` | The word list: 133 terms, English and Thai | https://claude.ai/artifact/BKSMwEn5KDeDcJyfqHpMvx |
| `flows/src/` | The generator the pages were written with (`gen.py`, one data file per area, `faces.js`) | |
| `screens/` | The three earlier canvases: the first page, the platform screens, the coverage table | |
| `design-system/` | Tokens (`tokens.json`), voice and rules (`README.md`), one folder per component with a README and a preview | https://claude.ai/artifact/HhsqzZB5VLyzJpXABa2jD4 |

## How to read a flow

Each feature is a numbered list of steps. A step has a drawing, what the person does, what the app shows, and the
words on the screen in English and Thai. After the steps come the edge cases (empty, loading, error, offline, no
permission, partial, success) and a last block for keyboard and screen readers. The `.md` beside a page is the same
text without the drawings, for reading and searching. To look at a drawing:

```sh
node docs/design/redesign/shot.mjs flows/chat.html <section id> /tmp/out.png        # light
node docs/design/redesign/shot.mjs flows/chat.html <section id> /tmp/out.png dark   # dark
```

It needs the desktop app's dependencies and a browser, once per checkout: `pnpm install`, then
`pnpm --filter ./apps/desktop exec playwright install chromium`.

A section's id is in the page's own table of contents (`grep -o 'id="[^"]*"' docs/design/redesign/flows/chat.html`).

## Rules for building from it

- **The spec's look wins; the code's behaviour wins.** The design moves and restyles; it does not change what a
  feature does. Where a flow describes behaviour the app does not have, build the look, say so in the report, and
  leave the behaviour to an item of its own.
- **No feature is removed.** An entry that moves (History into Search, the developer pages under "Under the hood")
  stays reachable.
- **Approvals settle once.** Every screen that sends, posts, pays or deletes opens the approval that exists, through
  `packages/approval-core`. A canvas, a sheet or a web page is a new place to open it from, never a second way round.
- **Manut, never Buddy**, in every word a person reads. Thai has no polite particle in Manut's voice. The voice rules
  are in `design-system/README.md`.
- **Tokens and controls come from `packages/ui-kit`** (item 321). No new UI library, no second copy of a control.
- **Every state is part of the screen**: an item is not done while a screen it owns has no empty, loading, error or
  offline state from its flow.

## Corrections (these win over the flows)

The review of this folder found places where two flows disagree. Until the pages are redrawn, these rulings are the
spec, and each takes the safer reading:

- **Offline approvals.** An approval on a connected shop cannot be answered offline and nothing is queued (the owner,
  15 Dec 2026; 23 and 24 Nov 2026 decisions). A cached card stays visible while offline with "Connect to answer this"
  (on a web link, "You're offline. Connect to answer."), its answer buttons wait for a connection, and any answer
  attempted while offline is refused.
- **A message over 20,000 characters.** "Attach as file" turns the text into a text file, and the 20,000 limit does
  not apply to a file made this way (the usual file size limit does). The other way forward is to shorten it.
- **Stop while a send is in flight.** A send the person already approved finishes; Stop cancels everything after it.
  The status says what happened: "Stopped. Nothing was sent." only when nothing was, otherwise "Stopped. 1 message was
  already sent." with the sent item still shown.
- **The microphone** always turns speech into text in the box and leaves it unsent, on the phone as on the desktop.
  There is no voice message.
- **Approving from a link.** Who may approve follows `mayDecide` in `packages/approval-core/src/roles.ts` (the owner,
  15 Dec 2026): a helper with "Answer approvals" signs in as themself and can decide private messages and replies only
  (`message` and `reply`). Public posts, payments, payment confirmations, commands and deletes stay with the owner.
- **Danger buttons.** White text on `--aui-red` is about 3.9 to 1. The filled danger button uses a darker red that
  reaches 4.5 to 1 (item 321 picks it and tests it); `--aui-red` stays for dots and outlines.

## The order

| Wave | Items | Starts when |
| --- | --- | --- |
| 1 | 320 words, 321 tokens and controls, 322 faces, 323 sidebar, 331 web link pages, 332 operator console | now |
| 2 | 324 chat (after 321 and 323; it also moves the sidebar onto 321's controls if 323 merged first), 326 Settings (after 321), 327 team (after 322 and 323), 328 Code (after 323), 330 phone (after 322) | its base merges |
| 3 | 325 canvas (after 324, 238f and 238g), 329 first run (after 324) | its base merges |
| Later | 333 Manut's update feed, 334 the Thai dictionary after the owner's read | the owner says |
