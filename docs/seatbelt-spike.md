# A Seatbelt profile around a lane's agent: study and spike (item 224)

Plan row 224 (`docs/plan.md`), proposed by the session-core study (`docs/session-core-rust.md`, row 207). Written on
4 Dec 2026 for the lead and the owner. The question: can the app put a macOS Seatbelt profile around a lane's agent so it
writes only in its lane and its own folders, and what would Claude Code and Codex still be able to do inside it? The owner
decides whether to go on. Its calls are rows in `docs/decisions/224-seatbelt-spike.md`.

**Nothing a person runs changes.** The spike sits behind a switch nothing in the app turns on (below). With it off, the
one call it adds to a chat's start hands the agent's command back exactly as it came, and a test pins that.

## In short

- **The profile works for what it was asked.** Measured on this Mac (macOS 27.2.1) through `/usr/bin/sandbox-exec`: an
  agent's shell writes in its lane and its own folders, cannot write in the developer's folder, another lane or the home
  folder, cannot swap its lane folder for a link, still reads anywhere, resolves names, and commits with git in its lane.
- **It found one hole a plain "write only in the lane" profile would have had.** A lane is a git worktree, so its commits
  land in the developer's repository's `.git`. Allowing that whole folder would let an agent plant a hook or a
  `core.hooksPath` that runs the next time the developer commits in their own folder, outside any profile. The profile
  keeps `.git/hooks`, `.git/config` and both `config.worktree` files read-only and the rest writable, and the same for git's and the shells' folders under `~/.config`; a test plants each and is refused.
- **It cannot sit around an agent that brings its own sandbox.** macOS refuses `sandbox_apply` inside a Seatbelt profile
  (exit 71, "Operation not permitted"), even when the inner profile allows everything and the outer allows everything but
  one folder's writes. Codex wraps each command it runs in its own Seatbelt profile, and this app starts Codex with
  `workspace-write` or `read-only` (`agent_chat/codex.rs`), so inside the lane's profile every Codex command would fail.
  Claude Code's own sandbox, when a person has turned it on, would fail the same way.
- **Recommendation: do not switch it on for Codex as it is.** Going on means choosing one of the paths under "What the
  owner decides". For Claude Code without its own sandbox the profile is a plausible extra fence, after the measurements
  listed under "Left" are taken with a real agent.

## What it is

`apps/desktop/src-tauri/src/seatbelt/`:

- `base_policy.sbpl`, `network_policy.sbpl`, `preferences_policy.sbpl`: Codex's own profiles (`codex-rs/sandboxing/src/`,
  Apache-2.0, at `1396b2e0`), each with a header saying where it came from and nothing else changed. The base is closed
  by default (`(deny default)`) and opens processes, the sysctls tools read, the pseudo-terminal and a few system
  services.
- `mod.rs`: the lane's profile, rewritten from the parts of Codex's `seatbelt.rs` that build write rules. In order:
  Codex's base; every read allowed; writes allowed under each root below, each a `-D` parameter so no path needs quoting,
  each root folder with Codex's anchor deny (the folder itself cannot be removed or renamed); the full network, with
  Codex's network services and TLS trust; preferences (only because reads are unrestricted); last, Codex's deny of the two
  fcntls that write through a read-only descriptor.
- The writable roots (`fence_for`): the lane; the repository's git folder less `hooks`, `config` and `config.worktree` (read from the
  lane's `.git` file and its `commondir`, without running git, and accepted only as `<common>/worktrees/<name>`, since the
  agent can forge both files); `~/.claude`, `~/.codex`, `~/.gemini`, `~/.grok`, `~/.pi`;
  an added account's home when the chat's account variable points elsewhere (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, ...);
  `~/.config` less `git`, `fish`, `nushell`, `zsh`, `bash`, `elvish` and `xonsh`, `~/.cache`, `~/.npm`, `~/.local/share`, `~/.local/state`, `~/Library/Caches`; `~/.claude.json` and its
  write-then-rename copies; `/private/tmp`, `~/.manut/tmp` and this user's `/var/folders/../T` and `../C`. Never the home
  folder itself, `~/.manut`, another lane or the developer's folder.
- A root reached through a link below the top level is refused, as Codex refuses one: whoever can change the link could
  point the next profile anywhere. Top-level aliases (`/tmp`, `/var`, `/etc`) are resolved to `/private/...`, because
  Seatbelt matches a file's real path.

