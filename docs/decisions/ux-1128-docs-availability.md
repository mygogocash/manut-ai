# UX X04 (#1128): Align onboarding and release documentation with verified product availability

Audits and aligns public onboarding, setup, release, and feature-availability documentation against verified code and
release state at revision `67725832bb1f36fa030b114cec328dd0968adbd2` (`origin/feat/ux-1112-provider-ready`, stacked on
PR `#1196`, which includes `#1110` skip setup and `#1112` provider readiness). Documentation and tested-build screenshots
only; no release action was taken, no runtime code changed, and Thai wording/dictionary decisions stay owned by `#1009`
(plan item `334`).

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 21 Dec 2026 | Add six tested-build light/dark PNG screenshots (`welcome-{light,dark}.png`, `provider-ready-{light,dark}.png`, `home-after-skip-{light,dark}.png`) in `docs/assets/readme/` captured via Playwright at `67725832b`, and switch `README.md` to reference them instead of the pre-redesign November screenshots (`agents-*`, `needs-you-*`, `code-*`), leaving the older files on disk untouched. | `#1128` requires screenshots from the tested build; the older November screenshots showed the pre-redesign sidebar and an older Providers page with `pi`/`OmO` switches on. Keeping the new set compact (six files, ~434 KiB total) matches `docs/assets/readme/` conventions without deleting existing repository files. | Gemini | Remove `docs/assets/readme/{welcome,provider-ready,home-after-skip}-{light,dark}.png` and restore the `<picture>` elements in `README.md`. |
| 21 Dec 2026 | Keep `docs/turning-on.md`'s two marked JSON blocks (`<!-- dev config: email sign-in -->` and `<!-- dev config: models -->`) unchanged while updating stale branch/PR/phone/link-code statements and adding missing switch rows (`BUDDY_HOSTED`, `SELF_SERVE_FREE_CAP_SATANG`, `officeSharing`) plus an explicit "Opt-in desktop and web switches" table. | `.github/scripts/check-dev-deploys.test.mjs` and `apps/api/scripts/one-origin-contract.mjs` parse those two marked blocks directly via `apps/api/scripts/turn-on-lines.mjs`. Adding the missing server flags and per-device opt-in switches aligns `docs/turning-on.md` 100% with `apps/api/wrangler.jsonc`, `apps/api/src/`, and `apps/desktop/src/settings/`. | Gemini | Revert the edits in `docs/turning-on.md` and re-run `node --test .github/scripts/check-dev-deploys.test.mjs` and `pnpm --filter @manut/api test:origin`. |
| 21 Dec 2026 | Update `docs/releasing.md` and `docs/release-notes-template.md` to record unsigned pre-release `desktop-v0.1.2` (published 3 Dec 2026, 13 assets), note that `origin/main` already holds `BRANCH: alpha` in `nightly-desktop.yml`, and separate verified CI artifacts from unverified signing, hardware installs, and live updates. | Both files still described `0.1.2` as a future run, claimed `main` still targeted `pilot/week-1`, and named the opt-in update channel "Nightly" instead of the UI's "Alpha (early builds)". Preserves `SmartScreen`, `code-sign`, `AppImage` and `.deb` in `docs/release-notes-template.md` pinned by `.github/scripts/release-desktop.test.mjs`. | Gemini | Revert `docs/releasing.md` and `docs/release-notes-template.md` and re-run `node --test .github/scripts/release-desktop.test.mjs`. |
| 21 Dec 2026 | Add a "Current build availability (verified at `67725832b`)" callout and update `#name-workspace`'s `Partial` skip state in `docs/design/redesign/flows/account.md` and `docs/design/redesign/flows/src/account.py`, then regenerate `docs/design/redesign/flows/account.html` with `gen.py account`, without altering any Thai word proposals. | Keeps the design flow doc honest about 6-digit email codes, no LINE Login, `#1110` Skip behavior, `#1112` pre-send readiness, desktop locales, and sharing/release gates while keeping `account.py` and `account.html` synchronized (same pattern as item `379`) and leaving Thai copy decisions to `#1009`. | Gemini | Revert `docs/design/redesign/flows/account.md`, `docs/design/redesign/flows/src/account.py`, and re-run `python3 docs/design/redesign/flows/src/gen.py account`. |
| 21 Dec 2026 | Keep `docs/buddy-ai.md` unchanged after verifying consistency with `#1196`, `README.md`, and `docs/turning-on.md`. | PR `#1196` already updated `docs/buddy-ai.md` for `SampleBuddy`, `RouteStatusBar`, locked-keychain refusal, and Connected `/v1/chat/messages` routing; every claim matches the code on `67725832b`. | Gemini | No change to undo. |

