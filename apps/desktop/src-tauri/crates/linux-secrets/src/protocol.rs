//! Pure freedesktop.org Secret Service protocol state machine.
//!
//! Separated from the `libdbus` transport (`src/linux.rs`) so every fail-closed
//! rule — locked collections, locked items, unexpected interactive prompts,
//! missing default collections, duplicate/ambiguous items, attribute mismatches,
//! wrong session paths, unexpected encryption parameters, oversized/empty/bad
//! UTF-8 payloads, bounded search/clear loops, and session cleanup — is verified
//! deterministically on every platform without mocking away security invariants.

use std::collections::BTreeMap;
use std::fmt;

use zeroize::Zeroizing;

use crate::StoreError;
use crate::account::{
    MAX_VALUE_BYTES, bytes_to_zeroizing_string, default_label, item_attributes, validate_account,
    validate_label, validate_secret_bytes, validate_service,
};

/// Object path prefix required for Secret Service collections, items, and sessions.
pub(crate) const SECRET_OBJECT_PREFIX: &str = "/org/freedesktop/secrets/";

/// Maximum accepted length of a Secret Service object path in bytes.
pub(crate) const MAX_OBJECT_PATH_LEN: usize = 512;

/// Maximum number of candidate items accepted from `SearchItems` before failing
/// closed (bounds memory and synchronous RPC amplification in `clear`).
pub(crate) const MAX_SEARCH_ITEMS: usize = 64;

/// Sentinel D-Bus object path meaning "no object" or "no prompt required".
pub(crate) const ROOT_OBJECT_PATH: &str = "/";

/// Content type stored for UTF-8 secrets written via `SecretStore::write`.
pub(crate) const CONTENT_TYPE_UTF8: &str = "text/plain; charset=utf-8";

/// Content type stored for raw binary secrets written via `SecretStore::write_bytes`.
pub(crate) const CONTENT_TYPE_BYTES: &str = "application/octet-stream";

/// Secret payload decoded from `org.freedesktop.Secret.Item.GetSecret`.
///
/// Both `parameters` and `value` are wrapped in `Zeroizing<Vec<u8>>`, and
/// `Debug` intentionally omits every field so secret bytes can never leak.
pub(crate) struct RawSecret {
    pub(crate) session: String,
    pub(crate) parameters: Zeroizing<Vec<u8>>,
    pub(crate) value: Zeroizing<Vec<u8>>,
    pub(crate) content_type: String,
}

impl fmt::Debug for RawSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RawSecret { .. }")
    }
}

/// Low-level freedesktop.org Secret Service RPC surface implemented by
/// `DbusSecretService` on Linux and by the in-memory mock service in tests.
pub(crate) trait SecretServiceRpc {
    /// Verifies `org.freedesktop.secrets` is running and owned by the current UID.
    fn verify_service_available(&self) -> Result<(), StoreError>;

    /// Resolves the `"default"` collection alias (`Service.ReadAlias("default")`).
    fn read_default_collection(&self) -> Result<String, StoreError>;

    /// Reads `org.freedesktop.Secret.Collection.Locked`.
    fn is_collection_locked(&self, collection: &str) -> Result<bool, StoreError>;

    /// Calls `org.freedesktop.Secret.Collection.SearchItems(attributes)`.
    fn search_collection(
        &self,
        collection: &str,
        attrs: &BTreeMap<String, String>,
    ) -> Result<Vec<String>, StoreError>;

    /// Reads `org.freedesktop.Secret.Item.Attributes`. Returns `Ok(None)` if
    /// the item disappeared concurrently (`NoSuchObject`).
    fn item_attributes(&self, item: &str) -> Result<Option<BTreeMap<String, String>>, StoreError>;

    /// Reads `org.freedesktop.Secret.Item.Locked`. Returns `Ok(None)` if the
    /// item disappeared concurrently (`NoSuchObject`).
    fn is_item_locked(&self, item: &str) -> Result<Option<bool>, StoreError>;

    /// Opens a `"plain"` Secret Service session and returns its object path.
    fn open_plain_session(&self) -> Result<String, StoreError>;

    /// Best-effort `org.freedesktop.Secret.Session.Close()` called on drop.
    fn close_session(&self, session: &str);

    /// Reads `org.freedesktop.Secret.Item.GetSecret(session)`. Returns
    /// `Ok(None)` if the item disappeared concurrently (`NoSuchObject`).
    fn get_secret(&self, item: &str, session: &str) -> Result<Option<RawSecret>, StoreError>;