### The switch

`~/.manut/seatbelt-spike.json` holding `{"on": true}`. Nothing in the app writes it, no Settings page shows it and no page
command reaches it, so only the owner, writing the file by hand, turns it on. A missing file, a link, a file over 4 KiB,
unreadable JSON or anything but `true` is off, read the way `term_daemon/settings.rs` reads its own. It is always off in
the Mac App Store edition (its App Sandbox is inherited by every child, and a sandboxed process cannot apply a second
profile, as measured above) and on every system but macOS.

On, it applies only to a chat whose folder is a lane (`lane::in_a_lane`), started through `ChatSessions::spawn`. A profile
that cannot be built refuses the start (`why:seatbelt`) rather than running the agent unfenced. A terminal, a kept lane
in the terminal daemon and the rule probes are not wrapped.

## What the agents write, and what was measured

| Need | Claude Code | Codex | In the profile | Measured here |
| --- | --- | --- | --- | --- |
| Its own sandbox | Off unless the person turns it on (its `sandbox` setting); **to verify** on a real setup | On for every command: this app sends `workspace-write` or `read-only` | Cannot start inside | Yes: `sandbox_apply` refused, exit 71 |
| Its home | `~/.claude`, `~/.claude.json` (rewritten through a copy beside it) | `~/.codex` (sessions, logs, `config.toml`) | Writable, with an added account's home | Writes to both stand-ins succeed |
| Sign-in in the keychain | Reads and refreshes its token through the Security framework | Its own file under `~/.codex`, or the keychain when set so | `com.apple.SecurityServer` is open (Codex's network profile); keychain files are written by the system's service, not the agent | **Not measured**: touching the keychain can put a password dialog on the owner's screen |
| The network | The model's API, updates | The model's API | All outbound and inbound open | Name resolution only (`dscacheutil`); no request was sent |
| git | Commits, branches in the lane | The same | The lane and the repository's git folder, less hooks and configs | A real commit in a worktree lane lands; a hook and a `core.hooksPath` are refused |
| Temporary files | `/tmp/claude-<uid>`, `CLAUDE_CODE_TMPDIR` | `TMPDIR` | `/private/tmp`, `~/.manut/tmp`, this user's `/var/folders` | Not separately; the test's own temporary folder is left out of its fence on purpose |
| Tools they run | npm, pip, cargo caches; `~/.local` installs | The same | `~/.npm`, `~/.cache`, `~/Library/Caches`, `~/.local/share`, `~/.local/state` | No |

The measurements are tests that run on every macOS CI runner and on this Mac (`seatbelt/tests.rs`, module `real`):
writes in and out of the lane, the git commit and the refused hook and config, the lane folder swapped for a link, the
nested sandbox, and reads outside the lane. None starts an agent, sends a message, touches the keychain or the network.

## What the owner decides

Whether to go on, and if so which way round Codex's own sandbox:

1. **The lane's profile replaces Codex's.** Codex would be started with `danger-full-access` inside the lane's profile.
   Cost: Codex's approval policy reads its sandbox to decide what to ask (in `on-request` it runs a command without
   asking when its sandbox would hold it), so this changes which commands reach a person as an ask. It needs its own
   study against approval-core before it could ship, and it is not this spike's to decide.
2. **Codex keeps its own sandbox, and the lane's profile is for agents without one.** Claude Code without its sandbox,
   OpenCode, Grok and the ACP agents would be fenced; Codex would not. Simple, and loses nothing Codex has today.
3. **Stop here.** Row 210's containers (Colima) are the other way to fence an agent's commands, with a Linux machine
   around them; this study shows the Seatbelt way is cheap where it fits and blocked where an agent nests.

## Left

- Run Claude Code and Codex for real inside the profile, on the owner's word, since each message spends the owner's plan:
  a sign-in refresh through the keychain, an update, an MCP server, a `npx` install, and a turn that edits and commits.
- Kept lanes (`agent_chat/daemon.rs`) and terminals are not wrapped; a profile there needs the daemon to apply it.
- Tighten after measuring: Codex's own process profile also denies every XPC service (`(deny mach-lookup
  (xpc-service-name-prefix ""))`); it is left out here until an agent has been seen to run with it.
- A Settings switch, words and a refusal sentence come only if the owner goes on; today there is nothing a person sees.
