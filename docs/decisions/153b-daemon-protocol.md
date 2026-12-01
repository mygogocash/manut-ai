# Item 153b: the terminal daemon protocol and pure state

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 30 Nov 2026 | Pass the zeroizing HMAC pads to SHA-256 as borrowed slices | Mac Clippy flags the original generic borrows. Slices preserve the same bytes and zeroizing ownership without copying the key-derived arrays | Codex, for the lead | Change the two update arguments in proof.rs, keeping the pads borrowed and rerunning the proof vectors |
| 30 Nov 2026 | Manifest frames contain indexed chunks with one session each, and pure reassembly refuses missing, repeated, reordered or inconsistent chunks and duplicate ids | Fresh review found that 64 allowed mode snapshots can exceed 1 MiB even without history bytes. A maximum-size 64-session test exercises encoding and reassembly through real frames | Codex, for the lead | Adjust ManifestChunk and its fixtures before release, or version a released layout |
| 30 Nov 2026 | V1 modes are independently versioned opaque bytes capped at 8 KiB; 153c defines and tests their payload, line cutting and reset preamble | 153b must transport modes without implementing the next item's scanner or guessing its state | Codex, for the lead | Define the mode payload in 153c; change the outer layout only with a new fixture/version |
| 30 Nov 2026 | A manifest lists retained lengths; separate retained frames carry bytes with session, stream and offset; descriptor entries name their ancillary order, up to 64 | A lane's 16 MiB history cannot fit a 1 MiB frame. The receiving process must verify all bytes/descriptors before adoption | Codex, for the lead | Update messages/records and the v1 fixtures before release, or add a version after release |
| 30 Nov 2026 | Session metadata is a typed pair of optional run_key and codex_home strings, at most 1 KiB encoded; records never contain argv or env | An unrestricted map invites credentials into a manifest. The launch plan is separate, has no Debug/Clone, and wipes its owned arguments and environment on drop | Codex, for the lead | Extend Metadata deliberately with a documented non-secret field and tests |
| 30 Nov 2026 | Session, manifest and mode version fields independently accept only 1 today; protocol negotiation selects 1 if offered | No previous released manifest exists. Adding the next released layout must retain the previous reader and golden fixture | Codex, for the lead | Add the next reader/fixture when a second layout exists |
| 30 Nov 2026 | The mutual transcript uses NUL-terminated ASCII labels manut-term-daemon-v1:daemon and manut-term-daemon-v1:client, daemon nonce, client nonce and a big-endian u32 pid; verification is single-use and failure is permanent | Role separation prevents reflection; fresh caller-supplied nonces and the checked pid prevent replay across connections. Both local send and peer verification are needed for authenticated state | Codex, for the lead | Revise proof.rs and the wire version before changing a released transcript |
| 30 Nov 2026 | Implement RFC 2104 with the existing direct sha2 0.11.2 and zeroize; fixed-work byte comparison uses optimisation barriers, with a source guard for its call site | The brief's 0.10.9 is transitive, while Cargo.toml directly uses 0.11.2. No dependency is added. Functional tests cannot prove timing; the lead should closely review this code before the socket consumes it | Codex, for the lead | Replace with an approved cryptographic implementation if dependencies are later allowed |
| 30 Nov 2026 | Big-endian total excludes its own word, while the 1 MiB bound includes both words; the decoder borrows one exact frame, and the typed layer refuses unknown fields/types/versions and unexpected binary tails | Pins the previously unspecified byte order/count convention and prevents allocation from an unchecked claimed length or concatenated-frame ambiguity | Codex, for the lead | Change frame.rs, documentation and golden bytes before release, or introduce another protocol version |

## Verification and mutation recipe

Tests use only synthetic keys and records. The source guard for the comparison intentionally checks a security-sensitive
implementation property: an ordinary equality comparison has the same functional answers and cannot be caught by timing
assertions that are reliable on this shared Mac. It pins the call, the full 32-byte loop and its optimisation barrier.
It is not a proof of generated machine-code timing.

### Mac verification, 30 Nov 2026

The WIP at `33fcef36` compiled on this Mac. A separate read-only review found no actionable gap against the brief in
the pure-code scope. The only implementation change since that WIP borrows the HMAC pads as slices to resolve two
Clippy warnings; the reviewer checked that change too. This item still opens no socket, starts no daemon and reads no
keychain. No crate or lockfile changed. The lead should review `proof.rs` (the transcript, constant-time comparison and
single-use state) and `frame.rs` (the cap before allocation and lengths before slicing) before 153d consumes them.

Rust commands below run from `apps/desktop/src-tauri`, with
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-153b" CARGO_BUILD_JOBS=12` on each invocation. The separate
target directory is the lead's explicit override of the helper skill's shared-target wait. `pgrep -fl cargo` could not
inspect processes in this sandbox (`Cannot get process list`); this helper ran one Cargo command at a time.