    /// Calls `org.freedesktop.Secret.Collection.CreateItem(props, secret, true)`
    /// and returns `(item_path, prompt_path)`.
    fn create_item(
        &self,
        collection: &str,
        label: &str,
        attrs: &BTreeMap<String, String>,
        session: &str,
        secret: &[u8],
        content_type: &str,
    ) -> Result<(String, String), StoreError>;

    /// Calls `org.freedesktop.Secret.Item.Delete()` and returns `Ok(Some(prompt_path))`,
    /// or `Ok(None)` if the item already vanished (`NoSuchObject`).
    fn delete_item(&self, item: &str) -> Result<Option<String>, StoreError>;

    /// Best-effort `org.freedesktop.Secret.Prompt.Dismiss()` when a daemon
    /// unexpectedly returns a validated non-root prompt path.
    fn dismiss_prompt(&self, prompt: &str);
}

/// RAII guard guaranteeing `org.freedesktop.Secret.Session.Close()` runs on
/// every exit path.
struct SessionGuard<'a, R: SecretServiceRpc> {
    rpc: &'a R,
    path: String,
}

impl<'a, R: SecretServiceRpc> SessionGuard<'a, R> {
    fn open(rpc: &'a R) -> Result<Self, StoreError> {
        let path = rpc.open_plain_session()?;
        validate_secret_object_path(&path)?;
        Ok(Self { rpc, path })
    }

    fn path(&self) -> &str {
        &self.path
    }
}

impl<R: SecretServiceRpc> Drop for SessionGuard<'_, R> {
    fn drop(&mut self) {
        self.rpc.close_session(&self.path);
    }
}

fn validate_secret_object_path(path: &str) -> Result<(), StoreError> {
    if path == ROOT_OBJECT_PATH
        || path.len() > MAX_OBJECT_PATH_LEN
        || !path.starts_with(SECRET_OBJECT_PREFIX)
        || path.len() <= SECRET_OBJECT_PREFIX.len()
        || path.ends_with('/')
        || path.contains("//")
        || !path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'/'))
    {
        return Err(StoreError::Corrupt);
    }
    Ok(())
}

/// Accepts empty, `application/octet-stream`, `text/plain`, or
/// `text/plain; charset=utf-8` (or `utf8`), rejecting unknown media types or
/// non-UTF-8 charsets.
fn is_allowed_content_type(content_type: &str) -> bool {
    let trimmed = content_type.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed == CONTENT_TYPE_BYTES || trimmed == "text/plain" {
        return true;
    }
    let Some(params) = trimmed.strip_prefix("text/plain;") else {
        return false;
    };
    let mut saw_charset = false;
    for part in params.split(';') {
        let kv = part.trim();
        if kv.is_empty() {
            return false;
        }
        let Some((k, v)) = kv.split_once('=') else {
            return false;
        };
        let key = k.trim();
        let val = v.trim().trim_matches('"');
        if key == "charset" && matches!(val, "utf-8" | "utf8") && !saw_charset {
            saw_charset = true;
        } else {
            return false;
        }
    }
    saw_charset
}

/// Verifies all 4 required domain-separated attributes (`application`, `schema`,
/// `service`, `account`) match identically while tolerating daemon-managed extra
/// attributes such as GNOME Keyring's `xdg:schema`.
fn attrs_contain_expected(
    actual: &BTreeMap<String, String>,
    expected: &BTreeMap<String, String>,
) -> bool {
    expected.iter().all(|(k, v)| actual.get(k) == Some(v))
}

/// Resolves and verifies that the default Secret Service collection exists and
/// is currently unlocked. Fails closed without ever triggering interactive unlock.
fn open_unlocked_default_collection<R: SecretServiceRpc>(rpc: &R) -> Result<String, StoreError> {
    rpc.verify_service_available()?;
    let collection = rpc.read_default_collection()?;
    if collection == ROOT_OBJECT_PATH {
        return Err(StoreError::Unavailable);
    }
    validate_secret_object_path(&collection)?;
    if rpc.is_collection_locked(&collection)? {
        return Err(StoreError::Locked);
    }
    Ok(collection)
}

/// Verifies service availability and that the default collection is unlocked.
pub(crate) fn probe_open<R: SecretServiceRpc>(rpc: &R, service: &str) -> Result<(), StoreError> {
    validate_service(service)?;
    let _ = open_unlocked_default_collection(rpc)?;
    Ok(())
}

