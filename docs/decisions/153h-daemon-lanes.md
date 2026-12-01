# Item 153h: lanes in the terminal daemon

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 1 Dec 2026 | One lane's refusal never ends every kept lane: in the helper, an input to a lane whose queue is full detaches that lane alone (its queue emptied, `detach` told to its app), an input that races its agent's exit is dropped, and a late `ack` for a session the app no longer holds is dropped. A detached app's input is still refused, as the S2 test pins | The lead's review, should-fix 2. The app cannot check the queue's room itself: nothing tells it how much of a lane's queue its agent has read, so a check before sending can only bound one input (8 MiB, which it does), not the queue. An error names no request, so the app fails the whole connection on one; a per-lane answer the protocol already has (`detach`, `exit`) keeps the others | Claude (train 18) | Return `Busy` and `Refused` again in `Terminals::apply` |
| 1 Dec 2026 | A start of a session the page saved as kept (`daemonKept`), and the page coming back to one, must reach the helper: `chat_start` gains an optional `kept`, and when the helper cannot be asked `start_lane_with` refuses with `kept lane unreachable` and starts nothing. The row stays paused, keeps its flag and says "The helper that keeps its program could not be reached, so nothing was started. Resume asks it again." A lane is reached through `Backend::get_existing`, so a degraded helper (153i) hands its lanes back. Stop is not offered for an unreachable lane: nothing can reach it to stop it | The lead's review of 153h, blocker: with `Backend::get()` empty (a refused hand-over, two failed starts, the switch off) `try_attach_lane` returned nothing and the start fell through to a local spawn, a second agent beside a kept one on the same conversation; the page also cleared `daemonKept` before a Resume, so nothing could tell. `get()` also hands a degraded helper nothing new, which was the same fall-through for 153i's degraded helper | Claude (train 18) | Drop `kept` from `chat_start` and `must_reach` from `try_attach_lane` |
| 1 Dec 2026 | 153h merges in train 17 with its review's one blocker open, because only the switch reaches it and nothing can turn the switch on yet: a start for a lane the daemon keeps could fall through to a local spawn when the daemon cannot be reached, a second agent beside a kept one. Train 18, whose Settings (153f) is the first that can turn the switch on, fixes it with the review's S9 point (Claude's idle proof ignored its queued messages) before it merges | Train 16's items needed 153h's two fixes to pass CI, and the review confirmed that with the switch off nothing a person sees changes; holding 153h back would have held five items | Claude Opus (lead) | Revert the train 17 merge's 153h parent |
| 1 Dec 2026 | A program (terminal or lane) that ended before the daemon read its start time still opens, already reaped, with the time just before its spawn standing for its start; any other unreadable start time still refuses the open | The kernel no longer describes an ended, unreaped child, so a one-line program's open was refused (153e's tombstone test, CI run 46568674192), and a lane whose agent fails at once would have lost its error to a bare refusal. A reaped identity is never signalled, and a live program never gets a guessed identity a later Stop would not match | Claude | `started_or_ended` in `term_daemon/os.rs` |
| 1 Dec 2026 | The native client follows a read that made progress at once and waits 2 ms only after one that found nothing; the tests' in-process stand-in daemon takes every whole frame and writes until the socket is full before it waits; 153e's credit test waits up to 30 s | A read takes one 8 KiB chunk, so a 64 KiB frame cost sixteen waits and a 16 MiB lane replay seconds even on an idle Mac. 153e's `socket_receipt_is_not_page_credit_and_page_ack_releases_the_program` missed its 10 s on CI's macOS runner in runs 46551037197 and 46563913980 | Claude | The `held` comparison in `client.rs`'s read loop and `test_client` in `terminals.rs` |
| 1 Dec 2026 | The page registers a kept lane's ask with approval-core only when it offers a choice approval-core knows | approval-core holds no request without an option, so registering first made such an ask one nobody could settle. Claude Code and Codex always send known choices, so today this changes nothing; such an ask keeps the adapter's own once-only answer | Claude | The early return in `DaemonLaneAsks.observe` |
| 1 Dec 2026 | A daemon lane's start gets the same one `session.note` (the files its agent was told) as a local chat | The daemon path returned before the note, so a lane in the daemon silently lost it. The note is the app's own line, not the agent's, so a replay never repeats it | Claude | `ChatSessions::remote_note` and its call in `start_agent_fork_for_lane` |
| 1 Dec 2026 | An input that cannot reach the daemon leaves the lane "Running without history" and emits none of that input's events | The adapter already took the input, so it expects what the agent never got; showing a started turn would be false. Nothing is retried by itself, and a later attach rebuilds from the daemon's tape, which never holds the unsent input | Claude | `remote_input`'s failure branch in `agent_chat/daemon.rs` |
| 1 Dec 2026 | A lane attach waits up to 60 s for its reply, other requests 5 s as before | The reply follows the replay through a fresh adapter on the reading thread, and up to 16 MiB can take longer than 5 s; a timeout marks the whole connection dead | Claude | `LANE_ATTACH_WAIT` in `term_daemon/client.rs` |
| 1 Dec 2026 | A detached lane the daemon does not read (its history is full, or no longer reaches back) is reaped on its exit alone | It never sees end of file, so it stayed listed as running, a zombie that also kept the daemon from its idle exit. Nothing would read that output | Claude | The `unread` condition before the reap in `terminals.rs` `tick` |
| 1 Dec 2026 | A descriptor is watched only when the next pass reads or writes it; a lane's standard error is not watched while its app's credit holds it back | The registrations are one-shot and re-added every pass, so a readable standard error the pass never read woke the loop at once, a spin at full speed | Claude | `Terminals::descriptors` and `Program::watches` |
| 1 Dec 2026 | Any start of a session whose Claude Code or Codex lane still runs in the daemon hands that lane back; only an adoption-only start may attach one that ended, to show its exit. Restart and Resume clear the session's ended records and pass over lanes this app closed | The daemon kept an ended lane's record, and the earlier check refused every start while any record existed, so Restart after an exit and the "Running without history" Resume always failed with the real host (the mock hid it). A refusal of a running lane stays: it is someone's work | Claude | `free_lane_key`, `lane_records` and `try_attach_lane`'s `ended_too` in `agent_chat/daemon.rs`; `closed_lanes` in `live.rs` |
| 1 Dec 2026 | A lane without a whole history takes no input through its adapter, a Stop of its turn included, in the shell and on the page; only its Stop and Resume buttons, which close the process, act on it. Replaces turning an Interrupt into a close | The adapter's turn, asks and request numbers are unknown there. An automatic Interrupt (a budget, an update's "Now") must never end the process | Claude | `remote_input` and the page's `input` guard |
| 1 Dec 2026 | An unsent read the app asks the agent (its context or settings) no longer leaves a lane without history; any other unsent write still does | The agent never waits for those reads. Before, every turn that ended while the app was closed came back through Resume, and the answer the agent gave meanwhile never reached the chat. A reply the agent waits for is never sent by a replay (rule S3) | Claude | The `missing` and `idle` lines of `State::replay` |
| 1 Dec 2026 | A tape keeps a picture's path and type, never its bytes | Picture bytes only ever go into the agent's write, which a replay drops; with them a single screenshot passed the tape's limit and was refused | Claude | `SavedPicture` in `agent_chat/daemon.rs` |
| 1 Dec 2026 | A lane's input may span several frames of at most 512 KiB, its tape entry the last frame's last bytes; a lane's queue holds 16 MiB (a terminal's 256 KiB); the app refuses a logical input over 8 MiB, or an entry over 1 MiB less 4 KiB, before anything is sent. Bytes of an input reaching the agent before the frame with its entry finished make the history incomplete at a detach | A pasted picture, or Claude Code's echo of a large tool input in an approval, passed the 256 KiB cap; the daemon's refusal has no request id, so it ended the whole connection and stranded the lane. Each frame still fits the 1 MiB frame cap | Claude | `LANE_PART`, `LANE_INPUT_MAX`, `LANE_TAPE_MAX` in `client.rs`; `LANE_INPUT_BYTES` and `uncommitted` in `terminals.rs` |
| 1 Dec 2026 | An input's tape entry travels as the frame's last bytes, counted by `tape` (left out at zero), not as a JSON array. Replaces the row on reusing v1's frames for the `input` message | The array cost about four bytes of frame per byte of tape. Terminal frames and every golden fixture stay byte for byte as they were; nothing of v1 has been released | Claude | `Message::Input` in `messages.rs` and its tail check |
| 1 Dec 2026 | Adopt only a saved kept lane with its exact page session key, agent and folder; an automatic adoption is forbidden from spawning a replacement | A lost or refused daemon cannot justify starting duplicate work. The disabled switch preserves the existing paused Resume path | Codex, for the lead | Remove the optional adoption-only path from `chat_start` and the saved kept marker |
| 1 Dec 2026 | Move plain Claude Code and Codex lanes first; keep computer-enabled Claude, oh-my-pi, ACP and custom agents local, and preserve pi/OmO's existing start refusal | The first two have deterministic bare factories and reconstruction tests. A computer room belongs to the app. The other audited adapters need their own construction/configuration replay proof before changing backend | Codex, for the lead | Extend the audited app-side factory and tests, without changing `NO_ASKS` |
| 1 Dec 2026 | Keep an opaque reconstruction tape, capped at 16 MiB, in addition to stdout's 16 MiB prefix and stderr's 8 KiB tail | Stdout alone cannot reconstruct input-dependent request numbering, queued messages or an answered ask whose tool has not finished. The daemon frames opaque app bytes and interprets no agent message. Tape exhaustion means incomplete history | Codex, for the lead | Replace the tape with a versioned app checkpoint that proves the same state |
| 1 Dec 2026 | Commit an input's tape entry only after its complete stdin chunk is written, and invalidate reconstruction if detach discards a partially written chunk | Recording queued but unsent approval answers would hide an ask the agent is still waiting on. A partial line cannot be reconstructed as a complete action | Codex, for the lead | Change `PendingInput` commit and detach invariants with equivalent regression tests |
| 1 Dec 2026 | Reuse v1's existing input/output/retained frames and descriptor slots; optional reconstruction lengths are omitted for terminals | No new message type or approval channel enters the daemon. Previous terminal fixtures remain byte-compatible; lanes transfer stdin, stdout and stderr in fixed order | Codex, for the lead | Version the wire layout if an incompatible released lane format is introduced |

