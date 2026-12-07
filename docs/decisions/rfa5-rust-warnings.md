# Item rfa5: the desktop crate builds with no warnings

Newest first. By is Claude. No code behaviour changes: every gated item was already unused in the app build.

| Date | Decision | Why | Undo | By |
|---|---|---|---|---|
| 7 Dec 2026 | Code that only tests call (the command masker's reader and its helpers in `mask.rs`, the `Secrets` fields they read, `start_agent*`, `main_moved`, `lane::make`, `lane_diff::read`, `SessionRecord` and the like, 36 items) gets `#[cfg(test)]`, not deletion. | Nothing in the app calls it, so the compiler was right, but each has tests that pin the behaviour of the TypeScript twin or an old path. Deleting would delete tests. `#[cfg(test)]` keeps both and drops the dead code from the release build. | Remove the attribute when a caller is wired in. | Claude |
| 7 Dec 2026 | `own_key::settle` loses its `said` argument and the flag that fed it. | The match never read it. The four test calls lose the same argument; their expected outcomes are unchanged. | Re-add the argument if a branch needs "any text came". | Claude |
| 7 Dec 2026 | `tasks.rs` no longer re-exports `mask_mark`; `computer/snap.rs` and a test in `running.rs` import it from `mask`. | The re-export was unused in the integration-test crates that include `tasks.rs` by path. | Put the name back in the `pub use`. | Claude |
| 7 Dec 2026 | No `#[allow]` added anywhere. The iOS target cannot be checked: the crate's build script stops on a desktop-only capability (`updater:default`) there, as it did before this change. | Only the host target compiles this crate. | None. | Claude |