## Inspected revision and references

- **Tested revision:** `67725832bb1f36fa030b114cec328dd0968adbd2` (`origin/feat/ux-1112-provider-ready`, stacked on PR `#1196` / `#1190`).
- **Default branch check:** `origin/main` inspected for `.github/workflows/nightly-desktop.yml` (`BRANCH: alpha`, `FEED_TAG: nightly`) and `apps/desktop/src-tauri/tauri.conf.json` (`version: "0.1.2"`).
- **Published releases check (`gh release list` / `gh release view desktop-v0.1.2`):**
  - `desktop-v0.1.2` (Pre-release, unsigned, 13 assets, published 3 Dec 2026)
  - `desktop-v0.1.1` (Pre-release, unsigned, Mac-only, retired updater key, published 25 Nov 2026)
  - `desktop-v0.1.0` (Draft, unsigned, never published)
- **Plan/GitHub issue mapping verified via `gh issue view`:**
  - Plan item `181` = GitHub issue `#109` (open, owner: release signing & Apple Developer ID secrets)
  - Plan item `198` = GitHub issue `#153` (open, owner: updater key moved to `release` on 3 Dec 2026; nightly key deferred)
  - Plan item `243` = GitHub issue `#187` (open, owner: Apple Developer account setup, Push, Associated Domains, passkeys for `apps/phone`)
  - Plan item `334` = GitHub issue `#1009` (open, later: desktop Thai dictionary review)

## Distribution channel and smallest supported setup

