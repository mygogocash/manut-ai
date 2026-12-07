<p align="center">
  <img src="docs/assets/readme/icon.png" width="104" alt="Manut AI app icon: a person in profile">
</p>

<h1 align="center">Manut AI</h1>

<p align="center">
  <b>Your shop's AI crew and a code editor that actually ships. One Mac app. You stay the boss.</b>
</p>

<p align="center">
  <a href="https://github.com/mygogocash/manut-ai/actions/workflows/ci.yml?query=branch%3Aalpha"><img src="https://github.com/mygogocash/manut-ai/actions/workflows/ci.yml/badge.svg?branch=alpha" alt="CI"></a>
  <a href="https://github.com/mygogocash/manut-ai/releases"><img src="https://img.shields.io/github/v/release/mygogocash/manut-ai?include_prereleases&label=download&color=111111" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/macOS-Apple_silicon_%2B_Intel-111111" alt="macOS, Apple silicon and Intel">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white" alt="Rust">
  <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers">
  <img src="https://img.shields.io/badge/status-pilot_Dec_2026-E8E4DC" alt="Status: pilot, December 2026">
</p>

<p align="center">
  <a href="#get-it">Get it</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#run-it-locally">Run it locally</a> ·
  <a href="#whats-in-the-box">What's in the box</a> ·
  <a href="#built-different">Built different</a>
</p>

---

## tl;dr

**Manut** (มนุษย์) is Thai for *human*. That's the whole idea: the AI does the busywork, the human makes the calls.

- **A chat that runs your shop.** Talk to Manut and your AI team. They answer customers, draft replies, chase payments and remember what matters.
- **They ask before anything big.** Sending, spending or publishing lands in *Needs you* first. No surprise posts, no surprise bills.
- **A code editor that drives your agents.** Claude Code, Codex, Gemini CLI, Grok, OpenCode, Qwen Code and friends, signed in with your own accounts, each job in its own lane, nothing live until you approve. An agent that cannot ask before it runs a tool (pi, OmO) is listed and never started.
- **Built for Thai shop owners.** Money is whole satang and shows as baht, and the operator console draws PromptPay QR codes. Messages to owners on LINE are built and switched off for now, and Thai words for the app are on the list.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/agents-dark.png">
    <img src="docs/assets/readme/agents-light.png" width="720" alt="Settings, Providers: Claude Code, Codex, pi, Grok, OpenCode, Gemini CLI and Qwen Code, each with its own logo and a switch">
  </picture>
</p>
<p align="center"><sub>Bring your own agents. Every coding tool on your Mac, one switch each.</sub></p>

## What it does

| | |
| --- | --- |
| **Manut and the team** | One chat, a whole crew. Each member has a job (customer replies, research, admin) and a face of its own. Pause everyone with one button. |
| **Needs you** | The inbox for decisions. When the team wants to send, spend or publish, it asks here first, with the exact action spelled out. |
| **Kit, the code editor** | Ask Kit to build or fix something. Each piece of work gets a lane (its own git worktree), a diff you can read, and a pull request on GitHub or GitLab when you say so. |
| **Reads every command** | Kit reads what an agent wants to run. Reads and checks go alone; anything that writes, pushes or spends asks you, with the whole command shown and only the keys hidden. |
| **Report a problem** | One button gathers what's wrong (versions, which agents are signed in, the last errors, and a few counts of how steadily the app started and reloaded, kept on your computer only), masks every key and path, and hands it to your own agent to fix. |
| **Practice mode** | Try the whole thing with a demo team. No account, nothing sent. |
| **Light and dark** | Warm off-white by day, soft charcoal by night, your computer's own font by default, with Geist or Source Serif to choose in Settings. Quiet, not loud. |

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/needs-you-dark.png">
        <img src="docs/assets/readme/needs-you-light.png" alt="Needs you: nothing needs you. When the team wants to send, spend or publish, it asks here first.">
      </picture>
      <p align="center"><sub>Needs you: the team asks before it sends, spends or publishes.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/code-dark.png">
        <img src="docs/assets/readme/code-light.png" alt="Code: lanes, terminals, tasks from GitHub and GitLab, and your coding plans">
      </picture>
      <p align="center"><sub>Code: lanes, terminals, tasks and your coding plans in one place.</sub></p>
    </td>
  </tr>
</table>

## Get it

