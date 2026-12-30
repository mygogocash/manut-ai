//! Fail-closed non-Linux stub returning [`StoreError::Unavailable`] for every
//! operation.
//!
//! Compiled on non-Linux platforms and under `#[cfg(test)]` so the stub's
//! fail-closed contract is exercised directly even when running unit and
//! mutation tests on Linux.

use zeroize::Zeroizing;

use crate::StoreError;

pub(crate) fn open(_service: &str) -> Result<(), StoreError> {
    Err(StoreError::Unavailable)
}

pub(crate) fn kept(_service: &str, _account: &str) -> Result<bool, StoreError> {
    Err(StoreError::Unavailable)
}

pub(crate) fn read(
    _service: &str,
    _account: &str,
) -> Result<Option<Zeroizing<String>>, StoreError> {
    Err(StoreError::Unavailable)
}

pub(crate) fn read_bytes(
    _service: &str,
    _account: &str,
) -> Result<Option<Zeroizing<Vec<u8>>>, StoreError> {
    Err(StoreError::Unavailable)
}

pub(crate) fn write(
    _service: &str,
    _account: &str,
    _label: &str,
    _value: &str,
) -> Result<(), StoreError> {
    Err(StoreError::Unavailable)
}

pub(crate) fn write_bytes(
    _service: &str,
    _account: &str,
    _label: &str,
    _value: &[u8],
) -> Result<(), StoreError> {
    Err(StoreError::Unavailable)
}

pub(crate) fn clear(_service: &str, _account: &str) -> Result<bool, StoreError> {
    Err(StoreError::Unavailable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_linux_stub_always_returns_unavailable() {
        assert_eq!(open("xyz.manut.desktop.api"), Err(StoreError::Unavailable));
        assert_eq!(
            kept("xyz.manut.desktop.api", "session"),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            read("xyz.manut.desktop.api", "session"),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            read_bytes("xyz.manut.desktop.api", "session"),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            write("xyz.manut.desktop.api", "session", "label", "secret"),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            write_bytes("xyz.manut.desktop.api", "session", "label", b"secret"),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            clear("xyz.manut.desktop.api", "session"),
            Err(StoreError::Unavailable)
        );
    }
}
