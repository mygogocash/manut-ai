//! The session core (item 207, `docs/session-core-rust.md`): what the app's own process owns of each session, so that the
//! page is a view of it, built one area per ticket. Item 215 brings approval-core's rules ([`asks`]); item 216 opens each
//! agent ask as one of its records and settles it there ([`agent_asks`]); row 217 adds the journal and row 218 the session
//! list ([`table`]); row 219 adds a turn's end ([`turn_end`]) and the outbox of the page's work at it ([`outbox`]).

// Only the store and its transitions are used so far; the rest of the rules (standing for a surface, the binding to a
// turn) are held to the package's case file by the tests in the module, and wait for the rows that read them.
#[allow(dead_code)]
pub mod asks;
pub mod agent_asks;
pub mod journal;
pub mod outbox;
pub mod table;
pub mod turn_end;
