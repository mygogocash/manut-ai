# Terminals and lanes that live through a quit and an update (item 153)

The design for plan item 153 (`docs/plan.md`; `docs/paradev-parity.md`, "Terminals"), drafted on 29 Nov 2026 for the lead
to decide. The protocol and pure state (153b), and the headless process and its door (153d), are built; sessions and app
integration remain planned. The phases at the end are written as plan rows, 153a to 153j. The calls
drafted here are in `docs/decisions/153-terminal-daemon.md`; the questions only the owner can answer are at the end, each
with a recommendation. Every claim about macOS or Tauri that could not be checked is marked **to verify**, and "What was
checked, and what was not" lists both kinds.

## The promise this design keeps

Every ask still settles once, in the app, through `packages/approval-core`, by a person's press. The helper process this
design adds has no adapter, no dial, no approval and no key to answer one with. While the app is closed nothing is
allowed, approved or answered, and an agent that was waiting on an ask stays waiting. Nothing listens on a network. A
helper that is stale, foreign or newer than the app is refused, never obeyed and never killed.

## In short

- **A daemon of the app's own.** The same signed program run as `manut --terminal-daemon`, the fifth mode `main.rs`
  handles before the app starts. No second binary, no new runtime, nothing new to sign. It owns the pseudo-terminals of
  kept terminals and the pipes of kept lanes' agents, and nothing else.
- **A dumb hub.** It copies bytes, keeps a bounded replay of what a session printed, and tracks a terminal's modes. It
  reads no agent message. The adapters, the dial and every card stay in the app, so a daemon that outlives an update
  never interprets anything with old code.
- **One door.** A Unix socket in a private folder, 0600 from its creation. A connection must be this user's, and must
  prove it holds a key only the app reads from the keychain, before any other frame is read.
- **Hand-back.** On the next launch the app lists what the daemon holds, attaches each session, and gets its replay and
  its modes. A terminal is redrawn into a fresh xterm; a lane's agent output is read again through a fresh adapter that
  writes nothing, so a waiting ask is rebuilt as one card.
- **Update.** The new app starts a successor daemon, which takes the sessions from the old one over the authenticated
  socket, the pseudo-terminals as file descriptors with `SCM_RIGHTS`, and nothing is written to disk. The old daemon
  keeps its sessions until the successor says it has them.
- **Off until it has been seen working.** A switch, off by default, until a real hand-over across two builds has been
  checked on the owner's Mac (153j).

## What the person gets

### In a developer's words

"I quit Manut AI, or it updates itself in the night, and when I open it again my terminals are where I left them with
their screens, the dev server I started is still serving, and the agent working on my lane carried on. If it asked me
something while the app was closed, it is waiting with the question on a card."

### What changes on screen

- **Quit.** Command+Q and Quit Manut AI in the menu bar ask once when something is running: "2 terminals and 1 agent are
  still running. Keep them running, or stop them and quit?", with the line "Asks still wait for you: nothing is allowed
  while Manut AI is closed." Settings, Terminal makes the answer Keep or Stop for good. An update never asks and never
  stops anything.
- **Coming back.** A kept terminal shows its screen and a quiet line, "Kept running while Manut AI was closed (2 h 10
  min)". A lane that asked something while the app was closed is in Needs you with the age of its question. A terminal or
  agent that ended meanwhile stays on its row as ended, with its last screen and how it ended (the exit code, or "ended
  while Manut AI was closed" when the code is unknown), until the person closes it.
- **Settings, Terminal** gains the switch, the helper's state (its version, whether it is healthy, how many sessions it
  keeps) and Stop everything, which asks first with a card that names the count.
- **When no helper can run** (the switch is off, it could not start, it was refused, or this is the App Store edition,
  Linux or Windows) everything works as it does today, and Settings says terminals end when the app quits.

### What it does not do

- Survive a restart of the Mac, a logout, or the person's own `kill` of the helper. A sleeping Mac pauses everything, as
  always; the helper keeps nothing awake (question 5).
- Allow, approve or answer anything while the app is closed, or tell the person that something waits: nothing notifies
  while the app is closed, so the quit card says it.