| Channel | Source / Workflow | Published state today | Smallest supported setup | Blockers / limits |
| --- | --- | --- | --- | --- |
| **macOS Desktop** | `apps/desktop`, `.github/workflows/release-desktop.yml`, `apps/desktop/src-tauri/tauri.conf.json` | Unsigned pre-release `desktop-v0.1.2` (`aarch64.dmg`, `x64.dmg`, updater bundles + `.sig`, `latest.json`) | macOS 11+ (`minimumSystemVersion: "11.0"`). Download `.dmg`, drag to Applications, allow once in System Settings › Privacy & Security › Open Anyway. No account or network needed for Practice. | Five `APPLE_*` signing/notarization secrets absent (item `181` / `#109`); permissions re-prompt after unsigned updates; `MANUT_API_ORIGIN` unset (opens in Practice); auto-update awaits first full (non-prerelease) release; Intel app not launched on Intel hardware. |
| **Linux Desktop** | `apps/desktop`, `.github/workflows/release-desktop.yml` (`linux` job) | Unsigned CI pre-release artifacts in `desktop-v0.1.2` (`amd64.AppImage` with `.sig`, `amd64.deb` with `.sig`) | `chmod +x Manut.AI_0.1.2_amd64.AppImage` or `sudo apt install ./Manut.AI_0.1.2_amd64.deb`. | Not tested on real Linux hardware; no Linux keychain implementation yet for own API keys or API sessions (plan item `190`); `.deb` does not self-update. |
| **Windows Desktop** | `apps/desktop`, `.github/workflows/release-desktop.yml` (`windows` job) | Unsigned CI pre-release artifact in `desktop-v0.1.2` (`x64-setup.exe`, `.sig`) | Windows 10/11, bypass SmartScreen warning (More info › Run anyway); installs per user. | Not prioritized yet (owner decision, 4 Dec 2026; plan items `190`, `294`); unsigned; no Windows keychain backend yet; never run on a real Windows machine. |
| **Web `/app/` & link pages** | `apps/web`, `apps/api/wrangler.web.jsonc`, `.github/workflows/deploy-dev.yml` | Dev deployment at `https://dev.manut.xyz` (`manut-api-dev` + `manut-web-dev`); local Practice dev server (`pnpm --filter @manut/web dev`) | Any modern browser; local Practice needs `pnpm --filter @manut/web dev`. Live `/app/` sign-in requires an API with `EMAIL_SIGN_IN="on"`. | Staging and production are not deployed; `EMAIL_SIGN_IN` is off in dev so `/app/` shows "Signing in isn't on yet" except Your machines over dev's relay; standalone link pages (`/approve/`, `/delete/`, `/join/`, `/shared/`, `/receipt/`, `/open/chat/`, `/paid`) serve live data only when links are minted. |
| **iPhone & iPad** | `apps/phone`, `apps/phone/scripts/ios-sim.mjs` | Source-built Simulator preview only (not on TestFlight or App Store) | macOS + Xcode + Rust `aarch64-apple-ios-sim` target; `node apps/phone/scripts/ios-sim.mjs --tour`. | Blocked on owner Apple Developer setup (item `243` / `#187`): signing (`co.gogocash.gogocode`), Push Notifications, Associated Domains, `AuthenticationServices` passkeys (`no_passkeys`), APNs secrets, and physical-device verification. |
| **Android** | None | Not built | None | Deferred by owner decision (4 Dec 2026; plan item `244`). |

## Mode and prerequisites matrix

| Mode | Code paths verified | Exact prerequisites | Live boundaries and non-goals |
| --- | --- | --- | --- |
| **Practice** | `apps/desktop/src/runtime/setting.ts`, `runtime/mock/`, `onboarding/Onboarding.tsx`, `runtime/ownKey.ts` (`SampleBuddy`), `chat/RouteStatusBar.tsx` | Fresh install or `pnpm --filter @manut/desktop dev`. No account, API key, or network required. | Synthetic workspace and team; **Practice sample** contacts zero providers; `/approve`, `/clarify`, `/interview`, `/delegate` run scripted approval rehearsals. Selecting a real project folder in Code still accesses that local folder on disk. |
| **Local (Own AI key)** | `apps/desktop/src/runtime/ownKey.ts`, `settings/BuddyAiPage.tsx`, `src-tauri/src/own_key.rs` | macOS Keychain (`xyz.manut.desktop.ai`) + user's own OpenAI (`sk-`, `gpt-4.1-mini`) or Anthropic (`sk-ant-`, `claude-sonnet-5-5`) key pasted in Settings › Manut's AI. No Manut account needed. | Text only (no file attachments or tools); streams straight from desktop shell to provider; bills user's provider account; cost shown as unknown before sending; never silently falls back on missing, locked or rejected keys. Unavailable on Windows/Linux (no keychain backend). |
| **Local (Coding agents)** | `apps/desktop/src/sessions/agents.ts`, `runtime/mock/buddy.ts`, `src-tauri/src/acp_agents.rs`, `src-tauri/src/sessions.rs` | Supported CLI installed and signed in on this Mac under user's own plan/account. | Manut's chat in Practice uses **Claude Code** (`claude`). Code/Kit lanes support offered built-in agents (`Claude Code`, `Codex`, `DSH`, `oh-my-pi`, `Grok`, `OpenCode`; `oh-my-hermes` remains in `AGENTS` for saved sessions and is not offered for new sessions), generic ACP agents (`Gemini CLI`, `Qwen Code`, `Kimi Code`, `Copilot CLI`, `Cline`, `Cursor`, `Antigravity`), and custom ACP agents. `pi` and `OmO` (`NO_ASKS`) are listed and refused from starting. |
| **Connected** | `apps/desktop/src/runtime/http/`, `settings/SignInPanel.tsx`, `settings/DeveloperPage.tsx`, `runtime/providerRoute.ts`, `apps/api/src/` | 1. API origin configured in Settings › Under the hood › Developer (or baked in via `MANUT_API_ORIGIN`, currently unset).<br>2. API `EMAIL_SIGN_IN="on"` + Resend secrets (currently off everywhere).<br>3. Operator links owner account via Settings › People link code (`POST /v1/shops/owner-code`) or invite link (self-serve stays closed while `SELF_SERVE_SHOPS` is unset).<br>4. Real chat replies need `ANTHROPIC_API_KEY` secret, `BUDDY_CHAT="1"` (on in dev), and workspace cloud-work consent. | Connected chats route via `POST /v1/chat/messages` and show workspace monthly AI budget (`spent of cap`) rather than Practice's own-key/agent selection (`#1002` / item `304e`). Hosted free allowance (`BUDDY_HOSTED`) is off everywhere and shows as **Coming soon**. |

