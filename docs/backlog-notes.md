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
  were done in 99b, and the Shortcuts page and source control for one project merged on 2 Dec (#129, train 22).
- Left by #129, not the owner's: the terminal's pane and text keys stay fixed (the chord model has no Tab, arrow families
  or the engine's matchers), and there is no editor for one project (no map from a folder to a project).

## 99c

- From the lead's review of #129 (2 Dec; `/tmp/lead-cc/reviews/r99-findings.md` on the Mac). Its first point was fixed
  in train 22: a key with no ⌘, Ctrl or ⌥ is refused by the setters and left out when read back.
- ⌥ for a family on macOS: the page's refusal says "Hold ⌘, ⌃ or ⌥" (`settings/ShortcutsPage.tsx:175`). Team keys on
  ⌥ open member 3 when £ is typed in the composer (`app/shortcuts.ts` team path, no text-field check). Scripts on ⌥
  run script N from ⌥N in a field, the editor or a terminal (`shortcuts.ts:154`). The AltGr rule (`keys.ts`) covers
  Windows only. `ShortcutsPage.test.tsx` sets ⌥4 for the team on macOS, so the test moves with the fix.
- Esc is in `CODE`, so ⌘⌥Esc, Ctrl+Esc and Alt+Esc can be recorded; only a bare Esc cancels Change. ⌘⇧3, ⌘⇧4 and ⌘⇧5
  are macOS's screenshots, so a ⌘⇧ team key never reaches members 3 to 5.
- Taking Esc from Stop also takes Esc's restore of a maximised panel (`shortcuts.ts`), which `key.stopHint` does not say.
- Two folders cloned from one repository share one Tasks row folder (`tasks/board.ts:155`), so `startFor` and
  `creditsFor` (`code/PullMerge.tsx:31-36`) read the first folder's choices; a removed folder's choices pass to the
  next checkout at that path. The ask still shows the method and the message.

## 102l-4

- Real answers from Buddy on Connected: the owner's Anthropic key, the shop's monthly cap and the rate, in dev first.
  Until then the API's chat answers "not set up" (102l-1), and `buddyChat` stays off in every environment until the
  operator turns it on. Spending on the key is the owner's.

## 108k

- In flight on `feat/web-terminal`: built by Codex on 30 Nov, with its own checks green (web 1,024 tests at
  `--maxWorkers=2`, machine-client 100, the type check, the web build). Four mutants killed: the clipboard (OSC 52) handler,
  the web refusal, the card's permission, the shared client's Terminal grant.
- `@xterm/xterm` 6.1.0-beta.338 and `@xterm/addon-fit` 0.12.0-beta.334 in `apps/web`, the desktop's own versions (the owner's
  yes, 30 Nov). The web app's content policy is unchanged: it already allows the inline styles xterm adds.
- Not reviewed by the lead. Read closely: `apps/web/src/app/mac/Terminal.tsx` (its lifetime under React's StrictMode, the
  scrollback wiped when it closes), the helpers moved into `packages/machine-client`, and the phone specs, which only CI runs.

## 109a

- From the lead's review of #130 (2 Dec; `/tmp/lead-cc/reviews/r109-findings.md` on the Mac). No blocker, and nothing
  here can be reached while `HOOKS_ENABLED` is off; all of it comes before 192 turns it on.
- The secret: `apps/api/src/hook-object.ts` `claim` puts each address's GitHub or Stripe secret into the object's storage
  as plain text. `CLAUDE.md` allows Wrangler secrets or the credential vault; LINE's are sealed with `CRED_KEY`. Seal it
  with `sealSecret` and open it with `openSecret` (`cred-crypto.ts`, with `CRED_KEY_PREVIOUS`), and reseal on rotation
  (`reseal.ts`).
- A new address shown as lost: `#hooks` changes only at `ready` (`apps/desktop/src/remote/host.ts`); a `kept` answer
  never adds the new id, so right after Make (or saving Stripe's secret) `WorkflowsPage.tsx` says the address no longer
  works at the server, and a person who follows its advice stops a working address.
- No cap on `seen:` records: a host id needs no account (RT-1), so anyone can own an address with a secret they chose and
  sign unique deliveries at 300 a minute per source group; each record lives 3 days and `alarm()` loads all of them in
  one call. Cap the records per address and page the alarm's list.
- A race: while `keepHook` waits for the claim (`relay-object.ts`), a delivery can get 404 and make the object forget the
  claim it just stored; write `hooks[id]` before claiming. Stripe can hit it, since its endpoint exists before the
  secret is pasted.
- Smaller: Stripe's own resend of an event more than 3 days old starts a second run (its signed `created` is not
  read); use pilot's `verifyStripeSignature` (`connectors/stripe.ts`) for the check.

## 110a

- From the lead's review of #131 (2 Dec; `/tmp/lead-cc/reviews/r110-findings.md` on the Mac). No blocker.
- A slow act ends the phone's session: the Mac answers one session's messages one at a time
  (`apps/desktop/src/remote/host.ts`), and the phone asks for `status` and `list` every 5 seconds with a 20-second
  deadline (`packages/machine-client/src/remote.ts`); a missed one ends the session (`session.ts`). Shut down on an
  Android device started seconds before waits up to 60 seconds for adb (`simulators.rs`), and an iPhone simulator's
  first boot after an Xcode update takes minutes. `SIM_POWER_MS` covers only the act's own request. Answer once the
  act has begun and show its progress in `sim_list`, or stop polling while it runs.
- Views: 108g's preview allows one view (`preview_view.rs`); the simulator host (`remote/viewsShell.ts`) and
  `MachineViews.open` (`remote/views.ts`) allow any number, each holding a picture of up to 4 MiB and running
  `simctl io` or `adb screencap` per request. Two phones can also both control one Android device. One view per device
  per session, more refused as busy.
- An input refused as `busy` or `too_long` (more than seven `%s`, which `simTypable` does not check) reaches the phone as
  `not_taken` (`views.ts`): the phone drops its hold and the Mac keeps it, so the band still says a phone has control.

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
