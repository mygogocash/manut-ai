# Credits

Manut AI is built on other people's good work. This file names every project we took code, ideas, wording or test vectors from, what we took and under which licence. It moved here from the README on 26 Nov 2026, word for word. The desktop app's own notices are in [`apps/desktop/NOTICE.md`](apps/desktop/NOTICE.md) and [`apps/desktop/THIRD_PARTY_NOTICES.md`](apps/desktop/THIRD_PARTY_NOTICES.md), which also list the coding agents' and editors' marks (Lobe Icons, MIT; Simple Icons, CC0).

## Where each part started

| Path | What it is | Started from |
| --- | --- | --- |
| `apps/api` | Cloudflare Workers backend: tenants, members, tasks with exact-action approvals, a one-use dispatch broker, an encrypted credential vault, schedules, retention | GoSpark's `cloud/` at `a7537c80`, lifted whole |
| `apps/web` | The owner's approval page (`/approve/:token`), the page an invite link opens (`/join/:token`, off until signing in by email is on), the owner's web app for the phone's home screen (`/app/`, `docs/web-app.md`, off until signing in by email is on) and the operator console (`/ops`), served from the API's own origin by a pages Worker behind the API Worker | The design canvas's classes and states; the desktop's reading of approvals (`apps/desktop/src/runtime/http/approvals.ts`) |
| `apps/desktop` | The desktop app (Tauri 2 + React 19): shell, chat, Needs you, terminal and coding-agent adapters, running on a demo runtime until the real one exists | A fork of Oh My Hermes (`apps/omher` at `77b8646`), Hermes bridge removed |
| `apps/phone` | The iPhone and iPad app (Tauri 2's iOS target), hosting `apps/web`'s Your Mac pages, Practice mode and the shared client as they are, with a Keychain plugin (`src-tauri/vault`), a push plugin (`src-tauri/push`) and the Live Activity's widget extension (`src-tauri/gen/apple/ManutActivity`) | The web app's pages, imported rather than copied; the desktop's record of a paired Mac (`KeptMachine`, `toRecord` in `apps/desktop/src/machines/keys.ts`); the plugins' layout (a build script with `ios_path`, the Swift package beside the crate, `ios_plugin_binding!` and `@_cdecl`) as Tauri's own `tauri-plugin-dialog` 2.9.0 lays it out (Apache-2.0 or MIT), no code copied; GoSpark's Live Activity (below) |
| `packages/approval-core` | Settle-once approval rules shared by every client | GoSpark's decision binding and Orca's settle-once journal |
| `packages/agent-events` | The one event contract every agent reports through, with tolerant decoders and a timeline reducer | GoSpark's provider events (`ProviderSession.swift`) and their tests |
| `packages/format` | How the app writes money and times (satang to text, typed text to satang, VAT split, relative times) | Written for Manut AI |
| `packages/notify-rules` | What the app may show outside its window: notifications, buttons, quiet hours, hidden details, the Dock badge | Written for Manut AI |
| `packages/promptpay` | PromptPay QR payloads for manual payments | dtinth/promptpay-qr's format and test vectors |
| `packages/remote-channel` | A paired phone's channel to the Mac through the relay: pairing, an encrypted session, the one-use challenge a passkey signs for one Allow | GoSpark's pairing proof and decision challenges with their tests; WebAuthn Level 3's test vectors |
| `packages/step-risk` | One risk-word list for computer use controls in Thai, English, Japanese, Korean and Chinese, read by TypeScript and the desktop shell (`computer/risk.rs`) | English, Japanese, Korean and Chinese starting lists from Opensky's `app/controls/cost.js` at `6b91746` (MIT, below) |
| `packages/team-mail` | The mail between a team's members: a queue for each, a message worked on once, and an answer that goes back by itself when the work is done | OpenBot's mailbox at `a6fe2402`, with its tests (below) |
| `packages/ui-kit` | Design tokens and component classes | The design canvas (`app.css`, `tokens.json`) |
| `docs/pilot-api.md` | The contract between `apps/api` and `apps/web` | |


## What we took, and from whom

Code lifted from other projects keeps its notice here: GoSpark (`mygogocash/gospark`, our own; for the Mac App Store build, its App Store work as read in the checkout on the owner's Mac on 26 Nov 2026: the password database's home, Claude Code's scratch folder in the sandbox, and the package checks in `apps/desktop/scripts/appstore-mac.sh`); Oh My Hermes
(MIT, `apps/desktop`, see its `NOTICE.md` and `THIRD_PARTY_NOTICES.md`; its `omher-release.yml` for the release workflow's tag check and target matrix, `.github/workflows/release-desktop.yml`); Orca (MIT) as its code arrives; dtinth/promptpay-qr (MIT) for the PromptPay format and test vectors. T3 Code (MIT, `pingdotgg/t3code` at `dca3ab2`) for the
idea behind an added account's home: Codex's own home shared entry by entry as links, its sign-in kept apart
(`apps/desktop/src-tauri/src/accounts.rs`, `share`; rewritten in Rust with an allow-list, no code copied); and for the
idea of the sidebar's places (pinned on top, snoozed and done-for-now below, an archive, the pull request on a row, a suggested
next message): `apps/desktop/src/sidebar/rows.ts`, written here from the description, no code copied; and (at `1c3f0ee`) for
Settings › Providers' layout and field names (a list of the agents with a switch each; for the chosen one a display name,
the program's path, its home folder, launch arguments and environment variables whose values are never sent back):
`apps/desktop/src/settings/providers/` and `src-tauri/src/providers.rs`, read for behaviour and wording, no code copied. T3 Code again (MIT, at `8f5fd28`) for
Settings › Source control (item 75): the page's shape and its words (Automatically pull, keeping the default branch current
when the checkout has no local changes or commits; Default merge method with the last one chosen; Remove agent credits when
merging, keeping human co-authors), and `removeAgentCredits` with its tests and its list of agent addresses and names
(`packages/source-control-core/src/server/mergeMessage.ts`), ported to Rust in `apps/desktop/src-tauri/src/credits.rs` and
`apps/desktop/src/lib/agentCredits.json`. T3 Code again (MIT, at `b61af8a`) for Settings › Workflows (item 77b): the
Labs switch that is off by default and runs nothing in the workflows folder while off, "Skipped runs kept" with its bounds,
a time missed while the app was down kept as skipped rather than made up, and "Run workflow" in the command palette
(its `docs/user/workflows.md`, `apps/server/src/workflows/triggers.ts` and `packages/contracts/src/settings.ts`, read for
behaviour and wording); `apps/desktop/src/workflows/` and `src-tauri/src/workflows.rs` are written here, with a JSON file of
plain-text steps in place of its TypeScript workflows, no code copied. T3 Code again (MIT, at `e75534b`) for the sidebar as an
inbox (item 94): undoing a settle, a snooze, a pin or an archive (`packages/client-runtime/src/state/threadUndo.ts`), a snooze
until a picked time with its check that the date and time exist and are ahead (`resolveCustomSnooze` in `threadSettled.ts`,
lifted into `pickedTime` in `apps/desktop/src/sidebar/rows.ts`), a Working group and settling by itself (`threadInbox.ts`, read
for behaviour); the rest of `rows.ts`, `selection.ts` and `inbox.ts` is written here. Orca
(MIT, Copyright (c) 2026 Lovecast Inc., `stablyai/orca` at `a634526a1d0995af34a75cc4845e3eef17610085`) for computer use
(`apps/desktop/src-tauri/src/computer/`, `docs/computer-use.md`): its command names as the MCP tools, its
`orca-computer-use` skill adapted as `computer/SKILL.md`, the macOS shortcuts it never sends
(`computer-blocked-key-combos.ts`, which Orca ported from vercel-labs/agent-desktop, Apache-2.0), its lock check
(`SessionLockProbe.swift`), the window number through `_AXUIElementGetWindow` (`AccessibilityWindowIdentity.swift`),
the window picture and which windows count (`main.swift`), and the two System Settings addresses.

GoSpark again (at `a7537c80`) for the remote channel (item 78a, `packages/remote-channel`): `RemoteAuthentication.proof` and
`RemotePairingInvitation` (`Shared/Remote/RemoteHandshake.swift`), `RemoteDecisionChallenges` and the refusals in
`Tests/Shared/RemoteAuthenticationTests.swift`, ported to TypeScript and Web Crypto; and the W3C Web Authentication Level 3
specification's section 16 test vectors (read 25 Nov 2026), copied into its tests. GoSpark again (at `a7537c80`) for the
Mac's side of it (item 78b, `apps/desktop/src/remote/`): `RemoteEventJournal` (the last 500 events or 1 MB a chat, catch-up
from a cursor or the whole chat again), ported as `journal.ts` with its rules; the consent sheet's points, their order and
the consent kept with the version of its words (`RemoteRelayConsent.swift`, `Shared/Remote/RemoteRelayNotice.swift`),
reworded for this app with the operator's sentence left for the owner; and `docs/relay-protocol-v1.md` and
`docs/security/remote-relay-threat-model.md`, copied into `docs/` with a note on where this app differs.