## Adapter audit

Read `agent_chat/claude.rs`, `codex.rs`, `pi.rs`, `live.rs`, and `acp_chat.rs` before deciding eligibility.
Claude writes initialization, context/settings queries and unsupported-request replies from output processing. Its pending
asks, queue and rewind mapping also depend on app inputs. Codex's numeric response IDs need the input-driven `calls`
map and sequence, as do steer/revert responses. A fresh bare adapter therefore needs the ordered typed inputs at their
stdout offsets, and evidence that generated automatic writes finished before detach. Replay calls the same adapter
methods and discards every `Step.write`, including `start()`. It exposes only still-pending asks.

What each adapter writes by itself, read again on 1 Dec 2026 (Claude): Claude Code's `initialize` at its start; on
that answer `get_settings` (when its model offers efforts) and `get_context_usage`; `get_settings` after an effort
answer; `get_context_usage` after each `result`; and an error reply to any control request but `can_use_tool` (hooks,
MCP messages). The first group are the app's own reads, which the agent never waits for. Codex's are its start-up
calls (`initialize`, `initialized`, `thread/start` or `resume` or `fork`, `model/list`, `skills/list`), a new
`thread/start` when a resume finds no conversation, `turn/start` for messages queued before the thread opened, an
empty answer to a question with no questions, and an error reply to any other server request. None of Codex's is a
read only, so any of them left unsent leaves a lane without history.

