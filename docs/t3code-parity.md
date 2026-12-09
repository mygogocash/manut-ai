# T3 Code's features, and what Manut AI has of them (26 Nov 2026)

On 26 Nov the owner pasted the features a video names for T3 Code and asked which Manut AI has, and for a plan for the
rest. Two read-only surveys checked each one against the code and `docs/plan.md` that morning; nothing here is from
memory. Of 71 features, Manut AI had 12, one built and switched off, part of 26, and none of 32 that morning; the
Today column was read against the code again on 3 Dec 2026 (item 236). The plan's rows for the rest are items 94 to 111.

T3 Code is MIT licensed (`pingdotgg/t3code`), so its code may be lifted with a credit, as items 72 to 77 did.

Words used: **has** (works today), **part** (some of it), **off** (built, switched off), **no** (nothing built). "Asks
first" means the one ask path (`packages/approval-core`).

## Where the two apps differ on purpose

T3 Code is for a developer running many coding threads on many machines. Manut AI is for a shop owner with a team that
asks before anything public, costly or irreversible, and a code editor beside it. Three things follow, and the plan
keeps them:

- Whatever an agent, a webhook, another app or another machine starts still asks the person as it would in a chat.
  No feature below adds a way round the ask.
- The brand's look is the default (`docs/design-audit.md`). The owner chose full themes for the whole app on 27 Nov
  2026 (item 99b): a person may make a theme of their own or import a VS Code theme, and every theme keeps text at 4.5
  to 1.
- Other machines, a tunnel and a public address cost money or open the Mac to the network, so each is built switched
  off and the owner turns it on.

## The basics

