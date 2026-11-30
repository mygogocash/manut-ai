# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 4, ready to build 5, waiting on another item 14, waiting on the owner 13, later 6, parked 4.

## In flight (4)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 108k | `feat/web-terminal` | The browser page's terminal from a machine: `@xterm/xterm` in apps/web at the desktop's version (the owner's yes, 30 Nov), with 108f's rules: Terminal permission, a ... | Sonnet |
| 153b | `feat/daemon-protocol` | The protocol and the pure parts, no process: frames of `[u32 total][u32 json][JSON][tail]` (1 MiB), the message set, the mutual HMAC proof over `sha2` (RFC 4231's ... | Sonnet |
| 163f | `feat/second-window` | Build the fixed secondary with the shared item 156 factory; extend exact capability labels and navigation guards. Add minimal loading/disconnected/failed views. Done ... | Opus |
| 163i | `refactor/terminal-owner` | Extract canonical terminal output/credit/input ownership from session terminal mounting in `sessions/terminals.ts`, using the 163a matrix. No panel shell changes. Done ... | Sonnet |

## Ready to build (5)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 108g | The preview from a machine as pictures, in a window with no app commands, with Take control | Opus |
| 108j | The local network road, desktop to machine only, off, private addresses, never announced (the owner said yes, 30 Nov) | Opus |
| 177 | Kit's dial, the command reader, checked by a differential fuzzer: random and grammar-built commands read by `src/code/command/` and by a real shell tokenizer, every ... | Opus |
| 178 | Property tests for the fixes of the security reads and the `fix/` branches: each failing-first example test turned into a property, with fast-check if the owner allows ... | Sonnet |
| 179 | Dead code and duplicates: give knip the app's real entry points (scripts, the Playwright bridge, Vite's entry), then remove what it and the duplication scan find, about ... | Sonnet |

