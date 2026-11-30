# Item 153b: the terminal daemon protocol and pure state

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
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

Mutation results and final gate commands are recorded below after they run.
