# Item 202: GitHub's code scanning alerts in product code and scripts

The owner, 2 Dec 2026: "please review all security warning from github and solve all of that". CodeQL's 14 open alerts
outside test files on `main` (issue #163). Each one below is either fixed here or shown to be a false positive, with the
evidence; the lead dismisses the false positives on GitHub with the reason in the last section. Nothing here dismissed,
closed or commented on an alert, or changed a GitHub setting.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 2 Dec 2026 | Alerts that are test code or a heuristic's misreading are left as they are for the lead to dismiss, not changed to slip past CodeQL's word lists: no variable named `secret` in a test renamed, no `maskSecrets` renamed or aliased | Those changes would make no value safer; they would only hide the words the query keys on (`maybeSecret` and `notSensitiveRegexp` in CodeQL's `SensitiveDataHeuristics.qll`), and the next reader would lose the plain name | Claude | Rename them, if the lead would rather have fewer alerts to dismiss |
| 2 Dec 2026 | getifaddrs' list is walked over `NonNull` links (`local_door.rs`, `interfaces()`) | Every read was already inside `while !at.is_null()`, but CodeQL's not-null barrier did not apply to that loop (#43). With `while let Some(link) = at` the check is the type, not a condition an edit could move; a test now holds the walk to finding the loopback address | Claude | Go back to the `while !at.is_null()` loop in `interfaces()` |
| 2 Dec 2026 | `changed-areas.mjs` takes each of a pull request's two commits from the event's file only as a commit's name (40 or 64 hexadecimal characters), and runs every job otherwise | They are all of that file that goes into an address on GitHub's API; until now anything in those two fields went into the request as it stood (#12) | Claude | The `COMMIT` check in `decide()` |
| 2 Dec 2026 | The ACP registry pin script makes an npm manifest's address only from a name and version npm would take (`manifestUrl`), and its run is `main()`, started only when the script is run itself; its tests run in the desktop's own `test` script, after vitest | A second `/` in a name or a version reached another package's manifest, since a URL resolves `..` (#23). The desktop's `test` script is what CI's desktop job and the root `pnpm test` both run, so no workflow had to change | Claude | `manifestUrl` in `apps/desktop/scripts/pin-acp-registry.mjs`; the `test` script in `apps/desktop/package.json` |
| 2 Dec 2026 | Random bytes come from ring's `SystemRandom` (`getrandom_fill`), and a nonce from `random32()`, which has ring make and fill the array in one call | The zeroed array filled afterwards read to CodeQL as a nonce written into the code (#44, #45). And `/dev/urandom`, which `getrandom_fill` read, is a file Windows does not have, so the Windows build could make no local hello and a door's `new_stream` would loop without end. ring is already a direct dependency; nothing new is built | Claude | `getrandom_fill` and `random32` in `remote_door.rs` |
| 2 Dec 2026 | `safeRelPath` drops a part's trailing dots and spaces with a loop from the end (`withoutTrailingDotsAndSpaces`) in place of `/[. ]+$/` | The expression is quadratic in a long run of dots or spaces that does not end the part (#33). The path's 1024-byte cap kept it near a millisecond, but only through a check elsewhere | Claude | `withoutTrailingDotsAndSpaces` in `packages/machine-client/src/move.ts` |

## The alerts

Lines are as they stand on this branch. "Test" names the test that holds the fix, or the evidence for a false positive.

| Alert | Rule | File | Verdict | Fix or reason | Test |
| --- | --- | --- | --- | --- | --- |
| #33 | js/polynomial-redos | `packages/machine-client/src/move.ts`, `safeRelPath` | Real in kind, not reachable: the 1024-byte cap came first, about 1 ms at worst | Fixed: `withoutTrailingDotsAndSpaces`, linear | `move.test.ts`, "drops a part's trailing dots and spaces as /[. ]+$/ did": equal to the old expression on all 21,845 strings of up to seven characters from `. g\n`, and under 100 ms on 50,000 characters (the old one took about 1.4 s in the mutant run) |
| #23 | js/incomplete-sanitization | `apps/desktop/scripts/pin-acp-registry.mjs`, the npm lookup | Real, low: a hand-run script, but `@a/b/../../evil@1.0.0` was read at `/evil/1.0.0`, and a version with a `/` (or `%2e%2e`) did the same | Fixed: `manifestUrl` checks the name and the version first, then escapes the one `/` with `replaceAll` | `pin-acp-registry.test.mjs`: the traversing specs get no address; all 23 pinned packages still do |
| #44 | rust/hard-coded-cryptographic-value | `apps/desktop/src-tauri/src/local_socket.rs`, `hello_for` | False positive: the zeroed array was filled from `/dev/urandom` before use, and a failed fill returned an error before any hello. The query's one barrier for a fill is a call to `getrandom::fill` or `getrandom::getrandom` itself, not a function of ours around one | Changed anyway: `random32()` (ring), which also works on Windows | `local_socket::a_hello_is_made_only_for_a_device_id_a_host_id_and_a_key_that_read` (two hellos, two nonces); `remote_door::the_random_source_fills_every_byte_and_draws_afresh` |
| #45 | rust/hard-coded-cryptographic-value | `apps/desktop/src-tauri/src/remote_door.rs`, the tests' `nonce()` (in `mod tests`, line 1165) | False positive, test code: the same zeroed array filled before use | Changed with #44: `random32()` | The door's hello tests, which use it throughout |
| #43 | rust/access-invalid-pointer | `apps/desktop/src-tauri/src/local_door.rs`, `interfaces()` | False positive: `&*at` was only ever reached inside `while !at.is_null()`; CodeQL models `null_mut()` as an invalid pointer and its `is_null` barrier (`Barriers.qll`, `notNullCheck`) did not apply here | Changed anyway: the walk holds `NonNull` links | `local_door::the_walk_reads_the_whole_list_and_finds_the_loopback_address` |
| #12 | js/file-access-to-http | `.github/scripts/changed-areas.mjs`, `github()` | False positive: the file is the runner's copy of GitHub's own event payload, the host is fixed (`api.github.com`), the token is the run's own (`contents: read`, `actions: read`), and of the file only the two commits' names go into the path | Hardened: each commit must be a commit's name. The alert stays: the query stops only at a `.length` read, not at a check | `changed-areas.test.mjs`, "takes from the event's file only a commit's own name for each end" |
| #26 | js/http-to-file-access | `apps/desktop/scripts/pin-acp-registry.mjs:131`, `registry.json` | False positive (the script's purpose): a hand-run pin that writes the fetched release, byte for byte, to a fixed path for a person to read in `git diff`; its SHA-256 goes into `pin.json`, and a Rust test holds the committed file to it | None | `acp_registry.rs:607` (`assert_eq!(sum, pin.sha256)`); the app reads every entry as it reads a hand-added agent |
| #27 | js/http-to-file-access | `apps/desktop/scripts/pin-acp-registry.mjs:142`, `pin.json` | False positive (the script's purpose): the fetched tag, commit, quarantine list and npm commands, written as JSON to a fixed path for review | None | A Rust test holds every pinned command to a plain program name (`acp_registry.rs:619`); the app refuses an install line with a shell character (its test at `acp_registry.rs:806`) and clips a quarantine reason to 200 characters (`acp_registry.rs:411`) |
| #35 | js/clear-text-storage-of-sensitive-data | `apps/desktop/src/tasks/message.ts:60`, `saveIssueTemplate` | False positive: what is stored is the person's own issue template after the masker (`maskSecrets`), kept on this Mac. CodeQL reads the word "secret" in `maskSecrets` as a sign its result is secret (its exclusions name `redact`, `censor`, `obfuscate`, `hash`, never `mask`) | None | `lanes.test.ts:30`, "templates are per agent, persist masked...": a `ghp_` token saved is stored as `••••` |
| #13 | rust/cleartext-logging | `apps/desktop/src-tauri/src/accounts.rs:1620`, in `mod tests` (line 1217) | False positive, test code: a loop variable named `secret` holds made-up words ("made-up", "ghp_", "ACME_KEY"...) and a failed assertion prints it with the copy of a made-up config | None | The test itself; `#[cfg(test)]` code is never built into the app |
| #14 | rust/cleartext-logging | `apps/desktop/src-tauri/src/tailscale.rs:330`, in `mod tests` (line 167) | False positive, test code: `secret` holds fixture words ("100.64", "203.0.113", a documentation range, "nFAKE"...) and the message prints a dump of a fixture answer | None | As above |
| #19 | rust/cleartext-logging | `apps/desktop/src-tauri/src/pulls.rs:527`, in `mod tests` (line 452) | False positive, test code: the value is a fixture's pull request description ("Makes the QR code 30% bigger...", `tasks_fixtures/gh-pr-detail.json:44`), after `mask_secrets`, which CodeQL takes for a secret by its name | None | As above |
| #47 | rust/cleartext-logging | `apps/desktop/src-tauri/src/move_project.rs:1236`, in `mod tests` (line 1072) | False positive, test code: `secret` holds fragments of made-up remote addresses ("placeholder-pass", "tok@"...) | None | As above |
| #46 | rust/hard-coded-cryptographic-value | `apps/desktop/src-tauri/src/remote_door.rs:1855`, in `mod tests` (line 1165) | False positive, test code: `[2u8; 32]` is the nonce of a known-answer test, pinned against a vector computed apart (Python's `hmac`) and published in `docs/relay-protocol-v1.md` ("a nonce of 32 bytes of `02`"). A known-answer test needs fixed inputs | None | `the_local_proof_is_made_over_every_field_each_after_its_length` |

## Mutants

Each was put in, its test run, and the file restored.

- #33: the old expression back in `withoutTrailingDotsAndSpaces` (fails the time bound, 1369 ms), dots only (fails on `" "`),
  `end > 1` (fails on `"."`), trimming the start instead (fails on `".g"`).
- #23: the old address with no check (fails on the traversing specs), the version unchecked (fails on `probe@../evil/1.0.0`).
- #44: `random32` giving a fixed `[7u8; 32]` (both tests fail), `getrandom_fill` answering yes and filling nothing (the new
  test fails).
- #43: the walk stopping at its first link (the new test fails; the old tunnel test passed on the empty list).
- #12: the old presence check back (the new test fails).

No cleartext-logging alert needed a fix, so none has a mutant: all four are assertion messages in test modules.

## For the lead to dismiss

- Used in tests: #13, #14, #19, #47 ("an assertion message in a `#[cfg(test)]` module, printing made-up fixture values"),
  #46 ("the fixed nonce of a known-answer test, published in docs/relay-protocol-v1.md").
- False positive: #35 ("the stored value is the masker's output; CodeQL reads `maskSecrets` as returning a secret by its
  name"), #12 ("GitHub's own event payload, only two commit names, checked, into a fixed api.github.com path").
- Won't fix: #26, #27 ("a hand-run script whose purpose is to pin a fetched release into the repository for review").
- Should close as fixed once this reaches `main`: #23, #33, #43, #44, #45. The pull request's own CodeQL run shows whether
  each is gone.

## Seen and left

- `apps/desktop/src/code/command/protected.ts:53` has the same `/[. ]+$/` and a `/:.*$/`, which is quadratic before a
  trailing newline. CodeQL does not flag it (its input is no source the query knows), but it reads a path part from an
  agent's command. A row of its own if the lead wants it.
- Four other places read `/dev/urandom` themselves (`computer/hub.rs:226`, `lane_file_write.rs:298`, `review.rs:194`,
  `skill_links.rs:653`), so they fail on Windows as `getrandom_fill` did. None is a nonce CodeQL flagged.