The pi adapter also serves oh-my-pi. Startup queries, statistics and editor cancellation write automatically; its
construction/queue reconstruction has not received an integration proof here. ACP's initialize/new/load/resume,
permission-mode corrections, calls and prompt IDs likewise require an exact construction record, including approved MCP
configuration. These agents remain local. pi and OmO remain barred by `sessions::NO_ASKS`, independently of daemon support.
`computer::Tap` and `UsageTap` must never run during replay: the former can inspect/capture controls and the latter writes
usage files. Computer lanes stay local; daemon lanes use bare adapters.

## Review focus

Read `term_daemon/history.rs`, `os/pipes.rs`, `terminals.rs` and `agent_chat/daemon.rs` together: complete stdin writes,
opaque tape ordering, dropped partial inputs, replay reply suppression, stable event/request identity, and the distinction
between proven idle and uncertain work are the central safety boundaries. Read the page's `daemonLaneAsks.ts` and
`sessions.ts` next for core settlement, replay side-effect suppression and explicit fallback controls. Then
`free_lane_key` and `try_attach_lane` for which daemon record a start may clear, skip or hand back.

## Verification

Run by Claude on the owner's M5 Max (18 cores), 1 Dec 2026, with
`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153h CARGO_BUILD_JOBS=8`:

- `cargo test --locked --lib -- term_daemon agent_chat::daemon`: 91 passed, plus the 8 subprocess-isolated tests each
  passing in its own process.
- `cargo test --locked --lib -- term_daemon agent_chat sessions`: 351 passed, 8 ignored (the isolated ones' parents).
- `cargo test --locked --test terminal_daemon`: 36 passed. One earlier run, started straight after the library tests,
  failed `s9_failed_auth_newer_version_and_shutdown_busy_leave_kept_session_running` on a 35 s read; it passed alone
  three times and in the whole file again, and no stand-in process was left over.
- The whole suite, `cargo test --locked -- --skip keychain`: see the report (the keychain tests are CI's).
- `vitest run src/sessions/daemonLanes.test.tsx`: 13 passed; `vitest run src/sessions src/app`: 107 files, 1468 tests passed (before the last test was added); `vitest run src/i18n src/app/resume`: 6 files, 65 passed.
- Playwright `e2e/daemon-lanes.spec.ts`: 2 passed; `e2e/resume.spec.ts`: 3 passed, 6 skipped by the spec. `pnpm typecheck`: every package done, the desktop's exit 0.

Mutation checks, each applied to a copy, run, and the file restored byte for byte (`cmp`):

- **M-S2, "detach keeps the queue":** the three lines of `Terminal::detach` that clear the input queue removed.
  `s2_an_answer_queued_behind_a_full_pipe_never_reaches_the_agent_after_detach_or_a_new_attach` failed: "a queued input
  outlived its app" (the earlier app's answer reached the stand-in once a new app attached).
- **M-S3a, "adoption writes its start":** `try_attach_lane` sent the fresh adapter's `start()` write, as a new start
  would. `s2_s3_standin_waits_with_zero_bytes_while_detached_and_two_fresh_replays_answer_once` failed: "S3: a replay
  wrote to the agent".
- **M-S3b, "replay keeps settled asks":** the replay's filter against the adapter's open requests removed.
  `replayed_settled_asks_do_not_return_even_when_their_tool_is_still_running` failed (the answered request came back as
  a card).