| Command | Result | Evidence |
| --- | --- | --- |
| `cargo test --locked term_daemon` | PASS | 23 passed, 0 failed before the pad-borrow cleanup, and again after the cleanup and all five mutant restores; seven RFC 4231 SHA-256 vectors, both proof directions, golden fixtures, strict decoding, ring bounds and manifest chunking |
| `cargo test --locked` | FAIL outside term_daemon | Run once before the pad-borrow cleanup: 1,426 passed, 24 failed, 19 ignored. All 23 term_daemon tests passed. Cargo stopped after the failing library suite, so later integration targets and doctests did not run in this invocation |
| `cargo clippy --locked --all-targets` | FAIL outside term_daemon; no term_daemon warnings | The first run identified two needless generic borrows in proof.rs, now fixed. The second run reports no diagnostic in term_daemon, but still fails the existing default-deny clippy::invisible_characters lint in src/outpost/step.rs:360; unrelated warnings remain |
| `pnpm --config.verify-deps-before-run=false typecheck` (repository root) | PASS | All 23 workspace scripts completed |
| `rustfmt --check --edition 2021 apps/desktop/src-tauri/src/term_daemon/mod.rs` (repository root) | PASS | Includes the module's Rust children |
| `git diff --check` (repository root) | PASS | Final diff has no whitespace errors; only proof.rs and this item's two docs changed, with no staging or commit |

Python's standard-library `hmac` with SHA-256 independently reproduced both synthetic `proof-v1.json` values using the
documented labels, NUL terminators, nonce order and big-endian pid. The seven vector cases were checked against
[RFC 4231 section 4](https://www.rfc-editor.org/rfc/rfc4231.html#section-4), and the construction against
[RFC 2104 section 2](https://www.rfc-editor.org/rfc/rfc2104.html#section-2).

### Mutation results

Each row was a separate temporary edit of production source, restored byte for byte in a `finally` block before the
next edit. Every command compiled, ran exactly the intended test, and exited 101 with 0 passed and 1 failed. No
assertion was changed. All five mutants were killed; none failed merely to compile. The constant-time check below is
a source guard, not a timing experiment.

| Mutant | Exact edit | Command | Observed result |
| --- | --- | --- | --- |
| Ordinary equality | Replace the verify call `if !constant_time_eq(&expected, proof)` with `if expected.as_ref() != proof.as_slice()` | `cargo test --locked term_daemon::proof::tests::proof_uses_constant_time_compare_instead_of_ordinary_equality -- --exact` | FAIL expected: the source guard no longer finds the constant-time call in verify |
| No frame cap | Remove the TooLarge return guarded by `total + 4 > MAX_FRAME as u64` from frame_length | `cargo test --locked term_daemon::frame::tests::frame_limit_includes_both_length_words -- --exact` | FAIL expected: a 1,048,577-byte frame is accepted instead of TooLarge |
| No JSON bound | Remove the InvalidLength return guarded by `json_length > length - 8` from decode | `cargo test --locked term_daemon::frame::tests::frame_refuses_lengths_before_slicing_or_allocating -- --exact` | FAIL expected: an 8-byte frame with a one-byte JSON claim panics on slice end 9 instead of returning InvalidLength |
| Identical role labels | Replace the client label with `manut-term-daemon-v1:daemon` plus its final NUL, leaving the daemon label unchanged | `cargo test --locked term_daemon::proof::tests::proof_rejects_wrong_key_replay_reflection_and_pid_change_both_ways -- --exact` | FAIL expected: a reflected proof returns Ok instead of Authentication |
| Reusable verification | Remove self.verified from verify's initial rejection condition, keeping the failed-state guard | `cargo test --locked term_daemon::proof::tests::mutual_proof_needs_both_directions_and_refuses_reuse -- --exact` | FAIL expected: replaying an already accepted peer proof returns Ok instead of Authentication |

After all restores, `git diff -- src/term_daemon/frame.rs` from the crate is empty, and proof.rs differs from the WIP
only in the two borrowed-slice arguments described above.

### Full-suite failures outside term_daemon

The following 22 tests fail in the existing shared fixture at `src/api_link.rs:542`, which cannot create its throwaway
keychain: error `-25294`, `The specified keychain could not be found.` These are not protocol failures, and their
fixtures and assertions were left unchanged.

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

The remaining two failures are:

- `computer::mac::tests::this_macs_own_shortcuts_are_read_without_asking`: `src/computer/mac.rs:523` expects some macOS
  shortcuts to be enabled by default; the read returns none here.
- `machine::tests::is_what_sysctl_says_on_a_mac`: `src/machine.rs:64` cannot parse an empty `sysctl` result
  (`ParseIntError { kind: Empty }`).

These failures leave the whole-repository Rust gate red in this environment. They were not skipped, suppressed or
changed to make the protocol's results green.
