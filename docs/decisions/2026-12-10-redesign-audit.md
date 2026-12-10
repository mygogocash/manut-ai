# 10 Dec 2026: the redesign spec against alpha, flow by flow, and items 359 to 374

The owner, 10 Dec 2026: "implement 100x faster without any broken and 100% align with my vision. also please maximize
elephant and golden fish with swarms skill". The redesign spec (`docs/design/redesign/`) is that vision written down, so
eight readers, one a flow, each starting with nothing but its brief, read it against alpha at 52c0ad19 and listed what the
code lacks, with the file and line of what exists and of where the missing part goes. They were Claude (Sonnet,
read-only): Codex, which `codex-review` names for audits, could not run, because its sign-in on the Mac Studio had expired.
The lead checked three of their claims in the code before building on them (the member page's `.mp` class, drafts keyed
by chat alone, Activity dropping a failed action), and each item's brief starts by confirming its gap, as the 5 Dec
lesson in `codex-review` asks.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 10 Dec 2026 | The gaps that need no call of the owner's become items 359 to 374, each a group of gaps in the same files, so that one helper builds each group and two items rarely touch one file. | The spec is the owner's vision; one item a gap would be eighty pull requests, and grouping by area keeps one pull request a ticket without conflicts between them. | Claude | Rows 359 to 374 of `docs/plan.md` |
| 10 Dec 2026 | Left for the owner, not made into items: a helper with "Answer approvals" approving a send or a post (approvals, README:76, against `packages/approval-core/src/roles.ts`); answering an ask offline (the spec's queue against the 24 Nov decision, `archive.md:958`); amounts and budgets on asks (payments, parked as row 189); waking a Mac and moving work to the cloud (`docs/multi-machine.md:64-65`, a non-goal); shop webhooks such as "new order in Shopee" (row 109 built GitHub and Stripe only); sharing a folder with the team; Skills and Workflows for every member (`more.md:124`, `:289-303`); the console at its own address. | Each widens what a member or the app may do, or needs money, an account or a launch call (`CLAUDE.md`, "Always ask the owner first"). | Claude | The owner's answer |
| 10 Dec 2026 | The rest waits as "Later" below, each its own item once a slot is free and nothing it touches is in flight. | Builders are the limit now (one helper account works on this Mac), and these are smaller or need a design first. | Claude | Making a row of any |

## What each item takes from the audit

- **359, Team** (`flows/team.md`): the member page borrows the model picker's `.mp` class and draws as its 26px pill
  (`pages/MemberPage.tsx:49`, `chat/model/model.css:9`); no doing-now line, no "Needs a look" reason; no Pause everyone
  switch in Settings › Security (`settings/SecurityPane.tsx:91`); inviting yourself is not refused
  (`packages/people-rules/src/index.ts:120`); removing a busy member does not say what stops (`pages/TeamPage.tsx:273`);
  Pause everyone's confirm has no "Pausing…" (`TeamPage.tsx:234`); ⌘K and a member's face open the chat or a panel, not
  the member's page (`palette/registry.ts:331`, `chat/parts/Header.tsx:23`).
- **360, Activity** (`flows/more.md:211-238`): failed and unknown actions are dropped (`runtime/http/work.ts:268`);
  every approval reads "Approved before it went out" where the spec says You approved, Allowance or Automatic
  (`work.ts:238`); the export is one file in the computer's zone, where the spec splits it by month over 10,000 lines
  and adds a UTC column (`pages/activity.ts:237`).
- **361, Drafts by workspace** (`flows/account.md`, the switcher's edge cases): drafts are keyed by chat alone
  (`app/drafts.ts:17`), so a half-typed message shows in another workspace's box after a switch.
- **362, Needs you** (`flows/approvals.md`): no skeleton, no "Couldn't load what's waiting" with Try again, no grouping
  over 20, no "From a deleted chat", no J and K, no "You answered 5 today" (`pages/NeedsPage.tsx:131-159`).
- **363, The approval card** (`flows/approvals.md`, Answer and Ends): no "Sending…" or "Still sending" after 10 seconds; a
  refused send shows on the job's canvas, not the card, with no Copy the text; the settled line has no time ("Sent ·
  14:02"); a phone's answer reads "Answered elsewhere" though the card knows it came from the phone
  (`remote/fromStore.ts:117`), and a link's answer is never worded; no polite live region for a new card, and focus moves
  to the next card only after Change (`chat/cards/Cards.slot.tsx`). The Connected card names neither the member nor the
  recipient (`runtime/http/view.ts:233`).
- **364, Memory keeps no secret** (`flows/more.md:109`): any 1 to 280 characters are saved
  (`packages/shop-memory/src/index.ts:130`); a password, a card number or a full ID number must be refused, saying why.
- **365, Routines** (`flows/more.md:257-280`): an opened routine shows its newest run only, while the API keeps 30
  (`apps/api/src/routine-store.ts:53`); no "Waiting for you", "Paused with everyone" or "2 of 3 sent"; a removed member's
  routines stay on and skip as `member_off` instead of turning off with the reason.
- **366, Rename a chat** (`flows/chat.md`, the chat row): Rename is greyed "Not available yet"
  (`sidebar/RowMenu.tsx:243`), no F2, and a chat's title is its first words for good (`apps/api/src/chat-store.ts:281`),
  where the spec has the model write a short title once.
- **367, The diff as an editor's** (`flows/code.md`, Read the diff): no file column with M, A and D marks in the Diff tab
  (`code/PaneDiff.tsx:260-333`), and a screen reader hears added, removed and unchanged lines alike
  (`chat/activity/Work.tsx:55`, `work.css:128`).
- **368, Delete a chat with Undo** (`flows/chat.md`): no 8-second Undo, and a running turn is not asked to stop first
  (`threads/RemoveConversation.tsx:124`).
- **369, Web links say what is true** (`flows/weblinks.md`): the delete page says "Nobody answered in 24 hours" and "The
  Manut AI team asked to delete", where the link lasts 1 hour and the owner asked (`apps/web/src/delete/strings.ts:93-136`,
  `apps/api/src/workspace-settings.ts:38`); LINE's notification text names the customer where the spec says "Something
  needs you" (`apps/api/src/owner-line-messages.ts:113`).
- **370, Sign out and sign in** (`flows/account.md`): Sign out signs out at one press, with no "Sign out, or Stay" and no
  word that Kit's builds on this Mac will pause (`settings/SignInPanel.tsx:172`); the email field is not focused on load,
  a bad address shows only on submit, and "Signed in" is not announced (`settings/EmailSignIn.tsx:118`).
- **371, The workspace's name and switcher** (`flows/account.md`): the name typed at first run is kept on this Mac only,
  so the switcher keeps "My workspace" (`state/createStore.ts:1856`); equal names are not told apart, a failed switch shows
  the raw error, and ⌘K has no "switch" (`sidebar/WorkspaceMenu.tsx:70`, `palette/registry.ts:266`).
- **372, An owner's preview** (`flows/code.md`, Ready for you): the Simple view draws no preview, so an owner can neither
  start nor see the page Kit made (`code/ownerLane.tsx:40-69`, `code/OwnerWork.tsx:88`). Waits for 358, which changes the
  Simple view.
- **373, A removed member's asks end** (`flows/approvals.md`, Ends): removing a member leaves their pending asks open on
  the real API (`apps/api/src/routine-store.ts:777-801`); end them through `packages/approval-core`'s
  `withdrawTransition`, as the end-to-end mock already does.
- **374, Night replies** (`flows/more.md:345-365`): a window that crosses midnight may be up to 23 hours 59 where the spec
  allows 12 (`packages/approval-core/src/allowance.ts:92`); the morning note counts answers only, with no "1 is waiting for
  you" or "Nobody wrote last night".

## Later

Chat: a machine chip and a project chip on Home's Make with Kit, remembered; ⌘K grouped by Chats, Files and drafts,
Members, Actions and Settings, with its loading, error and offline states; a turn that keeps running on the server through
a dropped connection; drafts kept on the account; ⌘⇧M for voice and its 2-minute stop; Find loading older messages; Reply
there's chip; the Manut page one card at a time; small misses (an attachment chip's preview, Copy on a table, typing
anywhere goes to the box, the model chip amber while busy). Code: a build card in a chat; the owner card's working face;
the preview's width switch, ⌘T, "Starting the preview…" and "port 3000 is in use"; "passed on retry" and a ring a check;
sizes for binary files and kept folders. More: Memory grouped by subject with a Saved toast and "Why this answer"; offline
states on every More page; Artifacts' link mark and Unshare; an allowance's uses and a Revoke that names its routine.
Account: the shell's offline banner with Reconnecting and its retry times; How Manut answers offered from a chat; testing
a tool before it is added. Approvals: a recipient's tooltip, Show all and the member's face on settling. Team: "Your access
changed" for a helper. Web links: the receipt link and mail; "Open in the app" on the join page; hand-off links for
artifacts and pages. Machines and the phone app are another session's (rows 335a to 350), and most machine features are
built and switched off (rows 108a to 108n, 283).
