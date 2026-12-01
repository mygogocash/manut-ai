# Item 153d: the terminal daemon process and its door

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 30 Nov 2026 | Preserve only the canonical TMPDIR when spawning the helper | Clearing TMPDIR made the daemon choose a different fallback from the app. A real-binary test runs a driver with its own temporary root, then verifies posix_spawn puts the socket in that same root without inheriting other values | Codex, for the lead | Change fallback selection and the spawn environment together, preserving the scoped fallback test |
| 30 Nov 2026 | Leave the native spawn primitive unused, and keep the switch off by default until the signed release; no page switch writer or app startup call is added | Keeps 153d to the process and its door, with sessions in 153e and signed identity in 153j; follows the owner's 30 Nov answers | Codex, for the lead | Add the app backend and switch UI in their planned items after their gates |
| 30 Nov 2026 | Use the standard anonymous pipe, whose ends are close-on-exec before exposure; record Darwin's remaining pipe/flag setup window as a condition on the future app integration | The SDK has no pipe2 or SOCK_CLOEXEC, and installed Rust 1.100.1 itself uses pipe followed by two close-on-exec calls. The dormant spawn function must not be wired into concurrent app process creation until that window is coordinated | Codex, for the lead | Coordinate app child creation in 153e, or redesign key bootstrap before calling spawn |
| 30 Nov 2026 | Start the same manut binary with posix_spawn, SETSID and CLOEXEC_DEFAULT, only the checked TMPDIR in its environment and a 32-byte key on a pipe; refuse a regular-file or terminal stdin | The 153a spike saw fork fail during AppKit startup. The daemon never reads a keychain, credential file, argument or environment variable for its key | Codex, for the lead | Change os::spawn and os::key together, preserving the stdin-only secret boundary and the real-binary tests |
| 30 Nov 2026 | Keep one kqueue loop, two connections, an absolute three-second proof deadline, five-failure 60-second pause, exact frame allocation and 60-second detached idle exit | Bounds unauthenticated work while preserving a quiet authenticated app's attachment; no session or program support is introduced early | Codex, for the lead | Adjust named constants and deadline/cap tests with the design table |
| 30 Nov 2026 | Authenticate with daemon challenge, client challenge, daemon proof, client proof, hello and hello-ack; reject session type tags before typed decoding | The client must learn the daemon holds the key before sending its own proof or any command. The whole exchange uses 153b's unchanged message set and HMAC transcript | Codex, for the lead | Version the wire contract if changing the transcript, and update the golden fixtures and S1 tests |
| 30 Nov 2026 | Extend computer::hub::Peers with a default-denying socket identity read; cross-check LOCAL_PEERCRED, peer pid and audit-token uid/pid, then pin that identity across every exchange | Reuses the kernel identity boundary and stand-in pattern without relying on a path that an update deletes. Signed code requirements wait for 153j and the owner's Team ID | Codex, for the lead | Change the Peers extension and its unit/binary tests; never substitute an executable path for daemon identity |
| 30 Nov 2026 | Walk directories with openat/no-follow, anchor file operations to the directory fd, and refuse unsafe owners, modes, file types and link counts without chmod or repair | Existing computer and MCP socket helpers do not enforce these daemon-specific ownership and stale-lock requirements; no outside module is copied | Codex, for the lead | Replace the filesystem boundary only with equivalent inode, ownership and link tests |
| 30 Nov 2026 | Probe a stale socket only after obtaining the lock; replace it only after ECONNREFUSED and an inode recheck; wait five seconds for a valid held lock whose socket is not ready | An answering foreign socket or another process's lock never grants replacement or signalling authority. Incomplete lock metadata is refused and must be retried by the future startup caller | Codex, for the lead | Change stale/connect/held together and retain every S5 case |
| 30 Nov 2026 | Bind under umask 0177 in the anchored directory; use the checked canonical temp fallback only for a path over 103 bytes or an initial bind's EINVAL/EOPNOTSUPP | Ensures mode 0600 at creation and avoids broad fallback after a later serving error. A five-second check rebinds a deleted socket without removing a replacement | Codex, for the lead | Change os::bind, the scoped BindFallback marker, and fallback/rebind tests together |
| 30 Nov 2026 | Add only the read-only daemon_status command, with enabled/state/version/sessions, and a bounded fail-off switch reader | No path, key or wire operation reaches the page. Status creates nothing, connects nowhere and accesses no keychain; running is metadata state rather than a health claim | Codex, for the lead | Extend the page contract deliberately in 153f/153i with S12 checks |