| Feature | Today | Plan |
| --- | --- | --- |
| Open source; you bring your own AI subscriptions | has: MIT, the `LICENSE` file at the root (the owner, 27 Nov 2026), and the person's own CLI sign-ins, no model key of ours | 111a |
| Desktop app | has (Mac, 0.1.1) | |
| A web app against your own instances | part: `apps/web` is the shop owner's pages and the phone app, whose Your Mac tab (Your machines since item 108d) works with each machine the person paired, as the server mode row below says; it is not a web front end to a Mac by its address | 108 |
| iOS and Android apps | part: an installable web app; the phone's Your Mac tab is item 78c | 111 |
| macOS | has (Apple silicon and Intel, unsigned until the Apple secrets) | |
| Linux | has, never run in a release (item 111b): the release workflow builds an AppImage and a .deb into the draft, unsigned, and the updater uses the AppImage (`docs/releasing.md`) | 111 |
| Windows, Windows ARM | part: the release workflow builds the NSIS installer into the same draft (item 111c), unsigned until the owner buys a code-signing certificate, so SmartScreen warns, and no release has run it yet; no ARM build | 111 |
| Stable and nightly channels | has, waiting on the owner's nightly key (items 111d and 141c): Settings › Updates (item 326's page; it was a row of General) picks Stable or Nightly, kept on this Mac; the nightly builds the early-access branch each night it changed into a feed signed with a key of its own (a schedule still runs `main`'s copy of the workflow, which reads `pilot/week-1` until the first release pull request carries alpha's file to `main`), so a stable build offers Stable only and says where the nightly build is (`docs/releasing.md`) | 111 |
| Imports your threads and projects on first launch | has (item 101e): the first launch after the setup offers the folders Claude Code and Codex worked in that are still on this Mac, with their conversations counted; the picked ones join the Code page and their conversations show in History, where they continue. History's Bring over… offers it again. Read-only; Codex's compressed sessions are read like plain ones, and one that cannot be unpacked is skipped and counted (106b) | 101 |
| Thread switching on a bad connection | no (only the phone link's catch-up); designed in item 278, not built (`docs/multi-machine.md`, part 13: the last 8 chats kept in memory on the client and shown at once, marked as of when, with their asks waiting for the machine; the machine holding a dropped device's journals 15 minutes and answering a catch-up with the chat's changes; a slow answer no longer ending the session) | 108, 278 |

## Agents and models

| Feature | Today | Plan |
| --- | --- | --- |
| Codex, Claude Code, Cursor, Grok, OpenCode, Antigravity, Muse Code, Pi | part: all but Muse Code and Pi (item 170: pi asks before nothing, so the app starts it nowhere; a person may still type `pi` in a shell row). Cursor and Antigravity run as chats over ACP (item 101a): replies, steps, asks and Cursor's questions, each held to the modes in which it asks, and a thinking-level switch for any that reports `thought_level` (Antigravity, item 263); a Cursor whose own settings say Run Everything does not start. Grok runs as a chat over its ACP server too, and still as its own terminal (item 101b): held to its asking mode, never sent its `/always-approve`, and not started while its own settings (or Claude's `defaultMode`, which it reads) skip asks, which this Mac's do today; not yet run signed in. Muse Code (Meta's `muse` CLI, whose server speaks its own MSP, not ACP) is not installed here, so nothing was built for it: needs the owner | 101 |
| The ACP registry, and any ACP agent by hand | has (item 101c): any ACP agent by hand, and the registry's agents on Settings, Providers, From the ACP registry, with a search, from a pinned release compiled in and never fetched (`v2026.11.26-3667256`, 46 agents: 23 offered, 14 already in Providers, the rest not offered with the reason). Add… opens the same confirm card, drafted as a bot's draft is, with the line to install it or the archive to download, which the app never runs or fetches. A registry agent is held exactly as one added by hand, to the mode its conversation opened in, and one that opens in a mode named as skipping asks is sent nothing (item 263). An entry that names environment variables (Auggie, Muse Code today) is offered with a card that keeps a value for each in this Mac's keychain, never handed back to the page; Add waits until each is kept, and the agent starts with exactly those values, or not at all, saying which is missing (item 263c, `docs/decisions/263c-acp-env.md`) | 101, 263, 263c |
| Reuses installed agents and their sign-ins | has | |
| Several accounts of one provider | part: Claude Code, Codex and Grok (item 101d; pi's went with item 170, since the app starts pi nowhere); Grok signs in with `grok login`; Grok shows no usage or limit; not oh-my-pi or Gemini CLI; off on Windows | 101 |
| Pick the model that writes titles, commit messages and PR words | part: chat titles, PR words and commit messages (a proposal to copy, item 262) by Claude Code only, off by default | 96 |

## Orchestration

| Feature | Today | Plan |
| --- | --- | --- |
| Sub-agents across agents and models from one prompt | has, never run with a real round of helpers (item 102): Ask several agents in the + menu starts up to three lanes on different agents and models as one job, each an ordinary lane in its Ask mode, shown side by side with their answers gathered and a Compare that only fills the box; a lead's Start helpers card, once the person approves it, starts helper lanes from a snapshot of the lead's folder within a budget and the Mac's memory cap, with Stop, landing one at a time and Take back; cards still show an agent's own subagents | 102 |
| A worktree for each thread | has (lanes, Settings, Worktrees) | |
| Agents open, manage and message other threads | has (items 102k and 102l): a coding chat reaches the chats the person listed under its box through read, send and open cards that each ask first, never across shops or accounts and never answering the target's asks; on Connected, Buddy's chat does the same over the shop's conversations, for the shop's owner (`docs/connected-chat.md`) | 102 |
| Drag a thread into another for its context | has (item 97): a Recent, History or lane row dropped on a box, or Bring context from… in the + menu; the app builds the text with no model and shows it before it goes | 97 |
| The app as an MCP server that other apps drive | has, off, never tried with a real MCP program (item 103): `manut --threads-mcp` relays to one local socket; Settings › MCP and Skills › Other programs has the switch (off by default), the list of chats a program may reach (at most 10) and a card that lets a program in once per run; once let in, its reads, messages and new lanes are cards the person answers (`docs/mcp-threads.md`) | 103 |
| Hand a thread to another agent mid-way | has (item 97): Continue with… on a coding chat's agent chip, a new chat in the same lane with the old one's context unsent; one agent works in a lane at a time | 97 |
| Annotations on a selection, sent with the next message | has (item 97): Add a note by a selection in an answer or a lane's pane, sent before the message as a quote | 97 |

## Other machines

| Feature | Today | Plan |
| --- | --- | --- |
| A server mode with a small web app | off, never run with a real relay and a second Mac (items 108a to 108d): this Mac can run as a machine, started at login with its page hidden and no Dock icon after a consent sheet, with a menu bar line; the phone's web app has a Your Mac tab with each machine's chats and asks, New thread, messages and pictures | 108 |
| Choose the machine for a thread; load balancing | off (items 108c to 108e): New thread has a machine chip in the web app and in the desktop, and a request starts a chat in Ask mode on the machine; the pick is the machine with the most room for the project and agent, a Prefer machine first and a Less one after, and never a Manual one | 108 |
| A tunnel, Tailscale, several routes a machine | off (items 78f and 108j): the relay phone link and Tailscale's own HTTPS road (`remote_door.rs` behind `tailscale serve`, the phone trying the tailnet first and the relay after 1.5 seconds) are built, and so is the local network road, desktop to machine only, to private addresses and never announced; each is off until the owner turns it on, and a real tailnet with phones was not tried | 78, 108 |
| A remote terminal | off, never run from afar (items 108f and 108k): a terminal from a machine needs the Terminal permission and a passkey each time it opens, starts the machine's own login shell in home or a listed project and never a named command, and closes after 15 minutes idle; the web app's terminal is `@xterm/xterm` with no clipboard writes | 108 |
| A diagnostics page for each machine | has, never run against a second Mac (item 108h): the machines page shows each machine's road, version, room, disk, keep-awake state, Tailscale state, agents (installed, enabled, signed in) and update state, and Manage's Details reads its masked report and its connections; Report a problem (item 105) is for this Mac | 105, 108 |
| Machines kept for a role | part; the role is set at the machine and its `start` holds to it (item 278e, `docs/multi-machine.md`, part 14: Anything, These projects only or Only when picked by name); the clients' pick reads it (item 278f: Freest leaves out a machine kept for other projects or for picking by name, puts first one kept for the project and says so on the chip, the list greys the former, the machines page shows the role); changing it from afar is 278g | 108, 278 |
| One-click updates everywhere | off, never run for real (item 108h): Update all on the machines page asks each idle machine to install its newest build from the signed feed, the request naming no source or version, and a busy machine waits | 108 |
| Copy an MCP address | has (item 103b): Settings › MCP and Skills › Other programs has a Copy for the line that adds the server to Claude Code and one for the block that programs keeping an `mcpServers` file take | 103 |
| Permissions for each remote connection | has (item 108b): Watch, Answer, Work, Terminal and Manage for each connection, each request checked against the connection's level (`src/remote/serve.ts`); a record from before reads as Answer | 108 |
| Threads started by a webhook, held up to a day | off (item 109): an address on an allowed workflow's card starts that workflow, in its careful lane, when a pull request opens on GitHub or a payment succeeds on Stripe; checked at the API (signature, freshness, the delivery's id) and held there up to a day while the Mac is away; nothing of a delivery reaches the agent. Built switched off: the owner turns on `HOOKS_ENABLED` beside the relay | 109 |
| Move a project to another machine | off, never run between two Macs (item 108i): the source lists what it would send first and never sends ignored files, credentials, hooks, lane folders or app refs, a passkey is asked on each side, and the target writes a new folder under home and deletes nothing | 108 |
| Open in VS Code, remote too | part: this Mac only (item 107): Open in an editor from a session's or a lane's row menu and the palette, for an editor found here (VS Code, Cursor, Windsurf, Zed, Xcode on a Mac), never run against a real editor; no remote folder. Designed in item 278, not built (`docs/multi-machine.md`, part 15): a remote lane's files read and saved through the channel in Manut AI's own editor, saves needing the Terminal permission, and Open on that machine in an editor it has; the editors' own remote development refused | 107 (local), 108 and 278 (remote) |
| A remote browser in the app | part (items 108g and 108l): a machine's preview shows in a window as pictures with Take control, held to the preview's own address; there is no general remote browser (outposts drive a browser for the shop's team, not shown in the app) | 108 |
| Pictures and video over a remote link | part: pictures of a machine's preview and of a phone simulator's screen (items 108g and 110), and no video | 108 |
| Phone simulators in the app | has, never run against a real simulator (item 110, `docs/phone-simulators.md`): Code, Phone simulators lists this Mac's iPhone simulators and Android virtual devices when Xcode's or Android's tools are here (a plain line when neither is), starts one with no window, shows its screen, takes taps and typing on an Android device, shuts it down and erases it while off; a paired phone with Work lists, starts and shuts them down and sees a screen over 108g's pictures, and erasing stays on the Mac. An iPhone simulator is pictures only: `simctl` has no tap | 110 |

## The sidebar as an inbox

| Feature | Today | Plan |
| --- | --- | --- |
| Settle instead of archive, with undo | has (item 94: Undo in a toast and with ⌘Z) | 94 |
| Snooze until a time or until it finishes | has (item 94; lanes and terminals keep their marks across a restart) | 94 |
| Archive; pin | has | |
| A Working section | has, off by default (item 94) | 94 |
| Threads that wait on you rise to the top | has (Needs you) | |
| Cmd+Enter sends in the background | has (item 95): from Home, with a line that opens it; Settings swaps Enter and Cmd+Enter | 95 |
| A thread on a schedule | off (workflows, item 77b; routines for the shop's team) | 94 |
| Steer or queue, a key to swap, a default | has (item 95): Settings › General › Chat box; until the person picks, a team member's chat takes it in and a coding chat waits, as each did; Cmd+Enter does the other for one message; the held message keeps its buttons | 95 |
| Select several rows; bulk snooze, settle, new titles | part: select and bulk Pin, Snooze, Done for now, Archive in Recent and History (item 94); Write the title again is one row at a time (item 96) | 94, 96 |
| Auto-settle after some days | has (item 94: 3 days by default) | 94 |
| Several drafts; stash one | has (item 95): Drafts at the top of Home, five kept with their pictures and files; Cmd+S puts a chat's draft there, to take into any chat or project | 95 |
| Snapshot of any app with a global key | has, never pressed on a real Mac (item 104): a key set in Settings › Computer, off until turned on (⌃⌥⌘M suggested), reads the front window with computer use's reader and refusals, masks what looks like a key, and opens a new chat with Buddy whose box holds it; nothing is sent until Send. Without Accessibility it says so with the Open button (`docs/computer-use.md`) | 104 |
| Swipes on the phone; Live Activities | no (Live Activities need a native app) | 78c, 111 |

## Pull requests and git

| Feature | Today | Plan |
| --- | --- | --- |
| A thread links the PR it opened; a PR viewer | has (item 100): a coding chat that runs `gh pr create` is linked to the request both ways once one view finds it in the chat's own repository; Tasks › Pull requests opens any request in the app (description, checks, files and counts) | 100 |
| A PR tab to review and merge, by merge readiness | has (item 100): Tasks › Pull requests lists every project's open requests under bands by readiness; Merge is the lane's own ask, for a lane's request or any other of the project's | 100 |
| A thread settles when its PR merges | has, for a lane, when the host said it merged (item 94) | 94 |
| Frugal PR monitoring | has (item 100): a GitHub list is read again only after `If-None-Match` says it changed (a 304 costs no rate limit), a check still ran, or ten minutes passed; the page reads at most once a minute while shown, never hidden | 100 |
| GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo | part: GitHub and GitLab to merge; Azure DevOps (`az`) and Gitea or Forgejo (`gt`) listed read only when their CLI is here (item 100b); Bitbucket not offered, as no Atlassian CLI documents a list to read | 100, 100b |
| Control worktrees; no-project threads; new project with GitHub | part: where and how; New project on the Code page makes a folder in home with git, and Make it on GitHub too runs `gh repo create` through its ask, pushing nothing (item 100b) | 100, 100b |
| Project icons | has (item 100b): a project's folder header and Kit's band show the favicon or logo its folder keeps, read by the shell only, drawn only as an image | 100b |

## In the chat, use, look and trouble

| Feature | Today | Plan |
| --- | --- | --- |
| HTML an agent draws, with scripts | part (item 98): an html or svg block of an answer shows as a drawing on Show drawing, in a closed box, without its scripts: in WebKit a sandboxed script can reach the network in ways no policy covers (`docs/security/chat-drawings.md`) | 98 |
| Files land where the agent can use them | has | |
| Use across accounts and machines, outside sessions too | part: what Manut AI starts and, with a switch, what Claude Code and Codex write for sessions run outside it, this Mac (item 106; Codex's compressed sessions are read too, item 106b; other Macs are item 108) | 106 |
| Limits left for each account | has | |
| Send when the limit resets | has (item 95): a coding chat on a limited account offers Send at <time>; sent once when the account is usable, within the hour, else it asks first | 95 |
| Themes, VS Code themes, chat width and fonts | part (item 99b, the owner's choice of 27 Nov): light and dark, text size, chat width (narrow, medium, wide), themes of the person's own (made from the look in force, six main colours edited, renamed, deleted, kept on this Mac) and VS Code themes imported from their JSON file, the terminal's colours included; each refused with why when its text reads under 4.5 to 1. Fonts not done | 99b |
| Keybindings you set | has (items 99a and 99): Settings › Shortcuts, a page of its own, lists every shortcut by group and sets it, kept on this Mac only: Change, Add a key, a mark to remove a key and Reset for each, Reset all; a key another action has is refused with why and can be used here instead; the team's ⌘1 to ⌘9, the saved scripts' ⌃1 to ⌃9 and Stop (Esc) are set like the rest (the modifiers are the person's, the numbers stay), and the two terminal splits are one pair for the panel's terminals and a session's; what stays fixed is listed with why (an approval card's 1, 2 and 3, and the terminal's own pane and text keys). Item 150 added find in a chat, ⌘F; item 167d the key sheet, ⌘/, which lists every key by group and shows each where its action is; item 167k adds Go back and Go forward, ⌘[ and ⌘], Ctrl+[ and Ctrl+] elsewhere, through this run's pages and lanes, leaving fields, terminals and the code pane their keys | 99 |
| Settings for a project or an environment | part: Kit's level, rules and folders for a project; its worktree choices (item 99a); and, in Settings › Source control › For one project (item 99), whether it pulls its default branch by itself, the method a merge's ask starts with and whether agent credits are left out of the message it proposes, each as all projects' or its own. The editor "Open in" uses is also set for one project (item 280, Settings › Developer › Editor); the terminal's look and the chat box stay for all projects | 99, 280 |
| A command that gathers what is wrong for an agent to fix | has (item 105): Settings › Under the hood › Report a problem and a palette row show a masked report (versions, agents installed and signed in, the last problems, switches), then Copy, a coding chat with the report in its box (not sent), or an issue drafted after a confirmation | 105 |
| Computer use (T3 Code has none) | has, never run against a real window | |
| Voice | has, never tried with a real microphone | |
| A command palette | has | |

## The order

1. What a person meets every day and needs nothing from the owner: the inbox (94), the chat box (95), titles and
   words (96), context between threads (97), drawings in the chat (98), pull requests (100).
2. Agents and trouble: more agents and import (101), report a problem (105), use everywhere (106), open in an editor
   (107), keybindings (99).
3. What must be designed first because it can act for the person: several agents on one job (102), the app as an MCP
   server (103), a snapshot key (104), webhooks (109).
4. Other machines (108) and simulators (110): a design pass first, as item 78 had, then phases; built off.
5. What the owner decides: platforms, channels, native phone apps and the licence (111), themes (99).
