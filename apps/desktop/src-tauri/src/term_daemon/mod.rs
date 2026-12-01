//! Pure wire format, retained state and terminal modes. This module performs no I/O.
#![forbid(unsafe_code)]

pub mod frame;
pub mod messages;
pub mod modes;
pub mod proof;
pub mod records;
pub mod ring;
pub mod scanner;

#[cfg(test)]
mod tests;

pub const MAX_FRAME: usize = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    TooLarge,
    Truncated,
    TrailingBytes,
    InvalidLength,
    InvalidJson,
    InvalidRecord,
    UnsupportedVersion,
    UnexpectedTail,
    Authentication,
}