## Verification

All commands ran from the worktree root. Rust commands used
`CARGO_BUILD_JOBS=12 CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-153d"` and
`--manifest-path apps/desktop/src-tauri/Cargo.toml`. No dependency, lockfile, plan, handoff, backlog or brief changed.
No commit, fetch, merge, push, browser spec or app window was invoked.

| Command | Result | Receipt |
| --- | --- | --- |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --test terminal_daemon` | PASS | 29 passed, 0 failed, including the real 60-second idle exit, signal cleanup, two-peer flood, socket rebind, log rotation, stdin-only key and own-session posix_spawn |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib term_daemon::` | PASS | 27 passed, 0 failed: 153b's 23 tests and four new boundary tests |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib computer::hub::tests::` | PASS | 8 passed, 0 failed |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` | FAIL outside this item | 1,430 passed, 24 failed, 19 ignored; all 27 daemon module tests pass. Cargo stops at the failed library suite, so later integration targets/doctests do not run in this invocation |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS | All 23 workspace scripts completed |
| `rustfmt --check --edition 2021 apps/desktop/src-tauri/src/term_daemon/mod.rs apps/desktop/src-tauri/tests/terminal_daemon.rs apps/desktop/src-tauri/src/main.rs` | PASS | New daemon code and tests, and the binary entry point; existing hub/lib formatting was preserved |
| `git diff --check` | PASS | No whitespace errors |

Verification exposed a Darwin test-helper race: changing a socket timeout after its peer closes can return EINVAL.
Closure checks now use nonblocking reads with a bounded deadline, and any received byte fails the assertion. This
also removes the flood test's old error-to-zero fallback. S1 and the connection-cap mutant were rechecked against
the stronger helper after this change. The final binary run includes the unused-directory-field cleanup and the TMPDIR-only launch correction.

A fresh read-only reviewer checked the kernel peer boundary, held lock, stdin key, bind and cleanup. The reviewer found
and the implementation corrected: geometric incoming Vec growth past the frame cap; a FIFO switch that could block;
raw inheritable spawn-pipe descriptors; accidental expiry of a quiet attached app; and fallback catching errors beyond
initial bind. The second review found no new actionable issue. The remaining Darwin pipe-creation race is explicitly
recorded above as a condition on 153e before the dormant launch function is wired in.

The sandbox refused `pgrep` process enumeration (`sysmond service not found`); this helper ran one Cargo process at a
time using the dedicated 153d target directory. Browser/window tests were SKIPPED by the brief. Signed Team ID checks,
keychain access across signed releases and LaunchServices survival were SKIPPED: they require the owner's signed build
and 153j. The socket/binary behavior, descriptor families and own process session were checked for real here.

## Mutation checks

Each mutant is a temporary production-source edit, with the original bytes restored in a Python `finally` block
before the next mutation. Tests and assertions were never changed. Every mutant compiled and failed its intended
assertion with exit 101. The frame mutant runs the bounded capacity test using a 1 MiB plus one claim, rather than
attempting to allocate a malicious 4 GiB claim.

The command prefix for every row is
`cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml`, with the environment above.

| Mutant | Guard removed or broken | Command suffix | Observed failure |
| --- | --- | --- | --- |
| S1-AcceptAnyPeerProof | Bypass the constant-time MAC mismatch rejection in proof::verify | `--test terminal_daemon s1_failed_proof_then_hello_and_input_writes_nothing -- --exact` | A bad proof reaches hello and produces bytes, violating the no-answer assertion |
| S4-OpenNetworkListener | Add a live loopback TcpListener to the daemon's serving scope | `--test terminal_daemon s4_` | Both the libproc family inspection and the daemon-module source guard fail |
| S5-IgnoreHeldLock | Skip the daemon's exclusive flock acquisition/rejection | `--test terminal_daemon s5_held_lock_without_socket_is_untouched -- --exact` | A second daemon stays alive under another holder's lock instead of refusing it |
| S5-UnlinkWithoutFailedConnect | Unconditionally remove an existing socket instead of requiring a failed connect | `--test terminal_daemon s5_answering_socket_without_lock_is_never_replaced_or_sent_a_frame -- --exact` | A daemon replaces a live stand-in socket and stays alive |
| S6-PersistRawFrame | Write the incoming frame to a file before tag validation | `--test terminal_daemon s6_environment_arguments_output_and_key_never_reach_disk_or_stderr -- --exact` | The folder scan finds the synthetic launch/output canary |
| S11-ExtendProofDeadline | Change the proof allowance from three to thirty seconds | `--test terminal_daemon s11_three_seconds_is_an_absolute_proof_deadline -- --exact` | The dripping peer is still open past the test's deadline |
| S11-AdmitThirdConnection | Raise the connection cap from two to three | `--test terminal_daemon s11_two_pending_peers_reject_a_flood_then_release_capacity -- --exact` | The first excess connection receives a challenge |
| S11-UnboundedClaimedFrame | Remove frame_length's maximum-length rejection | `--lib term_daemon::door::tests::incoming_capacity_is_bounded_at_the_limit_and_on_bad_prefixes -- --exact` | The over-cap prefix is accepted and reserves memory instead of returning an error |
| S5-BindWithPublicMode | Remove the restrictive bind umask by setting it to zero | `--test terminal_daemon authenticated_list_is_empty_and_shutdown_is_explicit -- --exact` | The socket is not 0600 at birth, so readiness is refused |

