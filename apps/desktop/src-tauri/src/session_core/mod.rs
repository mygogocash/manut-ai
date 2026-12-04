//! The session core in the app's own process (the study `docs/session-core-rust.md`, item 207), built one area per
//! ticket. Item 215 brings its first part, approval-core's rules ([`asks`]); row 216 opens each agent ask as one of its
//! records and settles it there.

// Nothing calls the rules yet: row 216 does. Until then the compiler would call every item unused, though the tests
// below hold each one to the package's case file.
#[allow(dead_code)]
pub mod asks;
