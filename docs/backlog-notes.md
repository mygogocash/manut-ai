# Backlog notes

The lead's notes on items left in [`plan.md`](plan.md): what was measured, decided or found that the row and its design
document do not say. `.claude/skills/lead-merge/scripts/github-backlog.py` copies each `## <id>` section into that item's
GitHub issue under "Notes from the lead". Edit here, then run the script; a section goes once its item is done.

## 64

- Parked on 25 Nov: Sign in with Apple is not wanted yet. Turning Apple sign-in on needs this first, so that no Apple ID
  reaches the lifted routes a person outside any shop does not need (`docs/turning-on.md`, "Not built, and waiting on the
  owner").

## 65

- Parked on 25 Nov: the owner said Thai is not needed yet. The words go into `apps/desktop/src/i18n/` as a fifth language,
  one file per area (`apps/desktop/src/i18n/README.md`), English for any word not yet written, checked by the dictionaries'
  own tests.

## 99

- Waits on the owner. Fonts stay the owner's choice (the handoff: "Fonts stay 99, the owner's"); themes and chat width
  were done in 99b.

## 102l-4

- Real answers from Buddy on Connected: the owner's Anthropic key, the shop's monthly cap and the rate, in dev first.
  Until then the API's chat answers "not set up" (102l-1), and `buddyChat` stays off in every environment until the
  operator turns it on. Spending on the key is the owner's.

## 108l

- From the lead's review of 108g (1 Dec; nothing there blocked the merge). The port gate checks a number: a preview on `::1`
  and another program on `127.0.0.1` with the same port can make `localhost` load the wrong one while someone holds control
  (`preview_view.rs`, `running.rs`); hold the preview's own address.
- Once the 15 minutes of grace lapse, `serve.ts` asks for a passkey on every picture poll, release and close, so a client
  that polls fills the shared 16 challenges (`remote-channel/src/decision.ts`) for a minute and Allow and Start are refused;
  a refused release also leaves the native hold up for its 15-second lease. Reading, letting go and closing should never
  ask.
- Smaller: `mac.rs` builds the whole TIFF before its 64 MiB check (test the pixel count first); the process walk in
  `preview_view.rs` runs on the main thread inside the navigation delegate, and `prepare` walks before the busy check;
  `views.ts` reports input sent without a hold as done; no `on_download` is set (refuse by name); `Cargo.toml` should name
  the `NSImage` feature rather than lean on tao's.

## 108j

- The owner said yes on 30 Nov, as recommended: desktop to machine only, off by default, private addresses only, never
  announced on the network, the same pairing, K and passkeys as the relay and Tailscale; built last of 108.
- A socket the Rust shell opens and hands to the page over a Tauri channel, as 78f's door hands frames the other way
  (part 12). No shortcut on a private network (part 2): a network being private says nothing about the person's yes.
- The lead's review (1 Dec) held it out of train 16: the local road dialled `ws://` and its first message carried the
  device's door token, a bearer the door and the cloud relay both accept, so anyone on the Wi-Fi could take it and replay
  it. The 27 Nov row had assumed the end-to-end channel covered the hello. The fix (brief `108j-opus-fix.md`): the token
  never leaves the desktop on the local road; the hello carries an HMAC over a fresh nonce and the time, keyed by the
  token's hash, and the door stays silent before it. With it: a private peer on every socket, at most four waiting per
  peer, no tunnel interfaces, bounded buffers, and `road.local` to desktops only.

## 108k

- In flight on `feat/web-terminal`: built by Codex on 30 Nov, with its own checks green (web 1,024 tests at
  `--maxWorkers=2`, machine-client 100, the type check, the web build). Four mutants killed: the clipboard (OSC 52) handler,
  the web refusal, the card's permission, the shared client's Terminal grant.
- `@xterm/xterm` 6.1.0-beta.338 and `@xterm/addon-fit` 0.12.0-beta.334 in `apps/web`, the desktop's own versions (the owner's
  yes, 30 Nov). The web app's content policy is unchanged: it already allows the inline styles xterm adds.