GoSpark again (at `a7537c80`, read in the checkout on the owner's Mac on 26 Nov 2026) for Cursor and Antigravity as chats
(item 101a, `apps/desktop/src-tauri/src/acp_chat.rs`, `ask_tool.rs`, `providers.rs`): no code, the facts its adapters
hold. From `AntigravitySession.swift`, Antigravity's own input names (`CommandLine`, `TargetFile`, `AbsolutePath`,
`Query`, `Url`) and reading its sign-in from `agy models` (a list of model ids when signed in, the words that mean it is
not); from `ACPSession.swift`, that an agent's `session/new` reports its modes and models both as `modes` and `models`
and as configuration options, and that a mode is set with `session/set_config_option` or else `session/set_mode`.

GoSpark again (at `a7537c80`, read in the checkout on the owner's Mac on 26 Nov 2026) for the sounds (item 131,
`apps/desktop/src/sound/`, `docs/sounds.md`): the notes, partials, envelopes, durations and volumes of `ToneSynth.swift`,
`FinishChime.swift`, `SettleChime.swift`, `EffortChime.swift` and `TooltipSound.swift`, ported to Web Audio with their
numbers unchanged; and the five selectable notification tones (Heaven, Highwire, Iridium, Krypton, Kzurb Sonar) from the
Android Open Source Project (`platform/frameworks/base` at `1cdfff555f4a21f71ccc978290e2e212e2f8b168`, Apache-2.0;
Highwire and Kzurb Sonar credit Dr. MAD), which GoSpark had converted to AIFF and `afconvert` turned into AAC (`.m4a`) here
(`apps/desktop/src/assets/sounds/`; their hashes are in `AndroidSoundSources.json` and the licence is in
`apps/desktop/THIRD_PARTY_NOTICES.md`).

