//! Non-Windows verification tests (macOS and Linux).
//!
//! Ensures the crate compiles everywhere and every store operation answers
//! `StoreError::Unavailable` (`"unavailable"`) without leaking paths or secrets.

#![cfg(not(windows))]

use std::path::PathBuf;
use win_secrets::{SecretStore, StoreError};

#[test]
fn every_store_call_answers_unavailable_on_non_windows() {
    let dir = PathBuf::from("/tmp/manut-non-windows-test-user-alice");

    let open_err = SecretStore::open(&dir).unwrap_err();
    assert_eq!(open_err, StoreError::Unavailable);
    assert_eq!(open_err.code(), "unavailable");
    assert_eq!(open_err.to_string(), "unavailable");
    assert_eq!(format!("{open_err:?}"), "unavailable");

    let store = SecretStore::new(&dir);
    assert_eq!(store.kept("openai"), Err(StoreError::Unavailable));
    assert_eq!(store.read("openai"), Err(StoreError::Unavailable));
    assert_eq!(
        store.write("openai", "made-up-secret-value"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(store.clear("openai"), Err(StoreError::Unavailable));

    // Debug never leaks the path or username.
    let debug = format!("{store:?}");
    assert!(!debug.contains("alice"), "debug leaked path: {debug}");
    assert!(!debug.contains("/tmp/"), "debug leaked path: {debug}");
}