## Verified capability and feature-gate matrix

Every switch below was verified directly against `apps/api/wrangler.jsonc`, `apps/api/src/index.ts`, `apps/api/src/buddy-hosted.ts`, `apps/api/src/self-serve.ts`, `apps/api/src/self-serve-cap.ts`, `apps/api/src/email-code.ts`, `apps/api/src/auth-object.ts`, `apps/api/src/apns.ts`, `apps/desktop/src/settings/`, and `apps/web/src/app/shellSwitch.ts` at `67725832b`.

| Capability | Switch / var / secret | Verified state (`dev` / `staging` / `prod` or device) | Availability class | Source file |
| --- | --- | --- | --- | --- |
| Practice onboarding & skip setup | Default (`manut.onboarded`, `manut.firstRun.ask`) | On by default | Available | `apps/desktop/src/onboarding/Onboarding.tsx`, `state/createStore.ts` |
| Pre-send responder & readiness bar | Default (`RouteStatusBar`) | On by default | Available | `apps/desktop/src/runtime/providerRoute.ts`, `chat/RouteStatusBar.tsx` |
| Own API key chat (OpenAI / Anthropic) | macOS Keychain (`xyz.manut.desktop.ai`) | Available on macOS; unavailable on Windows/Linux | Available (macOS) | `apps/desktop/src/runtime/ownKey.ts`, `src-tauri/src/own_key.rs` |
| Hosted Buddy free allowance | `BUDDY_HOSTED` (`"on"`), `BUDDY_FREE_ALLOWANCE_SATANG` (default `0`), `ANTHROPIC_API_KEY` | Off / Off / Off | Gated / Unreleased | `apps/api/src/buddy-hosted.ts` |
| Connected Buddy chat (`/v1/chat/messages`) | `buddyChat` / `BUDDY_CHAT` (`"1"`), `ANTHROPIC_API_KEY`, `MODEL_DEFAULT_CAP_SATANG` | Var `"1"` + cap `350000` in `dev` (waits for `ANTHROPIC_API_KEY` secret + consent) / Off / Off | Preview (`dev`) / Gated | `apps/api/wrangler.jsonc`, `apps/api/src/index.ts` |
| Email code sign-in | `EMAIL_SIGN_IN` (`"on"`), `RESEND_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME` | Off / Off / Off | Gated / Unreleased | `apps/api/src/email-code.ts`, `apps/api/wrangler.jsonc` |
| Sign in with Apple | `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Off / Off / Off (also needs `REFUSED_PERSON` widened from `/^email:/`) | Gated / Unreleased | `apps/api/src/auth-object.ts`, `apps/api/src/index.ts` |
| Self-serve workspaces (`/new`, `/first`) | `SELF_SERVE_SHOPS` (`"on"`) | Off / Off / Off (`SHOPS_MADE_LIMIT=3`, `20/day` total, `3/day/source`) | Gated / Unreleased | `apps/api/src/self-serve.ts`, `apps/api/src/shops-store.ts` |
| Self-serve free AI cap | `SELF_SERVE_FREE_CAP_SATANG` (`1`–`20000` satang) | Off / Off / Off (unset/0/unreadable = `not_counted_in`) | Gated / Unreleased | `apps/api/src/self-serve-cap.ts` |
| Cloud team work & routines | `officeCloud`, `officeRoutines` (`PUT /v1/admin/flags`) | Off / Off / Off | Gated / Unreleased | `apps/api/src/index.ts` |
| External writes (LINE, browser, sheets) | `officeExternalWrites` (`PUT /v1/admin/flags`) + approval | Off / Off / Off | Gated / Unreleased | `apps/api/src/index.ts` |
| Inbound webhooks (LINE / Linear) | `officeInbound` (`PUT /v1/admin/flags`) | Off / Off / Off | Gated / Unreleased | `apps/api/src/index.ts` |
| OFC-21 office sharing | `officeSharing` / `OFFICE_SHARING` | Off / Off / Off | Gated / Unreleased | `apps/api/src/index.ts`, `apps/api/src/company-object.ts` |
| Live shop feed (`/v1/feed`) | `shopFeed` / `SHOP_FEED` | Off / Off / Off | Gated / Unreleased | `apps/api/src/index.ts` |
| Artifact, skill & chat public links | Server `artifactLinks`, `skillLinks`, `chatLinks`, `ARTIFACT_ORIGIN` + desktop Settings › Artifacts toggles | Off / Off / Off on server; all 3 toggles off by default on each Mac | Gated + Opt-in | `apps/api/src/artifacts.ts`, `apps/api/src/chat-links.ts`, `apps/desktop/src/settings/ArtifactLinksPage.tsx` |
| Owner LINE cards & morning brief | `ownerLine` / `OWNER_LINE` + cron `0,30 1 * * *` | Off / Off / Off (cron runs silently while off) | Gated / Unreleased | `apps/api/src/owner-line.ts`, `apps/api/wrangler.jsonc` |
| Stripe ฿499 subscription links | `stripePayments` / `STRIPE_PAYMENTS`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Off / Off / Off | Gated / Unreleased | `apps/api/src/index.ts`, `apps/api/wrangler.jsonc` |
| Google Sheets connector | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Off / Off / Off | Gated / Unreleased | `apps/api/wrangler.jsonc` |
| Remote Mac phone relay | Server `RELAY_ENABLED` (`"1"`) + desktop Settings › Sharing and access | `"1"` in `dev` / Off / Off; off per Mac until consent sheet accepted | Preview (`dev`) + Opt-in | `apps/api/wrangler.jsonc`, `apps/desktop/src/settings/RemotePage.tsx` |
| Webhook-started workflow lanes | Server `HOOKS_ENABLED` (`"1"`) + `RELAY_ENABLED` + `CRED_KEY` + desktop Settings › Workflows | `"1"` in `dev` / Off / Off; Workflows off & per-file digest approval on each Mac | Preview (`dev`) + Opt-in | `apps/api/wrangler.jsonc`, `apps/desktop/src/workflows/WorkflowsPage.tsx` |
| iPhone APNs & Live Activity push | `APNS_ENABLED` (`"1"`), `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC` | `APNS_TOPIC` set in `dev`; `APNS_ENABLED` off / Off / Off | Gated / Unreleased | `apps/api/src/apns.ts`, `apps/api/wrangler.jsonc` |
| Alpha update channel | Repo var `NIGHTLY_UPDATER_PUBKEY` + desktop Settings › Updates | Repo var unset (releases show Stable only); opt-in confirm when present | Opt-in / Gated | `apps/desktop/src/settings/UpdatesPage.tsx`, `.github/workflows/nightly-desktop.yml` |
| Second window (lanes & terminals) | `manut.secondWindow` (Settings › Under the hood › Developer) | Off by default on each device | Opt-in | `apps/desktop/src/settings/DeveloperPage.tsx` |
| Terminal daemon / helper | Settings › Under the hood › Terminal (`DaemonSettings.tsx`) | Off by default on each device | Opt-in | `apps/desktop/src/settings/terminal/DaemonSettings.tsx` |
| macOS Computer use | macOS Accessibility + Screen Recording permissions | Requires user grant; unavailable on non-Mac and Mac App Store builds | Opt-in (macOS) | `apps/desktop/src/settings/ComputerPage.tsx` |
| Web mobile shell | `VITE_MOBILE_SHELL=1` or `?shell=1` on dev server | Off by default in builds | Opt-in / Preview | `apps/web/src/app/shellSwitch.ts` |

## Language availability matrix

| Surface | Active locales today | Source | Thai (`th`) status |
| --- | --- | --- | --- |
| Desktop (`apps/desktop`) | `en`, `ko`, `ja`, `zh` | `apps/desktop/src/i18n/index.ts` | Not shipped yet; owned by `#1009` (plan item `334`). Cloud-work consent text stays English across locales. |
| Standalone web link pages (`apps/web`) | `en`, `th`, `ja`, `ko`, `zh` | `apps/web/src/ui/locale.ts` | Present on `/approve/`, `/delete/`, `/join/`, `/shared/`, `/receipt/`, `/open/`, `/paid` (browser locale + `?lang=` on `/join/`). |
| Web app (`/app/`) | `en` | `apps/web/src/app/OwnerShell.tsx` | Not shipped yet; waits on `#1009`. |
| iPhone / iPad (`apps/phone`) | `en` (UI), `en`/`ja`/`ko`/`zh` (`LiveWords`) | `apps/phone/src/strings.ts`, `apps/phone/src-tauri/gen/apple/LiveWords/` | Not shipped yet; waits on `#1009` / item `350`. |

