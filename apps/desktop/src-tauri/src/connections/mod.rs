//! Ready-made connections (item 416, `docs/connections.md`): the reviewed catalogue of services and tools.

// Nothing in the shell calls the catalogue yet; keep non-test builds quiet until the sign-in and gate slices wire it in.
#[cfg_attr(not(test), allow(dead_code))]
pub mod catalog;
