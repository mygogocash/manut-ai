# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 19, ready to build 1, waiting on another item 1, waiting on the owner 15, later 7, parked 4.

## In flight (19)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 102l-4 | `chore/buddy-dev-on` | Real answers: the owner's Anthropic key, cap and rate, in dev first (the owner, 3 Dec: yes, in dev, capped at $100 a month: the key's Anthropic workspace limit and ... |  |
| 109b | `fix/hooks-review-2` | What 109a's reviews left, before 192 turns webhooks on (#149, `docs/decisions/109a-hooks-review.md`): the rotation walk racing a claim; a re-key whose claim times out ... | Opus |
| 110b | `fix/sims-review-2` | What 110a's reviews left (#154, `docs/decisions/110a-sims-review.md`): the Mac's one preview window answering a second port's opening as `busy`, which reaches the phone ... | Opus |
| 186 | `docs/deletion-rules-options` | Deletion: whether a shop mid-deletion still counts in the pilot gate, and whether a deletion run through the session route keeps a pilot deletion record (left by item ... | Opus |
| 196a | `fix/ci-wait-lookup` | `ci-wait.sh` finds a run GitHub has not indexed yet (2 Dec): 99d's push run (46923994373, green) stayed missing for over five minutes from GitHub's run listings filtered ... | Sonnet |
| 197 | `ci/result-skips` | `CI result` fails when an area is true but its job was skipped (the lead's review of 194, #145, 2 Dec): today a job that should have run and was skipped anyway, by a bug ... | Sonnet |
| 200 | `ci/promote-alpha` | Promote alpha automatically (the owner, 2 Dec: "incase I'm the person who do anything please make it auto merge and promote"; asked when alpha should reach `main` ... | Opus |
| 201 | `ci/mac-rust-on-alpha` | macOS Rust only where it gates (the owner, 2 Dec: "ok let's do that", to the lead's recommendation after GitHub's macOS runners failed to start all day, each time a ... | Opus |
| 202 | `fix/codeql-product` | GitHub's code scanning alerts in product code and scripts (the owner, 2 Dec: "please review all security warning from github and solve all of that"): CodeQL's 14 open ... | Opus |
| 203 | `fix/scanning-in-tests` | GitHub's secret and code scanning alerts in tests (the owner, 2 Dec): the four secret scanning alerts, Stripe webhook signing secrets that are test fixtures (synthetic ... | Sonnet |
| 204 | `fix/dependabot-alerts` | GitHub's Dependabot alerts (the owner, 2 Dec): `ws` below 8.23.0 in `pnpm-lock.yaml` (high, #9: memory exhaustion through unbounded automatic pong replies) raised to a ... | Sonnet |
| 205 | `fix/mask-in-rust` | Secret masking in the desktop's Rust core (the owner, 2 Dec: "ok", to the lead's advice on moving parts to Rust): `packages/mask-secrets` (404 lines) ported to Rust and ... | Opus |
| 207 | `docs/session-core-rust` | A design study for the session core in Rust (the owner, 2 Dec): what moving `sessions.ts`, `runtime/http/host.ts` and the store's session ownership into the core would ... | Opus |
| 208 | `ci/lint-gate` | oxlint as a gate (the owner, 2 Dec: "please maximize Bun, oxlint, orbstack for our project"): `pnpm lint` (oxlint, type-aware, `.oxlintrc.json`) passing everywhere (it ... | Sonnet |
| 209 | `chore/bun-measure` | Bun where it is faster and safe (the owner, 2 Dec): Bun installed on the Mac, then measured against pnpm and Node on this repository (a cold and a warm install, the test ... | Sonnet |
| 211 | `fix/oxlint-clean` | oxlint clean (the owner, 2 Dec: "please maximize Bun, oxlint, orbstack for our project"; split from 208 so it can start before the CI changes of 195 and 201): `pnpm ... | Sonnet |
| 220 | `docs/desktop-coverage` | Desktop feature coverage (the owner, 3 Dec: "please continue development for other features until cover all desktop feature"): every feature the plan and the design ... | Opus |
| 240 | `feat/iphone-app` | The iPhone app (the owner, 3 Dec, item 111e): Tauri 2's iOS target hosting the web app's Your Mac pages and the phone channel as they are; first the design's spikes (Web ... | Opus |
| 241 | `feat/iphone-push` | Push to the iPhone app through APNs (the owner, 3 Dec): first whether a Worker reaches APNs, which speaks HTTP/2 only; then the relay's APNs client (a token JWT from the ... | Opus |

## Ready to build (1)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 245 | `e2e/panel-max.spec.ts`'s "restore-slide double-click whose second press lands on bare header background maximises 10 of 10" failed twice on 203's push run (46929000141 ... | Sonnet |

## Waiting on another item (1)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 242 | The Live Activity on the Dynamic Island (the owner, 3 Dec: live by push, status only): a Swift widget extension (ActivityKit) with the compact, minimal and expanded ... | 240, 241 | Opus |

## Waiting on the owner (15)

| Item | What | Waits for |
| --- | --- | --- |
| 99 | The person's own keys, and settings for one project (`docs/t3code-parity.md`, the owner's list of 26 Nov): a page to set every shortcut, kept on this Mac; more of ... | the owner |
| 111e | Left of the old 111 (the owner, 3 Dec, chose for the phone: a native iPhone app with Tauri 2's iOS target and small Swift parts, a Live Activity on the Dynamic Island ... | the owner |
| 141b | Signing apart from the build (the sixth read's M3, its first fix): the release and the nightly build with `tauri build --no-sign` and no secret, then one job on a fresh ... | the first signed release |
| 153j | Hardening and the owner's check: the code requirement on a peer's audit token on signed builds (`SecCode`), the keychain's access list (no longer a gate: the owner, 30 ... | a signed build |
| 181 | (the protected `release` environment, the owner as its reviewer, and `nightly` were made on 3 Dec at the owner's yes; the owner moves the keys into `release`, then the ... | the owner |
| 183 | Confirm the dev console behind Cloudflare Access: open the console's `/ops` on dev, sign in with the emailed code, paste the operator key; the shop list should load | the owner |
| 184 | The coding agents on the owner's Mac for item 101's checks: Grok signed in with `permission_mode = "ask"` under `[ui]` in `~/.grok/config.toml`, Muse Code's CLI ... | the owner |
| 185 | The Notion Agent Brief: authorize the Notion connector so agents can read and update the brief, and say whether `CLAUDE.md`'s link to it goes into the repository (it ... | the owner |
| 187 | The cloud outpost, once the owner approves its cost (`docs/browser-control.md`) | the owner |
| 191 | Turn on the second window: run `docs/second-window-checks.md` on a Mac (focus, VoiceOver, IME, Reduce Motion, reload, crash, quit, run as a machine, a pane coming back ... | the owner |
| 192 | Turn on threads started by a webhook (item 109), once 109a is merged: `HOOKS_ENABLED` with the relay on, in dev first (`docs/remote-access.md`, "Threads started by a ... | the owner |
| 193 | Phone simulators on a real Mac (item 110's checks, pull request #131): the band lists the devices with no window or prompt; an iPhone simulator starts with Simulator.app ... | the owner |
| 198 | (the protected `release` environment, the owner as its reviewer, and `nightly` were made on 3 Dec at the owner's yes; the owner moves the keys into `release`, then the ... | the owner |
| 199 | A person's review of every change to `.github/` before it reaches `main` (CodeRabbit's last point on #145, 2 Dec): a pull request that edits CI can shape the very check ... | the owner |
| 243 | Apple accounts and keys for the iPhone app (the owner joined the Apple Developer Program, 3 Dec): the App ID `xyz.manut.ios` with Push Notifications and Associated ... | the owner |

## Later (7)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |
| 206 | The phone session host in the desktop's Rust core (the owner, 2 Dec): `remote/serve.ts` and `remote/host.ts` (about 1,900 lines in the page) beside `remote_door.rs`, so ... |
| 210 | Containers and Linux on the Mac with Colima (the owner, 2 Dec, on OrbStack, which needs a paid licence for a business: "skip it maybe if u need to use docker let's use ... |
| 244 | Android from the same Tauri code (the owner, 3 Dec: iPhone first): Tauri 2's Android target with the same pages and channel, and an ongoing notification in place of the ... |

## Parked by the owner (4)

| Item | What |
| --- | --- |
| 64 | Sign in with Apple's precondition (`docs/turning-on.md`): Apple sessions (`apple:`) refused on the lifted routes a person outside any shop does not need, as email ... |
| 65 | A Thai dictionary for the desktop (`th`), wired in as the fifth language with English for every word not yet written, checked by the dictionaries' own tests, so the ... |
| 188 | LINE: the owner cards and the morning brief on `feat/owner-line-cards` (not reviewed or merged), and the dry run on dev with a test LINE Official Account ... |
| 189 | Payments: the owner's billing page and anything new about payments, slips or refunds. Parked by the owner, 23 Nov |

## Checks left on merged items (12)

What a merged row says was not verified or is left, usually a real device, account or signed build.

| Item | Left |
| --- | --- |
| 78d | the owner's try on an iPhone (`docs/remote-access.md`, step 10) |
| 99c | 99d |
| 102l-3 | the API names a new conversation by its first message, so a short first message's name in the shop's export holds the start of Manut AI's note |
| 108e | a real pairing, relay and sheet; a Secure Enclave key once builds are signed |
| 108f | the browser's terminal (the owner's yes to `@xterm/xterm` in apps/web), a real shell from afar |
| 108h | a real update and a real pairing from afar |
| 108i | a real second Mac, the relay at 256 MiB, the browser page's screen |
| 109 | a webhook-only mode, and a redelivery more than a day after a pull request opened |
| 109a | 109b |
| 110 | another machine's simulators on the desktop, and iPhone taps |
| 110a | 110b |
| 163e | a question's answer from a window, Look first focusing it |