## Tested-build screenshot evidence (`67725832b`)

All screenshots below were captured with Playwright against the desktop web front end at revision `67725832b` (1280×820, reduced motion) and visually inspected:

| Asset | Surface shown | Theme | Source / capture |
| --- | --- | --- | --- |
| `docs/assets/readme/welcome-light.png` / `welcome-dark.png` | Fresh-install Welcome: Connected not set up on this computer yet, Practice "Continue on this computer", 4 desktop language chips (`English`, `한국어`, `日本語`, `中文`), approval promise | Light & Dark | Playwright against `apps/desktop` dev server (`__MANUT_IN_PROCESS__ = true`, fresh storage) |
| `docs/assets/readme/provider-ready-light.png` / `provider-ready-dark.png` | Home with pre-send `RouteStatusBar`: `Practice` badge, `Answers via OpenAI (your key)`, `Setup needed`, `cost unknown before sending`, no silent fallback, explicit switch buttons | Light & Dark | Playwright against `apps/desktop` dev server (`manut.buddy.ai = {"runtime":"own","provider":"openai"}`) |
| `docs/assets/readme/home-after-skip-light.png` / `home-after-skip-dark.png` | Home immediately after clicking Skip on optional setup (`#1110`): focused composer, no blocking modal, `Practice` badge, ready `Claude Code` route (`#1112`) | Light & Dark | `FIRST_RUN_SHOTS=<dir> pnpm --filter @manut/desktop exec playwright test e2e/first-run.spec.ts` |