## Waiting on another item (14)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 153c | Screens and modes: lift and port Paradev's `TerminalModes` and `ControlSequenceScanner` to Rust with their tests (credited in `CREDITS.md`), a snapshot compatible with ... | 153b | Sonnet |
| 153d | The process and its door, no sessions: `--terminal-daemon` in `main.rs`, the folder, lock and socket checks, the umask bind, the path rule and fallback, the peer's user ... | 153b | Opus |
| 153e | Terminals in the daemon: the `kqueue` loop, a backend of `Sessions` for it, `open`, `input`, `resize`, `close`, `attach`, `detach`, `ack`, `foreground` (what `fg.rs` and ... | 153c, 153d | Opus |
| 153f | The page: `reset()` adopts kept terminals (`chat_close_all` stays until 153h), the resume snapshot's daemon ids, the session the page does not know, the quit card (Ask ... | 153e | Sonnet |
| 153g | The hand-over across an update: `prepare_handover` and `takeover`, the successor started by the new app, the manifest, `SCM_RIGHTS` in batches of 64, adoption by pid and ... | 153e | Opus |
| 153h | Lanes in the daemon: the pipes kind, the retention and block rules, the replay through a fresh adapter that writes nothing, the ask rebuilt once, Resume as the fallback ... | 153g | Opus |
| 153i | Health and the machine: the trust probe and `health` in `hello-ack`, the degraded card, `machine_status`'s helper field, 108a's consent line, the notify rules once for ... | 153e | Sonnet |
| 163g | Move the lane transcript and owner-held composer using the display state machine. Add scoped send/interrupt/draft actions and More/palette Return actions, with ... | 163f | Sonnet |
| 163h | Adapt the lane pane's existing read/write paths to the explicit lane target; keep file edit buffers/conflicts in main and preview Design isolated. Done when ... | 163g | Sonnet |
| 163j | Display one session terminal in secondary and move it back on failure/close, preserving its identity and supported screen state. Done when: Transfer/close/crash/ended ... | 163f, 163i | Sonnet |
| 163k | Apply the same terminal transport to bottom-panel shells in `terminal/terms.ts` and layout placeholders in `terminal/state.ts`. No new terminal backend. Done when: Panel ... | 163j | Sonnet |
| 163l | Target native focus/menu/key delivery in the registry, `app_menu.rs`, `menuClose.ts` and the existing notification/deep-link callers. Done when: Focused-target mocks and ... | 163h, 163j, 163k | Sonnet |
| 163m | Implement main hide/quit, owner-loss/reload and shop/runtime-switch lifecycle handling, preserving tray/outpost shutdown and owner-held buffers. No window restore. Done ... | 163l | Opus |
| 163n | Final native/security/accessibility pass, packaged CSP checks, documentation/credits and release enablement after the lead's review. No new capability or scope. Done ... | 163m | Opus |

## Waiting on the owner (13)

| Item | What | Waits for |
| --- | --- | --- |
| 99 | The person's own keys, and settings for one project (`docs/t3code-parity.md`, the owner's list of 26 Nov): a page to set every shortcut, kept on this Mac; more of ... | the owner |
| 102l-4 | Real answers: the owner's Anthropic key, cap and rate, in dev first | the owner |
| 111e | Left of the old 111: native iPhone and Android apps (Live Activities and swipes need one) or the installed web app kept, Windows on ARM, a code-signing certificate for ... | the owner |
| 141b | Signing apart from the build (the sixth read's M3, its first fix): the release and the nightly build with `tauri build --no-sign` and no secret, then one job on a fresh ... | the first signed release |
| 153j | Hardening and the owner's check: the code requirement on a peer's audit token on signed builds (`SecCode`), the keychain's access list (no longer a gate: the owner, 30 ... | a signed build, 153g |
| 180 | Which loop to make faster (the owner's "100x" of 29 Nov): the edit-and-test loop (only the tests a change touches, locally and in CI), CI's 12 to 14 minutes (the desktop ... | the owner |
| 181 | Release signing: make the GitHub Environments `release` and `nightly` and move the signing secrets (item 141's steps in `docs/releasing.md`), and say whether a stable ... | the owner |
| 182 | Merge pull request #1 (`pilot/week-1`) into `main` when happy, which turns on Dependabot, the weekly CodeQL scan and the Deploy dev and Release desktop buttons; then the ... | the owner |
| 183 | Confirm the dev console behind Cloudflare Access: open the console's `/ops` on dev, sign in with the emailed code, paste the operator key; the shop list should load | the owner |
| 184 | The coding agents on the owner's Mac for item 101's checks: Grok signed in with `permission_mode = "ask"` under `[ui]` in `~/.grok/config.toml`, Muse Code's CLI ... | the owner |
| 185 | The Notion Agent Brief: authorize the Notion connector so agents can read and update the brief, and say whether `CLAUDE.md`'s link to it goes into the repository (it ... | the owner |
| 186 | Deletion: whether a shop mid-deletion still counts in the pilot gate, and whether a deletion run through the session route keeps a pilot deletion record (left by item ... | the owner |
| 187 | The cloud outpost, once the owner approves its cost (`docs/browser-control.md`) | the owner |

## Later (6)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 109 | A thread started by a webhook (`docs/t3code-parity.md`, the owner's list of 26 Nov): an address that starts one workflow the person allowed (item 91), in its careful ... |
| 110 | Phone simulators in the app (`docs/t3code-parity.md`, the owner's list of 26 Nov): an iOS or Android simulator on a Mac shown in the app and on the phone. After 108, and ... |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |

## Parked by the owner (4)

| Item | What |
| --- | --- |
| 64 | Sign in with Apple's precondition (`docs/turning-on.md`): Apple sessions (`apple:`) refused on the lifted routes a person outside any shop does not need, as email ... |
| 65 | A Thai dictionary for the desktop (`th`), wired in as the fifth language with English for every word not yet written, checked by the dictionaries' own tests, so the ... |
| 188 | LINE: the owner cards and the morning brief on `feat/owner-line-cards` (not reviewed or merged), and the dry run on dev with a test LINE Official Account ... |
| 189 | Payments: the owner's billing page and anything new about payments, slips or refunds. Parked by the owner, 23 Nov |

## Checks left on merged items (7)

What a merged row says was not verified or is left, usually a real device, account or signed build.

| Item | Left |
| --- | --- |
| 78d | the owner's try on an iPhone (`docs/remote-access.md`, step 10) |
| 102l-3 | the API names a new conversation by its first message, so a short first message's name in the shop's export holds the start of Manut AI's note |
| 108e | a real pairing, relay and sheet; a Secure Enclave key once builds are signed |
| 108f | the browser's terminal (the owner's yes to `@xterm/xterm` in apps/web), a real shell from afar |
| 108h | a real update and a real pairing from afar |
| 108i | a real second Mac, the relay at 256 MiB, the browser page's screen |
| 163e | a question's answer from a window, Look first focusing it |
