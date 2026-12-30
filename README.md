<p align="center">
  <img src="docs/assets/readme/icon.png" width="104" alt="Manut AI app icon: a person in profile">
</p>

<h1 align="center">Manut AI</h1>

<p align="center">
  <b>Chat with Manut, an AI team that asks before anything public, costly or irreversible, and a local code editor. One Mac app. You stay the boss.</b>
</p>

<p align="center">
  <a href="https://github.com/mygogocash/manut-ai/actions/workflows/ci.yml?query=branch%3Aalpha"><img src="https://github.com/mygogocash/manut-ai/actions/workflows/ci.yml/badge.svg?branch=alpha" alt="CI"></a>
  <a href="https://github.com/mygogocash/manut-ai/releases"><img src="https://img.shields.io/github/v/release/mygogocash/manut-ai?include_prereleases&label=pre-release&color=111111" alt="Latest pre-release"></a>
  <img src="https://img.shields.io/badge/macOS-11%2B_(unsigned_pre--release)-111111" alt="macOS 11+, unsigned pre-release">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers">
</p>

<p align="center">
  <a href="#get-it">Get it</a> ·
  <a href="#modes-and-prerequisites">Modes and prerequisites</a> ·
  <a href="#feature-availability">Feature availability</a> ·
  <a href="#languages">Languages</a> ·
  <a href="#run-it-locally">Run it locally</a> ·
  <a href="#whats-in-the-box">What's in the box</a>
</p>

---

## tl;dr

**Manut** (มนุษย์) is Thai for *human*. That is the whole idea: the AI prepares the work, and the human makes the calls.

- **Try it in under a minute on your Mac.** A fresh install opens in **Practice** with no account, API key or network needed. You can skip optional setup, land on the focused composer, and rehearse exact-action approvals locally.
- **Bring your own AI on your Mac (Local).** Paste an OpenAI (`sk-`) or Anthropic (`sk-ant-`) key into macOS Keychain in **Settings › Manut's AI**, or run your own local coding agents (Claude Code, Codex, Gemini CLI, Qwen Code, OpenCode, Grok, Cursor, Antigravity and more) under your own sign-ins. An agent that cannot ask before running a tool (`pi`, `OmO`) is listed and refused from starting.
- **See who answers before you send.** The bar above the composer shows the workspace mode (`Practice` or `Connected`), the selected responder, its readiness state, and its usage source (never assuming an unknown cost is free), with explicit switches instead of silent fallback.
- **Connected workspaces and hosted AI are operator-gated.** Code for cloud workspaces, email sign-in, self-serve onboarding, hosted free allowance, LINE messaging, Google Sheets and Stripe payment links is in this repository and kept switched off by default until the owner turns each switch on ([`docs/turning-on.md`](docs/turning-on.md)).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/welcome-dark.png">
    <img src="docs/assets/readme/welcome-light.png" width="760" alt="First-run Welcome on tested build 67725832b: Connected states that signing in is not set up yet; Practice continues on this computer; language picker offers English, Korean, Japanese and Chinese.">
  </picture>
</p>
<p align="center"><sub>First-run Welcome on tested build <code>67725832b</code>: Connected says plainly when sign-in is not configured yet, Practice runs on this computer, and the desktop picker offers English, Korean, Japanese and Chinese.</sub></p>

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/provider-ready-dark.png">
        <img src="docs/assets/readme/provider-ready-light.png" alt="Pre-send provider readiness on tested build 67725832b: Practice badge, OpenAI (your key) marked Setup needed, cost unknown before sending, and explicit buttons to set up AI or switch to Claude Code or Practice sample.">
      </picture>
      <p align="center"><sub>Pre-send readiness bar (<code>67725832b</code>): names the responder, readiness, unknown cost, and explicit switches with no silent fallback.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/home-after-skip-dark.png">
        <img src="docs/assets/readme/home-after-skip-light.png" alt="Home right after skipping optional setup on tested build 67725832b: composer focused immediately, Practice badge, ready Claude Code route, and starter cards without any blocking dialog.">
      </picture>
      <p align="center"><sub>Home after skipping optional setup (<code>67725832b</code>): composer focused right away with no blocking modal and a ready local route.</sub></p>
    </td>
  </tr>