- Keep a terminal a paired phone opened (item 108's part 6 closes those whenever their connection drops), a lane script,
  GitHub's sign-in terminal, Buddy's chat or a title run. A lane's preview is not kept in the first version (question 4).
- Listen on a network address, or let any program but this app's own reach a session through it.

## The risks to settle first

These decide whether the design stands. None can be checked from a shell: risks 1, 2 and 4 are for a spike (153a), and
3 and 5 only on the owner's Mac (153j).

1. A process the app starts in its own session survives the app's quit and the updater's relaunch when the app was opened
   by LaunchServices (**to verify**: launchd can end the leftover processes of a job, and what it does for an app opened
   by LaunchServices is not checked). If it does not, the daemon is a LaunchAgent started with `SMAppService.agent`
   (macOS 13; **to verify**) and 153d is redrawn.
2. A daemon whose bundle was swapped by the updater, its old files deleted, keeps running and starts programs normally,
   and what `proc_pidpath` says of it then (**to verify**).
3. Whether macOS's privacy prompts (Documents, Desktop, Downloads) for a program a terminal in the daemon runs name Manut
   AI and honour a grant already given to it (**to verify**).
4. Whether the keychain item the app makes is read without a prompt by the next build, and by no other program
   (**to verify**, ad hoc and Developer ID).
5. Whether the daemon's terminals reach `com.apple.trustd` (the trustd lesson below).

**Spike 153a (29 Nov 2026).** Run on macOS 27.2.1 (build 26B131), Apple M3, by a Claude helper on the owner's Mac, in a
scratch folder outside the repository that was deleted afterwards. Two ad hoc builds, A and B, of one small Rust program
whose code differs by a compiled-in constant (cdhash `17b3a0ef...` and `8203fdaa...`), each wrapped as `Spike153a.app`
(bundle id `ai.manut.spike153a`, `LSBackgroundOnly`, `codesign -s - --force`), running `NSApplication` with the
prohibited activation policy (no Dock icon, no menu bar, no window code; no screen was captured), opened with `open -g`.
The two steps it repeats are what the locked crates do (read in their source): `tauri-plugin-updater` 2.14.1 swaps the
bundle with `renamex_np(RENAME_SWAP)` and the old bundle goes with its extraction folder, and `tauri` 2.12.7's
`process::restart`, which the app's `relaunch()` reaches, runs `/usr/bin/open -n -g <bundle> --args ...` and then
`exit(0)`.

- **Risk 1, a child in its own session survives the app's end and a relaunch: yes.** Two seconds after it starts, the
  app starts its own file as `child` in a new session (`setsid` in `pre_exec`, environment cleared, input empty, output
  to a file), and the child appends a timestamp to a heartbeat file every second. Run twice: the app exits by itself,
  and the app is ended by SIGTERM to its pid. Both times the child had its own session, was handed to launchd (parent
  1) and kept writing: 30 lines in the 30 s with no app (largest gap 1.02 s), then 30 lines in the 30 s after
  `open -n -g` (largest gap 1.01 s), under one pid, and the new instance saw it alive. launchd's job for the app
  (`application.ai.manut.spike153a.*`, submitted by `runningboardd`, exit timeout 1 s) was gone as soon as the app
  ended, and the child stayed. Meaning: keep the design (a process the app starts); the LaunchAgent fallback is not
  needed on this macOS and 153d is not redrawn. Not run: a logout, a restart and a sleep (the design does not promise
  them), and a notarized Developer ID build (only ad hoc was signed).
- **Risk 2, a daemon whose bundle was swapped and deleted: it keeps running and starts programs, and `proc_pidpath`
  stops naming it.** While the child ran from `run/Spike153a.app` (build A), `renamex_np(..., RENAME_SWAP)` swapped that
  bundle with build B (rc 0) and the old bundle was then deleted. Before, `proc_pidpath` returned the executable's real
  path (`/private/tmp/...`). Right after the swap, with the old bundle still there, it returned the old bundle's new
  place. After the delete it fails with `ENOENT` (errno 2), seen from outside, from the child itself and from a build B
  app started with `open -n -g`, for the whole 31 s watched. The child kept writing (30 lines in the 30 s after the
  swap, largest gap 1.03 s, still build A's code), and `/bin/echo` started every second with `posix_spawn` and with
  fork and exec worked every time, before and after (39 of 39 outputs each, 31 of them after). `lsof` keeps naming the
  old file at its swapped place. `codesign -v +<pid>` printed nothing before and `host has no guest with the requested
  attributes` after. Meaning: keep the design. The path cannot be the daemon's identity (as "Who may connect" already
  says); the lock file's pid and start time, the held lock and the key proof must be, and the app must not check an old
  daemon's code by pid after an update, since `SecCode` cannot find it.
- **Risk 4, a keychain item made by one ad hoc build, read by the next: no, and no dialog.** Build A added a generic
  password to the login keychain (service `ai.manut.spike153a`, a throwaway value): status 0. A read it back: 0
  (control). Build B, signed again ad hoc so its cdhash differs, read it with `kSecUseAuthenticationUI` set to
  `kSecUseAuthenticationUIFail` and with `SecKeychainSetUserInteractionAllowed(false)` as a second guard: status -25293
  (`errSecAuthFailed`), no value. B could delete the item (0, no dialog). A deleted it (0), a read then said -25300 (not
  found), and `security find-generic-password` said the same. Every call ran under a 10 s limit that was never reached.
  Meaning: the next ad hoc build was refused, so "a keychain the app cannot read means no daemon" holds after every ad
  hoc update, and a new key made by B could not reach a daemon A started with the old one, so a hand-over between two
  ad hoc builds has to give that daemon up. Not run: the dictionary key alone without the legacy switch (so that a
  dialog stayed impossible; the code above is for both together), a Developer ID build (no identity was used, so a
  signed build's access list is still to verify), and a read by a program that is not ours (a dialog could not be
  ruled out).
- **Seen on the way, not asked.** The first try forked the child 2 ms after launch from a second thread while the main
  thread was still starting AppKit. The forked child died before `exec` in libnotify's fork handler
  (`_notify_fork_child`, an `_os_once` gate abort, `EXC_BREAKPOINT`) and `Command::spawn` still returned Ok, because
  std reads an end of file on its exec-error pipe as a successful exec (`process/unix/unix.rs`). Of two launches without
  the delay one died so; with a 2 s delay all four worked. For 153d: a `spawn()` that returned Ok does not show a
  running daemon (the wait for the socket covers it), and where it can the start should avoid `fork`
  (`POSIX_SPAWN_SETSID` is in this SDK's `sys/spawn.h`; not run).

## What is there today (read on 29 Nov 2026)

- **Terminals live in the app's process.** `src-tauri/src/sessions.rs` holds each program on a pseudo-terminal made by
  `portable-pty` 0.9.0 (`Sessions`, `Live`): a reader, a writer and a waiter thread each, output merged into messages of up
  to 64 KiB every 4 ms and held back while the page is 2 MiB behind (`FLOW_HIGH`, `FLOW_LOW`), stopped by a hang-up to the
  process group and a kill after a grace period (`stop`). They start through `session_start` (an agent in a terminal),
  `shell_start` (a Shell terminal, the bottom panel's too), `start_gh_login`, and `lane_scripts::execute` through
  `Sessions::spawn`.
- **A lane's agent lives there too.** `agent_chat/live.rs` (`ChatSessions`) runs the agent on three pipes in its own
  process group (`process_group(0)`), and one adapter per agent, in the app (`claude.rs`, `codex.rs`, `pi.rs`,
  `acp_chat.rs`; DeepSeek Harness runs one process a message), turns the agent's lines into the events the page draws and
  the person's answers into the agent's lines. The adapter's state (a turn running, requests waiting, messages queued) is in
  the app's memory. Kit's dial, which decides an ask first, is the page's.
- **Everything ends with the app.** `RunEvent::Exit` in `lib.rs` runs `close_all` for terminals, chats, Buddy's chats and
  previews. The updater's `relaunch()` goes the same way: `tauri-plugin-process` 2.4.0's `restart` command calls
  `request_restart`, which fires `ExitRequested` and then `Exit`, and on macOS Tauri 2.12.7 then starts the new app with
  `/usr/bin/open -n -g` (`process.rs`, read). And `main.tsx` calls `getSessions().reset()` on every page load, which is
  `session_close_all`, `chat_close_all` and `preview_close_all`: a reloaded window ends everything, "so a reloaded window
  leaves nothing running unseen".
- **What survives today.** Closing the window only hides it while Settings, General says so (`tray.rs`). After a restart
  `resume.ts`'s snapshot brings the sessions list back, a Claude Code or Codex lane continues its conversation with
  `--resume`, and each terminal's text returns dimmed (`term_history.rs`). A turn in flight, a dev server, a shell's state
  and a program's screen are lost.
- **The update.** `tauri-plugin-updater` 2.14.1 installs on macOS by swapping the bundle's directory with
  `renamex_np(RENAME_SWAP)` (two renames where the file system cannot), while the old app still runs; the old bundle goes
  to a temporary folder deleted when the install returns (`updater.rs`, read). `ExitRequested` can be stopped with
  `prevent_exit`, except for a restart (`app.rs`, read).
- **What this design stands on.** `main.rs` already runs this one binary in four other modes before the app starts
  (`--terminal-status-relay`, `--statusline-relay`, `--computer-mcp`, `--threads-mcp`). `computer/hub.rs` and
  `threads_mcp/door.rs` already run a Unix socket in a private folder with the peer read from the kernel (`private_dir`,
  `LOCAL_PEERPID`, `LOCAL_PEERTOKEN`, `proc_pidpath_audittoken`). `running.rs` names a process by its pid and start time
  (`process_start`). `remote_keys.rs` and `api_link.rs` keep secrets in the login keychain with `security-framework` 3.7.0.
  `power.rs` lets go of its assertion on quit.
- **Item 108.** Part 1's machine is this same app started hidden at login (108a, merged). Part 9 updates a machine only
  "when no turn runs and no ask waits", and "after the restart nothing resumes by itself".

## What was read elsewhere: Paradev's `pty-daemon`

Read through `gh api`, never cloned, installed, built or run: `paradevai/paradev` at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` (main, 28 Nov 2026, 21:07 UTC; the commit items 151 and 155 read). Item 138's
study read `2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20`; GitHub's comparison of the two (25 commits) lists no file whose path
holds `pty-daemon` or `daemon`. MIT, Copyright (c) 2025-2026 Superset Inc. Node and `node-pty`, version 0.3.8 of
`@superset/pty-daemon`.

**Files read.** In `packages/pty-daemon/`: `package.json`, `build.ts`, `src/index.ts`, `src/main.ts`,
`src/protocol/{framing,messages,version,handoff}.ts`, `src/handlers/handlers.ts`, `src/Server/Server.ts`,
`src/Pty/Pty.ts` (the adopted-session class, from line 455), `src/SessionStore/{SessionStore,snapshot}.ts`,
`src/TerminalModes/{TerminalModes,types}.ts`, `src/TerminalModes/utils/ControlSequenceScanner/ControlSequenceScanner.ts`,
`src/trustd-probe.ts` and `src/process-tree.ts` (to line 120). Outside it, for how the daemon is started, adopted and
healed and how a client replays: `packages/host-service/src/daemon/DaemonSupervisor.ts` (its socket path, spawn, adoption,
update and trustd parts) and `packages/host-service/src/terminal/terminal.ts` (the attach preamble and the
`replay-complete` use), and the header of `apps/desktop/src/main/pty-daemon/index.ts`. Not read: any test, `TerminalColors`,
the first 455 lines of `Pty.ts`, the rest of `process-tree.ts` and the supervisor.

**What it does.**

- **Protocol.** A Unix socket. Frames are `[u32 total][u32 json length][JSON][binary tail]`, at most 8 MB; control messages
  are JSON and a terminal's bytes ride raw in the tail. `hello` offers protocol versions, `hello-ack` answers with the
  daemon's version, pid and `trustdHealthy`. Then `open` (shell, argv, cwd and env, from the client), `input`, `resize`,
  `close` with a signal, `list`, `subscribe` (with `replay` and `modeSnapshot`), `unsubscribe` and `prepare-upgrade`;
  back come `open-ok`, `output`, `replay-complete` (with the modes), `exit`, `closed`, `list-reply`, `error` and
  `upgrade-prepared`. Only version 2 is kept ("We don't keep v1 around"). There is no proof of who connects: "the socket
  file IS the auth boundary" (mode 0600, set after `listen`), and any connection may `open` any program or
  `prepare-upgrade`.
- **Screens and modes.** Each session keeps a ring of raw output, 64 KiB by default and 512 KiB as the supervisor starts
  it, oldest chunks dropped. `TerminalModes` (192 lines, with a 125-line `ControlSequenceScanner`) sees every byte, so modes
  survive the ring: the DEC modes 1, 6, 7, 25, 45, 66, 1004, 2004, 2026 and 2031, insert, the mouse protocol and its
  encoding, the alternate screen, and the Kitty keyboard flags with a stack for each screen. A snapshot rides in
  `replay-complete`, and the client writes a preamble of mode escapes to a fresh xterm, then the replay. A session that
  exits is deleted at once.
- **Flow.** A terminal is paused when a subscriber has 1 MiB queued, and a subscriber still congested after 30 s is
  dropped so one dead reader cannot freeze every terminal.
- **Hand-over.** The supervisor compares `hello-ack`'s version with the one it bundles and sends `prepare-upgrade`. The
  predecessor daemon spawns its successor from its own script path, with every master fd in the successor's stdio array
  (index 4 up) and an IPC channel, after writing a snapshot file in `os.tmpdir()` (0600, temp then rename) that holds each
  session's id, pid, metadata including its **environment**, modes and its **replay bytes**. The successor adopts (a read
  stream on the fd; liveness by `kill(pid, 0)` once a second, because it is not the parent, so an exit code is unknown;
  a resize shells out to `stty`), answers `upgrade-ack` or `upgrade-nak`, the predecessor closes its copies without
  killing and exits, and the successor waits for the IPC channel to close (1 s at most), then binds, retrying for 5 s. The
  supervisor waits 3 s for the predecessor to exit, then sends SIGKILL. Failure leaves the predecessor serving, and the
  interface offers a restart that does end the sessions.
- **Start and adoption.** The supervisor starts `/bin/sh -c 'ulimit -n 1048576 ...; exec ...'` detached with its output in
  a rotating log, and puts the socket in `os.tmpdir()` under a 12-character hash because `sun_path` is 104 bytes on
  Darwin. On the next start it adopts: a manifest with the pid, then a `hello`. A live pid whose version probe fails is
  adopted, not killed (SUPER-833: killing it took every shell with it); a pid whose socket does not answer is not signalled,
  being most likely a recycled pid; and a `daemonPid` that differs from the manifest's means trust the socket. A new daemon
  used to unlink a live socket and orphan the first with its whole tree (GH #6822).
- **The trustd lesson**, in `trustd-probe.ts` and the supervisor: below.

**What this design takes and what it changes.**

| Paradev | Here | Why |
| --- | --- | --- |
| Node and `node-pty`, a bundled script | This app's own binary in a mode; `portable-pty` for terminals | No runtime, signature or notarization added; `main.rs` already runs four modes |
| The socket's mode 0600 is the only boundary; `open` and `prepare-upgrade` for any connection | A private 0700 folder, 0600 from creation, the peer's user from the kernel, and a mutual proof with a key only the app reads from the keychain, before any other frame | A program a lane runs is this user's too (threat 2) |
| The client sends the argv and env; the daemon runs it | The app builds each launch plan from its allow-list and sends it; nothing from the page; the daemon only runs what an authenticated app sends | One allow-list, as `sessions.rs` has |
| A snapshot file with each session's env and screen in `os.tmpdir()` | No file: the manifest and the bytes travel over the authenticated socket, the descriptors by `SCM_RIGHTS` | Secrets and screens never on disk |
| The predecessor spawns the successor from its own path | The new app starts the successor | The old path is a swapped, deleted bundle; the successor takes the new app's healthy context |
| An exited session is deleted at once | Kept as a tombstone (exit status, last screen) until the app lets it go | The person sees how it ended; a lane can fall back to Resume |
| A trustd-degraded daemon is killed and its sessions lost | The person is told and asked; nothing is killed without a press | Ending a person's work is not ours to do |
| `stty` to resize an adopted terminal | `ioctl(TIOCSWINSZ)` on the received master (checked) | A shell-out is not needed |
| 8 MB frames, one protocol version | 1 MiB frames; a versioned manifest the new daemon reads for the last two releases | An old daemon outlives updates |

## The process

### Name, start and stop

The daemon is `manut --terminal-daemon`, handled in `main.rs` before anything of the app starts, as the four relays are. It
has no window, no webview and no Tauri, and should have no Dock icon (**to verify**: a plain run of the bundle's binary
registers nothing with LaunchServices; the relays are the same case, but short-lived). It is the same file as the app, so
it has the app's signature and entitlements, and it is updated with the app.

Only the app starts it, and only while the switch is on (`~/.manut/term-daemon.json`, read so that anything but a saved
`true` is off, as 103's and 108a's files are): when the first kept session starts, or at launch when the lock shows one
already running. Nothing starts it at login on its own; with 108a's login item the app starts it, so a Mac with nothing to
keep has no daemon.

How: the app reads its key (below), checks the folder, and tries to connect. A daemon that answers and proves itself is
adopted (or handed over, below). If nothing answers and nobody holds the lock, the app starts `current_exe
--terminal-daemon --dir <folder>` in a new session (`posix_spawn` with `POSIX_SPAWN_SETSID`, avoiding a fork during AppKit startup),
with its environment cleared to what it needs, its standard input a pipe carrying the key, its output to the log, and waits up
to 5 s for the socket. The daemon raises its soft file limit (a GUI app starts at 256, Paradev records; **to verify** what
a process started this way can reach), takes `daemon.lock` with `flock`, waiting up to a second for it while the lock file
names no running daemon (anything that checks a daemon is there takes a free lock for a moment, "What 153l changed"), and,
if the file names one or the lock stays held, exits and touches nothing (a second daemon never replaces a live one, nor takes
the lock a live one is handing to its successor), writes its pid, start time and version into the lock file, binds, and
serves. From the moment it holds the lock and has opened its log, a step that ends its startup writes its one event there
first. A daemon that
fails to start twice in a row is not tried again until the next launch, and Settings says why, so a broken helper never
loops; the terminals then run in the app, as today.

It ends when it holds no session and no app has been attached for 60 s, when an attached app sends `shutdown` after
closing its sessions (the quit card's Stop and Stop everything), or on SIGTERM (it closes its sessions with a hang-up
first, 2 s of grace). No session ends because the app did, unless the person chose that.

### Where it lives

`~/.manut/term-daemon/`, made 0700 as `private_dir` makes a folder (refusing a link) and then checked: a real folder, owned
by this user, mode 0700, or the daemon is refused with that reason. In it: `daemon.sock`, created 0600 (`umask(0o177)`
around `bind`, so there is no moment with another mode; checked on this Mac), `daemon.lock` (0600) and `daemon.log` (0600,
256 KiB, one rotation: events only, never a screen, an argument, an environment value or a key).

A socket path may be at most 103 characters (`sun_path` is 104 bytes with its NUL; checked). A longer path, or a `bind`
the home folder's file system refuses (`EINVAL`, `EOPNOTSUPP`), falls back to `$TMPDIR/manut-<uid>/` (49 characters of
`$TMPDIR` on this Mac), made and checked the same way. macOS removes old files from `$TMPDIR` (**to verify** for a socket),
so the daemon looks at its own socket every 5 s and binds again if the file is gone. The socket is the only way in: the
daemon opens no network socket (rule S4).

### Who may connect, and how that is checked

The app checks before it connects: the folder and the socket are the real ones, owned by this user, 0700 and 0600. Then:

1. **The user.** On accept the daemon reads the peer's uid with `LOCAL_PEERCRED` and refuses another user's (checked: it
   returns the uid). The app reads the same of the daemon.
2. **The key.** A mutual proof, below, before any other frame is read. A peer that sends anything else first, or is slower
   than 3 s, is closed. At most 2 connections wait for their proof at once, and 5 failures pause new connections for a
   minute. The app waits up to 5 s for the daemon's answers, counted from its connect, because the daemon's 3 s start
   only when it accepts the connection (`ANSWER` in `door.rs`; `docs/decisions/2026-12-01-door-proof-deadline.md`).
3. **On signed builds, the code.** The peer's audit token (`LOCAL_PEERTOKEN`, checked: 32 bytes holding the uid and pid) goes
   to `security-framework`'s `SecCode` (`GuestAttributes::set_audit_token`, `SecRequirement::from_str`, `check_validity`,
   read in 3.7.0's `os/macos/code_signing.rs`) against `anchor apple generic and identifier "xyz.manut.desktop" and
   certificate leaf[subject.OU] = "<the team's id>"` (**to verify** the string with the owner's Team ID). Ad hoc builds
   have no stable identity, so there the key carries it; 153j adds this check.
4. **A successor.** A connection that says `successor` must also hold the one-time token the new app gave the old daemon,
   and has 10 s to use it. This is depth, not the main defence: a successor could only be this app's own program.

A path check, as `computer/hub.rs` makes (the peer runs this app's own program), is not used as identity here: after an
update the old daemon's own path is a deleted folder, and a moved app has another path (**to verify** what `proc_pidpath`
reports for a daemon whose bundle was swapped). The kernel's pid and the pid in the daemon's lock file must agree, and the
lock must be held (`flock` fails for the app), before the app sends the daemon anything.

**The key.** 32 random bytes made by the app and kept in the login keychain as one more generic password item beside the
API session (service `xyz.manut.desktop.api`, account `term-daemon`), as `remote_keys.rs` keeps its own. Only the app reads
it. It gives the key to a daemon it starts on that daemon's standard input pipe, never in an argument, the environment or
a file, and the daemon keeps it in memory only (`zeroize`, already in the tree). A successor gets it from the new app the
same way. So no headless process ever asks the keychain (a prompt could not be shown to anyone), and a keychain the app
cannot read means no daemon and terminals in the app, as today. The proof: each side sends 16 random bytes, and each
answers with `HMAC-SHA256(key, label || daemon nonce || client nonce || daemon pid)`, the label naming its side, compared
in constant time (`subtle` is in the tree). `hmac` is not in `Cargo.lock`: 153b writes RFC 2104 over `sha2` with RFC 4231's
vectors, or the owner allows `hmac`. The key is never sent. (**To verify** the item's access list for the next build, ad
hoc or signed, risk 4.) The owner, 30 Nov, "ignore the keychain": the key stays here, the ad hoc limit is accepted (an
update between ad hoc builds gives the daemon up and falls back to Resume), and no item waits on the access list.

### What it holds

A **session** is one program the app asked it to run and keep, named by an id the app chose (the page's own key for it,
`s12` or `panel-3` as `term_history.rs` keys them, and 16 random hex digits). It has a kind, a label (an agent id or
`shell`), a folder, a size, a process id and start time (a process is named by both, as `running.rs` names one), a
start, whether anyone is attached, and a small `meta` of non-secret strings the app needs back (the run key item 152's
hook files are named by, a Codex home). `meta` holds 1 KiB at most, and a test pins that the app puts no secret in it.

- **A terminal** is a program on a pseudo-terminal. The daemon makes it as `Sessions` does (`portable-pty`, the same
  controlling terminal, the same `TERM`). Its environment is the whole environment the app would have given it today,
  sent in `open`, applied to a cleared environment, and zeroized after the program starts; it is never stored or logged.
- **A lane's agent** is a program on three pipes in its own process group, as `ChatSessions::spawn` starts it.
- **`keep`** is a flag in `open`. Only Shell terminals, agent terminals and lanes' agents are kept. A session that is not
  kept belongs to its connection and is closed the moment that connection ends, even in a crash: the phone's terminals,
  lane scripts, GitHub's sign-in and Buddy's chat stay where they are today, in the app (`Sessions::spawn` direct callers
  keep the local backend).
- **Limits.** 64 sessions, 2 connections, frames of 1 MiB, 512 KiB of replay for a terminal, 16 MiB of a lane's output and
  8 KiB of its error tail, 20 tombstones of 64 KiB (the values are starting points for 153b and 153d to measure).
- **I/O.** One thread on `kqueue`, not a thread for each session as `Sessions` has: a hand-over needs a moment when
  nothing reads, and a thread blocked in `read` cannot be stopped. `poll(2)` is not used: its behaviour on devices has been
  unreliable on macOS in the past (recalled, not checked here). **To verify** `kqueue` readiness on a pty master.

### Screens and modes: how a terminal is handed back

1. The app lists the daemon's sessions, then `attach`es each one the page names, asking for the replay.
2. The daemon sends the ring (the last 512 KiB the program wrote, cut at a line, begun with an attribute reset), then
   `replay_end` with how many bytes were dropped and the modes snapshot, then live output. Attach is one step in the daemon's
   loop, so nothing is lost or doubled between them.
3. The page makes a fresh xterm of the session's size, writes the **mode preamble** first (Paradev does the same, and for the
   same reason: mode escapes are sent once at a program's start and have left the ring), then the replay, then live.
4. The page sends its real size, and the shell nudges the foreground process group (a resize to one column less and back,
   since a resize to the same size signals nothing), so a full-screen program repaints (**to verify** with Claude Code's
   and Codex's TUIs).
5. The reclaimer's snapshot is restored, so a program killed later still has its keyboard and mouse given back (item 148).

`TerminalModes` and its scanner are lifted and ported to Rust with their tests (153c), with Paradev's notice. The page
already has the matching pieces: `sessions/term/leaked-input-modes.ts` is item 148's lift and its snapshot type is the one
`TerminalModesSnapshot` carries, and `sessions/term/park.ts` already lists what the serialize add-on leaves out (the mouse
encoding, origin mode, synchronized output, the scroll region, charsets, the Kitty state, the cursor's shape), so 153c reads
both before it decides what the daemon tracks. A terminal that was attached shows no dimmed history (`term_history.rs`); one
that was not (a session the daemon did not have) still does.

An exact screen (a terminal emulator in the daemon, as tmux has) is not planned: no crate for it is in `Cargo.lock`, and
every byte would be parsed twice (question 8).

### Lanes: how an agent is handed back

The agent keeps running on its pipes in the daemon. The daemon keeps its **standard output** whole, line by line, from the
process's start (up to 16 MiB), and its standard error's tail. While an app is attached it forwards every line; once the
retained output reaches the cap it stops retaining and notes that the history no longer reaches back (Resume below applies).
While no app is attached it stops reading at the cap, and the agent blocks on its next write: the lane waits for the app,
which is what an ask does anyway. A line is never dropped, because dropping a protocol line would break the stream, and the
daemon never writes to the agent's standard input except bytes an attached, authenticated app sent.

On attach the app makes a **fresh adapter** and feeds it the retained lines in a replay mode: the adapter learns what a
live one would (the agent's conversation id, its models, the turn in flight, the tool calls running, the requests waiting)
and every line it would write back, what `start()` writes included, is dropped and never sent (`Step.write` is discarded). Its events reach the page once; a
request the agent is still waiting on is rebuilt as one card, with the agent's own request id, settled once through
approval-core as any other (rules S2 and S3). Then live lines continue after the last retained one.

What 153h must read first, because this design cannot check it from outside: what each adapter keeps in memory beyond its
lines (`Claude`, `Codex`, `Pi`, the ACP adapters), which of it comes from the person's inputs (a model, a mode, an effort,
a steer queue: the page's saved session knows these), and whether a fresh adapter can reach the same state from the
retained lines and that record. An agent whose adapter cannot is handed back the way it is today: **Resume**.

**Resume as the fallback.** A lane whose retained output does not reach back to its start (over the cap), or whose adapter
cannot be rebuilt, is not handed back live. If its agent is idle (no turn, no ask) the app stops it and resumes the
conversation with the agent's own `--resume`, which loses nothing. If it is mid-turn the lane shows as "Running without
history" with Stop and Resume, and nothing is stopped until the person presses one: ending a turn in flight is theirs to
choose. A later phase can raise the cap's reach with checkpoints at idle moments, which the app would send (`idle {seq}`)
so the daemon keeps only the start-up lines and what came after (left for later).

Whether an agent waits indefinitely on a request with its standard input open, or times out on its own (a timeout would
be a denial, which is safe), is **to verify** for Claude Code, Codex and the ACP agents.

## Signing and updating

The daemon is the app's own file in the app's own bundle: it is signed, notarized and shipped with the app, and needs no
entitlement of its own (`Entitlements.plist` holds only the microphone's, which the daemon never uses). The updater
replaces the whole bundle, so the daemon is updated with it, but only on disk: a running daemon keeps its old code until
it is replaced by hand-over.

### The hand-over

Roles: P, the old daemon, and S, the successor started by the new app A.

1. A connects to P and proves itself. P's `hello-ack` says its version and protocol, and that it supports hand-over. A sees
   it differs from the app's own version.
2. A gives P a one-time token (`prepare_handover`), starts S (`current_exe --terminal-daemon --successor`, the key and the
   token on its standard input), and S connects to P as a `successor`.
3. P stops reading (its loop has one thread, so this is a moment, not a handshake), then sends S the **manifest**
   (versioned, with each session's record, its modes and its retained bytes) as frames on the same connection, and the
   descriptors with `SCM_RIGHTS`: a terminal's master, or a lane's three pipe ends, in messages of at most 64 descriptors
   (one message carries at most 254; checked), each message naming what it carries.
4. S adopts: for each session it checks that the pid exists with the recorded start time, sets the descriptors close on
   exec at once (macOS has no flag for it at receipt, **to verify** the window), sets the blocking mode it wants (the flag
   lives in the open file description the two processes share, **to verify**), and builds an adopted session. It answers
   `adopted`.
5. P, having the answer, closes its copies **without a signal**, drops the lock and exits at once, never running a
   session's teardown. The children are reparented to launchd (checked on this Mac: a pseudo-terminal's child survives its
   parent's exit, and read and write still work through the passed master).
6. S takes the lock and binds the socket, retrying for 5 s. A reconnects with backoff for 10 s, proves itself, and attaches.

**Failure.** P owns every session until S says `adopted`. If S cannot read the manifest, or cannot adopt, or does not
answer in 10 s, S exits and P goes on serving; the app says the update is pending and does not loop, and tries again at its
next start. If P dies mid-hand-over its sessions end as in any crash (the masters close, the programs get a hang-up). Neither
side signals a session during it (rule S13). An older app finding a newer daemon, or a protocol or manifest it does not
know, **refuses** (rule S5) and says to update this copy.

**What S cannot know.** It is not the parent, so a session's exit code is unknown after a hand-over, as in Paradev (an
exit is seen by end of file on the master and by the pid's start time changing; **to verify** `kqueue`'s `NOTE_EXITSTATUS`
for a process that is not a child). The tombstone says "ended" and not a code.

**Versions.** `protocol` is 1 for the first release. The new app offers every protocol it knows, and the daemon picks the
highest both speak; a new feature is simply not used with an older daemon. The manifest has its own version, frozen for
each release; S reads the last two. A golden manifest for each release is a test fixture, and 153g tests a hand-over from
the previous release's fixture.

## How the app changes

### What 153b built

`src-tauri/src/term_daemon/` contains only pure Rust: framing, typed messages, mutual proof, bounded histories and
versioned session/manifest records. It opens nothing and changes no running terminal. The owner approved proceeding
on 30 Nov (`decisions/2026-11-30-owner-answers.md`). The process and its authentication gate remain 153d's work.

The v1 wire layout is big-endian: `total` counts everything after its own word (including the JSON-length word), while
the 1 MiB cap counts both words. `frame_length` checks that cap from the first four bytes before a reader allocates.
`frame::decode` borrows exactly one frame; `messages::decode` then strictly reads
`{"protocol":1,"message":{"type":"...",...}}`. Unknown types, fields, nested fields and versions are refused. Only
`input`, `output` and `retained` carry a raw tail. The pinned message set for rule S1 is:

`challenge`, `proof`, `hello`, `hello-ack`, `open`, `open-ok`, `input`, `resize`, `close`, `list`, `list-reply`, `attach`,
`detach`, `ack`, `foreground`, `foreground-reply`, `output`, `replay_end`, `exit`, `closed`, `error`, `shutdown`, `prepare_handover`, `takeover`, `manifest`,
`retained`, `descriptors`, `adopted`. A successor names its role in `hello` and supplies its token in `takeover`.
Descriptor entries name each session and slot in ancillary descriptor order, at most 64 per frame. No message names an
approval. Callers must gate every operation on authenticated state, then enforce attachment and role in 153d/153g.

The proof transcript is the ASCII label `manut-term-daemon-v1:daemon` or `manut-term-daemon-v1:client`, including one
final NUL, followed by the daemon nonce (16 bytes), client nonce (16 bytes) and checked daemon pid (`u32`, big-endian).
Both directions must finish; a failed or repeated verification permanently refuses that handshake. The caller supplies
fresh independent random nonces and the pid checked against the kernel and held lock. The implementation follows
[RFC 2104](https://www.rfc-editor.org/rfc/rfc2104.html#section-2), with all seven SHA-256 vectors from
[RFC 4231](https://www.rfc-editor.org/rfc/rfc4231.html#section-4), using the direct `sha2` dependency, now 0.11.2
(0.10.9 is transitive). No dependency or lockfile changes. The fixed 32-byte XOR/OR comparison uses optimisation barriers;
there is no new `subtle` dependency. Its source guard pins its use and absence of early exit, but is not a compiler-level
timing proof. Keys, temporary pads, outgoing message buffers, launch arguments/environment and handover tokens are wiped
on drop where owned; hash implementation internals and caller-owned incoming buffers are not covered by that claim.
153d must wipe incoming frames and must never log these values.

Terminal/stderr/tombstone rings retain the newest raw bytes with a dropped count. Lane stdout retains a bounded prefix
atomically and stops retention permanently on overflow; detached backpressure remains the process's responsibility.
153c owns terminal line cuts, attribute resets and the mode scanner. Modes travel as independently versioned opaque bytes
(8 KiB cap), whose payload 153c defines. Indexed manifest chunks carry one session each (one empty chunk for no sessions),
so even 64 maximum-size records fit the frame limit. Pure reassembly refuses missing, repeated, reordered or inconsistent
chunks and duplicate session ids. Manifests describe each stream's retained length; `retained` frames carry its bytes by
session, stream and offset, so 16 MiB histories do not require an oversized frame. 153g must also verify complete, ordered
byte and descriptor delivery before `adopted`. Only v1 exists today; there is no fictitious v0 reader. A second
released layout must add its own golden fixture and preserve the previous layout reader. Metadata permits only
`run_key` and `codex_home`, at most 1 KiB encoded, and records contain no launch plan or environment.

Golden v1 messages, records and a binary frame are in `src-tauri/test-data/term-daemon/`. Tests exercise strict decoding,
cut/grown frames, bounds, wrong keys, replay/reflection and versions. The local mutation recipe and actual results are
recorded in `decisions/153b-daemon-protocol.md`. On 30 Nov 2026, all 23 module tests passed on the Mac after five mutants
were killed and their edits restored. Clippy reports no module warnings; the whole Rust and Clippy gates still fail
outside this module, as recorded there.

### What 153d built

`main.rs` recognises `--terminal-daemon` before home adoption, AppKit or Tauri starts. Unsupported platforms and the
App Store edition refuse that flag without falling through to the app. The macOS implementation is in
`src-tauri/src/term_daemon/{door,os,settings}.rs`. No app code calls its native `spawn` function yet, and there are no
sessions, program launches, adapters, approval decisions or handovers. The native spawn primitive uses the same `manut`
binary, `posix_spawn`, `POSIX_SPAWN_SETSID` and `POSIX_SPAWN_CLOEXEC_DEFAULT`, an environment containing only the checked
`TMPDIR`, and an anonymous standard-input pipe carrying exactly 32 key bytes. Standard output and error go to `/dev/null`. It does not read the
keychain; the later app integration must obtain the key, honour the switch and wait for readiness.

The directory walk uses `openat` with `O_NOFOLLOW` on every component. It creates missing directories as 0700 and
refuses an existing final directory with another owner, permissions or a symlink; it never repairs one. Lock and log
files are opened relative to that directory descriptor with no-follow and close-on-exec flags, and must be regular,
0600, owned by the effective user and have one link. The daemon takes `flock(LOCK_EX | LOCK_NB)` before touching the
socket, log or lock contents. An existing socket must be this user's 0600 socket: a successful bounded connection
probe leaves it untouched, and only `ECONNREFUSED` permits replacing the same inode. A held lock means the second daemon
exits without replacing or signalling anything. A native client waits up to five seconds for a missing/refusing socket
under a valid held lock; malformed or incomplete lock metadata is refused, so the future startup caller must retry
readiness without treating refusal as permission to replace it.

Binding happens in the descriptor-anchored directory under `umask(0177)`, so the socket is 0600 at birth. Paths whose
socket name exceeds 103 bytes, and specifically an initial bind returning `EINVAL` or `EOPNOTSUPP`, use the checked
canonical temporary directory's `manut-<uid>` child. A missing socket is rebound every five seconds under the same
held lock. A replacement inode is refused and left alone. Shutdown, SIGTERM and startup failure remove only the socket
this daemon bound. Core dumps are disabled before reading the key; the soft descriptor limit is raised to the smaller
of 4096 and the hard limit.

Both sides read the uid, pid and audit token through `computer::hub::Peers::socket_peer`. Its macOS implementation
checks the size/version of `LOCAL_PEERCRED`, reads `LOCAL_PEERPID` and `LOCAL_PEERTOKEN`, and cross-checks the token's pid
and effective uid. No executable path is used as identity. Before a client connects, it checks the directory, socket,
held lock inode, pid, process start time, exact app version and protocol. It rechecks the peer identity and held lock
before sending its proof. The order is daemon challenge, client challenge, daemon proof, client proof, hello and
hello-ack, all under one absolute three-second server deadline. The client verifies the daemon first, so a foreign
listener receives no client proof or session frame. The signed code requirement remains 153j's work.

One thread serves the Unix listener and at most two connections using `kqueue`. Excess connections are closed without
a challenge; five proof failures pause admission for 60 seconds. The first four bytes are checked before reserving an
exact, bounded frame buffer, at most 1 MiB, which is wiped on completion or failure. Before typed decoding, a borrowed
type tag refuses session messages. Only an authenticated app's empty `list` and explicit `shutdown` are implemented;
all session and successor operations are refused. A connected authenticated app prevents idle exit. With no such app
and no sessions for 60 seconds, the process exits. Its log consists of fixed event names only (`started`, `peer_closed`,
`proof_pause`, `rebound`, `stopped`), capped at 256 KiB with one private rotation.

The saved switch is `~/.manut/term-daemon.json`, with the same `{"on":true}` shape as the other switches: only a saved
boolean true enables it. Missing, malformed, oversized, linked or non-regular files fail off. No switch writer or UI is
added here, so the default stays off until the signed release work. `daemon_status` is the only new page command; it
reads metadata and returns `enabled`, `state`, `version` and the current zero `sessions`, with no path, key, descriptor
or wire frame. It neither connects, creates a directory, reads the keychain nor starts a process. `running` describes
valid held-lock and socket metadata, not authenticated health; 153i owns the health check.

`tests/terminal_daemon.rs` runs the actual headless binary with synthetic keys and private temporary sockets. It pins
the whole message list (S1), pipelines a bad proof, hello and input and observes no answer or file write (S1), inspects
all socket families through libproc and scans every daemon source module for network APIs/binds (S4), covers stale,
foreign, newer, mismatched and held-lock states (S5), scans the folder and standard streams for synthetic argument,
environment, output and key canaries (S6), and exercises oversized/truncated frames, a connection flood, failure pause
and a dripping peer under the absolute deadline (S11). Module tests check audit/uid changes, exact buffer capacity and
an authenticated app whose proof deadline has passed. Session input delivery and a launch environment's one-use
zeroization belong to 153e; the no-session process here refuses those frames before decoding their payloads.

Darwin has no atomic `pipe2` in the installed SDK. Rust's anonymous pipe marks both ends close-on-exec before returning,
but its implementation has a small `pipe`/flag-setting window. The dormant spawn primitive therefore requires the 153e
app integration to coordinate concurrent child creation during pipe setup before it is used. Real signed identity,
keychain access across signed updates, LaunchServices survival, a window/Dock check and browser tests were not run by
this sandboxed helper. The signed-release switch remains off. Decisions, mutation receipts and exact verification
commands are in `decisions/153d-daemon-door.md`.

- **The shell.** `Sessions` and `ChatSessions` gain a second backend, a client of the daemon, behind the same methods the
  Tauri commands call today; the page's calls and names do not change. The local backend stays for what is not kept, for
  the switch off, for a daemon that cannot start, and for Linux, Windows and the App Store edition (the sandbox refuses a
  terminal its controlling terminal, `app_store.rs`; **to verify** that it also refuses a daemon). Output reaches the page
  through the same coalescing and the same credit: the page's acknowledgement is forwarded to the daemon, so a program is
  held back as it is today while the app is attached. A session whose app has not acknowledged for 30 s is treated as
  detached (the ring takes over, never a frozen program), as Paradev drops a stuck subscriber.
- **Exit.** `RunEvent::Exit` detaches from kept sessions instead of `close_all` when the person kept them, and closes them
  when they chose Stop or the session is not kept. `ExitRequested` with no restart code shows the quit card through
  `prevent_exit` (**to verify** that Command+Q and the tray's `app.exit(0)` both reach it here, with the source saying
  `prevent_exit` is ignored only for a restart). An update's restart never asks.
- **The page.** `reset()` stops closing everything: it adopts. The resume snapshot saves each kept session's daemon id; at
  load the page attaches those the daemon lists, closes none of them, and offers a session the daemon holds that the page
  does not know (its record was cleared) in What keeps running, with Open and Stop. A session the daemon no longer has falls
  back to today's Resume. The random digits in a session's id mean a leftover can never be taken for a new
  session.
- **`running.rs` and the resource panel** read the roots from the daemon's last `list` (refreshed with each look) instead
  of from `Sessions::roots`; the walk below them, the pid and start-time identity and Stop are unchanged.
- **Two apps at once.** A restart through `open -n` can overlap the old and the new app. A session has at most one attached
  connection, and the last `attach` wins; the other is told it was taken.

### What 153c built

`term_daemon/modes.rs` and `scanner.rs` port Paradev's `TerminalModes`, its types and `ControlSequenceScanner` at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` (MIT, Copyright (c) 2025-2026 Superset Inc., credited in `CREDITS.md`, with
the full notice in the desktop's third-party notices). All seven upstream tests retain their names in Rust snake_case.
There is no separate scanner test in the supplied source. A new scanner table checks every possible two-chunk split,
both continuously and through a serialized checkpoint, including UTF-8 continuations, C1 controls, string terminators
and cancellation. Separate tests reject overlong controls. No upstream script or package was run.

The v1 mode payload is strict camelCase JSON inside 153b's independently versioned `ModesSnapshot.bytes` (8 KiB cap).
It carries the ten DEC modes, insert, mouse protocol/encoding, alternate-screen selection, Kitty flags and both bounded
stacks, the unfinished parser/UTF-8 state and the optional reclaimer. `modes-v1.json` pins the complete shape and preamble;
`reclaimer-trace.json` pins the same `kitty`, `mouse`, `focus`, `sawMarker`, `armed`, `shellOwned` and `pending` semantics
as `leaked-input-modes.ts`, through checkpoints on both sides. Missing reclaimer state restores its upstream default.
Manut AI additionally tracks DECSCUSR's cursor shape and blink, which `park.ts` also restores. `note_shell_ready` is the
explicit program boundary for later integration; no shell hook is installed. The upstream OSC marker remains understood
for compatibility, without producing an approval or any terminal input.

`TerminalRing` wraps 153b's raw `Ring`: every byte reaches the mode scanner, including bytes that are immediately
evicted. After overflow, only bytes starting immediately after a ground-state LF are exposed. Newlines in OSC, DCS or
CSI cannot become cut points; a line longer than the capacity yields no replay until its next safe line ending. The
unfinished last line is retained when its start fits, and a trailing unfinished control is carried verbatim. `dropped`
counts the whole excluded prefix, including the extra line cut. Retained bytes and line-boundary bookkeeping are bounded;
`replay()` prepends SGR reset, which is not counted as program output. Raw `Ring` still serves byte-oriented stderr and
`LaneHistory` still preserves its protocol prefix. Terminal callers must choose `TerminalRing` in 153e.

`sessions/term/daemon-attach.ts` is an uncalled page helper for 153f. It accepts decoded modes and ordered replay chunks,
and a fresh xterm already at the recorded size with `attachReclaim` installed. It writes the preamble before replay,
waits for each xterm write callback, then restores both Kitty stacks through `park.ts` and the reclaimer through
`engine-reclaim.ts`. No escape is appended after replay, so live bytes can finish a partial control or UTF-8 character.
The helper reads the current layout size, resizes xterm, then calls the existing backend resize with one fewer column
and the real size; a one-column terminal uses two temporarily. The real-size call runs even if the nudge rejects.
Live output must wait for the helper's promise. Xterm's `disableStdin` stays on during attach, suppressing automatic
device/Kitty replies and focus reports as well as keyboard input, and its previous value is restored in `finally`.
An unopened-xterm regression proved the query replay emitted replies before this guard; live queries answer again after
attach. A replay performs no input write.

The preamble preserves Paradev's exceptions: disabled DECOM is omitted because it homes the cursor; enabled synchronized
output is omitted because it would suspend replay rendering. Alternate-screen entry and cursor shape are added for a
fresh xterm whose ring lost those setters; the shape escapes reuse `park.ts`'s extras on the page. Raw replay is still an
approximation, without an emulator, saved screen/cursor, scroll-region or charset snapshots. Full-screen repaint after
the size nudge remains a real-app check for 153f. Nothing here opens a socket, starts a process, reads a keychain, adds a
page command or turns on the daemon switch.

The two restored mutation checks are **M1 forget split parser state** and **M2 expose the raw ring cut**. Exact commands,
results and outside-module Rust failures are recorded in `decisions/153c-screens-modes.md`.

### What 153e built

`term_daemon/terminals.rs` owns terminal sessions in 153d's one `kqueue` loop. `os::Terminal` reuses `portable-pty` for
the controlling terminal, own session/process group and descriptor cleanup, then atomically duplicates the master
close-on-exec and makes it nonblocking. The daemon has no per-terminal reader, writer or waiter thread. Each loop
coalesces ready output to the existing 64 KiB / 4 ms limits and applies the existing 2 MiB high / 1 MiB low credit marks.
Only `os` contains unsafe calls. No new crate or npm dependency was added.

After mutual proof and the app-role hello, `open`, `input`, `resize`, `close`, `list`, `attach`, `detach`, `ack` and
`foreground` are accepted. The unreleased v1 fixtures and both S1 pins now include `ack`, `foreground` and
`foreground-reply`; none carries an approval or an agent message. Input is opaque, bounded to 256 KiB and 256 queued
chunks per terminal, and written only while that peer owns the attachment. Detach clears even the unsent suffix of a
partial input write. Replay never generates input. A stand-in agent on a real PTY prints one ask, waits across detach,
rejects the detached app's input, then receives exactly the newly attached app's answer.

Attach sends the line-cut replay and SGR reset, the independently versioned modes in `replay_end`, then live output in
loop order. Another app is told `detach` when its attachment is taken. Reattaching from the same app preserves its new
sink. Ended terminals keep at most 64 KiB with their scanner and absolute dropped count; at most 20 tombstones and
64 total records are listed. A tombstone attaches and reports its exit without owning a signallable process. Kept
terminals have no automatic lifetime limit. An ephemeral terminal is hung up when its owning connection closes.

Only page `ack` bytes release credit. Reading a frame in the app grants none. Thirty seconds without progress while
bytes are outstanding detaches that terminal, clears pending input and resumes PTY reading into the ring. It does not
end the program or expire the authenticated connection. The wire queue is bounded by the aggregate per-session credit
allowance plus one frame; one busy session cannot allocate an unbounded backlog. `shutdown` returns Busy while a
terminal runs. SIGTERM explicitly hangs up owned sessions, gives two seconds of grace and checks identity again before
killing. A refused lock/socket replacement or log write never terminates kept work.

An open records its program's pid and start time as soon as the program is started, and a program that ends first is
still opened (153m). Once its wait status has come it is reaped, and the time before the spawn stands for its start.
Before then, macOS no longer describes it to the plain `proc_pidinfo` look that `running.rs` uses, and a program that
printed to its terminal stays so until the daemon reads that output, or for up to 600 ms (the kernel holds a terminal's
last close 60 ticks for its output to drain). The open reads its own start time with the look that also finds zombies,
and it is reaped later as any other. A close still checks with the plain look, so a program that is ending is never
signalled.

A close names only a record the daemon started. The original child stays unreaped through the pid/start-time check,
the saved identity must equal the terminal's own, and `getpgid` must name that same group before a negative-pid signal.
No terminal/name sweep or fallback positive-pid kill exists. The kqueue, masters, sockets, private files and prepared
key pipes are close-on-exec; a program started while another terminal exists sees exactly descriptors 0, 1 and 2.

`sessions/daemon.rs` and `term_daemon/client.rs` provide the native backend. `Sessions::for_app` selects it lazily behind
the saved switch for Shell and agent terminals, after the unchanged allow-list, Providers, terminal arguments, hooks
and account environment have built the command. Scripts, remote terminals and sign-in use direct local spawn. The
complete UTF-8 environment passes once in `open`; non-UTF-8 launch data uses local spawn before any open is sent. The
owned launch request and incoming wire bytes are zeroized; portable-pty's temporary internal command copies are not a
claim of complete memory erasure. Only run key and Codex home enter metadata.

Before normal app workers start, `main` prepares exactly two anonymous key pipes and eight nonblocking client sockets,
all close-on-exec. Runtime daemon spawn/connect only consume those descriptors and cannot create another. This resolves
both Darwin setup windows for concurrent app launchers: an inherited socket would otherwise become an authenticated
control channel after the parent completed proof. Cloning a stream uses atomic F_DUPFD_CLOEXEC. The pool costs twelve
descriptors initially and falls local when absent or exhausted until the next app launch. A helper-process test prepares first, starts ordinary children with the pool
live and checks their descriptors, exercises the real daemon spawn, and refuses a third attempt. The app alone reads
or creates the named `term-daemon` keychain item when the saved switch is on; no real keychain is accessed by these
new tests. Two startup failures fall back locally until the next app launch. A failed reply after open never starts
the same command again locally. The native daemon retains exclusive ownership of stale-lock/socket recovery.

`Sessions::roots` refreshes daemon `list` for its mapped sessions before `running.rs` walks their trees. Foreground
watching and `codex_conversation` query the daemon's master and keep their existing app-side classifiers. A poll racing
close/detach returns no foreground instead of invalidating another session. Native detach/adopt hooks are tested for
153f; the page must buffer attach output until its fresh xterm has applied 153c's modes and replay.

The switch remains off by default, with no writer, new page command, quit card or automatic adoption here. The page
and quit lifecycle are 153f; handover, successor descriptors and lane pipes remain 153g/153h, and signed identity and
real signed-update checks remain 153j. Decisions, final receipts and restored mutation checks are in
`decisions/153e-daemon-terminals.md`.

### What 153g built

`term_daemon/handover.rs` implements the app's preparation, successor transfer and adoption. The native backend checks
the saved switch before reading a key or connecting. For a different, older compatible daemon, the signed app gives
it a random one-use token in `prepare_handover`, waits for a `hello-ack` with `handover: true`, closes that preparation
connection and starts its own binary with `--terminal-daemon --dir <folder> --successor`. The startup-prepared anonymous
pipe carries exactly 64 bytes: the 32-byte key and 32-byte token. Neither enters arguments, environment, disk or logs.
The same cleared environment, new session and close-on-exec spawn policy as 153e applies. Ad hoc successors are refused;
this keeps the owner's accepted ad hoc update fallback. `SecCode` checks this process's Apple signing anchor and app
identifier only as a capability gate. The peer audit-token requirement with the owner's Team ID remains 153j's work.

Only a mutually proved app can prepare, and only a mutually proved successor can send `takeover`. The grant expires
ten seconds after preparation and is consumed even by a wrong attempt. Preparing while another grant is live, or
while an ephemeral/closing terminal exists, returns Busy. No existing attachment changes during preparation. After
takeover, the old daemon's single loop stops session I/O while its synchronous transfer runs under the grant's absolute
deadline. The manifest arrives in indexed chunks, then retained bytes in session/stream/offset order, then descriptor
frames naming every master in exact ancillary order, at most 64 per SCM_RIGHTS batch. Missing, repeated, reordered,
oversized, unsupported or cut-short data cannot produce `adopted`. Lane pipes remain refused until 153h supplies their
adopter. Transport tests pass batches of 64, 64 and 2 descriptors; today's terminal-only maximum needs one batch.

The successor receives rights only in its headless startup, before any program launcher exists. Every received fd
becomes an owned close-on-exec descriptor before decoding; malformed/truncated ancillary data closes every received
copy. Darwin has no atomic receipt flag, so the small receipt/fcntl window is contained by that process isolation.
Adoption checks the live pid and exact recorded start time, verifies the master and sets O_NONBLOCK while preserving
other file flags. Tests check close-on-exec at receipt, nonblocking at adoption and the shared open-file-description
flag observed through the old master's copy. No child is launched until all descriptors have those flags. Receipt tests
run in separate CLOEXEC_DEFAULT test processes to match this invariant instead of racing unrelated test launchers.

An adopted terminal uses the received master for I/O, resize and foreground lookup; it has no child handle and reports
an eventual exit with an unknown code. Its modes, scanner state, safe first retained line, absolute dropped count,
metadata and tombstones survive. It starts detached with no pending input or inherited attachment authority. An app's
fresh native attach still uses 153e's existing methods; the page's replay helper restores the modes without answering
queries. The new desktop fixture test and `e2e/daemon-handover.spec.ts` cover that page boundary; the latter is for CI.

S13's commit point is the complete `adopted` frame. Every earlier error or timeout leaves the old session objects,
masters and attachments intact and resumes the old loop. A successful transfer drops the old copies directly, never
through close, disconnect, stop or signal, releases its socket and lock, and exits. The successor waits up to five
seconds for that lock; the app polls metadata and reconnects with backoff for ten seconds, consuming a prepared socket
only when the new version holds the lock. A failed update is tried once per app launch and the read-only status can
say `update_pending`. No failure kills a session. After `adopted`, a successor crash is the new owner's crash, as in the
design; the old daemon cannot resume ownership after that commit point.

S5 checks uid, lock ownership, kernel pid/start time and mutual proof as before. Normal attachment still requires the
same app version. Upgrade-only connections permit an older stable or repository-format `nightly.YYYYMMDD` version,
never a newer or unrecognised one. Identity uses the compiled Tauri configuration's version, including the nightly
`TAURI_CONFIG` merge, rather than Cargo.toml's unchanged version. Only protocol and manifest v1 exist, so no v0 reader
is invented. `test-data/term-daemon/handover-0.1.1-v1.json` freezes a valid terminal/tombstone stand-in for 153e's previous
implementation; its README explains its provenance. There has not been a released terminal daemon yet. A future layout
must preserve the previous released reader and golden; a real signed release-to-release test remains with 153j.

Tests drop a successor before its manifest, after manifest, after retention, after rights, and after reconstruction
before `adopted`; silence, the wrong final answer and a cut-short/newer manifest also leave the old owner serving a
fresh input with no signal observed. The real ad hoc binary refuses preparation/successor startup and keeps the old
pid, attachment and terminal alive. The two required mutations and verification receipts are recorded in
`decisions/153g-handover.md`. The switch remains off, with no dependency or visible default-path change.

### What 153h built

**The pipes kind.** A lane's agent runs on three pipes in its own process group, in the same one-thread `kqueue` loop as
the terminals, with no adapter, dial, approval or agent parser in the daemon (S1; a source test pins that the storage
modules name no adapter, approval or JSON reader). The app still builds the allow-listed command and its whole
environment before `open`, as for a terminal. A descriptor is watched only when the next pass reads or writes it: the
registrations are one-shot, so a lane's standard error is not watched while its app's credit holds the lane back.

**Input (S2).** Only the attached, authenticated app's `input` is queued, the queue is written only while that app
stays attached, and a detach empties it, the unsent rest of a partly written chunk included; no reply is ever made by
the daemon. A lane's logical input (a message, an answer, a reply the adapter makes) may span several frames of at most
512 KiB, since a pasted picture or Claude Code's echo of a large tool input in an approval can pass a frame. Its
**tape entry** travels as the last frame's last bytes, counted by the frame's `tape` (left out at zero, so terminal
frames and every golden fixture keep their bytes), and the daemon keeps it only once every byte before it has reached
the agent. Bytes of a logical input reaching the agent before the frame with its entry finished make the history
incomplete at a detach. A lane's queue holds 16 MiB (a terminal's 256 KiB). A refused frame ends the whole connection
(an error carries no request id), so the app checks first: it refuses a logical input over 8 MiB, or an entry over
1 MiB less 4 KiB, before anything is sent, and leaves the lane "Running without history" when an input cannot be sent.
Since train 18 (the lead's review) what concerns one lane is no longer a refusal: an input to a lane whose queue is full
(its agent stopped reading) lets that lane alone go (its queue emptied, the app told `detach`, so it shows the lane without
history); an input that races the agent's exit is dropped, the exit explaining it; and a late `ack` for a session the app no
longer holds is dropped. In its second round train 18 drops every other frame the app sends without waiting for an answer
when it concerns one program alone: an input, a resize or a detach for a program the app does not hold (the helper let it go,
another app took it, it is gone), the frames of an input after the one that let its lane go included, whatever their number,
and an input a terminal's full queue cannot take, which a terminal in the app refuses too (`Sessions::write`). Nothing of such a
frame is queued or written, so S1 and S2 hold as before: input reaches a program only from the app attached to it, and nothing
is written while none is. None ends the connection, whose end left every kept terminal ended on the page and every kept lane
without history until the next launch, since the app did not reconnect during a run (153e's rule; item 267 now reconnects lanes,
see [What 267 built](#what-267-built)). S9 holds as before:
what such a frame concerns is told by the detach, exit or close the helper sends anyway, and nothing ends a program. What still
ends the connection is a refusal of a request the app waits for (`open` past the session cap or a start the system refuses,
`attach` of a program that is gone or closing, which the app checks first, `shutdown` while a program runs) and a frame no
correct app sends (an entry longer than its frame, an entry for a terminal, credit beyond what was sent).

**The retention and block rules.** Standard output is kept whole from the process's start, up to 16 MiB. While no app
is attached the daemon reads only up to that exact bound, so the agent blocks on its next write and no protocol line is
ever dropped. While an app is attached, output past the bound is forwarded live and the history is marked as no longer
reaching back. A detached lane whose history no longer reaches back is not read at all; when such an unread lane exits,
its exit alone ends it (nothing would read that output), so it is not left listed as running. Standard error keeps its
last 8 KiB, and the tape its own 16 MiB. An explicit Stop drains a lane so it can be reaped. An ended lane is a tombstone
under the existing caps, holding the start of its output and its error tail, and no tape, so its replay can never claim
a live history. Closing a tombstone signals nothing.

**The replay (S3).** The adapter audit (in the decisions file) found standard output alone too little: Claude Code's
answered asks and Codex's numbered calls also depend on the person's inputs. The tape's first entry describes the app's
bare adapter (agent, folder, conversation, mode, account home: no secret), and each later one is a typed input at the
output offset it followed, or a marker that a reply the adapter made reached the agent there. A picture is kept by path
and type, never its bytes, which only go into the agent's write. On attach the app makes a fresh adapter, feeds it the
inputs and lines in order, and drops every line it would write, its start included: nothing is written to the agent.
Only requests the adapter still holds open become cards, each once, with the agent's own request id, settled once on the
page through approval-core's in-memory store; a request answered before can never reopen or be answered again. A
replay's events rebuild state only: they never run Kit's dial, a notification, a watcher, a title run or a queued
message, and their ordinals (`daemon_event`) drop a repeat within a page. Live lines continue after the last replayed
one. The attach's reply waits up to 60 s, since it follows the replay on the reading thread.

**Resume as the fallback (S9).** A write the replay may not send (a reply the agent waits for, such as Claude Code's
refusal of a hook request) leaves the lane without a live history, as does a history that no longer reaches back, a
tape that does not match, or an input that could not be sent. An unsent read the app asks of the agent (its context or
settings) does not: the agent never waits for it, so a turn that ended while the app was closed comes back live, its
answer in the chat. Without a live history the lane takes no input through its adapter, a Stop of its turn included. If
its history reached back whole and the rebuilt adapter proves it idle (no turn, no ask, no background work, no message
waiting), the page closes it and resumes the conversation with `--resume`, which loses nothing; a lane whose history no
longer reaches back is never closed by itself, since nothing proves it idle. Otherwise it shows "Running without history" with Stop and Resume,
and nothing ends until the person presses one. An ended lane comes back ended, with its exit.

**Which agents.** Claude Code without computer use, Codex, and since item 268 oh-my-pi, the ACP agents (OpenCode, Grok and
the generic ACP agents) and custom agents run in the daemon behind its saved switch (`daemon::keepable`). Claude Code with
computer use stays local, since its room in the app cannot survive a replay. Each of item 268's agents was let in only after
its replay was proved (`agent_chat/daemon/tests.rs`, `item_268_*`): a live lane is recorded as `spawn_lane` and `receive`
drive it, two fresh adapters made from the tape alone rebuild every event with the live ordinal, the cards are exactly the
requests still open (each adapter now names them, `pending_requests`), and the person's next input writes the same bytes
through the live and the replayed adapter. What each start does before its process exists (oh-my-pi's settings listing and
overlay, OpenCode's rule probe, Grok's settings check, the MCP approval) is the app's, done once and never replayed; what
the adapter is made from goes in the seed: for an ACP or custom agent the names its start said of its MCP servers (never
a server's command, variable or header), and for a custom agent its name and program as they were at the start, so an
entry edited or removed since cannot change how its process is read. The servers themselves never go in the seed (item
268b, the owner's choice of 6 Dec 2026): the start hands the ones it read to the lane's adapter in memory, so the agent's
first `session/new` carries them, and a running lane that is reopened has them asked again, read exactly as a new start
reads them, and handed after the replay to the adapter it rebuilt, so a conversation the agent opens from then on carries
what is approved now and never a server whose approval was taken back. A reconnect within the same run keeps what it was
handed. oh-my-pi's reads on the side (its usage after a
turn, its thinking levels and commands) wait on nothing, as Claude Code's context read does; every ACP automatic write
answers the agent or opens its conversation, so one unsent at a detach leaves the lane without history, never re-sent.
oh-my-pi and the ACP agents name their own idle (`safe_idle`) for the Resume fallback. pi and OmO stay refused by the
no-ask rule, and DeepSeek Harness, one process per turn, has nothing to keep. Buddy, scripts, remote terminals and
sign-in keep their lifetime.

**Starts.** `chat_start` takes an optional `adoptOnly`. Any start of a page session whose Claude Code or Codex lane still
runs in the daemon hands that lane back, never a second agent beside it, after the same refusals a new start makes;
only an adoption-only start (the page coming back) may attach one that ended, to show its exit, and it never starts a
process. Restart and Resume clear the session's ended records and pass over lanes this app closed, which are being
ended. On load the page tries adoption only for a session it saved as kept, only with the switch on, and otherwise
keeps today's paused Resume. Since train 18 any start of a session saved as kept says so (`chat_start`'s `kept`), and when the
helper cannot be asked (the switch off, a refused hand-over, two failed starts) the shell starts nothing (`kept lane
unreachable`): the row stays paused with its flag and says so, and a Resume asks again. A degraded helper is reached for its lanes. The page keeps that flag through every failure of a start, a list or an attach that fails partway included, since the connection that failed stays dead (item 267's reconnect makes a new one to the same helper, never a new helper) and nothing proves the kept agent ended; it goes only when the helper, asked, keeps no lane of the session (`kept lane unavailable; Resume to continue`) or when the new process's first event is not `session.kept`, which every lane of the helper's sends first. `chat_close_all` and the app's exit detach kept lanes. No daemon path, key, frame or
descriptor reaches the page.

**Hand-over.** A lane's three pipe ends and all three of its retained streams move in the existing authenticated
transaction; the successor checks pipe types and access modes, the process's start time, close-on-exec and nonblocking
mode, and a failed transfer leaves the old daemon serving. Queued input is not moved, so a lane with part of a line
written is marked as not reaching back.

**Left for later.** After the client's connection dies the app did not reconnect during that run (153e's rule), so a lane showed "Running without
history" and its Stop worked again after the next launch; item 267 reconnects and replays it in the same run ([What 267
built](#what-267-built)). A tape entry over about 1 MiB (a pasted text that long) is
refused for a daemon lane. Tests, the stand-in agent and the mutation checks are in
[`decisions/153h-daemon-lanes.md`](decisions/153h-daemon-lanes.md); `e2e/daemon-lanes.spec.ts` covers the page's side
with the mock host. The switch stays off by default.

### What 153f built

The page's side, behind the switch that is still off. With the switch off, or on a shell older than this item, nothing a person
sees changes: the page asks the shell nothing about a helper, and every terminal lives and ends with the app as it always did.
Everything the lead asked for is here except what "What was not run" below names. The code is `src-tauri/src/term_daemon/page.rs`
(the page's side of the helper), the `daemon_*` commands in `lib.rs`, `sessions/daemon.rs`, and on the page `sessions/term/daemon*.ts`,
`terminals.ts` (`adoptKept`), `sessions.ts` (`restore`, `openKept`, `stopKept`), `settings/terminal/DaemonSettings.tsx`,
`sessions/term/DaemonCards.tsx` and `running/KeptTerminals.tsx`. Decisions, with the mutants and the commands, are in
`decisions/153f-page-adopts.md`.

**The commands the page may call (rule S12).** Five `daemon_*` commands, all in `lib.rs` and nowhere else:

| Command | What it does | What it answers |
| --- | --- | --- |
| `daemon_status` | Read only. Still starts nothing and creates nothing. When the switch is on and a helper already runs, it connects to that helper (the app's own connection, or a new one by the keychain key) to list what it keeps. 153d's text said it never connects; this is the one change to it | The saved switch and quit answer, the helper's state and version from its own files, how many programs run (the helper's own count, which is what a stop compares with), each program it holds as `Held` (below), and 153i's `health` |
| `daemon_adopt` | Takes up a kept terminal the helper names, for a new page (below) | The terminal's replay and modes, and the shell's id for it |
| `daemon_stop` | Stop everything, with `count`, the number the page's card named. It is 153i's command, which a degraded helper's Restart presses too: 153f built its own `daemon_stop_all`, and train 18 made the two one, as 153i's decisions asked | `stopped` with how many ended, `count_changed` with the number that runs now, `still_running` with how many did not end in time, or `no_helper` |
| `daemon_set` | The saved switch and the quit answer, nothing else | The two as saved |
| `daemon_quit` | The quit card's answer: `keep`, `stop` or `cancel`, and whether to save it | Nothing; the app then asks to exit again |

`session_close_all` keeps its name and arguments and no longer ends the helper's terminals: it ends the sessions the helper does not
keep and lets go of the ones it does (`Sessions::close_unkept`). The lead's reading of S12 was "a read-only status and Stop
everything". The switch, the adoption and the quit answer cannot be done without a command each (the page cannot write the saved
file, take up a terminal or answer the shell), so they are in the pinned list with the reasons in the decisions file. None hands the
page a path, a key, a frame or a descriptor, and none gives it authority it had no way to use before: `daemon_adopt` attaches only
what this same app started and kept, `daemon_stop` ends what the page could already close one by one with `session_close`,
and `daemon_quit` is taken only after the shell itself asked (below), so the page cannot make the app quit.

`session_close` answers whether the program exited (item crfj): true only once the program's own wait returned, after its hang-up
or the hard kill that follows the 1.5 s grace, within `CLOSE_EXIT_LIMIT` (4 s); false when that is not known by then, for an id the
shell does not hold, and always for a terminal the helper keeps. The helper answers `closed` before it signals the program and lets
the app go of it first, so no exit of that program ever reaches the app, and the close of a kept terminal cannot be confirmed. The
page reads false as "not confirmed", never as "still running": coming back from a terminal to its chat (`TermOwner.closeProgram`)
starts no chat on it and keeps the view on the terminal with `ss.termCloseRefused`. Confirming a kept terminal's end needs the
helper to report it, a change to its messages that item crfj leaves for later.

`Held` is `id` (the helper's name for the program: `s12-` and 16 random digits), `label` (`shell` or the agent's id), `folder`,
`startedAtMs`, `cols`, `rows`, `running`, `exitCode` (null after a signal, or when the helper did not start the program: different from
0), `attached` and `local` (the shell's id for it when this app holds it, which is how a terminal the page started is matched with the
helper's name for it). The test pins those keys exactly and refuses, in every answer, a key named `path`, `key`, `socket`, `fd`,
`descriptor`, `pid`, `frame`, `token`, `secret`, `lock`, `mac`, `nonce`, `env`, `argv`, `meta` or `process`, any text with the
helper's file names, and 64 hex digits. The page's readers (`sessions/term/daemon.ts`) take only those fields and drop a program
they cannot read whole.

**Adoption.** `Client::attach_page` (a Codex helper's unfinished idea, rewritten: its draft did not compile and did not cover a page that
reloads) looks the session up first, because the helper answers an `attach` for an id it does not have with an error, and the client
fails the whole connection on any unattributed error; a program that is gone is `Err("gone")` and touches nothing. Then the reader
thread, which sees the frames in the order the helper wrote them, files each `output` frame before the session's `replay_end` as replay
and sends the later ones to the sink, so there is no moment when live bytes can overtake the cut. A page that reloaded is still
attached on the same connection: it is let go of first, and a `list` follows, whose reply cannot pass a frame the helper wrote before it
saw the detach, so an old live frame is never taken for the start of the replay. The test prints numbered lines while it attaches
twice and checks that the replay and the live bytes make one unbroken run. The answer is the length of the JSON as four big-endian
bytes, the JSON (`Adopted`, with the decoded modes, which 153c's `attachFromDaemon` takes), then the replay as raw bytes, so a
512 KiB screen is not a JSON array of numbers. The replay counts as sent and unacknowledged at the helper, and it reaches the page in
this answer and not on its output channel, so the shell returns its credit once, for exactly those bytes. The page buffers the
program's output and its end until the replay is drawn, because both can reach it before the answer does (`adoptKept`). A program that
had ended is its tombstone: its last screen, then its exit. The answer says whether the program still ran, so the page sends an
ended program no size, and `Sessions::resize` of an ended terminal does nothing. (The helper refused such a size, which ended the
connection, until train 18; it now drops it.)

**Terminals the helper does not hold (items 214 and 214b).** A TERMINALS row's terminal that runs in the app itself (the helper off, the App
Store edition, a start the helper could not take) and each bottom-panel tab's focused ordinary shell (`ShellKeep::Local`, never handed to the
helper; extra split siblings in a tab are not restored and end on reload) are kept through a page load by the app: `sessions/keep.rs` keeps each output in a `TerminalRing` with its modes, and
`session_close_all` with `keep` (the names of the TERMINALS rows and each restored bottom-panel tab's focused pane that the page will take up) lets go of those and
ends the rest (including extra split siblings, one-shot lane scripts and GitHub sign-in terminals). The page learns the name `local-` plus the run's mark and the
session's number from `session_local_name`, saves it on the row or saved tab and takes the terminal up through `daemon_adopt`, the one path
the helper's terminals use. Closing a row or panel tab before its adoption finishes attempts to stop that kept terminal on the current page: a
pre-reset local close omits its name from `keep`; a pending close waits for `ready()` and then attempts `daemonAdopt` followed by `close`
(ignoring errors if already gone, superseded, or unreachable); an in-flight close stops the adopted pty as soon as `daemonAdopt` resolves. This
survives a page load only: a quit, an update or a restart of the app still ends local-only terminals, which is what
the helper is for.

**The page.** `reset()` calls the same three commands as before, and `session_close_all` now spares the helper's terminals, so a
reloaded page ends nothing the helper keeps. The resume snapshot saves `daemon` for a terminal row that runs and that the helper
holds, and reads back only a name the helper could have made. The page learns that name after a start from `daemon_status`'s `local`.
At restore, a row with a name is put back as `starting` (not `paused`), and its terminal takes the program up when it starts; a
terminal the helper no longer has does what a restart always did (a row that would have started by itself, a Claude Code or Codex
terminal with its conversation, starts as before; any other is `paused` for Resume), and nothing is started that the person did
not ask for. A taken-up terminal draws no dimmed history, because it has its own screen back. It stays a TERMINALS row for life:
a program that ends meanwhile stays on its row with its last screen and "ended while Manut AI was closed (exit N)" (exit omitted when
the code is unknown) until the person closes it, and a program that ends while the page watches ends as any terminal's does. The
row's quiet line "Kept running while Manut AI was closed (2 h 10 min)" is said only for a stay of a minute or more (a page that
reloaded was not closed), and ends at the person's first key. A kept program the page has no row for (its record was cleared) is
offered in What keeps running under Kit's panel, "Kept terminals that are not on your list", with Open (a new TERMINALS row that takes it
up) and Stop (a press on that one program); only programs that run are offered, and one with a row is never listed. The bottom
panel's shell tabs are not rows and have no resume snapshot of their own here, so they run in the app and not in the helper
(train 18, `shell_start`'s `kept`, which only a TERMINALS Shell row sends): a reload or a quit with Keep ends them as it always
did, and none is left running with no owner. Adopting panel tabs themselves is for a later item.

**Lanes (merged with 153h in train 18).** The helper's list holds 153h's lanes too. The quit card counts a running lane as an agent
and routes it with the terminals: Keep lets go of it (`ChatSessions::reset`), and Stop, the card's or the saved one, ends it
(`ChatSessions::close_all`, and `close_kept`, which ends every program the helper lists). A lane is never a page's terminal:
`Held` lists only terminals (`page::held_for_page`), and `Client::attach_page` refuses a lane's id before it sends anything, since
the page's bytes would reach the agent's standard input raw, past its adapter and approval-core.

**Reload, quit and stop.** A page load lets go of what the helper keeps (`close_unkept`), ends the rest as it always did, and adopts again.
`Sessions::quit(keep)` is what `RunEvent::Exit` now calls: Keep lets go and ends the app's own other sessions; Stop is `close_all`,
which now ends every program the helper holds, attached or not, because the card named all of them. `ExitRequested` goes through
`page::exit_requested`: an update's restart never asks and keeps everything; a quit with nothing running in the helper, a saved
answer of Keep or Stop, an answer already given, or no window to ask in goes ahead; otherwise the exit is held (`prevent_exit`), the
window is shown and the page is told (`daemon-quit-ask`, with how many terminals and how many agents). The card's answer
(`daemon_quit`) is taken only after the shell asked and only for ten minutes, it saves the answer for good when the person ticked
"Do this every time", and it asks to exit again, which now goes ahead. What an exit that goes ahead does with the helper's programs
is `exit_choice`: only an answer, or the saved Stop, ever ends them. An unanswered quit, a window that was already gone and an
update keep them (rule S9). The card says "Asks still wait for you: nothing is allowed while Manut AI is closed", its focus starts on
Keep running and quit, and Stop and quit is the only button that ends anything.

**Settings, Terminal** gains "Terminals that keep running": the switch (On or Off; turning it off ends nothing, and says so), When I
quit (Ask me, Keep them running, Stop them), the helper's state ("Running", its version, "Keeping 3 programs") and Stop everything.
The group is drawn only where the shell says something of a helper (its rows are not in the Settings search index, which the search spec
holds to the rows a plain browser draws), and with the switch off Settings says terminals end when Manut AI quits. The saved file `~/.manut/term-daemon.json` now also holds `quit`; it is written beside the file at 0600 and renamed over it,
and read with the same bounded, link-refusing open as the switch, so anything unreadable is off and Ask. Stop everything is two
steps (`sessions/term/stopFlow.ts`): the press reads how many run now and opens a card that names them, and stops nothing; only the
card's Stop calls `daemon_stop`, with that number, and the shell stops nothing if another number runs by then and answers
how many do. Each program it hangs up is told so on the page at once, a terminal's tab and a lane's row alike (`Client::hang_up`),
so a stopped lane says it ended rather than that it runs without history (train 18).

**Words.** `daemon.*` in all four dictionaries, in their own area files.

**What was not run.** No app window was opened and no keychain, signed build or LaunchServices start was used. The lead's review
found that the system's Quit item sends `terminate:`, which tao turns straight into `RunEvent::Exit` with no `ExitRequested`; since
train 18 the menu's Quit (and Command+Q) is the app's own item, which quits through `AppHandle::exit` as the tray's Quit does, so
`ExitRequested` runs (`app_menu.rs`). The Dock's Quit still sends `terminate:` and keeps what the helper holds without asking (S9
holds: nothing ends); asking there needs `applicationShouldTerminate:`, which tao's delegate does not have and which logout and
shutdown reach too, so it is left for the owner's call with 153j. Command+Q reaching the card in the real app (**to verify**, 153j with the owner), and a quit with Keep through a real
second launch that adopts, are checked only by their pure decision and by the page's specs over the mock host. The shell's side is
tested with a real pseudo-terminal behind the same framed client as production and with the real daemon binary's existing tests; the
page's side with real xterm and the mock host. `UPDATE_I18N_SNAPSHOT=1` was run and wrote nothing: this tree has no
`src/i18n/snapshot` and no test reads that variable.

### What 153i built

All of it is behind the switch, which is off: with it off the page reads a helper that is not there, draws nothing of it,
and the notify path keeps no memory beyond a page's own life.

**The probe.** `term_daemon/health.rs` asks Apple's trust service from the daemon's own context, as the programs a terminal
runs would: `/usr/bin/security verify-cert -c /dev/stdin -p basic -N -L -q`, a child of the daemon (so it has the daemon's
bootstrap), with an empty environment, one for each of two system roots, Apple Root CA (ends 2035) and Apple Root CA - G3
(ends 2039), embedded as PEM in `term_daemon/trust/` and pinned by their SHA-256 fingerprints. The root goes on the child's
standard input, so nothing is written to disk; `-N` and `-L` leave out the keychain search list and the network, so the probe
can neither prompt nor wait on a host; `-p basic`, because a root fails the `ssl` policy for its key usage whatever trustd
says. The verdict is `Trusted` when any root verified, `Untrusted` only when every root was refused within the 3 s, and
`Inconclusive` for anything else (a program that would not start, a signal, a timeout, a mixed result), which the wire reports
as `healthy`: only evidence raises the card. A child still running at the deadline is killed and reaped. The in-process
`SecTrustEvaluateWithError` that the design allowed is not built: nothing here shows it fails as the child does, and the
child's failure was seen (below).

**Where it runs.** Once for the life of the process (`door::serve`, a `OnceLock`), after the lock is held (a second daemon
exits before it spends time here) and before the socket exists, so every `hello-ack` carries the final answer and no app can
read a half-known one. It takes some 30 ms when the service answers and at most 3 s when it does not, inside the 5 s an app
waits for the socket. The design said "after it binds"; a probe after the bind would leave a window in which an app that
connected at once was told `healthy` with no later way to be told otherwise. A degraded verdict writes one fixed event name,
`degraded`, to `daemon.log`.

**On the wire.** `hello-ack`'s `trustd_healthy: bool` (153b's placeholder, always false in 153d) is `health: "healthy" |
"degraded"`, in the unreleased v1: the golden fixture changed with it, the message list (S1) did not. A word this build does
not know is refused, never read as healthy, and the old field is refused too. The app's `Client` keeps what its connection
was told (`Client::health`), since the daemon asks once, as it starts.

**What a degraded helper does and does not do (S9).** Nothing ends because of a health result. `Backend::get`, the helper for
a new kept terminal, hands none out while the helper is degraded and keeps any terminal, so a new terminal runs in the app,
in its healthy context, as it does with the switch off. A degraded helper that keeps nothing has nothing to protect: it is
asked to end (it refuses while a terminal runs) and one fresh start is made from the attended app, once; a fresh one that is
degraded too is left alone. A degraded helper is still reached to hand back what it keeps: 153f's adoption
(`Sessions::adopt`, through `Backend::existing`, which took the place of `attach_terminal` in train 18) and `daemon_status`
read it.

**What the page may read and press (S12).** `daemon_status` (now async, no argument from the page) returns the saved switch,
its state, its version, how many running terminals this app holds in the helper and `health` (`healthy`, `degraded`, or
`unknown` while there is no connection), from metadata and what the app already knows (`Sessions::helper_status`): this read
never connects, starts, asks or reads the keychain, and does not wait on a helper that is starting. Merged with 153f in train
18, `daemon_status` is 153f's command in `lib.rs`: it is this read, and then, only with the switch on and a helper running,
153f's list of what the helper keeps, whose count replaces this app's own (a card then names what a press can end). `machine_status` gains the same block as `helper`, off with
nothing to ask. The one new command is `daemon_stop(count)`, the press both a degraded helper's Restart and a Stop everything
make: it reads the helper's own list first and ends exactly `count` running terminals or none. A different number answers
`count_changed` with the new one and ends nothing, so a stale card cannot end more than it named. Each running terminal is hung
up (the helper checks its own process first, S8), the page hears each `exit` through the sink it already has, and when none runs
the empty helper is asked to end and the next kept terminal starts a fresh one. The answer is a word and counts
(`stopped`, `count_changed`, `still_running`, `no_helper`), never an identity. The page's command list for the helper is pinned
to exactly `daemon_status` and `daemon_stop` (a test in `lib.rs`), and the shape of what each returns is pinned to words and
numbers. With 153f merged (train 18) both pins, `lib.rs`'s and `term_daemon/page.rs`'s, list the same five: these two and 153f's
`daemon_adopt`, `daemon_set` and `daemon_quit`, and Settings' Stop everything presses `daemon_stop` too.

**The card.** `src/terminal/HelperCard.tsx` shows on Settings, Terminal and at the top of the Code page, only while the switch
is on, the helper is degraded and it keeps terminals: "Terminals started before cannot reach Apple's certificate service",
what fails (`gh`, Codex), that new terminals run in the app, that nothing is ended unless Restart is pressed, and one button
that names the count ("Restart these 3 terminals"). A press that finds another number draws the card again with it.
`src/terminal/helper.ts` reads the status and makes the press, with a stand-in for browsers and specs
(`manut.mock.helper`) that answers as the shell does. The words are the `daemon` area in all four dictionaries.

**The machine.** Settings, Sharing and access shows a "Terminal helper" row (running and how many it keeps, on and not started,
or degraded) only while the switch is on, and the machine's consent sheet gains one line, "Terminals and agents keep running
while Manut AI restarts or updates", only then too (it would not be true otherwise). The owner kept these words
on 1 Dec 2026 and asked for the consent's version to go up with them (train 18): the sheet with the line is version 2 on both
sides (`run_as_machine::CONSENT_VERSION`, `MACHINE_CONSENT_VERSION`), and it is asked for only while the switch is on. With the
switch off the sheet reads as version 1 did, so a yes to version 1 stands and a Mac that runs as a machine on one keeps doing so
after the update; a yes given then is to version 1, the sheet shown. Turning the switch on asks again of a version-1 yes: the
machine waits, its tray item and keep-awake told so at once (`daemon_set`), until the person reads the sheet with the line and
says yes (`run_as_machine::sheet_version`, the page's `sheetVersion`).

**Once for each request id.** A lane the helper keeps waits on an ask across a restart, and the page that comes back is handed
the ask rebuilt under the agent's own request id (S3). `lib/askTold.ts` keeps, for each channel that tells the person (`note`,
the system notification; `push`, the wake-up to a paired phone), the last 200 request ids it told, in local storage, and only
while the switch is on; the first ask of a new life is read against what the last life kept. `showNote` and `PushPlan` ask it,
so an ask told before the restart is not told again on either channel, and an ask never told (one that arrived while the app
was closed) is told once. Within a life the in-memory set `showNote` already had is unchanged.

**Item 108's update rule is left as it is.** `MachineUpdater` still installs only when no turn runs and no ask waits, and
nothing on the update path reads the helper: a test runs it with a helper keeping three terminals and a turn, and with an ask,
and it waits; another reads `update.ts`, `updateGate.ts` and `work.ts` for any mention of the helper. Relaxing it is question 6,
after 153j.

**What was checked for real and what was not.** The degraded context is real: the actual binary and the actual `security`
under a sandbox (`sandbox-exec`) that denies the one lookup of `com.apple.trustd.agent`. With nothing denied both roots
verify (exit 0, some 30 ms); with the lookup denied both are refused (exit 1) and the daemon says `degraded` in `hello-ack`,
keeps its terminal through a second hello, a refused shutdown, a dropped connection and a new one, and logs the one event name.
Not checked: that this is what an updater relaunch or a dead login session does to a daemon (the sandbox makes the same lookup
fail, which is what Paradev reports), what the daemon does at a logout, and a re-probe: the daemon asks once, as it starts, so a
daemon that was healthy and later loses the service (after a logout and login) still says `healthy`; 153j's logout check says
whether that needs a periodic probe. The certificate roots end in 2035 and 2039. Decisions, receipts and mutation checks are in
`decisions/153i-daemon-health.md`.

### What 153l changed

**The cause.** Once in nine runs of `tests/terminal_daemon.rs` with three copies side by side (1 Dec), a daemon exited during
its startup before its socket was ready. The step that gave up was the lock. Anything that checks a daemon is there can test
its `flock` only by taking it (`held` in `door.rs`), and lets it go at once: the app before it sends a frame and every 20 ms
while it waits for a daemon it started (`Backend::reach`), Settings' status (`settings::status`), the tests' readiness poll. A
starting daemon creates `daemon.lock` and then locks it, and a check made between the two held the lock for that moment; the
daemon took the holder for a live daemon and exited, touching nothing, as S5 asks. Reproduced at the base commit: with the
lock held for 150 ms as the daemon starts, 4 of 5 daemons exited with status 1 within 3 ms, leaving a `daemon.lock` and no
log; with nothing but the real readiness check, polling faster than the tests do (every 0.1 ms, or with no pause), 5 of 1,920
starts under load exited the same way (none of 960 at the tests' own 10 ms). This was the product's start, not only the
tests': the app's wait for a daemon it started makes the same check, so a loaded Mac could lose a start, and after two keep
its terminals in the app for the rest of the launch.

**The fix.** A starting daemon that finds its lock held waits up to a second for it (`LOCK_WAIT`, `door::take`), trying again
every 10 ms, but only while the lock file names no running process (`door::waitable`). The file is empty from a starting
daemon's creating it until that daemon writes its record, and names a process that has ended once its daemon is gone; either
way what holds the lock is a check, which lets go at once, or a daemon still starting. A record of a running process is a live
daemon's, whatever its version, and a new daemon that finds one exits at once and touches nothing, as before (S5). The lead's
review found why that matters: the daemon holding the lock may be handing it to its successor (153g), which already holds its
terminals. A new daemon still trying when the old one let go would win the lock about half the time, the successor would give
up after its five seconds and the terminals would end, and the app's `reconnect` would reach the new daemon and report success
(S9, S13). The version does not count because a hand-over begins only when the daemon's version is not the app's
(`Backend::reach`), so a predecessor's record never passes `record`. A file that cannot be read as a record is left alone too.
The file is read with `read_at`, so the offset the daemon writes its own record from stays at the start. A successor keeps its
five seconds and waits whatever the file says; a SIGTERM ends any wait. The second and the trust probe's three fit inside the
five an app waits for the socket (`the_lock_wait_fits_the_start_an_app_waits_for`). With the first round's fix, none of 1,920
starts in the same two fast-polling runs exited; each of those starts met a file with nothing in it, which the second round
still waits for. One narrow case is left as it was before 153l: a new daemon that arrives in the moment between the old
daemon's letting go and the successor's next try (at most 10 ms) can still take the lock, whether it finds it free or held by a
check under a record that has just gone stale.

**The startup says why it ended.** Once a daemon holds its lock it opens its log before anything else, and a step that ends
its startup writes one event name first: `enter_failed` (it could not enter its folder), `socket_refused` (a socket it may
not replace: one that answers, is not this user's private socket, or changed while it was looked at), `bind_fallback` (the
bind needs the temporary folder, where it goes on), `bind_failed`, `record_failed` (its own start time could not be read or
written into the lock). Before it holds the lock nothing can be written: a daemon that never held it touches nothing (S5;
`s5_held_lock_without_socket_is_untouched` still finds no log), and a refused folder, lock file or log stays as it was found.
So a daemon that ends with nothing in its log ended before it could write there, and the log does not say which step: before
it held its lock (another process held it; its folder or lock file was refused; `flock` failed; its key never came, which
ends it before it opens the folder at all) or just after (its lock file had been replaced, or its log was refused). The
tests' `Daemon::ready` prints the exit status, the folder's names and the log when a daemon ends early, which narrow it down.
A daemon that takes a lock it first found busy writes nothing about it: every test that polls for readiness can meet that, and
an event for it would come and go in the event lists S6 and 153i's tests pin.

**Two more races the same loaded runs found.** Ten loaded runs of the file at the base commit (30 copies) failed twice, both
at a test's end and neither at the startup:
- `s2_...` lets go of its two connections and at once opens a third for its `shutdown`. The daemon accepts before it reads its
  peers, so it took the third while the two that had gone still held both places, and closed it without a challenge ("read:
  peer closed the connection" after 18 ms). A peer whose other end has closed now holds no place (`door::room`, with
  `os::closed`: `poll`'s hang-up, which reads nothing), whatever it sent last that the daemon has yet to read, so an app that
  writes its last frame and quits at once frees its place too (the lead's review: a peek saw the end only once every byte
  was read). A closed peer can send nothing more, so it can never prove itself; its last frames are still read, and each
  that leaves unproven still counts toward the pause. Peers that are still there keep the limit as before, whatever they have
  sent (S11). `s11_a_connection_that_has_closed_holds_no_place` stops the daemon (SIGSTOP) while it all happens, so it finds
  it together, as a loaded Mac makes it.
- `s9_failed_auth_...` asked for `shutdown` 150 ms after its terminal's `closed`. A closed terminal runs until its program has
  ended and the daemon has read the end of its output, so the daemon answered `busy` and kept running, as S9 asks. That was the
  test's setup, not the product: five tests now wait on the daemon's own list (`until_none_runs`) instead of a fixed pause.

**Closes that land late (the second round's loaded runs).** On this Mac a close does not always reach the other side at once,
and tests that counted on it at once failed under load; none of these failures was the daemon's doing. In the library's tests a
sibling test starts terminals through portable-pty, which forks, and a fork copies every descriptor of the process until the
child runs its own program, so an `flock` lasts, and a socket's end stays open, a moment after the test lets go: the first
round's `os::closed` test failed 6 of 10 runs beside those tests and passed 20 of 20 alone. In `tests/terminal_daemon.rs`,
where nothing forks, a daemon instrumented on 2 Dec found two connections the test had closed before its SIGCONT still open at
its first look, and closed within the same pass; and a lock the test had let go of was still held at once 4 times in 48 loaded
runs while `lsof` showed no process with the file open. So those tests now wait for a drop to land, with a bound, as the
product does (a successor tries every 10 ms for five seconds), and `s11_a_connection_that_has_closed_holds_no_place` starts
each case from a daemon that holds no peer and tries a refused case again, three times in all: a daemon that keeps a closed
peer's place is refused every time. The daemon cannot free a place for a close the Mac has not yet delivered; an app refused
for one goes on trying the daemon every 20 ms for five seconds (`Backend::reach`).

**Loaded runs of the whole file** (ten rounds of three copies side by side, with 18 busy loops on the Mac's 18 cores): at the
base commit 28 of 30 passed (the two races above); with this item's changes 30 of 30 passed. Decisions, receipts and
mutation checks are in `decisions/153l-daemon-startup.md`.

### What 295 changed

Three tests failed on CI's macOS runner on 2 Dec 2026 and passed on a re-run. Two were the tests' own (the local door's
closed-port check made one connect of 300 ms where its sibling waits for another test's forked program to let go of the
listener it holds a copy of; an empty daemon's SIGTERM check allowed three seconds and now allows thirty, still far
under the sixty at which a daemon that ignored the signal would idle out). The third was the product's.

**A terminal that macOS will not open at once.** The tombstones test's first open was refused at `openpty` and its message
named no number. With the number kept it read `openpty: Unknown error: -6 (os error -6)` every time under the same load,
with a few dozen of the process's 256 descriptors in use. -6 is XNU's `EREDRIVEOPEN`, a number the kernel uses inside
itself to say that an open must be done again after it raced another for the same terminal; under many opens and closes
at once it reaches a program instead. The next open went through every time it was tried. So `pty_open::open` makes the
open again, up to four tries in all, and both ways of starting a terminal use it: the helper's (`os.rs`) and the app's own
local start (`sessions.rs`). It matters to a person as much as to a test: a refused open makes the app's client mark its
connection to the helper dead (`client.rs`), and a shell, an editor or a local terminal opened on the Mac at the same moment
can race the helper's open. Any other error is given at once, since a limit of descriptors or of terminals is still there on
the next try and a longer wait would only hide it.

A refused start now says why: `openpty: Too many open files (os error 24)`, the step and the system's own words for the
number, which are the same text for everyone (a launch plan's words, which can be what a person typed, are still never
kept). portable-pty puts the number inside the text of `openpty`'s error and under filedescriptor's error for a failed dup,
where a plain downcast found none, so `pty_open::os_error` reads it from both. Nothing points to a limit of descriptors or of
terminals: the whole library suite held at most 149 descriptors here and some 60 terminals above the Mac's own, against
limits of 256 and 511. That is not proved for CI's run, which printed no number; the next refusal there will.

### What 267 built

Until this item a lane whose connection to the helper ended (a refusal the app could not attribute, a write that failed, a
timeout) showed "Running without history" for the rest of the launch, and its Stop worked again only after the next one
(153e's rule). Now the app reconnects in the same run and replays, for lanes. The code is `Client::on_end_once` and
`Backend::redial` in `term_daemon/client.rs`, and `ChatSessions::watch`, `reconnect_lanes` and `reattach` in
`agent_chat/daemon.rs`. Decisions are in [`decisions/267-daemon-reconnect.md`](decisions/267-daemon-reconnect.md).

- **When.** Each lane connection gets one hook, run by the thread that read it once the connection has ended and every lane and
  terminal on it heard so. A lane that hears the end then says it is reconnecting (`session.kept` with `reconnecting`), takes no
  input, and offers no Stop or Resume yet. A connection this app let go of on purpose (a quit, a reset) ends without the hook,
  so nothing reconnects then. A lane the helper let go of alone on a connection that still serves (its queue full) is not
  reconnected: it says it runs without history, as before.
- **Reaching the helper.** `Backend::redial` connects to a helper that is already running, with the saved switch on, by the
  same key and sockets as `existing`, trying for ten seconds with a backoff from 50 ms to 2 s. It never starts a helper and never
  hands one over: a helper that stopped took its lanes' history with it, and a new one would hold none of them. After Stop
  everything or a degraded helper's Restart (the backend reset) it reaches nothing, since the person ended what ran.
- **Taking a lane up again.** Each lane that heard the end is attached on the new connection under the id the page already has,
  with the page's own sink, through the same attach and replay as a page that comes back: its record by the helper's id, the
  same agent and folder, not one this app closed. Its replay numbers the events as they were numbered live, so the page drops
  what it already showed and takes what came while the connection was down, an ask included, once. A lane that ended meanwhile
  is attached all the same, so its replay and its exit reach the row. What the attach says is held until the lane is listed
  under the page's id on the new connection, so the replay's `session.live` never makes the row take an answer the dead lane
  would refuse (267b). On the page, what came while the connection was down (an ask, a turn end) also reaches this run's
  watchers once, a workflow step and a helper run among them; its notification stays skipped, as a replay's always is.
- **A second end.** A connection the reconnect made that ends too is dialed past: a lane whose reattach failed because its new
  connection ended stays lost, and the helper is reached again while the ten seconds last (267b).
- **What it never does.** It starts no agent and no terminal, and sends no agent a byte of input: an attach is a message to the
  helper, the fresh adapter's own start is not sent, and the replay rebuilds the adapter without writing (S3). Only acks, the
  page's credit for output read, go to the helper. A message the person typed while it reconnected stays theirs to send.
- **When it fails.** No helper within the ten seconds, a helper that no longer holds the lane, or an attach that fails: the lane
  says it runs without history, with its Stop and Resume, as every lane did before.

Terminals are not reconnected yet. A page's terminal still hears its connection's end as the program having ended, and its
program runs on in the helper for the next launch to take up. Taking one up again in the same run means drawing a fresh replay
over the screen the terminal already shows, which the page's terminal does not do yet.

## Safety rules

Each is pinned by a test that fails when the rule is broken, and each test is checked by removing the guard it names (the
mutation-check recipe).

| Rule | What it says | The test |
| --- | --- | --- |
| S1 | The daemon decides nothing and answers nothing: no adapter, dial, approval or card; no frame names an approval; it parses no agent message; input reaches a session only as bytes an authenticated, attached app sent | A test pins the whole list of frame types, so adding one fails until this document and the test change together; a peer that fails its proof sends `input` and nothing is written |
| S2 | While no app is attached nothing is allowed, approved or answered: nothing is written to any session, and an ask's request line is kept while the agent blocks | A stand-in agent asks and waits; the app detaches, time passes, the app attaches: zero bytes written to its standard input meanwhile, the ask shown once after |
| S3 | An ask settles once, in the app, through approval-core: a replayed request builds one card, never a second approval, and a replay never writes a reply | Replay the same lines twice into fresh adapters: one card with the agent's request id, no write; the answer reaches the stand-in once |
| S4 | Nothing listens on a network: the daemon opens only its Unix socket | The daemon's descriptors, listed with libproc (as `running.rs` reads sockets), hold no `AF_INET` or `AF_INET6` socket; a source test finds no `TcpListener`, `UdpSocket` or network `bind` in the daemon's modules |
| S5 | A stale, foreign or newer helper is refused: no proof, another user, or a key that does not match means no frame is sent and nothing is signalled; a protocol or manifest newer than known means no attach and no kill; a socket with no lock holder is removed and replaced only after a failed connect; a lock held with no answering socket is waited on, never replaced | One test for each state with a stand-in daemon: wrong key, wrong user's folder, newer protocol, stale socket file, held lock and no socket |
| S6 | Secrets stay in memory: an environment value passes through the daemon once and is zeroized, no screen or environment is written to disk, the log holds events only, `meta` holds nothing secret | A canary in the environment, the arguments and the output appears nowhere in the folder, the log or the daemon's standard error |
| S7 | Nothing starts that the allow-list does not name: the daemon runs only what an authenticated app sends, and the app builds each launch plan from `AGENTS`, `shell_argv` and the providers' rules; the page can name only what it names today | The existing allow-list and Providers tests, run against both backends |
| S8 | A close signals only that session's own process group, only after its pid and start time are checked, never a pid the daemon did not start or adopt, and never a sweep by terminal or name | A recycled pid is left alone; a session that exited is never signalled |
| S9 | Ending a person's work is a press, and never automatic: Stop everything, a degraded helper's restart and a foreign helper's stop each ask first with a card that names the count; a quit with Keep ends nothing; no health result, version mismatch, failed hand-over or lock confusion ends a session | Each of those automatic cases leaves every session running (a test for each); the card's states in the page's tests and a Playwright spec |
| S10 | A program gets only its own terminal or pipes: every other descriptor is close-on-exec, in the daemon and in a successor | A program started after a hand-over lists its descriptors and finds three |
| S11 | The limits hold: sessions, connections, frame size, retention, 3 s to prove; a claimed length is never allocated past them | Oversized and truncated frames, a flood of connections, a slow peer |
| S12 | The page is given no more than before: no path, key, frame or descriptor of the daemon reaches the webview; the commands it can call keep their names and arguments, and add only a read-only status and Stop everything (a script in the page can call every command, as the third review of 26 Nov found, so none may hand it more than it has today) | The page-facing command list is pinned, and each new command's result is checked to hold no path, key, frame or descriptor |
| S13 | During a hand-over the old daemon owns every session until the successor says `adopted`; a failed hand-over leaves it serving; neither side signals a session | A successor that dies at each step, and a manifest cut short: P still serves and nothing is signalled |

## Threat model

| # | Threat | What it could do | What stops it | What is left |
| --- | --- | --- | --- | --- |
| 1 | Another user on this Mac connects | Read or type into a terminal | A 0700 folder, 0600 socket, the peer's uid from the kernel, the key | Nothing: it cannot reach the socket |
| 2 | A program a lane runs (an npm script, a build, an agent's tool) is this user's too, and connects | Read other lanes' screens, type into their terminals, **answer another lane's waiting ask**, which today a pipe held only by the app prevents | The key it cannot read (keychain access list, prompt on any other program: **to verify**, risk 4), the proof before any frame, and on signed builds the code requirement on its audit token | A program that gets the person to allow the keychain prompt, or that runs the app's own program in a mode of its own (a mode that only does what the app's code does); an ad hoc build has no code check until signed |
| 3 | Something takes the socket's place (deletes it, binds first) | Receive what the person types | The app sends nothing before the daemon proves itself; a fake cannot, and the lock file's pid must be the socket's | It can stop the real daemon being reached, and the real daemon binds again; it can kill it, which any program of this user can |
| 4 | A stale daemon (older, from a moved app) | Run old code against new expectations | Hand-over replaces it; a moved app is the same program by key and signature | A daemon that will not hand over is told so, kept, and the update stays pending |
| 5 | A newer daemon (a downgrade) | An old app misreads it | A protocol or manifest not known is refused, never killed | The person updates this copy |
| 6 | A script in the page | Call every command the page can | No daemon path, key or frame reaches the page; the commands keep their names and arguments, and add only a read-only status and Stop everything | What a script could already do to a terminal it can write to, or close with `session_close_all`, today |
| 7 | Secrets in memory or on disk | Screens, environment and keys read later | In memory only, zeroized after use, no snapshot file, a log with events only, core files off (`RLIMIT_CORE` 0), and the hardened runtime the app is signed with (**to verify** that it stops a debugger of the same user) | A debugger with the entitlement, or root |
| 8 | A recycled pid | A signal to someone else's process | A process is named by pid and start time, as `running.rs` names one; the lock file and the socket's pid must agree | None known |
| 9 | A peer floods or lies about a length | Memory or the loop | Frame, connection, session and retention caps; 3 s to prove | The cost of a refused connection |
| 10 | The daemon crashes or is killed | The terminals end | Same as a crash of the app today; the app sees the end of the connection, marks them ended and falls back to Resume | Work in a terminal is lost, as today |
| 11 | A hand-over fails halfway | Lost sessions | The old daemon owns until `adopted`; a short window while descriptors move | A crash of P in that window ends the sessions |
| 12 | An agent left running with no app | A turn spends the person's plan | It runs only to its next ask, or until its output passes the 16 MiB a detached lane's history holds, when the helper stops reading it and it waits on its next write; the dial and every card are in the app; the quit card says it; no ceiling is needed for a lane (question 3) | A long turn with no tool use finishes, within that output |
| 13 | A program runs `manut --terminal-daemon --successor` by hand | Take the sessions | It needs the key (keychain), the one-time token and a live hand-over window; and it is the app's own code | A denial of service |
| 14 | The daemon's bootstrap cannot reach `trustd` | Terminals fail TLS checks | Below | Terminals that were started in that context stay broken until the person restarts them |
| 15 | A descriptor leaks to a child | A program reads another's terminal | Close-on-exec on everything but the program's own, set at receipt in a successor | A window between receipt and the flag (**to verify**) |

## How it fits item 108a's hidden machine

- **One app, one login item.** The daemon is not a second login item and starts nowhere by itself: with "Run as a machine" on,
  the app, started hidden at login, starts or adopts the daemon before its window would show. The machine's consent sheet
  gains one line: "Terminals and agents keep running while Manut AI restarts or updates." Machine mode turning off does not
  stop the daemon (it ends the way any daemon does: when it holds nothing).
- **What changes for a machine.** An update's restart no longer drops a machine's lanes: they are attached again when the app
  returns. Item 108's part 9 (update only "when no turn runs and no ask waits", "Now" stops those turns, "after the restart
  nothing resumes by itself") stays as it is for the first release of 153. A lane the daemon kept does not "resume" (it never
  stopped), and its first ask waits for a person. Relaxing part 9 is question 6.
- **Asks from a phone.** An ask is the machine's own approval-core request, settled by a passkey press, as now. While the app is
  down the phone cannot answer, and the lane waits: "nothing is allowed while it is closed". When the app returns the card is
  rebuilt (rule S3), and the notification for an ask must not be sent twice for the same request id (153i, `lib/askTold.ts`:
  see "What 153i built").
- **The open risk of 108a** (whether the page's socket and timers hold while the window is hidden) is unaffected, and if
  `link.ts` moves into the Rust shell it is still the app's shell, never the daemon, which holds no relay key, pairing, K,
  token or network.
- **A terminal from afar** (108f) is not kept: its sessions belong to their connection and close when it drops, as part 6
  says, so a restart closes them.
- **Status.** `machine_status` gains the helper's state and the number it keeps (153i, built), so the machines page can say
  "3 lanes kept" (today the terminals it keeps; lanes come with 153h). The resource panel and What keeps running read the daemon's list (above). The helper holds no power assertion
  (question 5): a machine keeps its own.
- **Order.** 153 does not block 108: 108a is merged and its hour hidden is independent. A machine's real value from 153 comes
  with 153g and 153h.

## What Paradev's trustd lesson means here

**What Paradev found** (the comments of `trustd-probe.ts`, `Server.ts` and the supervisor; none of it checked here). A
daemon whose Mach bootstrap cannot reach `com.apple.trustd` (they name an updater relaunch and a dead login-session port
after a logout and login) gives its terminals a broken platform certificate check: Go programs such as `gh` fail with
`x509: OSStatus -26276`, and headless Chromium aborts with `bootstrap_check_in error 141`. Node and `curl` do not show it,
since they bring their own TLS. `security verify-cert` on a certificate from the system bundle does show it (exit 0 when
trustd answers). The daemon probes once after it binds, with 3 s to run, treats an inconclusive probe as healthy so a flaky
probe never ends sessions, and says the result in `hello-ack`; the supervisor, if it can itself reach trustd, **kills** a
degraded daemon and starts a fresh one, losing its sessions, which it judges acceptable because their shells are broken
anyway.

**What it means for this app.** The programs a lane runs here include `gh` (the pull requests, 151 and 100), Codex and git,
so the same failure would break exactly what a person starts a lane for (**to verify** which of them use the platform
verifier). The rules, then:

1. **Start from a healthy context.** The daemon is started only by the attended app, which was started by LaunchServices (the
   updater's relaunch is `open -n -g`, read in Tauri 2.12.7), never by a login helper, a second login item, `ssh` or a
   system daemon. After an update the new app starts the successor, so the successor has the new app's bootstrap, not the old
   daemon's (a difference from Paradev, whose predecessor spawns its successor).
2. **Probe, and say.** After it binds the daemon probes trust once, in process if the same call fails the same way
   (`SecTrustEvaluateWithError` through `security-framework`, already a dependency; **to verify** it shows what `security
   verify-cert` shows) and otherwise with `security verify-cert` as Paradev does, bounded at 3 s, and reports `health` in
   `hello-ack`. Inconclusive means healthy.
3. **Never kill on it.** A degraded daemon with sessions is not ended by the app. Settings, Terminal and the Code page say
   "Terminals started before cannot reach Apple's certificate service, so tools such as gh and Codex fail their checks. New
   ones work in a fresh helper. Restart these 3?", and nothing ends without the press (S9). New terminals go to a fresh
   daemon, started by the attended app, only after the person chose Restart or the degraded one holds nothing.
4. **After a logout and login** the old daemon's context is dead; sessions are not promised across one (what the daemon does
   at logout is **to verify**), and when its terminals are still there the same card applies.

## The phases

The rows are in the form `docs/plan.md` uses, for the lead to paste. Each is one helper's work, with its own tests, and the
daemon stays behind the switch (off) until 153j.

| Status | Item | Needs | Model |
| --- | --- | --- | --- |
| proposed | 153a. The spike, on a scratch bundle outside the repository (ad hoc signed, background only, opened with `open`), no window, no prompt: does a child started in its own session survive the app's quit and a `open -n -g` relaunch; does it keep running and start programs after its bundle is swapped with `renamex_np` and the old one deleted, and what `proc_pidpath` says of it; does a keychain item made by one ad hoc build read without a prompt by the next; a pseudo-terminal master passed to a second process after the first exits is already checked. Ends in a dated note added to this document. If a child does not survive, the daemon becomes a LaunchAgent (`SMAppService.agent`, macOS 13, to verify) and 153d is redrawn | 153 | Opus |
| proposed | 153b. The protocol and the pure parts, no process: frames of `[u32 total][u32 json][JSON][tail]` (1 MiB), the message set, the mutual HMAC proof over `sha2` (RFC 4231's vectors), the ring, the session and manifest records with versions, golden fixtures. `src-tauri/src/term_daemon/` | 153 | Sonnet |
| proposed | 153c. Screens and modes: lift and port Paradev's `TerminalModes` and `ControlSequenceScanner` to Rust with their tests (credited in `CREDITS.md`), a snapshot compatible with `leaked-input-modes.ts`, the mode preamble, the cut of the ring at a line, and the page's attach (preamble, replay, the size nudge) over `park.ts`'s extras | 153b | Sonnet |
| proposed | 153d. The process and its door, no sessions: `--terminal-daemon` in `main.rs`, the folder, lock and socket checks, the umask bind, the path rule and fallback, the peer's user and audit token read through `computer::hub`'s `Peers`, the key from the app on standard input, the mutual proof, the limits, the log, the idle exit, `daemon_status` read only, the switch file; real-binary tests in `tests/terminal_daemon.rs` for rules S1, S4, S5, S6 and S11 | 153a, 153b | Opus |
| proposed | 153e. Terminals in the daemon: the `kqueue` loop, a backend of `Sessions` for it, `open`, `input`, `resize`, `close`, `attach`, `detach`, `ack`, `foreground` (what `fg.rs` and `codex_conversation` read from the master the app no longer holds), tombstones, `keep`, end-to-end credit, the 30 s rule, `running.rs` roots from the list, the fall back to the local backend; the existing allow-list tests run against both backends (S7, S8, S10) | 153c, 153d | Opus |
| proposed | 153f. The page: `reset()` adopts kept terminals (`chat_close_all` stays until 153h), the resume snapshot's daemon ids, the session the page does not know, the quit card (Ask, Keep, Stop) through `ExitRequested`, Settings, Terminal's switch and helper block, Stop everything behind its card (S9, S12), the rows' "kept while closed" line, all four dictionaries, the mock host's `adopt`, Playwright specs | 153e | Sonnet |
| proposed | 153g. The hand-over across an update: `prepare_handover` and `takeover`, the successor started by the new app, the manifest, `SCM_RIGHTS` in batches of 64, adoption by pid and start time, the close-on-exec and blocking-mode steps, the failure rules and the version policy, golden manifests and a hand-over from the previous release's fixture (S5, S13) | 153e | Opus |
| proposed | 153h. Lanes in the daemon: the pipes kind, the retention and block rules, the replay through a fresh adapter that writes nothing, the ask rebuilt once, Resume as the fallback (idle: resume; mid-turn: Running without history with Stop and Resume), Claude Code and Codex first, then pi, oh-my-pi and the ACP agents, each after its adapter is read; a stand-in agent test for S2 and S3 | 153g | Opus |
| proposed | 153i. Health and the machine: the trust probe and `health` in `hello-ack`, the degraded card, `machine_status`'s helper field, 108a's consent line, the notify rules once for each request id, 108's update rule left as it is | 153e | Sonnet |
| proposed | 153j. Hardening and the owner's check: the code requirement on a peer's audit token on signed builds (`SecCode`), the keychain's access list, the App Translocation case, the privacy prompt's name, the helper's name in Activity Monitor, a logout, and a real hand-over across two builds on the nightly channel (steps for the owner); then the switch is on by default | 153g, a signed build | Opus, with the owner |

**Left for later.** Checkpoints at idle moments so a long lane's retention is small; a LaunchAgent-owned helper started at
login (`SMAppService.agent`), which would also let a machine keep its lanes with no app; previews kept; an exact screen;
Linux's `.deb`; relaxing item 108's update rule.

## Open questions for the owner

**Answered on 30 Nov 2026: all ten as recommended** (`docs/decisions/2026-11-30-owner-answers.md`).

1. **Quit.** When the person quits with things running: ask, keep, or stop? *Recommend:* ask (a card, with the line that
   asks still wait for them), a setting to make it Keep or Stop for good; an update never asks and always keeps.
2. **The first release's reach.** Are lanes mid-turn kept, or only idle lanes and terminals? *Recommend:* mid-turn lanes are
   the point, so keep them, with Resume as the fallback, and build terminals first (153e, 153g) and lanes after (153h).
3. **How long.** How long may kept things run with no app? *Recommend:* no ceiling for terminals (as with tmux) and none for
   lanes (a lane stops itself at its next ask); the quit card says what keeps running, Settings shows it, and the daemon
   ends when it holds nothing. A "stop after N hours" setting can come if people ask.
4. **Previews.** Is a lane's preview (the dev server the pane runs) kept across a quit? *Recommend:* not in the first version.
   A dev server a person starts in a terminal is kept like any terminal program.
5. **Awake.** Should the helper keep the Mac awake while kept things work, as `power.rs` does for the open app? *Recommend:* no
   in the first version. The quit card says an idle Mac sleeps and sleeping pauses everything; a machine (app open) keeps
   its own assertion as now.
6. **Updates on a machine.** Once hand-over works, should item 108's part 9 stop waiting for "no turn runs and no ask waits"?
   *Recommend:* keep the rule through the first release of 153 and relax it only after the owner has seen a real hand-over
   across two signed builds (153j).
7. **Signing.** The code check on a peer and the keychain's access list rest on a Developer ID build (the organization's Apple
   account; its Team ID is needed in 153j). May the daemon be built and merged behind a switch that stays off until the first
   signed release? *Recommend:* yes, as 103a and 108a were.
8. **Exact screens.** Restore a screen exactly, with a terminal emulator in the daemon, rather than a replay and modes?
   *Recommend:* no for the first version (a new crate, and every byte parsed twice); Paradev ships the replay and modes, and
   the owner's real check in 153j says whether full-screen programs come back well enough.
9. **Where it runs.** macOS only first, with Linux's `.deb` later and the AppImage, Windows and the App Store edition keeping
   today's behaviour? *Recommend:* yes.
10. **Its name.** In Activity Monitor the helper is `manut`, like the app, because it is the same file; a second name would
    need a second signed file. *Recommend:* accept `manut`, name it in Settings, and revisit if people are confused.

## What was checked, and what was not

**Checked on this Mac on 29 Nov 2026** (macOS 27.2.1, Apple silicon), with scratch Python programs in a temporary folder
outside the repository, run once and left there:

- A pseudo-terminal master passed with `SCM_RIGHTS` to another process is usable: it read the child's output, wrote input
  (echo came back) and took `TIOCSWINSZ` and `TIOCGWINSZ`. After the sending process exited, the child was alive with
  parent 1 (launchd) and went on working through the passed master.
- `LOCAL_PEERPID`, `LOCAL_PEERCRED` (the uid) and `LOCAL_PEERTOKEN` (32 bytes, with the uid and pid) work on an accepted
  Unix socket connection. `umask(0o177)` around `bind` makes the socket 0600 with no wider moment, in a 0700 folder.
- One `SCM_RIGHTS` message carried 254 descriptors; 255 or more failed with `EINVAL`. A socket path of 103 characters binds;
  104 or more fail with "AF_UNIX path too long" (`sun_path[104]` and the `LOCAL_PEER*` constants are in the SDK's
  `sys/un.h`). `$TMPDIR` here is 49 characters.

**Checked in source** (read, not run): Tauri 2.12.7 `app.rs` (`restart` skips the events on the main thread, `request_restart`
does not, `prevent_exit` is ignored for a restart) and `process.rs` (`open -n -g` on macOS); `tauri-plugin-process` 2.4.0
(`restart` calls `request_restart`); `tauri-plugin-updater` 2.14.1 `updater.rs` (the macOS install swaps the bundle's
directory); `portable-pty` 0.9.0 `unix.rs` (the master has `as_raw_fd`, no constructor from a descriptor, and its
descriptors are close-on-exec); `security-framework` 3.7.0 `os/macos/code_signing.rs` (`SecCode` with an audit token); this
repository's `sessions.rs`, `agent_chat/live.rs`, `lib.rs`, `main.rs`, `tray.rs`, `running.rs`, `term_history.rs`,
`computer/hub.rs`, `threads_mcp/door.rs`, `remote_keys.rs`, `power.rs`, `resumeBoot.ts`, `resume.ts`, `host.tauri.ts`,
`sessions/term/park.ts` and `leaked-input-modes.ts`; Paradev as above.

**To verify** (nothing below was checked; each is marked where it is used):

- A child started in its own session survives the app's quit and the updater's relaunch when the app was opened by
  LaunchServices (risk 1), and the daemon shows no Dock icon.
- A daemon whose bundle was swapped and deleted keeps running and starts programs, and what `proc_pidpath` reports for it
  (risk 2).
- The privacy prompt's name and whether a grant to Manut AI covers a program the daemon runs (risk 3).
- The keychain item's access list for the next ad hoc and signed build, with no prompt in a process with no window (risk 4).
- The `SecRequirement` string with the owner's Team ID, and a peer that runs the app's own program by hand.
- Whether `gh`, Codex, git over HTTPS and Chromium break with a degraded bootstrap as Paradev records, and whether an
  in-process `SecTrustEvaluateWithError` shows it as `security verify-cert` does (risk 5).
- Command+Q and the tray's `app.exit(0)` reaching `ExitRequested` with `prevent_exit` honoured, in this app.
- Removal of old files from `$TMPDIR` for a socket, App Translocation, and what a logout does to the daemon.
- `kqueue` readiness on a pseudo-terminal master here, and `NOTE_EXITSTATUS` for a process that is not a child.
- Whether a resize to one column less and back makes Claude Code's and Codex's TUIs repaint.
- Whether Claude Code, Codex and the ACP agents wait indefinitely on a request with their standard input open.
- The shared blocking-mode flag across a hand-over, and the window before close-on-exec at receipt.
- Whether the App Store edition's sandbox also refuses a daemon.
- The soft file limit a process started this way can reach.