Visual-inspection note (recorded honestly without modifying runtime code): when opening **Settings › Manut's AI** (`BuddyAiPage.tsx`) inside the Settings modal at 1280×820 during capture, the rightmost button (`Get a key from OpenAI`) clipped slightly to `Get a key from OpenA` at the modal edge. That page was therefore not added as a README showcase image and is noted here as an existing layout observation.

## Explicit missing evidence

The following items are **not** verified at revision `67725832b` and must not be claimed as live or proven:

1. **Signed and notarized macOS build:** The five `APPLE_*` secrets are not configured in the `release` GitHub Environment (plan item `181` / `#109`). `codesign --verify`, Developer ID authority, `xcrun stapler validate`, and `spctl --assess` have never run in CI.
2. **Browser-quarantined macOS Gatekeeper first-open:** The `0.1.2` `.dmg` check downloaded via `gh` (no quarantine attribute); a real browser download and Gatekeeper flow on a clean Mac has not been recorded.
3. **Physical Intel Mac, Windows and Linux installs:** `desktop-v0.1.2` built Intel Mac, Windows NSIS, Linux AppImage and `.deb` assets in CI and verified their updater signatures, but none of those three targets was installed or launched on real hardware.
4. **Live in-app self-update and Alpha channel feed:** No full (non-prerelease) release exists yet, and the nightly signing key / `NIGHTLY_UPDATER_PUBKEY` are unset, so live `latest.json` and `nightly.json` update transitions have not been exercised end to end.
5. **Physical iPhone / iPad app, TestFlight, App Store, passkeys and APNs pushes:** Blocked on owner Apple Developer account setup (plan item `243` / `#187`). Only Simulator builds and unit/Swift tests exist.
6. **Staging and production Cloudflare deployments & public `MANUT_API_ORIGIN`:** Only `dev.manut.xyz` is deployed; staging and production are not deployed and `MANUT_API_ORIGIN` / `MANUT_NIGHTLY_API_ORIGIN` remain unset.
7. **Live Cloudflare Worker secrets:** Secret values (`RESEND_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_*`, `STRIPE_*`, `APNS_*`, per-shop LINE credentials) are outside the repository and were not queried against Cloudflare.
8. **Human newcomer comprehension test (< 1 minute):** Verification here covers automated checks, release metadata, and source inspection; an observed newcomer walkthrough has not yet been run.

