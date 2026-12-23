//! The session core in the app's own process (the study `docs/session-core-rust.md`, item 207), built one area per
//! ticket, so that the page is a view of what the core owns of each session. Item 215 brings approval-core's rules
//! ([`asks`]); item 216 opens each agent ask as one of its records and settles it there ([`agent_asks`]); item 216b keeps
//! the Mac awake while any of those chats is mid-turn ([`turns`]); item 217 keeps every event of a session in the
//! [`journal`]; item 218 holds the SESSIONS list ([`table`]); item 219 works a turn's end ([`turn_end`]) and keeps the
//! outbox of the page's work at it ([`outbox`]); item 221d records what a lane's own window sent through the core
//! ([`lane_commands`]).

// Only the store and its transitions are used so far; the rest of the rules (standing for a surface, the binding to a
// turn) are held to the package's case file by the tests in the module, and wait for the rows that read them.
#[allow(dead_code)]
pub mod asks;
pub mod agent_asks;
pub mod journal;
pub mod lane_commands;
pub mod lane_held;
pub mod outbox;
pub mod steer_queue;
pub mod table;
pub mod turns;
pub mod turn_end;