The seven single-test binary mutants and the single module mutant each have 0 passed and 1 failed; S4 has 0 passed
and 2 failed. These failures are deliberate receipts; the restored-source results above are the readiness checks.

## Whole Rust failures outside 153d

The complete command was run once, before the final TMPDIR-only launch correction; affected binary/module checks
were rerun after that correction. These are the same 24 sandbox failures documented by 153b. No test was skipped,
suppressed or changed to hide them. This keeps the whole Rust gate red locally; the lead must use CI for that gate.

The following 22 fail at `src/api_link.rs:542` because the throwaway keychain cannot be created: error -25294,
`The specified keychain could not be found.`

- `api_link::tests::keychain::keeps_one_session_item_reads_replaces_and_clears_it`
- `machine_keys::tests::keychain::changes_at_the_same_time_lose_none`
- `machine_keys::tests::keychain::hands_the_page_no_private_key`
- `machine_keys::tests::keychain::keeps_a_road_and_forgets_a_machine_with_its_k`
- `machine_keys::tests::keychain::makes_a_key_and_signs_with_it_through_the_keychains_signing`
- `machine_keys::tests::keychain::reads_nothing_until_a_machine_is_kept_and_keeps_its_own_item_beside_the_others`
- `machine_keys::tests::keychain::says_once_that_a_code_is_new_even_when_asked_at_the_same_time`
- `machine_keys::tests::keychain::treats_a_damaged_item_as_none_and_replaces_it_on_the_next_change`
- `outpost::item::tests::keeps_this_macs_outpost_in_its_own_keychain_item_beside_the_session`
- `remote_keys::tests::keychain::changes_at_the_same_time_lose_none`
- `remote_keys::tests::keychain::hands_the_page_no_relay_private_key`
- `remote_keys::tests::keychain::keeps_a_phone_level_in_the_item`
- `remote_keys::tests::keychain::notes_a_phone_seen_and_forgets_it_with_its_k`
- `remote_keys::tests::keychain::reads_nothing_until_a_key_is_kept_and_keeps_its_own_item_beside_the_others`
- `remote_keys::tests::keychain::refuses_a_second_key_and_a_repeated_passkey_and_writes_nothing_then`
- `remote_keys::tests::keychain::signs_the_relay_challenge_and_nothing_else`
- `remote_keys::tests::keychain::treats_a_damaged_item_as_none_and_replaces_it_on_the_next_change`
- `shop_cache_key::tests::keychain::calls_at_the_same_time_make_one_key_between_them`
- `shop_cache_key::tests::keychain::each_key_is_new_random_bits`
- `shop_cache_key::tests::keychain::keeps_its_own_item_beside_the_session_and_the_outpost_and_deletes_only_that`
- `shop_cache_key::tests::keychain::makes_one_key_only_when_asked_and_gives_the_same_one_after`
- `shop_cache_key::tests::keychain::takes_nothing_that_is_not_a_key_and_replaces_it_only_when_asked_to_make_one`

The two system-read failures are:

- `computer::mac::tests::this_macs_own_shortcuts_are_read_without_asking`: `src/computer/mac.rs:523` expects enabled
  macOS shortcuts, but none are read in this sandbox.
- `machine::tests::is_what_sysctl_says_on_a_mac`: `src/machine.rs:64` receives empty sysctl output and fails with
  `ParseIntError { kind: Empty }`.

No real key was configured or read for 153d. No dependency or recurring service cost was added. The branch remains
`feat/daemon-door`, with the intended code, tests and two documents unstaged and uncommitted for the lead.
