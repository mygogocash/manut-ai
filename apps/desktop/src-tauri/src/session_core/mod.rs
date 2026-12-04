//! The session core (item 207, `docs/session-core-rust.md`): what the app's own process owns of each session, so that the
//! page is a view of it. Row 217 starts the module with the journal and row 218 adds the session list (`table`); row 219's outbox joins
//! them here, and row 213's `agent_chat/adopt.rs` is meant to move in beside the journal when 216 settles asks in the core.

pub mod journal;
pub mod table;