## Reproducible verification checklist

Run from the repository root at this revision (after `pnpm install`):

```sh
# 1. Confirm base revision and published GitHub releases
git rev-parse HEAD
gh release list --limit 10
gh release view desktop-v0.1.2

# 2. Confirm main's nightly workflow branch and desktop version
git show origin/main:.github/workflows/nightly-desktop.yml | grep -E "BRANCH:|FEED_TAG:"
git show origin/main:apps/desktop/src-tauri/tauri.conf.json | grep version

# 3. Verify doc-coupled release, deploy, and contract tests (includes docs/turning-on.md and docs/release-notes-template.md)
node --test .github/scripts/check-dev-deploys.test.mjs .github/scripts/release-desktop.test.mjs .github/scripts/nightly.test.mjs .github/scripts/api-origin.test.mjs
pnpm --filter @manut/api test:origin

# 4. Run onboarding, sign-in, and provider-readiness Playwright specs and capture screenshots
SHOTS="$(mktemp -d)"
FIRST_RUN_SHOTS="$SHOTS" MANUT_SHOTS="$SHOTS" MANUT_PORT=5381 MANUT_MOCK_PORT=5382 \
  pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec playwright test \
  e2e/first-run.spec.ts e2e/first-run-sign-in.spec.ts e2e/provider-ready.spec.ts --reporter=list

# 5. Confirm repo hygiene, lint, typecheck, and markdown table consistency
pnpm lint
pnpm typecheck
python3 .claude/skills/coderabbit-standard/scripts/cr-prepush.py --base origin/feat/ux-1112-provider-ready
git diff --check
```
