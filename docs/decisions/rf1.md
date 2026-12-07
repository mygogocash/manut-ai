# Item rf1: strip the desktop's release binary

First of the refactors in `docs/perf-baseline.md` (PR #663, section 7, row 1).

Measured on 7 Dec 2026 with the baseline's own command (section 3), on this branch's base (`03bcfb70a`), the web build in
`apps/desktop/dist` and `CARGO_BUILD_JOBS=4 CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-rf1 cargo build --release --locked`
in `apps/desktop/src-tauri`:

| | `release/manut` |
| --- | ---: |
| Before (no `[profile]`, symbols kept) | 41,472,624 B (39.5 MiB) |
| After (`strip = "symbols"`) | 28,433,456 B (27.1 MiB), minus 31.4 percent |

The "before" size is byte for byte the baseline's, so the build is repeatable. The after build was a full rebuild (3 min
24 s, a changed profile rebuilds every crate) and the before build reused cached dependencies (2 min 4 s), so those two
times say nothing about each other; the baseline measured stripping to leave the build time unchanged.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | `[profile.release] strip = "symbols"` in `apps/desktop/src-tauri/Cargo.toml`, nothing else in the profile: no LTO, no `panic = "abort"`, no `opt-level` change | The symbol table is the whole saving. The baseline measured thin LTO at 0.4 MiB larger than stripping alone and a third slower to build. Panics keep unwinding, so behaviour is unchanged | Claude | Delete the three lines |
| 7 Dec 2026 | No workspace `Cargo.toml` is added | The desktop crate is its own root (no `[workspace]` anywhere), so the profile belongs in its own manifest. The phone's crates (`apps/phone/src-tauri/*`) are separate roots and are not touched; `Cargo.lock` is unchanged (`--locked` passed) | Claude | n/a |
| 7 Dec 2026 | Nothing reads symbols from the binary, so nothing else changes | Searched the repo for backtrace, sentry, symbolicate and dSYM in Rust, TOML, workflows, scripts and docs: no crash reporter, no symbolication step, no code that calls `Backtrace`. The updater checks a minisign signature over the whole file (`verify-release.mjs`), made after the build, so it is as valid on a stripped file. The only hit is the phone project's `RUST_BACKTRACE: full` env, a different crate | Claude | n/a |
| 7 Dec 2026 | A crash's backtrace loses function names in a release build | The one cost, named in the baseline. A panic still prints its message and location. A debug build (`cargo test`, `tauri dev`) keeps symbols | Claude | Delete the profile, or `strip = "debuginfo"` to keep names |
| 7 Dec 2026 | The smoke test was the build and a file check, not a run | The binary has no `--version` (its arguments are the relay and daemon modes); started with none it opens the app's window, which a helper must not do on the owner's Mac. The stripped binary links and is a valid arm64 Mach-O whose `otool -L` lists its 24 libraries. The Rust suite and CI's release build and `verify-release.mjs` on the nightly are the real gates | Claude | n/a |
