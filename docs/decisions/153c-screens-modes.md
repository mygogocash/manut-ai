# Item 153c: terminal screens and modes

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 30 Nov 2026 | Disable xterm input events for the entire attach and restore the previous setting in `finally` | A real unopened xterm reproduced six replies from preamble focus changes and replayed device/Kitty queries. A replay must not answer the program again; the regression also proves live queries work afterwards and a partial UTF-8 character survives | Codex, for the lead | Change the attach guard together with its no-reply test |
| 30 Nov 2026 | Keep attach as an uncalled page helper over decoded modes, ordered bytes and the existing resize; restore Kitty/reclaimer after parsing and always restore the real size after a nudge attempt | 153f owns wiring and live-output ordering. Restoring state after replay prevents duplicate Kitty pushes and false reclaimer ownership; direct restoration preserves a partial trailing control | Codex, for the lead | Remove `daemon-attach.ts` and the small exports in `park.ts` and `engine-reclaim.ts` |
| 30 Nov 2026 | Keep raw `Ring` for stderr and add `TerminalRing` with safe LF boundaries, an SGR replay reset and continuous mode scanning | Byte trimming must remain available for stderr. Terminal replay must neither start inside a control nor expose a partial first line; an oversized line temporarily yields no replay, with every discarded byte counted | Codex, for the lead | Use raw `Ring` again at the future terminal retention call sites |
| 30 Nov 2026 | Port Paradev's bounded scanner, mode tracker and seven tests, and pin a strict v1 JSON payload shared with page tests | Preserves its split-control, UTF-8, Kitty-stack and reclaimer behavior without another dependency. The current unopened xterm checks the upstream transition cases on the page; no emulator is added in Rust | Codex, for the lead | Replace `modes.rs`, `scanner.rs` and their shared fixtures together |
| 30 Nov 2026 | Add alternate-screen entry and cursor shape/blink to restoration while preserving the upstream DECOM/synchronized-output exceptions | A fresh terminal cannot recover setters evicted from the ring. Cursor escapes reuse `park.ts`; saved screens, cursor saves, regions and charsets remain outside this approximate replay | Codex, for the lead | Remove the alternate preamble and optional cursor fields from Rust, page types and fixtures together |

## Verification

All commands ran from this worktree's root. Every Cargo invocation used
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-153c" CARGO_BUILD_JOBS=12` and
`--manifest-path apps/desktop/src-tauri/Cargo.toml`. `pgrep cargo` could not list processes in the sandbox; this helper ran
only one Cargo invocation at a time.

- Final `cargo test --locked term_daemon` with the manifest path above: PASS, 40 tests.
- Baseline `cargo test --locked term_daemon` with the manifest path above: PASS, 23 tests.
- RED `cargo test --locked term_daemon` before line-cut implementation: 36 passed, 3 failed in `term_daemon`, proving the raw cut exposed a partial
  first line and controls. One later table capacity was corrected to force eviction inside its CSI, rather than retaining
  the whole control. Final targeted counts are recorded above.
- RED replay-query regression: 7 passed, 1 failed in `daemon-attach.test.ts`. Xterm emitted six input events from focus
  reporting and device/Kitty queries. The input-suppression guard restores the prior setting even on failure.
- `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run
  src/sessions/term/daemon-attach.test.ts src/sessions/term/park.test.ts
  src/sessions/term/leaked-input-modes.test.ts src/sessions/term/engine-reclaim.test.ts`: PASS, 55 tests in 4 files.
- `pnpm --config.verify-deps-before-run=false typecheck`: PASS, the workspace typecheck.
- `cargo test --locked` with the manifest path above: FAIL, 1,443 passed, 24 failed, 19 ignored. Every daemon test passed.
  Cargo stopped after the library failure, so this whole-suite invocation did not run later integration/doc-test binaries.
  The 24 outside-module failures are named below. They exercise unavailable macOS keychain/system services, which the brief
  identifies as passing in CI; no new CI run was requested or claimed here.
- `pnpm --config.verify-deps-before-run=false exec oxlint --type-aware apps/desktop/src/sessions/term/daemon-attach.ts
  apps/desktop/src/sessions/term/daemon-attach.test.ts apps/desktop/src/sessions/term/park.ts
  apps/desktop/src/sessions/term/engine-reclaim.ts`: PASS, no diagnostics.
- `rustfmt --check --edition 2021` on all five changed Rust files and `git diff --check`: PASS.
- `cargo clippy --locked --lib` with the manifest path above: FAIL outside this module,
  `clippy::invisible_characters` in the existing raw JavaScript string at `src/outpost/step.rs:360`.
  The one new `single_match` warning was corrected locally; the final Clippy run reports no daemon diagnostics.
- Playwright and the app: SKIPPED, explicitly forbidden by this helper's sandbox brief. The tests use real unopened xterm
  instances without a browser or app window. Claude Code/Codex repaint from SIGWINCH remains a lead-side check in 153f.

### Restored mutants

- **M1 forget split parser state:** insert `self.value = ScannerSnapshot::default();` at the start of scanner `feed`.
  `cargo test --locked term_daemon::scanner::tests::sequences_split_at_every_byte_match_whole_and_checkpointed_feeds`
  with the manifest path above: mutant killed, 0 passed, 1 failed. The first failing split is after ESC (byte 1), because
  the second chunk no longer emits `Csi("?2004", 104)`. The original source was restored before M2.
- **M2 expose the raw ring cut:** replace `TerminalRing::start` with `self.ring.dropped()`.
  `cargo test --locked term_daemon::ring::tests::terminal_ring_cuts_at_a_line_and_counts_the_entire_discarded_prefix`
  with the manifest path above: mutant killed, 0 passed, 1 failed. The replay began `e\nabc\nlast` instead of `abc\nlast`.
  The original source was restored before the whole Rust suite. Both restored implementations were checked again by the
  final targeted module run.

### Outside-module failures

- `api_link::tests::keychain::keeps_one_session_item_reads_replaces_and_clears_it`
- `computer::mac::tests::this_macs_own_shortcuts_are_read_without_asking`
- `machine::tests::is_what_sysctl_says_on_a_mac`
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

### Scope and handoff

Helper skill used, with the brief overriding its commit/push/browser steps. No dependency, lockfile, secret, deployment
or recurring cost change. Nothing imports the attach helper into a running page yet. No app command or daemon switch
was changed. Review the scanner's persisted parser/UTF-8 state and `TerminalRing`'s ground-state LF cut particularly
closely; 153e must use that wrapper and set the agent reclaim epoch, and 153f must hold live output until attach resolves.
Changes remain uncommitted on `feat/daemon-modes`; the lead reviews and commits. No durable global learning was written.