/// Reports whether an unlocked item matching `(service, account)` exists without
/// opening a session or reading secret bytes.
pub(crate) fn kept<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
) -> Result<bool, StoreError> {
    validate_service(service)?;
    validate_account(account)?;
    let collection = open_unlocked_default_collection(rpc)?;
    let attrs = item_attributes(service, account);
    let items = rpc.search_collection(&collection, &attrs)?;
    match items.len() {
        0 => Ok(false),
        1 => {
            let item = &items[0];
            validate_secret_object_path(item)?;
            let Some(actual_attrs) = rpc.item_attributes(item)? else {
                return Ok(false);
            };
            if !attrs_contain_expected(&actual_attrs, &attrs) {
                return Err(StoreError::Corrupt);
            }
            match rpc.is_item_locked(item)? {
                Some(true) => Err(StoreError::Locked),
                Some(false) => Ok(true),
                None => Ok(false),
            }
        }
        _ => Err(StoreError::Corrupt),
    }
}

/// Reads raw secret bytes for `(service, account)` into a `Zeroizing<Vec<u8>>`.
pub(crate) fn read_bytes<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
) -> Result<Option<Zeroizing<Vec<u8>>>, StoreError> {
    validate_service(service)?;
    validate_account(account)?;
    let collection = open_unlocked_default_collection(rpc)?;
    let attrs = item_attributes(service, account);
    let items = rpc.search_collection(&collection, &attrs)?;
    match items.len() {
        0 => Ok(None),
        1 => {
            let item = &items[0];
            validate_secret_object_path(item)?;
            let Some(actual_attrs) = rpc.item_attributes(item)? else {
                return Ok(None);
            };
            if !attrs_contain_expected(&actual_attrs, &attrs) {
                return Err(StoreError::Corrupt);
            }
            match rpc.is_item_locked(item)? {
                Some(true) => return Err(StoreError::Locked),
                Some(false) => {}
                None => return Ok(None),
            }

            let session = SessionGuard::open(rpc)?;
            let Some(raw) = rpc.get_secret(item, session.path())? else {
                return Ok(None);
            };
            if raw.session != session.path() {
                return Err(StoreError::Corrupt);
            }
            if !raw.parameters.is_empty() {
                return Err(StoreError::Corrupt);
            }
            if !is_allowed_content_type(&raw.content_type) {
                return Err(StoreError::Corrupt);
            }
            if raw.value.is_empty() {
                return Err(StoreError::Corrupt);
            }
            if raw.value.len() > MAX_VALUE_BYTES {
                return Err(StoreError::ValueTooLarge);
            }
            Ok(Some(raw.value))
        }
        _ => Err(StoreError::Corrupt),
    }
}

/// Reads and UTF-8 validates the secret for `(service, account)`.
pub(crate) fn read<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
) -> Result<Option<Zeroizing<String>>, StoreError> {
    let Some(bytes) = read_bytes(rpc, service, account)? else {
        return Ok(None);
    };
    bytes_to_zeroizing_string(bytes).map(Some)
}

/// Stores raw secret bytes for `(service, account)` under a validated label.
pub(crate) fn write_bytes_with_label<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
    label: &str,
    value: &[u8],
    content_type: &str,
) -> Result<(), StoreError> {
    validate_service(service)?;
    validate_account(account)?;
    validate_label(label)?;
    validate_secret_bytes(value)?;

    let collection = open_unlocked_default_collection(rpc)?;
    let attrs = item_attributes(service, account);
    let session = SessionGuard::open(rpc)?;
    let (item_path, prompt_path) = rpc.create_item(
        &collection,
        label,
        &attrs,
        session.path(),
        value,
        content_type,
    )?;

    if prompt_path != ROOT_OBJECT_PATH {
        validate_secret_object_path(&prompt_path)?;
        rpc.dismiss_prompt(&prompt_path);
        return Err(StoreError::Locked);
    }
    validate_secret_object_path(&item_path)?;
    Ok(())
}

/// Stores a UTF-8 secret with the default label.
pub(crate) fn write<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
    value: &str,
) -> Result<(), StoreError> {
    let label = default_label(service, account)?;
    write_bytes_with_label(
        rpc,
        service,
        account,
        &label,
        value.as_bytes(),
        CONTENT_TYPE_UTF8,
    )
}

/// Stores a UTF-8 secret with a caller-supplied validated label.
pub(crate) fn write_with_label<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
    label: &str,
    value: &str,
) -> Result<(), StoreError> {
    write_bytes_with_label(
        rpc,
        service,
        account,
        label,
        value.as_bytes(),
        CONTENT_TYPE_UTF8,
    )
}

