//! Non-Linux verification tests (macOS and Windows).
//!
//! Ensures the crate compiles everywhere without D-Bus dependencies and every
//! store operation answers `StoreError::Unavailable` (`"unavailable"`) without
//! leaking service names, addresses, or secrets.

#![cfg(not(target_os = "linux"))]

use linux_secrets::{DEFAULT_SERVICE, SecretStore, StoreError};

#[test]
fn every_store_call_answers_unavailable_on_non_linux() {
    let open_err = SecretStore::open(DEFAULT_SERVICE).unwrap_err();
    assert_eq!(open_err, StoreError::Unavailable);
    assert_eq!(open_err.code(), "unavailable");
    assert_eq!(open_err.to_string(), "unavailable");
    assert_eq!(format!("{open_err:?}"), "unavailable");

    let addr_err = SecretStore::open_with_address(DEFAULT_SERVICE, "unix:path=/run/user/1000/bus")
        .unwrap_err();
    assert_eq!(addr_err, StoreError::Unavailable);

    let store = SecretStore::new("xyz.manut.desktop.alice-service");
    assert_eq!(store.kept("openai"), Err(StoreError::Unavailable));
    assert_eq!(store.read("openai"), Err(StoreError::Unavailable));
    assert_eq!(store.read_bytes("openai"), Err(StoreError::Unavailable));
    assert_eq!(
        store.write("openai", "made-up-secret-value"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(
        store.write_with_label("openai", "Label", "made-up-secret-value"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(
        store.write_bytes("openai", b"made-up-secret-bytes"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(
        store.write_bytes_with_label("openai", "Label", b"made-up-secret-bytes"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(store.clear("openai"), Err(StoreError::Unavailable));

    let debug = format!("{store:?}");
    assert_eq!(debug, "SecretStore { .. }");
    assert!(!debug.contains("alice"), "debug leaked service: {debug}");
}