</table>

<sub>Screenshots captured with Playwright against the desktop web front end in Practice mode at revision <code>67725832b</code> (see <a href="docs/decisions/ux-1128-docs-availability.md"><code>docs/decisions/ux-1128-docs-availability.md</code></a> for the exact commands and what remains unverified on signed installers, other OSes and physical devices).</sub>

## Get it

The current public download is unsigned pre-release [`desktop-v0.1.2`](https://github.com/mygogocash/manut-ai/releases/tag/desktop-v0.1.2) on [GitHub Releases](https://github.com/mygogocash/manut-ai/releases). No full signed release has shipped yet.

### Smallest supported setup per channel

| Channel | Current status | Smallest supported setup | Known gaps and blockers |
| --- | --- | --- | --- |
| **macOS Desktop** (`apps/desktop`) | Unsigned pre-release (`desktop-v0.1.2`, Apple silicon `aarch64` and Intel `x64`) | macOS 11+ (`minimumSystemVersion` 11.0). Download the `.dmg` for your chip, drag Manut AI to Applications, open it once, then allow it in **System Settings › Privacy & Security › Open Anyway**. No account or network needed for Practice. | Not Developer ID signed or notarized yet (waits on owner Apple secrets, plan item `181` / issue `#109`; updater key moved to the protected `release` environment under item `198` / `#153`). macOS re-asks for microphone, speech, Accessibility and screen-recording permissions after each unsigned update. Built-in `MANUT_API_ORIGIN` is unset, so fresh installs open in Practice. In-app updates activate only once a full (non-prerelease) version is published. |
| **Linux & Windows Desktop** (`apps/desktop`) | Unsigned CI pre-release artifacts in `desktop-v0.1.2` (`amd64.AppImage`, `amd64.deb`, `x64-setup.exe`); **unverified on real machines** | Linux: `chmod +x Manut.AI_0.1.2_amd64.AppImage` or `sudo apt install ./Manut.AI_0.1.2_amd64.deb`. Windows 10/11: run `Manut.AI_0.1.2_x64-setup.exe` (SmartScreen warns; More info › Run anyway; installs per user). | Windows is not prioritized yet (owner decision, 4 Dec 2026; plan items `190`, `294`). Neither Windows nor Linux has an OS keychain backend for own AI keys or API sessions yet (Settings › Manut's AI reports no usable keychain). Neither build has been verified on real Windows or Linux hardware. The `.deb` does not self-update. |
| **Web app (`/app/`) & standalone link pages** (`apps/web`) | Dev deployment at `https://dev.manut.xyz` (`manut-api-dev` + `manut-web-dev`); local Practice dev server (`pnpm --filter @manut/web dev`) | Any modern browser. Run `pnpm --filter @manut/web dev` for local Practice with an in-memory fake API. Live `/app/` sign-in needs an API origin with `EMAIL_SIGN_IN="on"` (currently off in every environment). | Staging and production are not deployed. Live email sign-in is off in dev, so `https://dev.manut.xyz/app/` shows "Signing in isn't on yet" except for the Your machines tab when paired over dev's relay. Standalone pages (`/approve/`, `/delete/`, `/join/`, `/shared/`, `/receipt/`, `/open/chat/`, `/paid`) are served from the API origin only when links are minted. |
| **iPhone & iPad** (`apps/phone`) | Source-built iOS Simulator preview only; not on TestFlight or the App Store | macOS with Xcode and Rust `aarch64-apple-ios-sim`, then `node apps/phone/scripts/ios-sim.mjs --tour` (Practice mode works without a Mac). | Blocked on owner Apple Developer setup (plan item `243` / issue `#187`): App Store signing on `co.gogocash.gogocode`, Push Notifications, Associated Domains, `AuthenticationServices` passkeys (`no_passkeys` until then) and APNs key secrets. |
| **Android** | Not built; not prioritized yet | None | Deferred by owner decision (4 Dec 2026; plan item `244`). |

> [!NOTE]
> `desktop-v0.1.2` is an unsigned pre-release (superseding `desktop-v0.1.1`, which used a retired updater key and must be replaced by hand once). See [`docs/releasing.md`](docs/releasing.md) for the release and signing pipeline.

## Modes and prerequisites

Manut AI keeps **Practice**, **Local** and **Connected** distinct so you always know what stays on your computer, which provider will answer, and what is required first.

| Mode | What works | Exact prerequisites | What does not happen here |
| --- | --- | --- | --- |
| **Practice** (default on fresh install) | Synthetic workspace and demo team (`Nam`, `Pim`, `Ton`, `Kit`); built-in **Practice sample** replies (`SampleBuddy`, zero provider calls); scripted approval demos (`/approve`, `/clarify`, `/interview`, `/delegate`); skipping optional setup directly to the focused composer; non-blocking ChatGPT export import offer after your first result. | Installed Mac app (or `pnpm --filter @manut/desktop dev`). Zero account, API key or network prerequisites. | Nothing reaches a real customer, channel or backend API. Selecting a real project folder in Code still points to that local folder on your disk. |
| **Local** (your own key or local coding agents on this Mac) | **1. Own AI key:** Direct chat with Manut through OpenAI (`gpt-6.1-terra`) or Anthropic (`claude-sonnet-5-6`), streaming straight from the desktop shell to the provider.<br>**2. Coding agents:** Manut chat via **Claude Code** (`claude`), plus **Code / Kit** lanes (git worktrees, diffs, PRs, terminals) via built-in agents (`Claude Code`, `Codex`, `DSH`, `oh-my-pi`, `Grok`, `OpenCode`; `oh-my-hermes` remains in the built-in list for saved sessions and is not offered for new sessions), generic ACP agents (`Gemini CLI`, `Qwen Code`, `Kimi Code`, `Copilot CLI`, `Cline`, `Cursor`, `Antigravity`), or custom ACP agents added in Settings › Providers. | **Own AI key:** macOS Keychain (`xyz.manut.desktop.ai`) and your own OpenAI (`sk-`) or Anthropic (`sk-ant-`) key pasted in Settings › Manut's AI. No Manut account needed.<br>**Coding agents:** The CLI installed and signed in on your Mac under your own plan/account. | Own-key chat is text-only (no attached files or tool calls), bills your own provider account, shows cost as unknown before sending, and refuses to fall back silently if a key is missing, locked or rejected. `pi` and `OmO` cannot ask before tool calls and are never started by Manut AI; `oh-my-hermes` is not offered for new sessions. |
| **Connected** (workspace API, `apps/api`) | Real workspace data, `Needs you` approvals settled once via `packages/approval-core`, workspace chat on `POST /v1/chat/messages` showing workspace monthly AI budget (`spent of cap`), team pause, memory, routines, connections, People, and optional remote Mac access / webhooks. | 1. A running API origin (`https://dev.manut.xyz` in dev, entered in Settings › Under the hood › Developer until `MANUT_API_ORIGIN` is baked into builds; staging/prod are not deployed).<br>2. API sign-in turned on (`EMAIL_SIGN_IN="on"` + Resend secrets, currently off everywhere).<br>3. Workspace access: operator links your account using the owner link code from Settings › People, or an invite link (self-serve `POST /v1/shops/new` and `/v1/shops/first` stay closed until `SELF_SERVE_SHOPS="on"`).<br>4. Real AI replies also need `ANTHROPIC_API_KEY` set on the Worker, `BUDDY_CHAT="1"` (on in dev), and the workspace's cloud-work consent. | Connected chats currently use `POST /v1/chat/messages` even if a Practice route is saved in Settings › Manut's AI ([`docs/buddy-ai.md`](docs/buddy-ai.md)). Manut AI's hosted free allowance (`BUDDY_HOSTED`, `BUDDY_FREE_ALLOWANCE_SATANG`) is off everywhere and shows as **Coming soon**. |

## Feature availability

Code merged to `alpha` or `main` is **not** live for users until its channel ships and its switches are turned on. Every server switch and secret is tracked in [`docs/turning-on.md`](docs/turning-on.md).

| Status | Capabilities | Where controlled |
| --- | --- | --- |
| **Available today** (on by default in tested build `67725832b` / local dev) | Practice workspace and onboarding (Welcome, workspace name, skippable optional chips, non-blocking inline ChatGPT import offer); pre-send route status bar (`RouteStatusBar`, since item 382d only while something is wrong or worth knowing) with workspace badge, readiness, unknown-cost warning and explicit switches; macOS Keychain own-key chat (OpenAI / Anthropic); local coding-agent lanes, worktrees, diffs and terminals; exact-action approval cards (`packages/approval-core`); secret masking; light/dark themes and reduced motion; Problem report (`ReportPage`); four desktop locales (`en`, `ko`, `ja`, `zh`). | Default in `apps/desktop` |
| **Opt-in** (built, off by default on each device or build) | **Alpha update channel** (only shown when built with `NIGHTLY_UPDATER_PUBKEY`, currently unset); **Remote phone access / Tailscale / local network door** (`Settings › Under the hood › Sharing and access`, consent sheet required); **Workflows & webhook triggers** (`Settings › Under the hood › Workflows`, per-file digest approval required); **Second window** for lanes/terminals (`Settings › Under the hood › Developer`, `manut.secondWindow`); **Terminal daemon/helper** (`Settings › Under the hood › Terminal`); **Artifact / skill / chat link sharing** (`Settings › Under the hood › Artifacts`, all three local toggles off by default); **macOS Computer use** (`Settings › Under the hood › Computer`, needs user-granted Accessibility + Screen Recording; off on non-Mac and Mac App Store builds); **Web mobile shell** (`VITE_MOBILE_SHELL=1` or `?shell=1` on dev server). | Per-device Settings or build flag |
| **Preview / Dev-only** | Unsigned macOS pre-release `desktop-v0.1.2` (plus unverified unsigned Linux/Windows CI artifacts); Cloudflare dev deployment `https://dev.manut.xyz` with `RELAY_ENABLED="1"`, `HOOKS_ENABLED="1"`, `BUDDY_CHAT="1"` and `MODEL_DEFAULT_CAP_SATANG="350000"` in `apps/api/wrangler.jsonc` (real model answers still wait for `ANTHROPIC_API_KEY` secret and workspace consent); iOS Simulator preview (`apps/phone`). | Pre-release / `env.dev` / Simulator |
| **Unreleased / Gated off** (waiting on owner switches, secrets or setup) | Email sign-in (`EMAIL_SIGN_IN`, `RESEND_API_KEY`); Sign in with Apple (`APPLE_CLIENT_ID`); self-serve workspaces (`SELF_SERVE_SHOPS`) and self-serve free AI cap (`SELF_SERVE_FREE_CAP_SATANG`); hosted Buddy free allowance (`BUDDY_HOSTED`, `BUDDY_FREE_ALLOWANCE_SATANG` = `0`); cloud team execution, routines, inbound webhooks, external writes and OFC-21 sharing (`officeCloud`, `officeRoutines`, `officeInbound`, `officeExternalWrites`, `officeSharing`); live shop feed (`shopFeed`); public artifact, skill and chat links (`artifactLinks`, `skillLinks`, `chatLinks`, `ARTIFACT_ORIGIN`); owner LINE cards & morning brief (`ownerLine`); Google Sheets (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`); Stripe payment links (`stripePayments`); iPhone APNs push (`APNS_ENABLED`, `APNS_KEY*`); signed/notarized macOS builds (item `181` / `#109`); iOS TestFlight/App Store & passkeys (item `243` / `#187`); staging & production deploys; Windows hardening (`190`, `294`) and Android (`244`); LINE Login, FlowAccount, Shopee, Lazada, Meta and refunds. | [`docs/turning-on.md`](docs/turning-on.md), [`docs/releasing.md`](docs/releasing.md) |

## Languages

| Surface | Languages active today | Notes |
| --- | --- | --- |
| **Desktop app** (`apps/desktop/src/i18n/`) | English (`en`), Korean (`ko`), Japanese (`ja`), Simplified Chinese (`zh`) | Switchable on Welcome or in Settings › General without restarting. **Thai (`th`) is not in the desktop dictionaries yet**: translation review and wording decisions belong to [#1009](https://github.com/mygogocash/manut-ai/issues/1009) (plan item `334`). Cloud-work consent text stays in English across locales until translated. |
| **Standalone web link pages** (`apps/web/src/ui/locale.ts`) | English (`en`), Thai (`th`), Japanese (`ja`), Korean (`ko`), Simplified Chinese (`zh`) | Applies to `/approve/`, `/delete/`, `/join/`, `/shared/`, `/receipt/`, `/open/`, and `/paid` via browser language (plus `?lang=` on `/join/`). |
| **Web app (`/app/`) & iPhone app** (`apps/web/src/app/`, `apps/phone/src/strings.ts`) | English (`en`) | The iPhone Live Activity widget extension carries string files for `en`, `ja`, `ko`, `zh` (`apps/phone/src-tauri/gen/apple/LiveWords/`); Thai waits on `#1009`. |

## Run it locally

You need Node 26 (`.nvmrc`), [pnpm](https://pnpm.io) (12.23.0) and, for the desktop shell, stable Rust.

```bash
pnpm install          # only esbuild and workerd may run install scripts (pnpm-workspace.yaml)
pnpm test             # every package's tests and .github/scripts tests
pnpm typecheck
pnpm lint             # Oxlint with type information (.oxlintrc.json); CI's Lint job fails on any finding

pnpm --filter @manut/desktop dev    # the desktop front end in a browser, http://localhost:5207 (Practice mode)
pnpm --filter @manut/web dev        # the web app against an in-memory fake of the API
pnpm --filter @manut/web e2e        # the owner's pages in WebKit and Chromium at phone sizes (docs/phone-pass.md)
pnpm --filter @manut/api dev        # both Workers on localhost:8787: the API and the web app on one origin
```

The desktop app has its own guide in [`apps/desktop/README.md`](apps/desktop/README.md), and the iPhone/iPad Simulator project in [`apps/phone/README.md`](apps/phone/README.md). Set `VITE_API_ORIGIN` to point the web app at a running backend, or to `same-origin` for the API that served the page. The backend's tests run in real `workerd` (`pnpm --filter @manut/api test`). Nothing in the local scripts deploys anything; deploying is in [`docs/deploying.md`](docs/deploying.md).

## What's in the box

A pnpm monorepo with four apps and shared packages.

| Path | What it is |
| --- | --- |
| [`apps/desktop`](apps/desktop) | The desktop app: Tauri 2 shell in Rust, React 19 front end. Chat, Needs you, Kit, terminals, own-key keychain chat, and coding-agent adapters. |
| [`apps/api`](apps/api) | The backend on Cloudflare Workers and Durable Objects: workspaces, people, tasks with exact-action approvals, encrypted credential vault, model meter, relay, webhooks, schedules, retention. |
| [`apps/web`](apps/web) | The owner's approval, delete, invite, receipt, hand-off and shared-chat link pages, the `/app/` web app, and the operator console (`/ops`), served from the API's own origin. |
| [`apps/phone`](apps/phone) | The iPhone and iPad app: Tauri 2's iOS target hosting `@manut/mobile-ui`, with paired Macs in the iOS Keychain behind Face ID, Live Activity widget extension, and Practice mode without a Mac (Simulator-only pending item `243` / `#187`). |
| [`packages/*`](packages) | Shared rules: exact-action approvals (`approval-core`), unified agent event contract, money and time formatting (`format`), secret masking (`mask-secrets`), notification rules (`notify-rules`), PromptPay QR (`promptpay`), encrypted remote channel (`remote-channel`), design tokens and controls (`ui-kit`), team faces (`faces`), mail between team members (`team-mail`), shared mobile views (`mobile-ui`), shared CodeMirror editor (`code-editor`), voice rules (`voice`), and more. |

The plan lives in [`docs/plan.md`](docs/plan.md), the current handoff in [`docs/handoff.md`](docs/handoff.md), and every decision in [`docs/decisions/`](docs/decisions/) ([`archive.md`](docs/decisions/archive.md) up to 26 Nov 2026, then one file per item). For the verified availability matrix and reproducible checklist behind this page, see [`docs/decisions/ux-1128-docs-availability.md`](docs/decisions/ux-1128-docs-availability.md).

## Safety, by default

- **Ask before acting.** Anything public, costly or irreversible goes through `Needs you` and `packages/approval-core` with the exact action spelled out, and settles once.
- **No silent provider fallback.** Own-key and coding-agent routes never silently fall back to another provider on missing, locked or rejected credentials; unknown costs are marked unknown before sending.
- **Keys stay out of pages and logs.** Own AI keys and API sessions live in the macOS Keychain through the Rust shell (unavailable on Windows/Linux today); secrets are masked on approval cards, problem reports and remote phone screens, and commands that could hide secrets are shown whole instead.
- **Self-serve deletion.** Deleting your account is in the app in two steps and removes your cloud workspace data; local files on your Mac stay on your Mac.

Longer reads: [`docs/buddy-ai.md`](docs/buddy-ai.md), [`docs/code-editor.md`](docs/code-editor.md), [`docs/remote-access.md`](docs/remote-access.md), [`docs/turning-on.md`](docs/turning-on.md), [`docs/releasing.md`](docs/releasing.md), [`docs/security/`](docs/security).

## Credits

Manut AI stands on good open-source shoulders: GoSpark (our own), Oh My Hermes, Orca, T3 Code, Paradev, dtinth/promptpay-qr, Lobe Icons and more. Every one, with what we took and its licence, is in [`CREDITS.md`](CREDITS.md). Item 151's pull review adapts Paradev's repair prompt shape and caps at `3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`. Item 159's stacked requests lift Paradev's `pull-request-stack` module and its tests at the same commit. Item 110's phone simulators port T3 Code's `extractPng` and `androidShellWord` at `1194aa4d`. Item 240's Keychain plugin follows the layout of Tauri's own `tauri-plugin-dialog` 2.9.0 (Apache-2.0 or MIT), with no code copied. Item 224's Seatbelt spike lifts OpenAI Codex's Seatbelt profiles and parts of `codex-rs/sandboxing/src/seatbelt.rs` (Apache-2.0) at `1396b2e0`. Item 413's standalone read-only Windows UI Automation crate (`apps/desktop/src-tauri/crates/win-desk`, not wired into the app yet) adapts read-only window and UI Automation code from Freefall (`walidboulanouar/freefall`, MIT) at `b619728a38d37d1a084d00f8411d0ddbf82c67bb`.

Manut AI's own code is MIT-licensed ([`LICENSE`](LICENSE), the owner's call of 27 Nov 2026). The code we borrowed keeps its own licence, which `CREDITS.md` names.

<p align="center"><sub>Made in Thailand by GoGoCash and a lot of agents.</sub></p>