GoSpark again (at `a7537c80`, read in the checkout on the owner's Mac on 26 Nov 2026) for the chat box's effort card
(item 132, `apps/desktop/src/chat/box/EffortCard.tsx`, `effort.ts`, `ultrathink.ts`): `ModelEffortButton`,
`EffortSliderCard`, `EffortSlider`, `EffortBrand` and `visibleEfforts` / `defaultEffort` from
`GoGoCode/Views/Composer/EffortSlider.swift`, and `UltrathinkDraft.swift`, ported to React and this app's tokens with
their rules (the title words, the default, the nearest stop, the brand at the top level, and when the Ultrathink line may
be added or taken out); its sizes and spacing are GoSpark's, its moves the Motion board's.

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for Grok as a chat (item 101b, `apps/desktop/src-tauri/src/acp_chat.rs`
and `sessions.rs`): no code, the facts its adapters hold. From `ACPSession.swift`, that Grok's ACP server is `grok agent
stdio` and is started supervised as `grok --permission-mode default agent stdio`; from `ACPToolMapping.swift`, that Grok
names a call's tool in `_meta["x.ai/tool"]` (`kind`, else `name`: `bash`, `search_replace`, `write_file`, `edit_file`,
`read_file`) rather than in `kind`; and from its migration plan (`docs/plans/migrate-from-grok-muse-2026-09-25.md`), what
Muse Code is and where it keeps its settings and sessions.

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for the helper lanes' rules (item 102d,
`apps/desktop/src/jobs/rules.ts`): Buddy's round queue (`BuddyBatchQueue` in `GoGoCode/Models/BuddyBatching.swift`), its budget
(`BuddyBudget` in `GoGoCode/Models/Buddy.swift`, with how `ThreadRuntime.swift`, `OpenAICompatibleSession.swift` and
`APIKeyToolTally` apply it, and `BuddyHangWatchdog.answeredGrace`), its head cap (`BuddyHeadCap`), its landing predicates
(`BuddyLanding`), what `BuddyPrompts.reportMessage` tells the lead about each head, and `BuddyFailureClass` with its fragments,
ported to TypeScript with their numbers; and their tests (`BuddyBatchingTests`, `BuddyHeadCapTests`, `BuddyReportTests`,
`BuddyFailureClassTests`, `BuddyBudgetTests`, the tally in `APIKeyToolsTests`), ported case by case as tables in `rules.test.ts`.

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for a helper lane's snapshot of its lead's folder (item 102f,
`apps/desktop/src-tauri/src/lane_helper.rs`): `Git.captureTree()` (a temporary `GIT_INDEX_FILE` copied from the real index,
`add -A`, `write-tree`), `commitTree` and `captureCheckpoint` (`commit-tree` on top of HEAD under the app's own name, kept by a
ref of the app's own) in `GoGoCode/Git/Git.swift`, and the isolated copy each Buddy head starts from (`makeBuddyCopy` in
`GoGoCode/App/AppModel+Buddy.swift`, `BuddyCopySnapshots` in `GoGoCode/Models/BuddyCopySnapshot.swift`), rewritten in Rust.
Here the ref is under `refs/manut/helpers/` and the copy is a worktree on a branch of its own rather than a detached one.

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for the helper blocks (item 102e,
`apps/desktop/src/jobs/helperBlocks.ts`): Buddy's delegation block parser in `GoGoCode/Models/Buddy.swift`
(`delegationOutcome`, `streamingOutcome`, `partialDelegations`, `delegatingReply`, `displayText`, `withoutDelegationBlock` and
`firstDelegationBlock`'s nested fences), ported to TypeScript and made stricter, walked with the fork's own top-level fence walk
(`hideSplitBlocks`, from Oh My Hermes); its tests (`BuddyDelegationTests`, `BuddyDelegationFenceTests`,
`BuddyStreamingDelegationTests` and the `delegatingReply` cases of `BuddyHeldBackTests`), ported case by case as tables in
`helperBlocks.test.ts`; and its `fallbackPolicy`, adapted as the lead's note (`apps/desktop/src/jobs/helperPolicy.ts`).

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for landing a helper lane's work in its lead's folder (item 102g,
`apps/desktop/src-tauri/src/lane_land.rs`): `BuddyLand.applyHeadWork`, `foreignTarget`, `pathsOutside`, `excludingBuildOutput`
and the kept patch written owner-read-only (`GoGoCode/Models/BuddyLandingApply.swift`), `TouchedPaths.isBuildOutput`'s cache
names (`GoGoCode/Git/TouchedPaths.swift`), `Git.apply` (a three-way apply against a throwaway copy of the index, its conflicts
read from it) and `captureTree` (`GoGoCode/Git/Git.swift`), and one writer per checkout with a copy never taken mid-patch
(`BuddyCheckoutGate`, `CheckoutCoordinator` in `GoGoCode/Git/CheckoutCoordinator.swift`, `AppModel.landBuddyHead` in
`GoGoCode/App/AppModel+Buddy.swift`), rewritten in Rust; their tests (`BuddyLandingTests`, `BuddyCheckoutGateTests` and
`pathsOutsideTheCheckout` in `BuddyForeignPatchTests`), ported against temporary repositories in `lane_land.rs`. Here the cut
is made in the index before the patch, a landing is kept so it can be taken back, and the kept patch is under `~/.manut/patches`.

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for running helper lanes (item 102h,
`apps/desktop/src/jobs/helperRuns.ts` and `helperBrief.ts`): a helper lane's brief is `delegatedHeadPrompt` with the own-copy
case of `workplaceRules`, `howToWork` and `howToReport` (`GoGoCode/Models/Buddy.swift`), and the budget's three notes are
`BuddyBudget.pacingNote`, `wrapUpNote` and `finalNote` (its final note without "your tools are gone", since a helper lane keeps
its tools for its report), written through the four dictionaries.

GoSpark again (at `a7537c80`, the same checkout, 27 Nov 2026) for the relay's Web Push (item 78d,
`apps/api/src/web-push.ts`): the ES256 token signed with WebCrypto, whose raw `r || s` signature is used as the JWS
signature as it comes (`fakeTokenOnce` in `docs/plans/worker-apns-spike-probe.ts`), here as RFC 8292's VAPID token for
Web Push instead of an APNs provider token; and its threat model's push rows (RT-11, RT-12), followed with Web Push in
place of APNs.

GoSpark again (at `a7537c80`, read in its checkout on this Mac on 3 Dec 2026) for the push to the iPhone app (item 241,
`apps/api/src/apns.ts` and `apps/api/src/apns-token-object.ts`): its spike B0 (`docs/plans/worker-apns-spike.md`),
whose 62 sends from a Worker answer whether one reaches APNs, and whose recommended design, one Durable Object as the
only minter of provider tokens (`ApnsTokenObject`), handing out the token it holds until it is 40 minutes old and
signing inside `blockConcurrencyWhile`, is built here without its copy in each isolate; the ES256 provider token signed
with WebCrypto, as `docs/plans/worker-apns-spike-probe.ts` signs one; its relay protocol's `pushToken`, with its `env`,
now acted on; and its Live Activity plan (`docs/plans/remote-live-activity-2026-09-23.md`) for the `liveactivity`
push's topic, its size cap and its window of dismissal.

GoSpark again (at `a7537c80bd707e0bdc85102a426a3957d29c5f23`, read in a read-only clone on 3 Dec 2026) for the Live
Activity (item 242, `apps/phone/src-tauri/push` and `apps/phone/src-tauri/gen/apple/ManutActivity`): its empty
activity attributes and the reasons for them (`GoSparkRemote/LiveActivity/RemoteActivityAttributes.swift`), content
decoded tolerantly by a plain `JSONDecoder` with a test pinning its fields (`Shared/Remote/RemoteActivity.swift`), a pure
presentation that the widget only lays out, which drops the counts once out of date
(`Shared/Remote/RemoteActivityPresentation.swift`), the widget's Lock Screen and Dynamic Island layout, its tones and
its one-widget bundle (`GoSparkRemoteWidgets/RemoteActivityWidget.swift`, `RemoteWidgetsBundle.swift`), and ActivityKit's
calls as `GoSparkRemote/LiveActivity/RemoteLiveActivityController.swift` makes them (one activity at a time, ended
immediately when replaced). GoSpark's activity is fed by the app's own connection and asks for no push token; this one
is the relay's, by push, so its policy, its words and its tokens' road are this app's own.

The Agent Client Protocol's agent registry (Apache-2.0, `agentclientprotocol/registry`, release `v2026.11.26-3667256` at
commit `36672565f76e7fb9796eb15182e0e14fb9e77c33`) for Settings › Providers › From the ACP registry (item 101c): its
published `registry.json` is pinned byte for byte in `apps/desktop/src-tauri/acp-registry/` with its `quarantine.json`
read into `pin.json`, and its `FORMAT.md` read for the fields and platform targets; its licence is in
`apps/desktop/THIRD_PARTY_NOTICES.md`. Each agent it lists keeps its own licence. T3 Code again (MIT, at `ae945dd`) for the
registry's search: `searchRank` in `packages/provider-acp-registry/src/server/AcpRegistrySupport.ts`, lifted as `searchRank`
in `apps/desktop/src/settings/agents/acpRegistry.ts`; its live fetch, downloads and `npx` runs were read and left out. T3 Code again
(MIT, `pingdotgg/t3code` at `6baa47d7d49ca200134c38bb16a9fa3de83f8e92`) for Settings › Shortcuts (item 99): the shape of its
Settings › Keybindings page (`apps/web/src/components/settings/KeybindingsSettings.tsx` and `KeybindingsSettings.logic.ts`), which
lists every command by group with its binding, records a pressed key, and offers Unassign, Reset to default and a warning that
names the command that already has the key. It was read and written again over this app's own keys in
`apps/desktop/src/settings/ShortcutsPage.tsx` and `src/app/keys.ts`; its `when` conditions, its key file and its code were not used.

Paradev (MIT, Copyright (c) 2025-2026 Superset Inc., `paradevai/paradev` at `2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20`)
for item 138's study of the code mode (`docs/paradev-parity.md`), and for the code item 148 lifted from it, each file with its tests
ported from bun:test to vitest and its Paradev notice kept in its header: `packages/shared/src/leaked-input-mode-reclaim.ts`
(`apps/desktop/src/sessions/term/leaked-input-modes.ts`, which decides what a killed agent left on: the Kitty keyboard protocol,
mouse and focus reporting) with the cases of `apps/desktop/src/renderer/lib/terminal/terminalInputModeReclaimer.ts`'s test;
`apps/desktop/src/renderer/lib/terminal/terminal-copy.ts` with `terminal-copy.test.ts` and `terminal-copy.ghostty.test.ts`
(`engine-copy.ts`: copying by Ghostty's whitespace rules, whose own `selectionString` tests at Ghostty `e88c6c099` are among
the cases); `packages/shared/src/terminal-link-parsing/link-parsing.ts` and `fallback-matchers.ts` with their tests
(`link-parsing.ts` and `link-fallbacks.ts`), `apps/desktop/src/renderer/lib/fileLocation/fileLocation.ts`
(`file-location.ts`) and `apps/desktop/src/renderer/lib/terminal/links/buffer-helpers.ts` (`link-buffer.ts`). Paradev's
`local-link-detector.ts`, `link-resolver.ts` and `link-detector-adapter.ts` were read and written again as
`engine-paths.ts`, around the shell's own check of the files; its `bareWebUrl` (which needs the `tldts` package), `pathText`,
word and styled-text links were left out. Its link parser is VS Code's (`terminalLinkParsing.ts`, `terminalLinkHelpers.ts`,
MIT, Copyright (c) 2015 - present Microsoft Corporation, which stays in those files' headers); the licences are in
`apps/desktop/THIRD_PARTY_NOTICES.md`. Later items name what they lift here too; the study lists the candidates, among them
VS Code's fuzzy scorer as Paradev ported it, which keeps Microsoft's MIT notice beside Paradev's.
Item 149 lifts `packages/workspace-fs/src/fuzzy-scorer.ts` whole from Paradev at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` as `apps/desktop/src/code/fuzzy-scorer.ts`, with both notices at its top.
MIT, Copyright (c) 2025-2026 Superset Inc.; the scorer is MIT, Copyright (c) Microsoft Corporation.
Its fuzzy and non-fuzzy scoring cases are ported from VS Code's `src/vs/base/test/common/fuzzyScorer.test.ts` to vitest;
additional tests cover query normalization, file ranking and recent opens. Both full MIT notices are reproduced in
`apps/desktop/THIRD_PARTY_NOTICES.md`. Paradev has no separate `fuzzy-scorer.test.ts` at that commit.

Item 146 (review in the pane beside a lane) took one more thing from it, a form: its line that names where a comment on selected
lines is, `<path>:L<start>-L<end>` with a few words for deleted lines and for a range across deletions and additions
(`formatAgentPromptWithFileContext`, `apps/desktop/src/renderer/hooks/host-service/useSendToTerminalAgent/useSendToTerminalAgent.ts`),
written here as `atText` in `apps/desktop/src/chat/box/carry.ts`, the first line of a note's quote, with its words changed to say
which file's numbers the lines are; and it read, to write anew, its Changes pane's scope control (all changes, uncommitted, one
commit; `DiffPaneScope`, `ChangesScopeControl`). Its diff library `@pierre/diffs` is not used.
Item 167h (Viewed and folding in the review) read Paradev at `12e398f2420356d71da97b6e9fa0b59c41c26a9e`:
`apps/desktop/src/renderer/routes/_authenticated/_dashboard/workspace/$workspaceId/hooks/useViewedFiles/useViewedFiles.ts`
and that folder's `usePaneRegistry/components/DiffPane/` (`DiffPane.tsx`, `DiffPaneFileList` and `DiffPaneHeaderActions`).
Its per-workspace Viewed marks and bulk collapse controls informed this app's own implementation in `code/PaneDiff.tsx`,
`viewedDiff.ts` and `diffPrefs.ts`; no module was copied. Manut AI uses path plus diff hash, with marks in memory per lane,
instead of Paradev's stored paths, and keeps its existing bounded, masked reader for Try again. The requested short hook path
has moved to the workspace route above. The MIT credit and licence for Paradev remain as above and in the third-party notices.
Item 167a (lanes in the side menu) took, at `b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5`, its previous and next workspace keys and
their rule (`PREV_WORKSPACE` and `NEXT_WORKSPACE` in `apps/desktop/src/renderer/hotkeys/registry.ts`: ⌘⌥↑ and ⌘⌥↓ on macOS,
Ctrl+Shift+Alt with the arrow elsewhere, through the sidebar's order and wrapping at its ends, as
`useDashboardSidebarShortcuts.ts` steps), as the `lane-prev` and `lane-next` actions of `apps/desktop/src/app/keys.ts`; and it read
its workspaces sidebar's rows (one line, a status glyph before the name, actions on hover) for the menu's lane rows, drawn in Manut
AI's look (`apps/desktop/src/sidebar/MenuLanes.tsx`).

Item 167c lifts `apps/desktop/src/renderer/commandPalette/core/rankCommands.ts` whole at
[`b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5`](https://github.com/paradevai/paradev/blob/b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5/apps/desktop/src/renderer/commandPalette/core/rankCommands.ts),
under Paradev's MIT licence, Copyright (c) 2025-2026 Superset Inc., into `apps/desktop/src/palette/rankCommands.ts`.
Its titles are already translated here, so the i18n call and app-specific types are adapted; every scoring and ranking
rule is retained. All 13 tests are ported from `bun:test` to Vitest in `rankCommands.test.ts`. The same commit's
`bucketWorkspaces.ts` and `useSwitcherCycle.ts` were read and written anew over `laneStatus` and this app's held chords
in `code/switcherCycle.ts` and `code/switcherState.ts`. The full MIT notice is in the desktop's `THIRD_PARTY_NOTICES.md`.

Item 167d (keys where the actions are) read, to write anew in this app's own registry and look, Paradev's `hotkeys/display.ts` (a
chord as a cap for each key), `CommandPaletteFooter`, `WorkspaceEmptyState`, `HotkeyTooltip` and `HotkeyLabel`, and the keys settings
page's groups and search, all at `b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5`; no file of Paradev's was lifted for it.

Item 167g (the empty Code page's next step) read, to write anew in this app's own chat box and look, Paradev's new workspace screen
(`apps/desktop/src/renderer/routes/_authenticated/components/DashboardNewWorkspaceModal/components/NewWorkspaceScreen/`: "What
should we build next?", its sample prompts under the composer, which fill it and go once it holds words, and the agent and mode
pickers in the composer with the project and branch under it) and its `WorkspaceEmptyState` (what opens, each with its key), at
`b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5`. Three of its first-run sample prompts are adapted in this app's words
(`apps/desktop/src/code/NextStep.tsx`); no file of Paradev's was lifted.

Item 167i (search in Settings) read, to write anew over this app's own pages (`apps/desktop/src/settings/search/`), Paradev's
`settings-search.ts` (an entry for each setting with its page, title, note and keywords; every word typed must be in them; a count for
each page; a leaf that asks whether it is shown), `SettingsSidebar` (the field at the head of the list), `SearchResultsBanner` (how many
results for what, with a way to clear) and `HighlightText` (the longest word first, so a word that begins another leaves no end
unmarked), all at `b0b0cdc6bd7eadf205a3fe8c45801affefbd89c5`; no file of Paradev's was lifted for it.

Item 154 (machine resources in What keeps running) ports
[`packages/macos-process-metrics/src/addon.cc`](https://github.com/paradevai/paradev/blob/e21ae8734c81033fd9bba2458f4d50fe6d60bc13/packages/macos-process-metrics/src/addon.cc)
at `e21ae8734c81033fd9bba2458f4d50fe6d60bc13` into `apps/desktop/src-tauri/src/running.rs`:
`proc_pid_rusage(RUSAGE_INFO_V4)` and `ri_phys_footprint`, the memory Activity Monitor shows. MIT, Copyright (c) 2025-2026
Superset Inc.; the full MIT notice is in `apps/desktop/THIRD_PARTY_NOTICES.md`. Its
`apps/desktop/src/main/lib/resource-metrics/` was read for grouping a session's process tree, then written anew over Manut AI's
existing owned-session walk, with start-time checks and two-read CPU. The temporary upstream clone was inspected only;
no upstream addon, package or script was installed or run.

Item 155 (lane ports) lifts Paradev's `packages/port-scanner/src/static-ports.ts` into
`apps/desktop/src/running/staticPorts.ts`, and the hint patterns and focused #3372 test cases from
`packages/port-scanner/src/port-manager.ts` and `port-manager.test.ts` into `portHints.ts` and `portHints.test.ts`, all at
[`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`](https://github.com/paradevai/paradev/tree/3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c/packages/port-scanner/src).
MIT, Copyright (c) 2025-2026 Superset Inc.; the notice below covers these files too. The parser keeps Paradev's
`{ "ports": [{ "port": 3000, "label": "Web" }] }` form and adds bounds, masking and validation tests. No dedicated parser
test file was present upstream. GitHub's read-only contents API supplied the source; no upstream script was run or dependency added.

Item 153's design (`docs/terminal-daemon.md`) read Paradev's `packages/pty-daemon` (the socket protocol, the handover of
terminals to a successor daemon, the replay buffer, `TerminalModes` and its `ControlSequenceScanner`, `trustd-probe.ts`),
with `packages/host-service/src/daemon/DaemonSupervisor.ts` and `packages/host-service/src/terminal/terminal.ts` for how it is
started, adopted and replayed, at
[`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`](https://github.com/paradevai/paradev/tree/3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c/packages/pty-daemon),
through GitHub's read-only contents API. MIT, Copyright (c) 2025-2026 Superset Inc. Nothing was cloned, built or run, and no
file of Paradev's was lifted for the design.

Item 153c ports `packages/pty-daemon/src/TerminalModes/TerminalModes.ts`, `types.ts` and
`utils/ControlSequenceScanner/ControlSequenceScanner.ts` from that same commit into
`apps/desktop/src-tauri/src/term_daemon/modes.rs` and `scanner.rs`. All seven cases of `TerminalModes.test.ts` are ported
under their original names (in Rust snake_case) in `modes/tests.rs`. Its xterm comparison uses a shared fixture checked
against this app's pinned, unopened xterm in `sessions/term/daemon-attach.test.ts`; the supplied upstream folder has no
separate scanner test file. The supplied files in `/tmp/lead-cc/paradev-3b7eb11e/` were read only, never installed, built or
run. MIT, Copyright (c) 2025-2026 Superset Inc. The full notice from its `LICENSE.md` is reproduced in
`apps/desktop/THIRD_PARTY_NOTICES.md`, under "Paradev (paradevai/paradev)", and the ports retain that copyright in their
headers. The reclaimer is ported against item 148's existing `leaked-input-modes.ts`; the line-aware ring and page attach
are this app's own. Manut AI adds bounded snapshot validation, alternate-screen entry and cursor-shape replay, without
adding a dependency or a terminal emulator to the daemon.

Item 207's design (`docs/session-core-rust.md`) read OpenAI's Codex (`openai/codex` at
`1396b2e0e72648cb63530dd2e968ee8dd8508da3`, Apache-2.0; its `NOTICE` names code derived from Ratatui, MIT): its `LICENSE`,
`NOTICE` and the `codex-rs` workspace's manifest, the app server's pending requests (`app-server/src/outgoing_message.rs`)
and TypeScript export (`app-server-protocol/src/export.rs`), its decision words (`protocol/src/protocol.rs`,
`app-server/src/bespoke_event_handling.rs`), `utils/pty`, `rollout/src/recorder.rs`, `execpolicy` and
`sandboxing/src/seatbelt.rs` with its profiles. It read T3 Code's server (MIT, Copyright (c) 2026 T3 Tools Inc.,
`pingdotgg/t3code` at `758f73a7103c0efda3e9a4a333bde0c7a7119cce`: `apps/server/src/orchestration-v2/EventStore.ts`,
`EffectOutbox.ts` and `CommandReceiptStore.ts`), Orca (MIT, Copyright (c) 2026 Lovecast Inc., `stablyai/orca` at
`4eb988cba10d7835ef9af19c6db1dc76b1c483cc`: its daemon's listing and `src/main/daemon/AGENTS.md`) and ts-rs's licence (MIT,
`Aleph-Alpha/ts-rs`). All of it through GitHub's read-only contents API: nothing was cloned, built or run, and no file of
any of them was lifted for the design.

Libraries added for one feature are named here too: `qrcode` 1.5.4 (MIT, soldair/node-qrcode), already the web app's,
pinned in the desktop for the pairing code's QR image (`apps/desktop/src/remote/QrCode.tsx`, lifted from
`apps/web/src/ops/QrCode.tsx`); only its `create` is used, which returns the modules and reaches no network; `objc2-speech`, `objc2-avf-audio` and `objc2-av-foundation`
(the objc2 project's bindings to Apple's Speech, AVFAudio and AVFoundation frameworks, Zlib OR Apache-2.0 OR MIT), which
reach the Mac's own speech recognition and the microphone for voice in the chat box (`apps/desktop/src-tauri/src/voice.rs`,
`docs/voice.md`); and `tauri-plugin-global-shortcut` 2.4.1 with `global-hotkey` 0.8.0 (Tauri's own, Apache-2.0 OR MIT),
on the Mac only, which registers the snapshot key a person turns on in Settings › Computer
(`apps/desktop/src-tauri/src/computer/snap.rs`, `docs/computer-use.md`, item 104).

Item 156 (Design in the preview) adapts Paradev's `apps/desktop/src/main/lib/browser/design-mode-script.ts`,
`design-mode-payload.ts` and `apps/desktop/src/shared/browser-design-mode.ts` at
[`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`](https://github.com/paradevai/paradev/tree/3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c)
into `apps/desktop/src/code/designModeScript.js`, `designMode.ts` and `designModePolicy.json`. The shadow-root
picker, hit test, bounded text traversal, safe attributes, chosen styles, React-name traversal and payload limits
are lifted and narrowed. Manut AI adds credential-free all-frame injection, both exact-origin message guards,
masking and existing unsent note chips. No Electron execution, screenshot, HTML or React props are carried.
MIT, Copyright (c) 2025-2026 Superset Inc.; the full notice is in `apps/desktop/THIRD_PARTY_NOTICES.md`.

Item 151 adapts Paradev's `buildPullRequestRepairPrompts.ts` and its tests at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`, read through `gh api`, from
`apps/desktop/src/renderer/routes/_authenticated/_dashboard/pull-requests/utils/buildPullRequestRepairPrompts/`.
`apps/desktop/src/tasks/pullReview.ts` keeps the numbered, quoted repair findings, the untrusted-data warning, the 12-finding
cap and 800-character field cap; `pullReview.test.ts` ports the applicable repair assertions to Vitest and adds masking and
unsent-draft checks. `ReviewTabContent.tsx` and `CommentsSection.tsx` at that revision were read for open/resolved review
behaviour, implemented anew in `PullReviewPane.tsx`. MIT, Copyright (c) 2025-2026 Superset Inc.; the Paradev licence notice
in `apps/desktop/THIRD_PARTY_NOTICES.md` applies to this adaptation too.

Item 165 uses [CodeMirror 6](https://codemirror.net/) (MIT, Copyright (C) 2018-2021 by Marijn Haverbeke and others)
for the lane's built-in editor. Versions read individually with `npm view <name> version` and pinned exactly:
`@codemirror/state` 6.7.6, `@codemirror/view` 6.44.2, `@codemirror/commands` 6.11.2,
`@codemirror/language` 6.13.1, `@codemirror/lang-javascript` 6.2.5, `@codemirror/lang-json` 6.0.2,
`@codemirror/lang-html` 6.4.12, `@codemirror/lang-css` 6.3.1, `@codemirror/lang-markdown` 6.5.3,
`@codemirror/lang-python` 6.2.1 and `@codemirror/lang-rust` 6.0.2. State, commands, view, highlighting and the named
language parsers are imported separately; no all-in-one editor, worker or theme package is added. The editor adapter
reuses item 149's Files modules. No upstream application editor file was copied.

The whole-bundle macOS 11 compatibility test also found lookbehind in the existing
[`mdast-util-gfm-autolink-literal`](https://github.com/syntax-tree/mdast-util-gfm-autolink-literal) 2.1.2 (MIT,
Copyright (c) Titus Wormer). `patches/mdast-util-gfm-autolink-literal@2.1.2.patch` keeps its preceding-text rules in
callbacks rather than lookbehind expressions. The full notices for these libraries are in the desktop's
`THIRD_PARTY_NOTICES.md`.

Item 159 (stacked pull requests) lifts Paradev's `packages/shared/src/pull-request-stack/pull-request-stack.ts` and
`pull-request-stack.test.ts` at `3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`, read through `gh api`, whole into
`apps/desktop/src/tasks/stack/pull-request-stack.ts` and `pull-request-stack.test.ts`. The implementation is Paradev's byte for
byte after a three-line notice; the test changes only its import, from `bun:test` to vitest. `apps/desktop/src/tasks/pullStack.ts`
uses its chain walk and layer mapping over a snapshot the shell reads; its GitHub-native stack reader, merged-layer walk,
`stackMergeTargets` and stack maker are carried unchanged and unused. The verdict, Restack, the Merge stack ask and its
shell ledger (`src-tauri/src/pull_stacks.rs`) are this app's own. MIT, Copyright (c) 2025-2026 Superset Inc.; the Paradev
licence notice in `apps/desktop/THIRD_PARTY_NOTICES.md` applies to this lift too.

Item 110 (phone simulators, `docs/phone-simulators.md`) ports two small pieces of T3 Code (MIT, Copyright (c) 2026 T3 Tools
Inc., `pingdotgg/t3code` at `1194aa4d915fa82b5354bf49f43124deecd89187`, read through `gh api`) to Rust in
`apps/desktop/src-tauri/src/simulators.rs`: `extractPng` (`packages/shared/src/png.ts`) as `first_png`, the first whole PNG
in a program's output, since `screencap` can print a warning around its picture; and `androidShellWord`
(`apps/server/src/device/DeviceActions.ts`) as `shell_word`, which quotes a word for the device's shell that `adb shell`
hands it unquoted. Nothing else of T3 Code's device code was taken; its iPhone input helper (`serve-sim`) was read and left
out. The T3 Code notice in `apps/desktop/THIRD_PARTY_NOTICES.md` names both.

Item 234 (the everyday reads on option allow-lists, `apps/desktop/src/code/command/reads.ts`) takes no code. helm (Apache-2.0,
`helm/helm` at `54a8b35` and its `release-3.22` branch at `d6c1a0e`) was read for which options its reads take and what
each does, since helm is not installed on the Mac that built the lists: its flag definitions (`pkg/cli/environment.go`,
`pkg/cmd/flags.go`, `install.go`, `template.go`, `lint.go`, `list.go`, `status.go`) and the name template's functions
(`pkg/action/install.go`, against `pkg/engine/funcs.go`). gh's `--jq` is read as gojq with the environment loaded, from
the symbols of go-gh's `pkg/jq` and gojq's `WithEnvironLoader` in the gh 2.103.3 binary. The other programs' lists come from
their own manuals and `--help` as installed.

Item 234b (the asking rules' remaining holes, second slice) takes no code either. These were read in their source, through
`gh api`, for what a read does or which options it takes (coreutils, podman and OpenTofu are not installed on the Mac that
built the lists): GNU coreutils (GPL-3.0, `coreutils/coreutils` at `v9.12`, `c0f8514d`), the option tables of `src/cat.c` and `src/ls.c`;
podman (Apache-2.0, `containers/podman` at `v6.2.1`, `3471162e`), the flag definitions of `cmd/podman/containers/ps.go` and
`logs.go`, `cmd/podman/images/list.go`, `cmd/podman/system/version.go` and `info.go` and `cmd/podman/validate/latest.go`,
and the template functions of its vendored `go.podman.io/common/pkg/report`; OpenTofu (MPL-2.0, `opentofu/opentofu` at
`v1.13.11`, `6658f545`), the argument definitions of `internal/command/arguments` (`plan.go`, `validate.go`, `show.go`,
`view.go`, `extended.go`, `common.go`); Docker Compose (Apache-2.0, `docker/compose` at `v5.7.1`, `fb1fd129`),
`pkg/remote/git.go` and `oci.go`, for when an `include` is fetched; and helm (Apache-2.0, `helm/helm` at `v4.3.2`,
`8346aaa5`), `LocateChart` in `pkg/action/install.go`, for when a chart is looked up; and git-annex (AGPL-3.0, release
10.20261113 from Hackage, its tarball's SHA-256 starting `af4add02`, since its own repository serves no smart clone), the
settings it reads (`Types/GitConfig.hs`), the filter `git annex init` writes (`Config/Smudge.hs`, `Annex/Init.hs`), its
external backends' program (`Backend/External.hs`) and a hook remote's keys (`Remote/Hook.hs`). gh's `-w` comes from
`gh help reference` in gh 2.103.3, OpenCode 2.x's Code Mode and automations from the OpenCode 2.4.2 build installed here,
and Claude Code 2.1.336's Grep and Glob, oh-my-pi 19.4.1's tools and Grok Build 1.0.102's arguments and tool names from the
builds installed here, by their own schemas, strings and `--help`.
Item 224 (the Seatbelt spike, `apps/desktop/src-tauri/src/seatbelt/`, `docs/seatbelt-spike.md`, behind a switch that is off)
starts from OpenAI Codex (Apache-2.0, Copyright 2025 OpenAI, `openai/codex` at `1396b2e0e72648cb63530dd2e968ee8dd8508da3`,
read in a read-only clone on 4 Dec 2026): its three Seatbelt profiles (`codex-rs/sandboxing/src/seatbelt_base_policy.sbpl`,
`seatbelt_network_policy.sbpl`, `seatbelt_preferences_policy.sbpl`), copied with a header saying so and nothing else
changed; and the parts of `seatbelt.rs` that build the write rules (each root a `-D` parameter, the anchor deny on each
root folder, excluded subpaths as both a literal and a subpath, the refusal of a root reached through a link, the
top-level aliases, the fcntl deny and the full-network section), rewritten without Codex's policy types, proxy or globs.
Codex's licence and `NOTICE` are in `apps/desktop/THIRD_PARTY_NOTICES.md`, and each changed file says it was changed.

Item 385a (the team's mail, `packages/team-mail`) starts from OpenBot (Apache-2.0, Copyright 2026 Norbert Bodziony,
`openbot-hub/openbot` at `a6fe240209e58ffe5a5fc749d61f306a7218c326`, v0.1.11 of 20 Aug 2026, read on 25 Dec 2026 and
never run): its mailbox (`src/backend/mailbox-store.ts`), the relay of a finished helper's answer to whoever asked
(`#relayAgentResult` and the end of a turn in `src/backend/agent-service.ts`), and their tests, which keep their names
in `packages/team-mail/test/mail-contract.ts`. Rewritten on a storage port with a workspace on every message, a limit
on how long members may write to each other with no person in between, and one way to answer; its files, pictures,
reactions and messages pushed into a running turn were left out. `packages/team-mail/src/mail.ts` says what changed,
and OpenBot's `NOTICE` is in `apps/desktop/THIRD_PARTY_NOTICES.md`.

The `ui-review` skill (`.claude/skills/ui-review/SKILL.md`, `docs/decisions/ui-review-skill.md`) was written for Manut AI
with no text or code copied, and none of the projects below is installed or run here. Read for ideas, no text copied:
impeccable (Apache-2.0), No Slop UI (MIT), UI UX Pro Max (MIT), affectUI (MIT), Emil Kowalski's skills (MIT),
Anthropic's frontend-design (Apache-2.0) and design-anti-slop (its README says MIT; it has no licence file).

Item 407 (computer use stop, take over and redirect, `apps/desktop/src-tauri/src/computer/stop.rs`) adapts `KillSwitch`,
`InputArbiter`, `EVENT_TAG` and unchanged-modifier-flag filtering from Freefall (MIT, `walidboulanouar/freefall` at
`b619728`, `clients/core/src/safety.rs` and `app/Sources/FreefallCore/Safety.swift`), extended with target-window
scoping, pointer-ownership gating, and per-room run numbers. Nothing from Freefall was installed, depended on or run.

Item 408 (computer use better eyes and hands, `apps/desktop/src-tauri/src/computer/capture.rs`, `privacy.rs`,
`settle.rs`, `outcome.rs`, `vision.rs` and `mac.rs`) adapts:
- Freefall (MIT, Copyright (c) 2026 Freefall contributors, `walidboulanouar/freefall` at `b619728`):
  `app/Sources/FreefallClient/Capture.swift` (single-window ScreenCaptureKit capture),
  `app/Sources/FreefallClient/FrameGate.swift` (in-flight capture gate),
  `app/Sources/FreefallClient/SecureFieldMask.swift` (solid opaque painting over sensitive regions, fail-closed when
  frames cannot be read), `app/Sources/FreefallClient/Executor.swift` (`axType` step 1: moving `AXSelectedTextRange` in
  UTF-16 units and inserting via `AXSelectedText` without overwriting `AXValue`), `clients/core/src/privacy.rs`
  (pattern-based sensitive field and digit redaction for cards, bank accounts, national IDs and phone numbers) and
  `src/freefall/brain/settle.py` (wait-for-calm frame comparison with caret-size filtering and a 2-second cap).
- Opensky (MIT, Copyright (c) 2026 Saad Kamal and Opensky contributors, `saadkamal/opensky` at `6b91746`):
  `app/controls/outcome.js` (after-action scroll verification by column matching and local click pixel comparison) and
  `app/controls/guard.js` (post-action expected state verification for toggles and controls).

Both MIT notices are in `apps/desktop/THIRD_PARTY_NOTICES.md`. Nothing from either repository was installed, depended
on or run.

Item 392 (computer use risk words, `packages/step-risk`, `apps/desktop/src-tauri/src/computer/risk.rs`) starts its
English, Japanese, Korean and Chinese control-name lists and key-shortcut risk ideas from Opensky (MIT, Copyright (c)
2026 Saad Kamal and Opensky contributors, `saadkamal/opensky` at `6b91746`, `app/controls/cost.js`, read in a read-only
clone on 27 Dec 2026 and never run). Rewritten here as a shared JSON table (`packages/step-risk/src/words.json`) with
twelve classes, Thai risk and exception phrases, Unicode NFC and Thai normalization, fail-closed `plain` allow-listing
and identical TypeScript and Rust matchers; no code was copied.

Item 393 (places computer use never touches, `apps/desktop/src-tauri/src/computer/places.json` and `places.rs`) starts
its password-manager list and punctuation-stripped executable matching idea from Freefall (MIT, Copyright (c) 2026
Walid Boulanouar, `walidboulanouar/freefall` at `b619728`, `clients/core/src/privacy.rs`, `PASSWORD_MANAGER_APPS` and
`PASSWORD_MANAGER_TITLES`, read in a read-only clone on 27 Dec 2026 and never run). Rewritten here as a compile-time
JSON data list (`places.json`) with verified macOS bundle identifiers, web vault hosts, banking, payment, remote-control
and no-bots entries; no code was copied.

Item 413 (read-only Windows UI Automation crate, `apps/desktop/src-tauri/crates/win-desk`, standalone and not wired into
the desktop app yet) adapts files from Freefall (MIT, Copyright (c) 2026 Freefall contributors,
`walidboulanouar/freefall` at `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, read in a read-only clone and never run):
`clients/windows/src/uia.rs` into `src/uia.rs`, `clients/windows/src/winlist.rs` into `src/winlist.rs`,
`clients/windows/src/win/ax.rs` into `src/win/ax.rs`, `clients/windows/src/win/probe.rs` (plus the read-only
`GetGUIThreadInfo` helper from `clients/windows/src/win/input.rs`) into `src/win/probe.rs`, the COM/DPI start-up of
`clients/windows/src/win/mod.rs` into `src/win/mod.rs`, `clients/windows/src/bin/fixture.rs` into `src/bin/fixture.rs`,
and the read-only types and rules (`AxNode`, `TargetBinding`, `WindowInfo`, `ProcessProbe`, `SECURE_ROLE`,
`SECURE_FIELD`, `is_password_manager`, `element_table`, `gate_table`, `types_into_secure`, `focused_element`,
`dialog_text`, read-only `Accessibility`, and local `AxElement`) from `clients/core/src/privacy.rs`,
`clients/core/src/backend.rs`, and `clients/protocol/src/lib.rs` into `src/privacy.rs` and `src/types.rs`. Transport,
protocol serialization, runner, session, brain, capture, JPEG, input, monitor, hooks, keys, background, frame, DWM/GDI
graphics, `act` and every acting UIA pattern were left out; walk bounds are tightened to `room.rs`'s `MAX_NODES = 400`
and `MAX_DEPTH = 30`, password descendants are never walked, per-window worker timeouts and fail-closed refusal rules
(password managers, higher integrity, Windows Security, Settings, secure desktop, own windows) are added, and errors
carry no window titles or text. Freefall's MIT licence is kept at `apps/desktop/src-tauri/crates/win-desk/LICENSE.freefall-mit`
and reproduced in `apps/desktop/THIRD_PARTY_NOTICES.md`.