/// Stores raw secret bytes with the default label.
pub(crate) fn write_bytes<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
    value: &[u8],
) -> Result<(), StoreError> {
    let label = default_label(service, account)?;
    write_bytes_with_label(rpc, service, account, &label, value, CONTENT_TYPE_BYTES)
}

/// Deletes every verified matching item for `(service, account)`.
///
/// Returns `Ok(true)` if at least one item was deleted or `Ok(false)` if none
/// existed. Refuses to delete any item whose attributes do not contain our
/// exact `(application, schema, service, account)` tuple, that requires an
/// interactive prompt, or when the candidate count exceeds [`MAX_SEARCH_ITEMS`].
pub(crate) fn clear<R: SecretServiceRpc>(
    rpc: &R,
    service: &str,
    account: &str,
) -> Result<bool, StoreError> {
    validate_service(service)?;
    validate_account(account)?;
    let collection = open_unlocked_default_collection(rpc)?;
    let attrs = item_attributes(service, account);
    let items = rpc.search_collection(&collection, &attrs)?;
    if items.is_empty() {
        return Ok(false);
    }
    if items.len() > MAX_SEARCH_ITEMS {
        return Err(StoreError::Corrupt);
    }

    // Verify every candidate before deleting any item so a mismatched or locked
    // item fails closed without partial side effects.
    let mut verified = Vec::with_capacity(items.len());
    for item in items {
        validate_secret_object_path(&item)?;
        let Some(actual_attrs) = rpc.item_attributes(&item)? else {
            continue;
        };
        if !attrs_contain_expected(&actual_attrs, &attrs) {
            return Err(StoreError::Corrupt);
        }
        match rpc.is_item_locked(&item)? {
            Some(true) => return Err(StoreError::Locked),
            Some(false) => verified.push(item),
            None => {}
        }
    }

    let mut deleted_any = false;
    for item in verified {
        if let Some(prompt_path) = rpc.delete_item(&item)? {
            if prompt_path != ROOT_OBJECT_PATH {
                validate_secret_object_path(&prompt_path)?;
                rpc.dismiss_prompt(&prompt_path);
                return Err(StoreError::Locked);
            }
            deleted_any = true;
        }
    }
    Ok(deleted_any)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;
    use crate::account::DEFAULT_SERVICE;

    #[derive(Clone)]
    struct MockItem {
        path: String,
        label: String,
        attrs: BTreeMap<String, String>,
        locked: bool,
        secret: Vec<u8>,
        content_type: String,
    }

    struct MockState {
        available: Result<(), StoreError>,
        default_collection: String,
        collection_locked: bool,
        items: Vec<MockItem>,
        next_item_id: u64,
        next_session_id: u64,
        open_sessions: Vec<String>,
        open_session_calls: usize,
        get_secret_calls: usize,
        rpc_calls: usize,
        dismissed_prompts: Vec<String>,
        force_create_prompt: Option<String>,
        force_delete_prompt: Option<String>,
        force_create_item_path: Option<String>,
        force_secret_session: Option<String>,
        force_secret_params: Vec<u8>,
        force_secret_content_type: Option<String>,
        inject_foreign_search_item: Option<MockItem>,
    }

    impl Default for MockState {
        fn default() -> Self {
            Self {
                available: Ok(()),
                default_collection: "/org/freedesktop/secrets/collection/login".to_owned(),
                collection_locked: false,
                items: Vec::new(),
                next_item_id: 1,
                next_session_id: 1,
                open_sessions: Vec::new(),
                open_session_calls: 0,
                get_secret_calls: 0,
                rpc_calls: 0,
                dismissed_prompts: Vec::new(),
                force_create_prompt: None,
                force_delete_prompt: None,
                force_create_item_path: None,
                force_secret_session: None,
                force_secret_params: Vec::new(),
                force_secret_content_type: None,
                inject_foreign_search_item: None,
            }
        }
    }

    struct MockRpc {
        state: RefCell<MockState>,
    }

    impl MockRpc {
        fn new() -> Self {
            Self {
                state: RefCell::new(MockState::default()),
            }
        }
    }

    impl SecretServiceRpc for MockRpc {
        fn verify_service_available(&self) -> Result<(), StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            st.available
        }

        fn read_default_collection(&self) -> Result<String, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            Ok(st.default_collection.clone())
        }

        fn is_collection_locked(&self, _collection: &str) -> Result<bool, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            Ok(st.collection_locked)
        }

        fn search_collection(
            &self,
            _collection: &str,
            attrs: &BTreeMap<String, String>,
        ) -> Result<Vec<String>, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            let mut found: Vec<String> = st
                .items
                .iter()
                .filter(|it| attrs.iter().all(|(k, v)| it.attrs.get(k) == Some(v)))
                .map(|it| it.path.clone())
                .collect();
            if let Some(foreign) = &st.inject_foreign_search_item {
                found.push(foreign.path.clone());
            }
            Ok(found)
        }

        fn item_attributes(
            &self,
            item: &str,
        ) -> Result<Option<BTreeMap<String, String>>, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            if let Some(foreign) = &st.inject_foreign_search_item
                && foreign.path == item
            {
                return Ok(Some(foreign.attrs.clone()));
            }
            Ok(st
                .items
                .iter()
                .find(|it| it.path == item)
                .map(|it| it.attrs.clone()))
        }

        fn is_item_locked(&self, item: &str) -> Result<Option<bool>, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            if let Some(foreign) = &st.inject_foreign_search_item
                && foreign.path == item
            {
                return Ok(Some(foreign.locked));
            }
            Ok(st
                .items
                .iter()
                .find(|it| it.path == item)
                .map(|it| it.locked))
        }

        fn open_plain_session(&self) -> Result<String, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            st.open_session_calls += 1;
            let id = st.next_session_id;
            st.next_session_id += 1;
            let path = format!("/org/freedesktop/secrets/session/s{id}");
            st.open_sessions.push(path.clone());
            Ok(path)
        }

        fn close_session(&self, session: &str) {
            let mut st = self.state.borrow_mut();
            st.open_sessions.retain(|s| s != session);
        }

        fn get_secret(&self, item: &str, session: &str) -> Result<Option<RawSecret>, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            st.get_secret_calls += 1;
            let Some(found) = st.items.iter().find(|it| it.path == item).cloned() else {
                return Ok(None);
            };
            let ret_session = st
                .force_secret_session
                .clone()
                .unwrap_or_else(|| session.to_owned());
            let params = st.force_secret_params.clone();
            let content_type = st
                .force_secret_content_type
                .clone()
                .unwrap_or(found.content_type);
            Ok(Some(RawSecret {
                session: ret_session,
                parameters: Zeroizing::new(params),
                value: Zeroizing::new(found.secret),
                content_type,
            }))
        }

        fn create_item(
            &self,
            _collection: &str,
            label: &str,
            attrs: &BTreeMap<String, String>,
            _session: &str,
            secret: &[u8],
            content_type: &str,
        ) -> Result<(String, String), StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            if let Some(prompt) = st.force_create_prompt.clone() {
                return Ok((ROOT_OBJECT_PATH.to_owned(), prompt));
            }
            if let Some(forced) = st.force_create_item_path.clone() {
                return Ok((forced, ROOT_OBJECT_PATH.to_owned()));
            }
            st.items.retain(|it| &it.attrs != attrs);
            let id = st.next_item_id;
            st.next_item_id += 1;
            let path = format!("/org/freedesktop/secrets/collection/login/{id}");
            st.items.push(MockItem {
                path: path.clone(),
                label: label.to_owned(),
                attrs: attrs.clone(),
                locked: false,
                secret: secret.to_vec(),
                content_type: content_type.to_owned(),
            });
            Ok((path, ROOT_OBJECT_PATH.to_owned()))
        }

        fn delete_item(&self, item: &str) -> Result<Option<String>, StoreError> {
            let mut st = self.state.borrow_mut();
            st.rpc_calls += 1;
            if let Some(prompt) = st.force_delete_prompt.clone() {
                return Ok(Some(prompt));
            }
            let before = st.items.len();
            st.items.retain(|it| it.path != item);
            if st.items.len() == before {
                Ok(None)
            } else {
                Ok(Some(ROOT_OBJECT_PATH.to_owned()))
            }
        }

        fn dismiss_prompt(&self, prompt: &str) {
            self.state
                .borrow_mut()
                .dismissed_prompts
                .push(prompt.to_owned());
        }
    }

    #[test]
    fn full_roundtrip_isolation_overwrite_idempotent_clear_and_session_cleanup() {
        let rpc = MockRpc::new();
        probe_open(&rpc, DEFAULT_SERVICE).unwrap();
        assert_eq!(kept(&rpc, DEFAULT_SERVICE, "session"), Ok(false));
        assert_eq!(read(&rpc, DEFAULT_SERVICE, "session"), Ok(None));
        assert_eq!(clear(&rpc, DEFAULT_SERVICE, "session"), Ok(false));

        // Write UTF-8 (including Thai text) and verify kept never calls GetSecret.
        write(&rpc, DEFAULT_SERVICE, "session", "tok-สวัสดี-1").unwrap();
        assert!(rpc.state.borrow().open_sessions.is_empty());

        let before_open = rpc.state.borrow().open_session_calls;
        let before_get = rpc.state.borrow().get_secret_calls;
        assert_eq!(kept(&rpc, DEFAULT_SERVICE, "session"), Ok(true));
        assert_eq!(rpc.state.borrow().open_session_calls, before_open);
        assert_eq!(rpc.state.borrow().get_secret_calls, before_get);

        let got = read(&rpc, DEFAULT_SERVICE, "session").unwrap().unwrap();
        assert_eq!(got.as_str(), "tok-สวัสดี-1");
        assert!(rpc.state.borrow().open_sessions.is_empty());

        // Custom label write and overwrite.
        write_with_label(
            &rpc,
            DEFAULT_SERVICE,
            "session",
            "Manut AI Session Token",
            "tok-2",
        )
        .unwrap();
        assert_eq!(rpc.state.borrow().items[0].label, "Manut AI Session Token");
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session")
                .unwrap()
                .unwrap()
                .as_str(),
            "tok-2"
        );

        // Service isolation and case-sensitive account isolation.
        write(&rpc, "xyz.manut.desktop.mcp", "session", "mcp-secret").unwrap();
        write(&rpc, DEFAULT_SERVICE, "Session", "upper-secret").unwrap();
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session")
                .unwrap()
                .unwrap()
                .as_str(),
            "tok-2"
        );
        assert_eq!(
            read(&rpc, "xyz.manut.desktop.mcp", "session")
                .unwrap()
                .unwrap()
                .as_str(),
            "mcp-secret"
        );
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "Session")
                .unwrap()
                .unwrap()
                .as_str(),
            "upper-secret"
        );

        // Clear removes only the targeted (service, account) and is idempotent.
        assert_eq!(clear(&rpc, DEFAULT_SERVICE, "session"), Ok(true));
        assert_eq!(clear(&rpc, DEFAULT_SERVICE, "session"), Ok(false));
        assert_eq!(kept(&rpc, DEFAULT_SERVICE, "session"), Ok(false));
        assert_eq!(read(&rpc, DEFAULT_SERVICE, "session"), Ok(None));
        assert_eq!(kept(&rpc, "xyz.manut.desktop.mcp", "session"), Ok(true));
        assert_eq!(kept(&rpc, DEFAULT_SERVICE, "Session"), Ok(true));
        assert!(rpc.state.borrow().open_sessions.is_empty());
    }

    #[test]
    fn binary_roundtrip_and_utf8_refusal() {
        let rpc = MockRpc::new();
        let raw = [0x00u8, 0xff, 0xfe, 0x42, 0x80];
        write_bytes(&rpc, DEFAULT_SERVICE, "bin-key", &raw).unwrap();
        let got = read_bytes(&rpc, DEFAULT_SERVICE, "bin-key")
            .unwrap()
            .unwrap();
        assert_eq!(got.as_slice(), &raw);

        // Reading non-UTF-8 secret as string fails closed with Corrupt and closes session.
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "bin-key"),
            Err(StoreError::Corrupt)
        );
        assert!(rpc.state.borrow().open_sessions.is_empty());
    }

    #[test]
    fn fails_closed_when_collection_or_item_locked_or_prompt_requested() {
        let rpc = MockRpc::new();
        write(&rpc, DEFAULT_SERVICE, "session", "secret-val").unwrap();

        // Locked collection blocks every operation.
        rpc.state.borrow_mut().collection_locked = true;
        assert_eq!(probe_open(&rpc, DEFAULT_SERVICE), Err(StoreError::Locked));
        assert_eq!(
            kept(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            read_bytes(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            write(&rpc, DEFAULT_SERVICE, "session", "new"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            clear(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        rpc.state.borrow_mut().collection_locked = false;

        // Locked individual item blocks kept, read, and clear.
        rpc.state.borrow_mut().items[0].locked = true;
        assert_eq!(
            kept(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            clear(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(rpc.state.borrow().items.len(), 1);
        rpc.state.borrow_mut().items[0].locked = false;

        // CreateItem returning a valid prompt dismisses it and fails closed with Locked.
        rpc.state.borrow_mut().force_create_prompt =
            Some("/org/freedesktop/secrets/prompt/p1".to_owned());
        assert_eq!(
            write(&rpc, DEFAULT_SERVICE, "session", "v2"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            rpc.state.borrow().dismissed_prompts,
            vec!["/org/freedesktop/secrets/prompt/p1"]
        );
        assert!(rpc.state.borrow().open_sessions.is_empty());

        // Malformed prompt_path fails closed with Corrupt and does NOT call dismiss_prompt.
        rpc.state.borrow_mut().force_create_prompt = Some("/unexpected/prompt/p99".to_owned());
        assert_eq!(
            write(&rpc, DEFAULT_SERVICE, "session", "v2"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            rpc.state.borrow().dismissed_prompts,
            vec!["/org/freedesktop/secrets/prompt/p1"]
        );
        rpc.state.borrow_mut().force_create_prompt = None;

        // Delete returning a valid prompt dismisses it and fails closed with Locked.
        rpc.state.borrow_mut().force_delete_prompt =
            Some("/org/freedesktop/secrets/prompt/p2".to_owned());
        assert_eq!(
            clear(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Locked)
        );
        assert_eq!(
            rpc.state.borrow().dismissed_prompts,
            vec![
                "/org/freedesktop/secrets/prompt/p1",
                "/org/freedesktop/secrets/prompt/p2"
            ]
        );

        // Delete returning a malformed prompt fails closed with Corrupt without dismissing.
        rpc.state.borrow_mut().force_delete_prompt = Some("/bad/prompt".to_owned());
        assert_eq!(
            clear(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            rpc.state.borrow().dismissed_prompts,
            vec![
                "/org/freedesktop/secrets/prompt/p1",
                "/org/freedesktop/secrets/prompt/p2"
            ]
        );
    }

    #[test]
    fn fails_closed_when_daemon_missing_or_foreign_or_default_collection_absent() {
        let rpc = MockRpc::new();
        rpc.state.borrow_mut().available = Err(StoreError::Unavailable);
        assert_eq!(
            probe_open(&rpc, DEFAULT_SERVICE),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            write(&rpc, DEFAULT_SERVICE, "session", "x"),
            Err(StoreError::Unavailable)
        );

        rpc.state.borrow_mut().available = Err(StoreError::PermissionDenied);
        assert_eq!(
            probe_open(&rpc, DEFAULT_SERVICE),
            Err(StoreError::PermissionDenied)
        );

        rpc.state.borrow_mut().available = Ok(());
        rpc.state.borrow_mut().default_collection = ROOT_OBJECT_PATH.to_owned();
        assert_eq!(
            probe_open(&rpc, DEFAULT_SERVICE),
            Err(StoreError::Unavailable)
        );

        rpc.state.borrow_mut().default_collection = "/unexpected/object/path".to_owned();
        assert_eq!(probe_open(&rpc, DEFAULT_SERVICE), Err(StoreError::Corrupt));
    }

    #[test]
    fn fails_closed_on_ambiguous_mismatched_and_corrupt_daemon_responses() {
        let rpc = MockRpc::new();
        write(&rpc, DEFAULT_SERVICE, "session", "s1").unwrap();

        // Duplicate item with same attributes: kept/read fail closed with Corrupt; clear removes both.
        let dup = MockItem {
            path: "/org/freedesktop/secrets/collection/login/99".to_owned(),
            ..rpc.state.borrow().items[0].clone()
        };
        rpc.state.borrow_mut().items.push(dup);
        assert_eq!(
            kept(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(clear(&rpc, DEFAULT_SERVICE, "session"), Ok(true));
        assert!(rpc.state.borrow().items.is_empty());

        // Clear refuses unbounded candidate fan-out (> MAX_SEARCH_ITEMS) without deleting.
        let attrs = item_attributes(DEFAULT_SERVICE, "flood");
        for i in 0..=MAX_SEARCH_ITEMS {
            rpc.state.borrow_mut().items.push(MockItem {
                path: format!("/org/freedesktop/secrets/collection/login/f{i}"),
                label: "Flood".to_owned(),
                attrs: attrs.clone(),
                locked: false,
                secret: b"x".to_vec(),
                content_type: CONTENT_TYPE_UTF8.to_owned(),
            });
        }
        assert_eq!(
            clear(&rpc, DEFAULT_SERVICE, "flood"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(rpc.state.borrow().items.len(), MAX_SEARCH_ITEMS + 1);
        rpc.state.borrow_mut().items.clear();

        // Foreign item returned by buggy SearchItems: kept/read/clear refuse and clear does not delete it.
        let mut wrong_attrs = BTreeMap::new();
        wrong_attrs.insert("application".to_owned(), "other.app".to_owned());
        rpc.state.borrow_mut().inject_foreign_search_item = Some(MockItem {
            path: "/org/freedesktop/secrets/collection/login/77".to_owned(),
            label: "Other".to_owned(),
            attrs: wrong_attrs,
            locked: false,
            secret: b"not-ours".to_vec(),
            content_type: CONTENT_TYPE_UTF8.to_owned(),
        });
        assert_eq!(
            kept(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            clear(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        rpc.state.borrow_mut().inject_foreign_search_item = None;

        // Corrupt GetSecret replies (wrong session, non-empty params, bad content-type, empty, oversized).
        write(&rpc, DEFAULT_SERVICE, "session", "ok").unwrap();
        rpc.state.borrow_mut().force_secret_session =
            Some("/org/freedesktop/secrets/session/other".to_owned());
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        assert!(rpc.state.borrow().open_sessions.is_empty());
        rpc.state.borrow_mut().force_secret_session = None;

        rpc.state.borrow_mut().force_secret_params = vec![1, 2, 3];
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );
        rpc.state.borrow_mut().force_secret_params.clear();

        for bad_ct in [
            "image/png",
            "text/plain; charset=iso-8859-1",
            "text/plain; foo=bar",
        ] {
            rpc.state.borrow_mut().force_secret_content_type = Some(bad_ct.to_owned());
            assert_eq!(
                read(&rpc, DEFAULT_SERVICE, "session"),
                Err(StoreError::Corrupt),
                "expected Corrupt for content_type {bad_ct:?}"
            );
        }
        rpc.state.borrow_mut().force_secret_content_type = None;

        rpc.state.borrow_mut().items[0].secret = Vec::new();
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::Corrupt)
        );

        rpc.state.borrow_mut().items[0].secret = vec![b'a'; MAX_VALUE_BYTES + 1];
        assert_eq!(
            read(&rpc, DEFAULT_SERVICE, "session"),
            Err(StoreError::ValueTooLarge)
        );

        // CreateItem returning "/" item path with "/" prompt fails closed with Corrupt.
        rpc.state.borrow_mut().force_create_item_path = Some(ROOT_OBJECT_PATH.to_owned());
        assert_eq!(
            write(&rpc, DEFAULT_SERVICE, "session", "ok"),
            Err(StoreError::Corrupt)
        );
        assert!(rpc.state.borrow().open_sessions.is_empty());
    }

    #[test]
    fn rejects_invalid_inputs_before_any_rpc_call() {
        let rpc = MockRpc::new();
        assert_eq!(
            probe_open(&rpc, "bad/service"),
            Err(StoreError::InvalidService)
        );
        assert_eq!(
            kept(&rpc, DEFAULT_SERVICE, "../escape"),
            Err(StoreError::InvalidAccount)
        );
        assert_eq!(
            write_with_label(&rpc, DEFAULT_SERVICE, "session", "bad\nlabel", "ok"),
            Err(StoreError::InvalidLabel)
        );
        assert_eq!(
            write(&rpc, DEFAULT_SERVICE, "session", ""),
            Err(StoreError::EmptyValue)
        );
        assert_eq!(
            write(
                &rpc,
                DEFAULT_SERVICE,
                "session",
                &"z".repeat(MAX_VALUE_BYTES + 1)
            ),
            Err(StoreError::ValueTooLarge)
        );
        assert_eq!(rpc.state.borrow().rpc_calls, 0);
    }

    #[test]
    fn raw_secret_debug_never_exposes_secret_bytes() {
        let raw = RawSecret {
            session: "/org/freedesktop/secrets/session/s1".to_owned(),
            parameters: Zeroizing::new(b"iv-secret-marker".to_vec()),
            value: Zeroizing::new(b"super-secret-token-value".to_vec()),
            content_type: CONTENT_TYPE_UTF8.to_owned(),
        };
        let dbg_out = format!("{raw:?}");
        assert_eq!(dbg_out, "RawSecret { .. }");
        assert!(!dbg_out.contains("super-secret-token-value"));
        assert!(!dbg_out.contains("iv-secret-marker"));
    }

    #[test]
    fn accepts_exact_max_value_boundary() {
        let rpc = MockRpc::new();
        let exact = "x".repeat(MAX_VALUE_BYTES);
        write(&rpc, DEFAULT_SERVICE, "max-acct", &exact).unwrap();
        let got = read(&rpc, DEFAULT_SERVICE, "max-acct").unwrap().unwrap();
        assert_eq!(got.len(), MAX_VALUE_BYTES);
        assert_eq!(got.as_str(), exact);
    }
}