- Not reviewed by the lead. Read closely: `apps/web/src/app/mac/Terminal.tsx` (its lifetime under React's StrictMode, the
  scrollback wiped when it closes), the helpers moved into `packages/machine-client`, and the phone specs, which only CI runs.

## 141b

- Waits on the owner's first signed release (0.1.2), which needs item 181's environments and secrets.

## 153b

- In flight on `feat/daemon-protocol`: one WIP commit of Codex's partial work, stopped for the move to another machine on 30
  Nov. Not reviewed.
- HMAC-SHA256 written over the existing `sha2` 0.10.9 (there is no `hmac` crate in `Cargo.lock`, and none is added), checked
  against RFC 4231's vectors and compared in constant time with `subtle`.
- Read closely: the mutual proof (its transcript, labels, nonces and the daemon's pid) and the frame decoder, which must never
  panic on any input.
- The owner answered item 153's ten questions as recommended on 30 Nov, and the spike (153a) found the design sound.

## 153d

- From spike 153a: start the daemon with `posix_spawn` and `POSIX_SPAWN_SETSID`, not a `fork` while AppKit starts (a child
  forked 2 ms after launch died in libnotify's fork handler while `Command::spawn` still returned Ok); a `spawn()` that
  returned Ok does not show a running daemon, so wait for its socket. The daemon's identity is the lock file's pid and start
  time with the held lock and the key proof, never its path: `proc_pidpath` fails once an update swapped the bundle away.

## 153j

- Needs the owner: the organization's Apple Team ID (the code requirement on a peer's audit token, `SecCode`) and a real
  hand-over across two signed builds on the nightly channel.
- The keychain's access list no longer gates it (the owner, 30 Nov: "ignore the keychain").

## 153k

- In the backlog at the owner's word on 30 Nov. Today an update between two ad hoc builds gives the daemon up and falls back
  to Resume, since the next ad hoc build cannot read the keychain item (spike 153a: `errSecAuthFailed`, and no dialog).
- A key in a 0600 file would let any program a lane runs (an agent's tool, an npm script, the same user) read it, connect,
  type into another lane, or answer another lane's waiting ask (threat 2): a second way round an approval, which `CLAUDE.md`
  forbids. So only with a defense for threat 2 first, for example the daemon refusing any peer that descends from its own
  sessions (weaker: a tool can detach itself).

## 163f

- In flight on `feat/second-window`: six checkpoint commits by a Sonnet helper, stopped for the move on 30 Nov. Not reviewed.
- Read closely: the capability file (exactly `main` and `secondary`, the permission list unchanged), the caller guard 163c
  added, the shared builder from item 156's factory, navigation guarded for both windows, no window made at a page's request,
  and the content policies unchanged.

## 163i

- In flight on `refactor/terminal-owner`: three commits and a WIP by a Sonnet helper, stopped for the move on 30 Nov. Not
  reviewed.
- First a finer image boundary than 163a's: images default to on, so 163a's guard keeps every default terminal in main. Count a
  terminal as holding a picture only once one was placed and while it is still in the scrollback.
- Read closely: each output message acknowledged once, the image boundary, one writer and one resize authority, and nothing a
  person sees today changing.

## 163j

- Needs 163i's finer image boundary, or no default terminal can move.

## 163n

- Before anything opens the second window (from the lead's review of 163g, 1 Dec): narrow the `secondary` window's
  capabilities, which today include `core:default`'s event emit, so a script bug there cannot emit a forged
  `threads-mcp-call` that main's handler (`threadsMcp/shell.ts`) takes as real; send the window's hints by command.
- `laneOwner.ts` tells the shell once after `stop()`; if that one `windows_complete` fails, the Rust slot stays active and
  every later open is refused until a restart. Retry it, bounded.
- `respond.ts` holds an ask shown in the window against the card, home and notifications, but not the paired phone or Kit's
  auto-decide; settlement stays single through the per-ask reservation, so the window's later answer reads "elsewhere".
  Decide whether those two may settle a held ask.
- From the lead's review of 163h (1 Dec): typing in the window's box pushes the whole box back to main, mask included
  (`laneProjection.ts` masks the draft, `laneActions.ts` pushes it), so a secret in main's draft is replaced by its mask
  and Send sends the masked words. Stop pushing the view's copy back, or push only what was typed.
- A return should land main on Files when the window had a file open (`owner.ts` calls `showFile` without setting the
  tab), or the unsaved buffer stays hidden; and main's `file-reload` (`paneOwner.ts`) drops unsaved words with only the
  window's prompt to guard it. Smaller: close and discard stay in the window, a failed bind keeps its listener and
  subscription, `releaseBuffer` is never called, the receipt poll runs 20 s past dispose, and a stale list is refused as
  `not_available` where `stale_sequence` would make the runner read again.

## 177

- Five security reads found bugs in how Kit's dial reads a command (the fixes of items 88 to 92, 112 to 115 and 120), and
  every test of the reader is an example.
- Generate commands, random and built from a grammar (quotes, escapes, substitutions, pipes, redirections, here-documents,
  globs, variables), and compare what `apps/desktop/src/code/command/` reads (the programs, the paths, the verdict) with what a
  real shell would run. Every disagreement that makes a command look safer than it is becomes a failing test. The oracle must
  never run what it reads: choose it in the item, and check any tool's flags against its own help.

## 178

- The real bug history is about 20 `fix/` branches and the security reads (items 41, 42, 86 to 92, 112 to 120 and 141), each
  finding confirmed by a failing test first. The job is to turn those examples into properties.
- fast-check was not in the repository, and adding it as a dev dependency was the owner's call: the owner allowed it on
  30 Nov 2026 (`docs/decisions/2026-11-30-owner-answers.md`). Without it: hand-written
  generators, as `packages/approval-core/test/model-check.test.ts` does (an exhaustive small world, 1.2 million steps in about
  a second, seven seeded bugs caught).
- Good first targets: Kit's dial (with 177), `packages/mask-secrets` (no secret survives masking, for any string),
  `packages/member-grants` (no grant widens), and `move_project.rs`'s path rules.

## 179

- Measured on 29 Nov: knip finds 11 unused files (most are entry points it cannot see: scripts, the Playwright mock bridge,
  Vite's `main.tsx`), 498 unused exports and 422 unused types (mostly the `export` keyword); jscpd finds 2.29 percent exact
  duplication (10,326 of 451,270 lines, about 60 percent of it in tests); 130 of 2,117 CSS classes are never named in the code
  (62 may be built at run time); Rust has 24 `allow(dead_code)`.
- The realistic gain is 2 to 4 percent. First give knip a configuration with the real entry points, so it stops reporting
  false positives. Behaviour unchanged: the full gate and CI's browser specs stay green.

## 180

- The owner asked for "100x faster" on 29 Nov without saying which loop. Measured that day: a CI run takes 12 to 14 minutes,
  the four desktop Playwright shards (9 to 12 minutes each) being the long pole, beside desktop unit tests 204 s, API 104 s,
  web 43 s, packages 30 s and the type check 30 s. Locally, `vitest related` on one changed file ran 16 of the desktop's 560
  test files in 5.75 s, 88 percent of it module import and setup.
- The choices: the edit-and-test loop (only the tests a change touches, locally and in CI, the honest 100x for "did I break
  it"); CI itself (profile the long shards, cut import and setup); or Buddy's answer on Connected (stream it instead of
  answering whole). The owner picked CI's run time on 1 Dec (`docs/decisions/2026-12-01-owner-answers.md`).
- Measured on 1 Dec (train 17's run 46574221489): Playwright shards 8 m 52 s to 12 m 28 s, Rust on macOS 7 m 30 s, desktop
  tests 2 m 35 s, the phone runs about 6 to 7 minutes, the rest under 2 minutes; about 20 minutes from push to green.

## 181

- Make environment `release` (the owner as required reviewer, administrators' bypass off, allowed on `main` and tags
  `desktop-v*`) and `nightly` (allowed on `main`). Move `TAURI_SIGNING_PRIVATE_KEY`, its password and the five `APPLE_*`
  secrets into `release` and delete the repository copies. Make a nightly key pair (`pnpm --filter @manut/desktop exec tauri
  signer generate -w ~/manut-ai-nightly-key/nightly.key`): the key and its password as `nightly` secrets
  `NIGHTLY_SIGNING_PRIVATE_KEY` and `NIGHTLY_SIGNING_PRIVATE_KEY_PASSWORD`, the `.pub` as the repository variable
  `NIGHTLY_UPDATER_PUBKEY` (`docs/releasing.md`, "The two environments and the nightly key").
- Until then a release job names an environment with no secrets, and the nightly fails before building and says why.
- Also the owner's: row 141c, whether a stable build's update row offers Nightly at all.

## 182

- Merging pull request #1 into `main` also switches on Dependabot, the weekly CodeQL scan, the Deploy dev button and the
  Release desktop button, since GitHub reads those from the default branch.
- On `main` wait Dependabot's pull requests (#24 to #32, several of them major versions) and its alerts, for the owner.

## 183

- Open the console's `/ops` on dev, sign in with the emailed code, and paste the operator key from the owner's keychain
  (`security find-generic-password -s manut-dev-operator-key -w | pbcopy`). The shop list should load: that proves the admin
  gate gets `ctx.access` on the deployed front door.

## 184

- Grok: signed in, and `permission_mode = "ask"` under `[ui]` in `~/.grok/config.toml` (it says always-approve, so Grok chats
  are refused). Muse Code: its CLI installed. Cursor: its approval mode set to Allowlist (it is Run Everything, so Cursor
  chats are refused), and a plan with messages left to record one real tool call.

## 185

- The owner's global instructions now say each project's state lives in a Notion Agent Brief linked from `CLAUDE.md`, to be
  updated after significant work. The Notion connector is not authorized for Claude Code here (claude.ai's connector
  settings), so on 30 Nov the lead could neither read nor update the brief.
- The main checkout's `CLAUDE.md` holds an uncommitted "Project brief (read first)" section with the brief's link. The
  repository is public, so whether that link is committed is the owner's call.

## 186

- Left by item 16 (the handoff's "Next steps", 5): a deletion run through the session route keeps no pilot deletion record,
  and a shop mid-deletion still counts in the pilot gate. Both are the owner's call.

## 187

- A browser for a shop's sign-ins that runs in the cloud rather than on the owner's Mac; it waits for the owner to approve its
  cost (`docs/browser-control.md`, "Next slices").

## 188

- LINE is parked by the owner (23 Nov). `feat/owner-line-cards` holds the owner cards and the morning brief, not reviewed or
  merged. The dry run on dev (a LINE message in, a draft, approval on the web, the reply out, an audit row) waits for a test
  LINE Official Account; turn on `officeInbound`, `officeCloud` and `officeExternalWrites` for dev only once it exists.

## 189

- Payments are parked by the owner (23 Nov): the owner's billing page and anything new about payments, slips or refunds.
  `packages/promptpay` and `packages/slip-rules` exist from earlier items.

## 190

- From the handoff's list of work that needs no owner: `api_link.rs` keeps the session and the sealed cache's key in the
  macOS keychain, and elsewhere the commands answer `unavailable`. CI has no Windows runner, so it would be built untested
  there; the first release is Mac only.
