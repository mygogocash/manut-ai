# apps/desktop

Manut AI's desktop app: Tauri 2 with a React 19 front end. It is a fork of **omher**, the desktop app of
[Oh My Hermes](https://github.com/rlaope/oh-my-hermes) (`apps/omher` at commit `77b8646`, version 1.1.3, MIT).
`NOTICE.md` carries their licence and says what the fork changed; `THIRD_PARTY_NOTICES.md` carries the notices of the
fonts and terminal themes the app ships.

The first pass of the fork copied the app in, renamed it, cut it loose from Hermes and restyled it with the design
tokens. The pages have since been rebuilt from the design canvas, one at a time (Home, Needs you, Team, Customize,
Artifacts, History and Settings). The Code page keeps the fork's sessions and terminals, with lanes and review added.

## Run it

```bash
pnpm --filter @manut/desktop dev         # the front end in a browser, http://localhost:5207
pnpm --filter @manut/desktop typecheck
pnpm --filter @manut/desktop test        # vitest, then the ACP registry pin script's node tests
pnpm --filter @manut/desktop tauri dev   # the desktop app (needs Rust; compiles src-tauri)
```

The app starts with no other process. In a browser the terminals and coding agents are stand-ins
(`src/sessions/host.ts`, `src/terminal/host.ts`); in the desktop app they are real.

## The runtime seam

The screens speak one protocol, `src/lib/protocol.ts` (requests by op name, events by name), and reach whatever
answers it through `src/runtime`:

| File | What it is |
| --- | --- |
| `src/runtime/adapter.ts` | `RuntimeAdapter`: `connect`, `close`, `request(op, params)`, `on`, `onAny`, `onStatus`, plus `kind` and `capabilities` |
| `src/runtime/index.ts` | `createRuntime()` picks the adapter from the choice this page started with; `can(feature)` asks what the runtime has |
| `src/runtime/setting.ts` | Settings › Developer's choice, kept in `manut.runtime`: Practice or Connected with an API origin |
| `src/runtime/mock/` | The in-process runtime: Manut and a small team, scripted turns, approvals that settle once. The default, called Practice |
| `src/runtime/http/` | Connected: a runtime over `apps/api` at one origin, signed in through the backend's own sign-in (an emailed code), with the session in the macOS keychain and requests through the shell's `api_request` command (`src-tauri/src/api_link.rs`). It reads the shop and makes the owner's everyday writes through the API's own routes, each settled once there: answering an approval, Manut's chat, pausing a routine or the whole team, what the team remembers and its routines, shops, Connections and People (rows 20 and 46). A change the API has no route for (a member's name, plugins, accounts, a coding agent's folder) answers "Not yet". See `docs/runtime-adapter.md` |
| `src/lib/bridge.ts` | The WebSocket adapter (omher's original transport). Used only when `VITE_MANUT_BRIDGE` or the page's `__MANUT_BRIDGE_URL__` names a URL, which is how the Playwright suite reaches `e2e/mock-bridge.mjs`. A page that sets `__MANUT_IN_PROCESS__` to `true` before it loads gets the in-process runtime whatever is configured, so a spec can walk Practice (`e2e/people.spec.ts`) |

In the demo runtime, type anything for a sample answer, or `/approve`, `/clarify`, `/interview`, `/delegate`.

Feature groups a runtime lacks are declared in its `RuntimeCapabilities` (`elsewhere`, `automations`, `plugins`,
`restart`, `accounts`, `models`); the app hides those screens instead of showing ones that cannot work. The in-process
runtime has only `models`; Connected has `automations` (an owner pauses and resumes a routine there, and the rest of
that page only reads). A quiet line above the account row says which runtime the app runs on.

**What a build is ready for (item 231).** A release build runs on Practice by default, a sample shop that reaches no
network and no customer, and no API address is built in. An owner signs in by a code sent to their email from the first
run's Welcome or from Settings › General, with the one `EmailSignIn` that Settings › Developer also keeps
(`src/settings/SignInPanel.tsx`; Developer is where the pretend code for trying the screens lives, too). That sign-in is
real only once the app runs Connected, and two things stand between a fresh install and that:

- the API's address is still typed in Settings › Developer, which an owner does not open (it is under "Under the hood"), so
  until a build carries one, or the owner's helper sets it, Welcome and General say that signing in is not set up yet
  and Practice is the way in;
- the API has the email sign-in off until it is turned on there, with Resend as the sender (`docs/turning-on.md`, "Email
  sign-in (E1)").

Signing in is not yet reaching the shop. A signed-in identity is a tenant of its own and starts empty, and no session can
carry a pilot shop's tenant, so a person who signs in sees no shop until the API links their account to it: the owner asks
for a one-use link code (`POST /v1/shops/owner-code`; the app's screen for it is plan item 230, in Settings › People),
sends it to the operator, and the operator enters it (`docs/several-shops.md`, "What links an owner's account to a pilot
shop"; `docs/runtime-adapter.md`, "The smallest honest path, and what it cannot do yet").

So a build is fit to give to an owner for Practice today, and for a real shop once all three are done for that owner.

**Signing up on your own (item 305).** The owner chose (4 Dec 2026) that a build carries Manut AI's API address and that
signing in by email lands a person in a workspace of their own. Built, and waiting on the owner's switches:

- A release or nightly build carries the address given as `MANUT_API_ORIGIN` at build time (the repository variables
  `MANUT_API_ORIGIN` and `MANUT_NIGHTLY_API_ORIGIN`, both unset so far; `builtInOrigin` in `src/runtime/setting.ts`). With
  one, Welcome and Settings › General sign in there from Practice with nothing typed, and a sign-in there saves Connected
  and offers "Open your workspace", which restarts the page onto it. Developer keeps the field as the override. A build
  with none behaves as above.
- On Connected, the first read of a sign-in that finds the person in no workspace asks `POST /v1/shops/first` once
  (`landInFirst` in `src/runtime/http/host.ts`; `docs/pilot-api.md`, "Your first workspace"), and shows the workspace it
  makes. No operator and no link code; a link code still joins someone else's workspace.
- It works once the API has email sign-in on and sign-ups open (`EMAIL_SIGN_IN`, `SELF_SERVE_SHOPS`). Until an operator
  counts such a workspace in, its team waits and no AI is used, and the pilot gate leaves it out of the cohort
  (`docs/decisions/305-self-serve-signup.md`).

## What was removed from omher, and why

- **The Hermes bridge.** `bridge/` (Python) was not copied; `src-tauri/src/bridge.rs` and its commands are gone.
  The shell starts no process of its own at launch.
- **Hermes install and sign-in.** The first-run gate (`BridgeGate`), the "add oh-my-hermes" offer, Settings ›
  Providers (`hermes auth add`) and the chat's connect block, with `setup.rs` and `hermes_auth.rs`.
- **Hermes on another computer.** The SSH peers (`peers.rs`, Settings › Remote machines, the Connect over SSH card).
- **Hermes profiles.** The sidebar's + menu, which listed profiles to add. Every team member the runtime reports
  is listed from the first run.
- **The oh-my-hermes session row** is not offered (its chat was a Hermes chat through the bridge), and Tasks no
  longer offers Linear (it was reached through a bot's Hermes).
- **Hidden behind capabilities**, not deleted: Automations, Plugins, Accounts and usage, Restart, and the "other
  places" chip. Their code and dictionary strings are still there.
- **Other companies' logos.** `src/assets/agents/` was not copied. Since the owner's request of 26 Nov 2026 each
  coding agent, provider and editor is drawn by its own published mark again, generated by
  `node scripts/import-agent-marks.mjs` from Lobe Icons (MIT) and Simple Icons (CC0) into `src/ui/agentMarks.ts`;
  one with no published mark draws its monogram. Model, link and source marks drawn from inline path data
  (`src/ui/modelMarks.ts`, `brandIcons.tsx`, `SourceIcon.tsx`, `src/tasks/marks.tsx`) are still in the code.
- **In-app updates.** The update endpoint and signing key were omher's, and were removed at first. Since item 63 the
  updater is on with Manut AI's own key: `plugins.updater` in `tauri.conf.json` pins the public half and names the
  `latest.json` of the newest published release, the shell registers the plugin in `src-tauri/src/lib.rs` (the Mac App
  Store edition leaves it out, `docs/app-store.md`), and `UPDATER_ENABLED` in `src/sidebar/updater.ts` is true.
  `docs/releasing.md` says how a release is built, signed and published.
- **Their packaging.** The site preview (`preview/`), benchmarks (`bench/`), the AppImage smoke test and CI runner
  scripts, the product screenshots, and their app icon and logo. The icon and `src/assets/manut-mark.svg` here are
  Manut AI's own mark (the design canvas's Logo board), drawn by `node scripts/app-icons.mjs`, which writes every
  file in `src-tauri/icons` at its own size; change the drawing there and run it again on a Mac.

Kept whole: the terminal (`src-tauri/src/sessions.rs`, `src/sessions/term/`), the coding-agent adapters
(`agent_chat.rs`, `acp_chat.rs`, `acp_agents.rs`, `dsh_chat.rs`), tasks through `gh` and `glab`, the tray,
notifications, and the four languages (English, Korean, Japanese, Chinese). Thai is not added yet.
Their words are in `src/i18n`, one file per key prefix in each language (item 128); its `README.md` says where a
key goes and how a feature adds its own area.

## Names

The product is "Manut AI". Identifiers that were `omher` are now `manut`: the crate, `~/.manut/` on disk, the
`manut://` link scheme, `manut.*` keys in local storage, `MANUT_*` variables. The bundle identifier is
`xyz.manut.desktop`. Comments that cite "BOUNDARY rule N" mean Oh My Hermes' `docs/OMHER-BOUNDARY.md`, which was
not copied.

## Tokens

`src/theme/tokens.css` has two layers: the values of `packages/ui-kit/tokens.json` under the kit's own names, and
the names omher's screens use, each pointed at a design token. `src/theme/tokens.test.ts` fails when the first
layer drifts from `tokens.json`. Geist, Geist Mono and IBM Plex Sans Thai are bundled (`src/theme/fonts.css`,
`src/assets/fonts/`), because the app allows no remote font.

The approved controls (item 321) are the kit's: `@manut/ui-kit` and its `controls.css`, which `src/ui/index.ts` loads
just before `ui.css`. They draw only with these tokens, motion.css's moves and the type scale
(`packages/ui-kit/README.md`), and `e2e/kit.html` shows each one in every state. `src/ui/Popover.tsx`, `Spinner.tsx`,
`IconButton.tsx`, `Modes.tsx` and `leave.ts` pass the kit's on, so the app's imports did not change.

The app has one shelf of toasts, `AppToasts` in `src/ui/toasts.tsx`, drawn at the root, so a page says what it did with
`sayToast` and the note outlives the page: Undo is still there after My team is left. While everyone is paused,
`PauseBanner` (`src/app/PauseBanner.tsx`) is the first thing in the main column on every page, with Resume the first stop
for the keyboard (a pause that arrives over a maximised panel gives the chat column back, so it is never left inert); it and
My team read the team's state into one place (`src/pages/pauseShared.ts`), so the banner follows a pause made on the page.
The team ops name no shop and act on the one the runtime shows, so that place keeps one team for each shop, and the banner and
the page are drawn with the shop as their key: a switch shows the other shop's, never the last one's. Both read it when the
connection opens and not while it is down, and an operation's answer outranks a read that began before it (`settle`, `mark`
and `since` there). My team (`src/pages/TeamPage.tsx`) is the members' tiles, with People under them (`TeamPeople.tsx`) and
the Add a member dialog (`AddMember.tsx`); the rules for a name and for what a role may do are in `addMemberRules.ts` and
`@manut/member-grants`. The mock bridge answers the team's ops after `mock.team` (`e2e/mock-bridge.mjs`; it keeps a pause for
each shop, a removed member whole for Undo, and its own tests are in `e2e/mock.spec.ts`), which `e2e/team-page.spec.ts` uses;
People is Practice's (`e2e/team-people.spec.ts`).

## Settings

Settings (`src/settings`) is one centred window over the app, as the design system's SettingsWindow draws it (item 326),
not a page of the main column. `window/SettingsWindow.tsx` is the frame: a dialog that takes the keyboard, keeps Tab inside,
closes on Esc (one layer at a time: a field, a question or a popover that is open takes it first), on its ✕ and on a press
outside, and gives the keyboard back to the person's name in the sidebar (the account menu's button, whose first item opens
Settings since item 323; `settingsFromMenu` in `e2e/start.ts` is that way in for the browser specs, and the e2e helpers that go
somewhere through the side menu close the window first, as it stands over the menu). The store still holds `ui.view === "settings"`
and `App.tsx` draws the view behind the window from `ui.back`, so every link that opens a page works as before.

The window is a list of pages beside one reading column, the page's name over it, text 696 wide at most, groups under grey
bands in sentence case, rows 44px, buttons 34px, fields 40px, and type on the kit's scale, nothing under 12px
(`settings.css`, held there by `settingsColumn.test.tsx`). The list is a tab list in three groups, You (General,
Appearance, Shortcuts, Voice), Shop (the team, People, Permission) and App (Updates, Remote, Machines), `GROUPS` and
`pagesOf` in `window/groups.ts`, which is the one place that says which pages a person is shown (Permission is the owner's).
The developer pages (Terminal, Providers, Computer, Worktrees, Source control, Artifacts, MCP and Skills, Workflows,
Developer, `HOOD_PAGES` in `pages.ts`) sit under one entry, "Under the hood", which is closed until someone opens it and is
remembered open on this computer (`manut.settings.hood`). A link to one of its pages (the palette, a page's own button)
opens it by itself, so a name like "Settings › Terminal" still lands where it says. When the window is narrower than
756px (the app narrower than about 805px) the list stacks above the page as rows that wrap. Its segmented switches are
Home's 28px pill, one part for both (`Modes` and `.ui-modes` in `packages/ui-kit`, which `src/ui/Modes.tsx` passes on).

Every change on the pages that keep plain values on this computer saves at once (Shortcuts, Remote, Machines and the developer
pages are not among them yet: their rows are not such values, so they make their change and say nothing), and the row says what became of it (`window/save.ts`, `Row`'s `save` and `offline` in
`DevRow.tsx`): a ring while it goes out, "Saved" for two seconds, "Couldn't save" with the old value back and the reason under
the row, and "Offline" in place of the value for a row that needs a server there is none of.

On the pages above that save, a row that changes a setting is a `SavedRow` (`window/SavedRow.tsx`), not a `Row`: it owns one saver and hands the way to run
a change to the controls inside it through a context (`window/rowSave.ts`). The switch and the segmented choice that report
to it are in `window/controls.tsx`, and only the pages that save import them; the shared `Toggle` (`pages/kit.tsx`) and
`Modes` stay free of hooks, because many tests draw a view by calling its components as plain functions. A select or a field
reports its own change with `useRowSave()`, and passes an undo when the old value must come back on a refusal. A control
outside a `SavedRow` makes its change and says nothing. A handler that only opens a question (the Alpha channel's confirm)
returns `NO_CHANGE` and the row says nothing until the question is answered. A row that only shows a fact stays a plain `Row`.
`RowsThatSave.test.tsx` fails when a control that changes a setting stands in a row with no place for "Saved".

Adding a page is one entry in `PAGES` (`src/settings/pages.ts`): its id, the name and icon it shows, where it sits
(`everyday` or `hood`, and for an everyday page its group), and the component that draws it, imported there. Settings'
list, its body (`Settings.slot.tsx`) and the palette all read that list, so a new page adds no line to either (item 128).

## The command palette

Command-K (Ctrl+K off macOS) and the side menu's Search open one box over whatever is showing (`src/palette`): a
text field over a list in three groups, filtered as you type by plain, case-insensitive matching on the words the rows
show, in the app's language. **Go to** is every page of the side menu and every Settings page. **Do** is what the app
already offers somewhere else: a new thread with Manut, New session, New lane, the microphone and voice mode, Pause
everyone (which only opens the Team page's own question), the language, and Practice or Connected. **Chats** is what
History's search finds for the same words, and the last row, "Search History for ...", opens History with them in its
box. Up and Down move, Enter picks, Esc closes and gives the focus back to where it was; Command-K again closes it too.
It does not open while an input method is composing, and a terminal keeps its own Command-K (clear) and Ctrl+K.

It has no power of its own. `src/palette/registry.ts` lists the actions as data, each naming where else the app presses
the same thing (`elsewhere`), and `registry.test.ts` fails when an action settles an ask, sends, removes or pays, or
when its other place is gone. An action that needs a place that is not open (a chat box, a project, the Team page,
Settings › Developer) is not listed, because that place registers it while it shows (`src/palette/places.ts`), and a
later item adds an action with one entry in `ACTIONS`.

## Lane pane and terminal keys

The pane beside a lane also has settable keys for showing it and its Diff, Preview and Tests chips; the bottom terminal
panel has settable split keys. [Keyboard shortcuts](../../docs/keys.md) lists their defaults and where each acts (167f).

## Back and forward

Command+[ and Command+] (Ctrl+[ and Ctrl+] elsewhere) revisit the pages, chats and lanes opened in this run, in their
opening order (item 167k). The first and last place are ends; opening a different place after Back drops the forward part.
Opening the same place twice adds no visit. Settings remembers its subpage and its own return place. This list lives only
in the store's memory (`src/state/navigation.ts`), starts afresh on reload, and clears when the shop changes; the existing
resume snapshot keeps the current place as before, with no history in it.

Both actions, `nav-back` and `nav-forward`, are set in Settings > Shortcuts (item 99; General > Keyboard before it), after Previous lane and
Next lane. The key sheet's Go to group shows the person's own keys with Change, as for every other settable action (167d).
They follow older actions in shortcut matching, so a bracket key already given to another action keeps its meaning.

The keys belong to a text field, contenteditable, terminal, terminal find bar, the code pane (`data-own-find`), open menu,
list or dialog while it has focus. A claimed key, composition, key recording, first-run setup, the palette and the key
sheet also keep them. In particular a terminal keeps Command+[ and Command+] for its own panes. Outside those places a
move dispatches only `ui.navigate`, restoring navigation fields, never replaying what opened the place and never flushing
queued messages. No ask, message or approval is sent or settled.

## Find in a chat

Command-F (Ctrl+F off macOS) in a chat's view (Manut's, a member's, a coding chat, a lane's, and a job's lanes side by side)
opens a bar at the top right of the chat's column (`src/chat/find`), the terminal's own find bar in the chat's column: a field,
"3 of 12", Match case (Aa, Alt+C), Previous and Next (Enter and Shift+Enter work from the field) and Close. Esc closes it and the
chat box has the keyboard. It finds across the messages and the steps, case-insensitively unless Match case is on, Thai text
and any other script alike. It is one of the keys Settings › Shortcuts lets the person change (`find`).

It reads the page, not the store: only text the chat draws can be found, so a key the chat shows masked is found masked and never
by its value (`read.ts`). A turn's steps are folded behind "Worked for 41s · 6 steps"; while a bar is open the activity line draws
them hidden so the bar reads them the same way, and the group a match is in opens while that match is the current one and shuts
again when the person moves on, unless they had opened it (`folds.ts`, `Activity.slot.tsx`). A step's own change, the agent's
thinking and a subagent's rows are found only while they are open. Nothing is typed into the messages: with the CSS Custom Highlight
API (`CSS.highlights`, tested at run time) the matches are painted by the browser, the current one in solid amber; in a web view
with none (the macOS 11 one) a layer of boxes beside the column marks them, the current one ringed (`paint.ts`). Nothing is sent
or kept: what was typed goes with the bar.

The key is left to the page, and the chat's bar does not open, in a terminal and its find bar (which has the same key), in a pane that
marks itself `data-own-find` (the pane beside a lane), over an open menu, list or dialog, while the palette is open, while the first-run
setup fills the window, and when no chat is on screen (`src/chat/find/host.ts`, `src/app/shortcuts.ts`).

## Safety settings

`src-tauri/tauri.conf.json` has a content security policy for the packaged app (scripts and styles from the app
only, no remote origin, no socket) and a looser one for `tauri dev` (Vite on `localhost:5207`). The file names no macOS
signing identity. The release workflow (`.github/workflows/release-desktop.yml`, `docs/releasing.md`) signs the Mac app
with the owner's Developer ID and notarises it when the five Apple secrets are there, and checks the result; with one
missing it builds an unsigned draft under the ad hoc identity `"-"`, says so in its summary, and that draft is not to be
published.

## Tests, and what was left

- The Playwright suite (`e2e/`, about 280 spec files) runs in CI as eight shards of whole spec files balanced by their
  measured time (job `e2e` in `.github/workflows/ci.yml`, `.github/scripts/e2e-shards.mjs`, `e2e/timings.json`), and a
  failing spec fails the run; run one file locally with `pnpm exec playwright test e2e/<file>`. Specs of removed
  screens were deleted or skipped, each skip with its reason beside it.
- The Rust tests run in CI as well (job `rust` in `.github/workflows/ci.yml`): `cargo check --locked` and
  `cargo test --locked` on Linux, and on macOS in two halves that together hold every test once.
- Dictionary strings of the hidden and removed screens were left in the four language files.
