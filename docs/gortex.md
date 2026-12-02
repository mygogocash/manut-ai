# Gortex in this repository

Gortex (`zzet/gortex`, Apache-2.0) indexes a repository into a local code graph and serves it to coding agents over MCP,
so an agent can ask for a symbol, its callers or a change's blast radius instead of reading whole files. The owner asked
for it on 28 Nov 2026 (`docs/decisions/2026-11-28-capsules-and-gortex.md`).

## What is installed on the owner's Mac

- The binary, v0.64.11, from its GitHub release after its Sigstore signature was verified with `cosign` (identity: the
  zzet/gortex release workflow on a tag), in `~/.local/gortex/bin/gortex`, linked as `~/.local/bin/gortex`.
- `gortex install` for Claude Code, Codex and Antigravity only (not every agent on the Mac): the `gortex` MCP server in each
  one's user config, Gortex's skills, commands and two sub-agents for Claude Code, and its hooks. Claude Code's hooks run in
  `consult-unlock` mode: until a session has asked the graph once, a Read, Grep or Glob of indexed source is redirected to
  Gortex; after that they go through with graph context. Bash is never blocked. The owner's global `CLAUDE.md` was left
  alone and telemetry is off. The files it changed were backed up first (`~/.local/gortex/backup-*`).
- The daemon as a login service (`~/Library/LaunchAgents/com.zzet.gortex.plist`), its state in `~/.gortex/`.

## In this repository

- `gortex init --no-hooks --no-skills` added an allow-list of Gortex's read tools to `.claude/settings.json` (the deny rules
  are unchanged; `mcp__gortex__change`, which may edit, is left to ask like any edit). No generated skills: forty
  machine-named skills would cost every turn's context more than they save. No repository hooks: the user-level hooks
  already run in `consult-unlock`, and the repository's `deny` would stack on top of them.
- Held on 29 Nov 2026 (`docs/decisions/2026-11-29-owner-delegated-calls.md`): the main checkout is not tracked, since the
  trial spent more Claude tokens and saving them comes first now. To turn it on later:
- Gortex serves every linked worktree through the main checkout. Track it once, from a session started after the install
  (so its MCP tools are loaded): `gortex track ~/Developer/manut-ai`. Then every Paradev workspace and every helper
  worktree of this repository is indexed and watched. Do not track it from a session that has no Gortex tools: the
  read gate would block that session's Read and Edit with nothing to unlock it.

## Codex helpers

The lead's Codex helpers run with `--ignore-user-config`, so they load none of this unless their runner adds the server
(`-c mcp_servers.gortex.command=...`). One measured question on 28 Nov spent more tokens with Gortex's read-only tools than
without, so helpers do not get it by default.

## Undoing it

`gortex uninstall` in a repository removes its per-repo files; `gortex daemon uninstall-service` stops the daemon; the
backed-up user configs restore the rest exactly.