Grab the latest `.dmg` from [Releases](https://github.com/mygogocash/manut-ai/releases): `aarch64` for Apple silicon, `x64` for Intel.

> [!NOTE]
> 0.1.1 is a pre-release and it's **unsigned** for now, so macOS will side-eye it on first open. Go to System Settings, Privacy & Security, and press **Open Anyway**. The next version, 0.1.2, is unsigned too; a signed build comes after it.

## Run it locally

You need Node 26 (the LTS; `.nvmrc` says so), [pnpm](https://pnpm.io) and, for the desktop shell, stable Rust.

```bash
pnpm install          # only esbuild and workerd may run install scripts (pnpm-workspace.yaml)
pnpm test             # every package's tests
pnpm typecheck
pnpm lint             # Oxlint with type information (.oxlintrc.json): clean, and CI's Lint job fails on any finding

pnpm --filter @manut/web dev    # the web app against an in-memory fake of the API
pnpm --filter @manut/web e2e    # the owner's pages in WebKit and Chromium at phone sizes (docs/phone-pass.md)
pnpm --filter @manut/api dev    # both Workers on localhost:8787: the API and the web app on one origin
```

The desktop app has its own guide: [`apps/desktop/README.md`](apps/desktop/README.md). Set `VITE_API_ORIGIN` to point the web app at a running backend, or to `same-origin` for the API that served the page. The backend's tests run in real workerd (`pnpm --filter @manut/api test`). Nothing here deploys anything; deploying is in [`docs/deploying.md`](docs/deploying.md).

## What's in the box

A pnpm monorepo. Four apps, a stack of small shared packages.

| Path | What it is |
| --- | --- |
| [`apps/desktop`](apps/desktop) | The Mac app: Tauri 2 shell in Rust, React 19 front end. Chat, Needs you, Kit, terminals and the coding-agent adapters. |
| [`apps/api`](apps/api) | The backend on Cloudflare Workers and Durable Objects: shops, people, tasks with exact-action approvals, an encrypted credential vault, schedules, retention. |
| [`apps/web`](apps/web) | The owner's approval page, invite links, the phone web app and the operator console, served from the API's own origin. |
| [`apps/phone`](apps/phone) | The iPhone and iPad app: Tauri 2's iOS target hosting the web app's Your Mac pages as they are, with the paired Macs in the Keychain behind Face ID. Watch and Answer only; Practice mode without a Mac. |
| [`packages/*`](packages) | The shared rules: approvals that settle once, one event contract for every agent, money and time formatting, the one masker for keys, notification rules, PromptPay QR, the phone's encrypted channel, the design tokens and controls (`packages/ui-kit`), the team's faces drawn from the logo (`packages/faces`), the shared mobile views for the iPhone app and the web's `/app/` (`packages/mobile-ui`), voice's rules and voice mode for every app (`packages/voice`), and more. |

The plan lives in [`docs/plan.md`](docs/plan.md) and the current state in [`docs/handoff.md`](docs/handoff.md). Every call we made and why is in [`docs/decisions/`](docs/decisions/): [`archive.md`](docs/decisions/archive.md) up to 26 Nov 2026, then one file per item.

## Built different

This repo is built by one human lead and a squad of AI coding agents working side by side, each in its own git worktree, each change reviewed and gated before it merges. Some receipts:

- **Thousands of tests, every push.** Vitest across the apps and packages, the API in real workerd, Rust on Linux and macOS, and a Playwright suite of 200+ specs in parallel shards.
- **Security reads on repeat.** Five rounds of security review so far, each one fixed and merged: what an approval shows is what runs, keys never reach a card or a phone, and a skill from a link can't sneak in settings.
- **Motion with manners.** Every move comes from one motion file, respects Reduce Motion, and stays out of your way ([`docs/motion.md`](docs/motion.md)).
- **Plain words.** No jargon on screen, four languages (English, Japanese, Korean, Chinese), with Thai on the list.

## Safety, but make it default

- The team **asks before** anything public, costly or irreversible. You approve the exact action, not a vibe.
- Coding agents run with **your own sign-in**, on your Mac. Kit reads each command before it runs and asks for anything that writes, pushes or spends.
- **Keys stay hidden** on every approval, notification and phone screen; a command that could hide something is shown whole instead.
- Deleting your account is **in the app**, two steps, and it takes your shop's data with it. What stays on your Mac stays.

The longer reads: [`docs/code-editor.md`](docs/code-editor.md), [`docs/remote-access.md`](docs/remote-access.md), [`docs/security/`](docs/security).

## Credits

Manut AI stands on good open-source shoulders: GoSpark (our own), Oh My Hermes, Orca, T3 Code, Paradev, dtinth/promptpay-qr, Lobe Icons and more. Every one, with what we took and its licence, is in [`CREDITS.md`](CREDITS.md). Item 151's pull review adapts Paradev's repair prompt shape and caps at `3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c`. Item 159's stacked requests lift Paradev's `pull-request-stack` module and its tests at the same commit. Item 110's phone simulators port T3 Code's `extractPng` and `androidShellWord` at `1194aa4d`. Item 240's Keychain plugin follows the layout of Tauri's own `tauri-plugin-dialog` 2.9.0 (Apache-2.0 or MIT), with no code copied. Item 224's Seatbelt spike lifts OpenAI Codex's Seatbelt profiles and parts of `codex-rs/sandboxing/src/seatbelt.rs` (Apache-2.0) at `1396b2e0`.

Manut AI's own code is MIT-licensed ([`LICENSE`](LICENSE), the owner's call of 27 Nov 2026). The code we borrowed keeps its own licence, which `CREDITS.md` names.

<p align="center"><sub>Made in Thailand by GoGoCash and a lot of agents.</sub></p>
