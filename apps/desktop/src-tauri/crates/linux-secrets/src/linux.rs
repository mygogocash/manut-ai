//! Linux freedesktop.org Secret Service D-Bus backend (`org.freedesktop.secrets`).
//!
//! Security invariants:
//! - Connects strictly via `Channel::open_private` after validating that the
//!   session bus address uses local Unix domain sockets only (never network,
//!   process-spawning, or autolaunch transports).
//! - Verifies filesystem socket ownership (`uid == geteuid()`) and socket file
//!   type (`S_IFSOCK`, rejecting symlinks) before connecting, then enforces
//!   kernel `SO_PEERCRED` (`cred.uid == geteuid()`, `cred.pid > 0`) on the
//!   connected Unix socket fd **before** sending `org.freedesktop.DBus.Hello`.
//! - Sends `org.freedesktop.DBus.Hello` explicitly under `DBUS_TIMEOUT` (5s),
//!   resolves the unique owner of `org.freedesktop.secrets` via `GetNameOwner`,
//!   verifies `GetConnectionUnixUser(&unique_owner) == geteuid()`, and pins all
//!   subsequent Secret Service RPCs to that unique bus name.
//! - Decodes `GetSecret` zero-copy directly from the `DBusMessage` via
//!   `Get<'a> for &'a [u8]` (`dbus_message_iter_get_fixed_array`), validating
//!   `parameters.is_empty()` and `1..=MAX_VALUE_BYTES` before allocating once
//!   at exact capacity inside `Zeroizing<Vec<u8>>`.
//! - Bounds `SearchItems` and `Attributes` decoding and classifies wire type
//!   mismatches directly as `StoreError::Corrupt`.
//! - Never writes plaintext fallback files to disk and never invokes
//!   `org.freedesktop.Secret.Service.Unlock` (fail-closed on locked keyrings).

use std::collections::{BTreeMap, HashMap};
use std::ffi::OsStr;
use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::os::unix::io::RawFd;
use std::path::Path;
use std::time::Duration;

use dbus::Message;
use dbus::arg::{ArgType, Iter, IterAppend, RefArg, Variant};
use dbus::blocking::{BlockingSender, Connection};
use dbus::channel::Channel;
use dbus::strings::BusName;
use zeroize::Zeroizing;

use crate::StoreError;
use crate::account::MAX_VALUE_BYTES;
use crate::address::{
    UnixBusEndpoint, format_unix_path_address, validate_dbus_address, validate_socket_path,
};
use crate::protocol::{MAX_OBJECT_PATH_LEN, MAX_SEARCH_ITEMS, RawSecret, SecretServiceRpc};

/// Well-known D-Bus name of the freedesktop.org Secret Service daemon.
const SECRET_SERVICE_BUS: &str = "org.freedesktop.secrets";

/// Root object path of `org.freedesktop.Secret.Service`.
const SECRET_SERVICE_PATH: &str = "/org/freedesktop/secrets";

/// D-Bus interfaces defined by the freedesktop.org Secret Service specification.
const IFACE_SERVICE: &str = "org.freedesktop.Secret.Service";
const IFACE_COLLECTION: &str = "org.freedesktop.Secret.Collection";
const IFACE_ITEM: &str = "org.freedesktop.Secret.Item";
const IFACE_SESSION: &str = "org.freedesktop.Secret.Session";
const IFACE_PROMPT: &str = "org.freedesktop.Secret.Prompt";
const IFACE_PROPERTIES: &str = "org.freedesktop.DBus.Properties";

/// D-Bus daemon bus name, path, and interface for registration and UID pinning.
const DBUS_DAEMON_BUS: &str = "org.freedesktop.DBus";
const DBUS_DAEMON_PATH: &str = "/org/freedesktop/DBus";
const DBUS_DAEMON_IFACE: &str = "org.freedesktop.DBus";

/// Error names used for fail-closed error classification.
const ERR_IS_LOCKED: &str = "org.freedesktop.Secret.Error.IsLocked";
const ERR_NO_SUCH_OBJECT: &str = "org.freedesktop.Secret.Error.NoSuchObject";
const ERR_NO_SESSION: &str = "org.freedesktop.Secret.Error.NoSession";

/// Hard upper bound for every blocking D-Bus RPC including `Hello`.
const DBUS_TIMEOUT: Duration = Duration::from_secs(5);

/// Maximum number of attribute entries decoded from `Item.Attributes`.
const MAX_ITEM_ATTRIBUTES: usize = 64;

/// Maximum cumulative byte size of keys + values decoded from `Item.Attributes`.
const MAX_ATTRIBUTE_TOTAL_BYTES: usize = 8 * 1024;

/// Maximum allowed byte length of `Secret.content_type`.
const MAX_CONTENT_TYPE_LEN: usize = 256;

/// Returns the current process effective UID via POSIX `geteuid(2)`.
fn current_euid() -> u32 {
    // SAFETY: `geteuid()` is a pure POSIX query with no pointers or invariants
    // that can fail.
    unsafe { libc::geteuid() }
}

/// Pure validation of kernel `SO_PEERCRED` values.
fn verify_peer_cred_values(
    pid: libc::pid_t,
    uid: libc::uid_t,
    expected_euid: u32,
) -> Result<(), StoreError> {
    if pid <= 0 || uid != expected_euid {
        return Err(StoreError::PermissionDenied);
    }
    Ok(())
}

/// Verifies via kernel `SO_PEERCRED` that the connected Unix domain socket
/// peer runs as the current effective UID (`expected_euid`), closing abstract-
/// socket spoofing, ancestor-symlink tricks, and `lstat`-to-`connect` TOCTOU
/// races before `Hello` or any Secret Service RPC is sent.
fn verify_socket_peer_uid(fd: RawFd, expected_euid: u32) -> Result<(), StoreError> {
    if fd < 0 {
        return Err(StoreError::PermissionDenied);
    }
    let mut cred = libc::ucred {
        pid: 0,
        uid: u32::MAX,
        gid: u32::MAX,
    };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: `cred` is valid writable stack storage of `len` bytes for Linux
    // `SO_PEERCRED`; `getsockopt` writes at most `len` bytes into `cred`.
    let rc = unsafe {
        libc::getsockopt(
            fd,
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast::<libc::c_void>(),
            &mut len,
        )
    };
    if rc != 0 || (len as usize) != std::mem::size_of::<libc::ucred>() {
        return Err(StoreError::PermissionDenied);
    }
    verify_peer_cred_values(cred.pid, cred.uid, expected_euid)
}

/// Validates a filesystem Unix domain socket path before connecting.
fn verify_unix_socket_path(path: &Path, euid: u32) -> Result<(), StoreError> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(err) if err.kind() == ErrorKind::NotFound => return Err(StoreError::Unavailable),
        Err(err) if err.kind() == ErrorKind::PermissionDenied => {
            return Err(StoreError::PermissionDenied);
        }
        Err(_) => return Err(StoreError::Io),
    };
    if meta.file_type().is_symlink() || !meta.file_type().is_socket() {
        return Err(StoreError::PermissionDenied);
    }
    if meta.uid() != euid {
        return Err(StoreError::PermissionDenied);
    }
    Ok(())
}

/// Resolves and validates the local Unix session D-Bus address without ever
/// triggering `dbus-launch` / X11 autolaunch.
pub(crate) fn resolve_session_bus_address(explicit: Option<&str>) -> Result<String, StoreError> {
    let euid = current_euid();
    let dbus_env = std::env::var_os("DBUS_SESSION_BUS_ADDRESS");
    let xdg_env = std::env::var_os("XDG_RUNTIME_DIR");
    resolve_session_bus_address_from(explicit, dbus_env.as_deref(), xdg_env.as_deref(), euid)
}

/// Pure/injectable address resolution helper tested across `DBUS_SESSION_BUS_ADDRESS`
/// and `$XDG_RUNTIME_DIR/bus` combinations without mutating process environment.
fn resolve_session_bus_address_from(
    explicit: Option<&str>,
    dbus_env: Option<&OsStr>,
    xdg_env: Option<&OsStr>,
    euid: u32,
) -> Result<String, StoreError> {
    if let Some(raw) = explicit {
        return validate_and_verify_address(raw, euid);
    }

    if let Some(env_val) = dbus_env {
        let raw = env_val.to_str().ok_or(StoreError::PermissionDenied)?;
        if raw.is_empty() {
            return Err(StoreError::Unavailable);
        }
        return validate_and_verify_address(raw, euid);
    }

    // Fallback when DBUS_SESSION_BUS_ADDRESS is unset: check the standard
    // systemd user bus at `$XDG_RUNTIME_DIR/bus` only if the runtime directory
    // is a non-symlink directory owned by `euid` with mode `0700` (no group or
    // other permission bits).
    let Some(runtime_val) = xdg_env else {
        return Err(StoreError::Unavailable);
    };
    let runtime_raw = runtime_val.to_str().ok_or(StoreError::PermissionDenied)?;
    if runtime_raw.is_empty() {
        return Err(StoreError::Unavailable);
    }
    let runtime_str = if runtime_raw.len() > 1 {
        runtime_raw.strip_suffix('/').unwrap_or(runtime_raw)
    } else {
        runtime_raw
    };
    validate_socket_path(runtime_str)?;

    let runtime_path = Path::new(runtime_str);
    let dir_meta = match fs::symlink_metadata(runtime_path) {
        Ok(m) => m,
        Err(err) if err.kind() == ErrorKind::NotFound => return Err(StoreError::Unavailable),
        Err(err) if err.kind() == ErrorKind::PermissionDenied => {
            return Err(StoreError::PermissionDenied);
        }
        Err(_) => return Err(StoreError::Io),
    };
    if dir_meta.file_type().is_symlink() || !dir_meta.file_type().is_dir() {
        return Err(StoreError::PermissionDenied);
    }
    if dir_meta.uid() != euid || (dir_meta.mode() & 0o077) != 0 {
        return Err(StoreError::PermissionDenied);
    }

    let bus_path = runtime_path.join("bus");
    verify_unix_socket_path(&bus_path, euid)?;
    let bus_str = bus_path.to_str().ok_or(StoreError::PermissionDenied)?;
    format_unix_path_address(bus_str)
}

fn validate_and_verify_address(raw: &str, euid: u32) -> Result<String, StoreError> {
    let endpoints = validate_dbus_address(raw)?;
    let mut any_reachable = false;
    let mut saw_abstract = false;
    let mut saw_missing = false;

    for ep in &endpoints {
        match ep {
            UnixBusEndpoint::Path(path) => match verify_unix_socket_path(path, euid) {
                Ok(()) => any_reachable = true,
                Err(StoreError::Unavailable) => saw_missing = true,
                Err(other) => return Err(other),
            },
            UnixBusEndpoint::Abstract(_) => {
                // Kernel `SO_PEERCRED` verification runs immediately after
                // `Channel::open_private` and before `Hello`.
                saw_abstract = true;
            }
        }
    }

    if !any_reachable && !saw_abstract && saw_missing {
        return Err(StoreError::Unavailable);
    }
    Ok(raw.to_owned())
}

fn is_no_such_object(err: &dbus::Error) -> bool {
    err.name() == Some(ERR_NO_SUCH_OBJECT)
}

/// Maps any `dbus::Error` strictly to a zero-payload [`StoreError`].
fn map_dbus_error(err: &dbus::Error) -> StoreError {
    match err.name().unwrap_or("") {
        ERR_IS_LOCKED | "org.freedesktop.DBus.Error.InteractiveAuthorizationRequired" => {
            StoreError::Locked
        }
        "org.freedesktop.DBus.Error.AccessDenied"
        | "org.freedesktop.DBus.Error.AuthFailed"
        | "org.freedesktop.DBus.Error.BadAddress" => StoreError::PermissionDenied,
        "org.freedesktop.DBus.Error.ServiceUnknown"
        | "org.freedesktop.DBus.Error.NameHasNoOwner"
        | "org.freedesktop.DBus.Error.FileNotFound"
        | "org.freedesktop.DBus.Error.NoServer"
        | "org.freedesktop.DBus.Error.NotSupported"
        | "org.freedesktop.DBus.Error.Spawn.ExecFailed"
        | "org.freedesktop.DBus.Error.Spawn.ChildExited"
        | "org.freedesktop.DBus.Error.Spawn.ChildSignaled"
        | "org.freedesktop.DBus.Error.Spawn.Failed"
        | "org.freedesktop.DBus.Error.AddressInUse" => StoreError::Unavailable,
        ERR_NO_SESSION
        | ERR_NO_SUCH_OBJECT
        | "org.freedesktop.DBus.Error.InvalidArgs"
        | "org.freedesktop.DBus.Error.UnknownMethod"
        | "org.freedesktop.DBus.Error.UnknownInterface"
        | "org.freedesktop.DBus.Error.UnknownObject"
        | "org.freedesktop.DBus.Error.UnknownProperty" => StoreError::Corrupt,
        _ => StoreError::Io,
    }
}

/// Sends `org.freedesktop.DBus.Hello` explicitly under [`DBUS_TIMEOUT`] (5s)
/// rather than relying on `libdbus`'s hardcoded 25-second `dbus_bus_register`
/// default timeout.
fn register_with_timeout(ch: &Channel) -> Result<(), StoreError> {
    let msg = Message::new_method_call(
        DBUS_DAEMON_BUS,
        DBUS_DAEMON_PATH,
        DBUS_DAEMON_IFACE,
        "Hello",
    )
    .map_err(|_| StoreError::Io)?;
    let reply = ch
        .send_with_reply_and_block(msg, DBUS_TIMEOUT)
        .map_err(|err| map_dbus_error(&err))?;

    let mut iter = reply.iter_init();
    let unique: &str = iter.get().ok_or(StoreError::Corrupt)?;
    if iter.next() || !unique.starts_with(':') || unique.len() > 255 {
        return Err(StoreError::Corrupt);
    }
    Ok(())
}

/// Resolves `GetNameOwner("org.freedesktop.secrets")` and verifies
/// `GetConnectionUnixUser(&unique_owner) == euid`.
fn resolve_pinned_secret_service_owner(conn: &Connection, euid: u32) -> Result<String, StoreError> {
    let mut owner_msg = Message::new_method_call(
        DBUS_DAEMON_BUS,
        DBUS_DAEMON_PATH,
        DBUS_DAEMON_IFACE,
        "GetNameOwner",
    )
    .map_err(|_| StoreError::Io)?;
    {
        let mut ap = IterAppend::new(&mut owner_msg);
        ap.append(SECRET_SERVICE_BUS);
    }
    let owner_reply = conn
        .send_with_reply_and_block(owner_msg, DBUS_TIMEOUT)
        .map_err(|err| map_dbus_error(&err))?;

    let mut owner_iter = owner_reply.iter_init();
    let unique_owner: &str = owner_iter.get().ok_or(StoreError::Corrupt)?;
    if owner_iter.next()
        || !unique_owner.starts_with(':')
        || unique_owner.len() > 255
        || BusName::new(unique_owner).is_err()
    {
        return Err(StoreError::Corrupt);
    }
    let pinned = unique_owner.to_owned();

    let mut uid_msg = Message::new_method_call(
        DBUS_DAEMON_BUS,
        DBUS_DAEMON_PATH,
        DBUS_DAEMON_IFACE,
        "GetConnectionUnixUser",
    )
    .map_err(|_| StoreError::Io)?;
    {
        let mut ap = IterAppend::new(&mut uid_msg);
        ap.append(pinned.as_str());
    }
    let uid_reply = conn
        .send_with_reply_and_block(uid_msg, DBUS_TIMEOUT)
        .map_err(|err| map_dbus_error(&err))?;

    let mut uid_iter = uid_reply.iter_init();
    let owner_uid: u32 = uid_iter.get().ok_or(StoreError::Corrupt)?;
    if uid_iter.next() {
        return Err(StoreError::Corrupt);
    }
    if owner_uid != euid {
        return Err(StoreError::PermissionDenied);
    }
    Ok(pinned)
}

/// Copies a D-Bus object path into an owned `String` only after enforcing
/// [`MAX_OBJECT_PATH_LEN`], avoiding unbounded pre-validation allocations.
fn bounded_path_string(path: dbus::Path<'_>) -> Result<String, StoreError> {
    let raw: &str = &path;
    if raw.len() > MAX_OBJECT_PATH_LEN {
        return Err(StoreError::Corrupt);
    }
    Ok(raw.to_owned())
}

/// Decodes a `GetSecret` reply zero-copy via `Get<'a> for &'a [u8]`
/// (`dbus_message_iter_get_fixed_array`), validating `parameters.is_empty()` and
/// `1..=MAX_VALUE_BYTES` before allocating once at exact capacity inside
/// `Zeroizing<Vec<u8>>`.
fn decode_get_secret_reply(reply: &Message) -> Result<RawSecret, StoreError> {
    let mut iter = reply.iter_init();
    if iter.arg_type() != ArgType::Struct || &*iter.signature() != "(oayays)" {
        return Err(StoreError::Corrupt);
    }
    let mut st = iter.recurse(ArgType::Struct).ok_or(StoreError::Corrupt)?;

    let ret_session: dbus::Path<'_> = st.get().ok_or(StoreError::Corrupt)?;
    if !st.next() {
        return Err(StoreError::Corrupt);
    }

    let params: &[u8] = st.get().ok_or(StoreError::Corrupt)?;
    if !st.next() {
        return Err(StoreError::Corrupt);
    }

    let value: &[u8] = st.get().ok_or(StoreError::Corrupt)?;
    if !st.next() {
        return Err(StoreError::Corrupt);
    }

    let content_type: &str = st.get().ok_or(StoreError::Corrupt)?;
    if st.next() || iter.next() {
        return Err(StoreError::Corrupt);
    }

    if !params.is_empty() || content_type.len() > MAX_CONTENT_TYPE_LEN || value.is_empty() {
        return Err(StoreError::Corrupt);
    }
    if value.len() > MAX_VALUE_BYTES {
        return Err(StoreError::ValueTooLarge);
    }

    let session = bounded_path_string(ret_session)?;
    let mut value_buf = Zeroizing::new(Vec::with_capacity(value.len()));
    value_buf.extend_from_slice(value);

    Ok(RawSecret {
        session,
        parameters: Zeroizing::new(Vec::new()),
        value: value_buf,
        content_type: content_type.to_owned(),
    })
}

/// Decodes `org.freedesktop.DBus.Properties.Get` returning a `bool` variant.
fn decode_bool_property_reply(reply: &Message) -> Result<bool, StoreError> {
    let mut iter = reply.iter_init();
    let mut var = iter.recurse(ArgType::Variant).ok_or(StoreError::Corrupt)?;
    let val: bool = var.get().ok_or(StoreError::Corrupt)?;
    if var.next() || iter.next() {
        return Err(StoreError::Corrupt);
    }
    Ok(val)
}

/// Decodes `org.freedesktop.DBus.Properties.Get` returning a bounded `a{ss}`
/// attribute map without allowing unbounded heap growth.
fn decode_attributes_property_reply(
    reply: &Message,
) -> Result<BTreeMap<String, String>, StoreError> {
    let mut iter = reply.iter_init();
    let mut var = iter.recurse(ArgType::Variant).ok_or(StoreError::Corrupt)?;
    if var.arg_type() != ArgType::Array || &*var.signature() != "a{ss}" {
        return Err(StoreError::Corrupt);
    }
    let mut arr = var.recurse(ArgType::Array).ok_or(StoreError::Corrupt)?;
    if var.next() || iter.next() {
        return Err(StoreError::Corrupt);
    }

    let mut out = BTreeMap::new();
    let mut entry_count: usize = 0;
    let mut total_bytes: usize = 0;
    while arr.arg_type() != ArgType::Invalid {
        entry_count += 1;
        if entry_count > MAX_ITEM_ATTRIBUTES {
            return Err(StoreError::Corrupt);
        }
        let mut entry = arr.recurse(ArgType::DictEntry).ok_or(StoreError::Corrupt)?;
        let k: &str = entry.get().ok_or(StoreError::Corrupt)?;
        if !entry.next() {
            return Err(StoreError::Corrupt);
        }
        let v: &str = entry.get().ok_or(StoreError::Corrupt)?;
        if entry.next() {
            return Err(StoreError::Corrupt);
        }
        total_bytes = total_bytes
            .checked_add(k.len())
            .and_then(|n| n.checked_add(v.len()))
            .ok_or(StoreError::Corrupt)?;
        if total_bytes > MAX_ATTRIBUTE_TOTAL_BYTES {
            return Err(StoreError::Corrupt);
        }
        if out.insert(k.to_owned(), v.to_owned()).is_some() {
            return Err(StoreError::Corrupt);
        }
        arr.next();
    }
    Ok(out)
}

/// Decodes `Collection.SearchItems` returning at most [`MAX_SEARCH_ITEMS`]
/// bounded object paths.
fn decode_search_items_reply(reply: &Message) -> Result<Vec<String>, StoreError> {
    let mut iter = reply.iter_init();
    if iter.arg_type() != ArgType::Array || &*iter.signature() != "ao" {
        return Err(StoreError::Corrupt);
    }
    let mut arr = iter.recurse(ArgType::Array).ok_or(StoreError::Corrupt)?;
    if iter.next() {
        return Err(StoreError::Corrupt);
    }

    let mut paths = Vec::new();
    while arr.arg_type() != ArgType::Invalid {
        if paths.len() >= MAX_SEARCH_ITEMS {
            return Err(StoreError::Corrupt);
        }
        let p: dbus::Path<'_> = arr.get().ok_or(StoreError::Corrupt)?;
        paths.push(bounded_path_string(p)?);
        arr.next();
    }
    Ok(paths)
}

/// Live Linux D-Bus client pinned to the verified unique bus name of
/// `org.freedesktop.secrets`.
pub(crate) struct DbusSecretService {
    conn: Connection,
    owner: String,
}

impl DbusSecretService {
    pub(crate) fn connect(explicit_address: Option<&str>) -> Result<Self, StoreError> {
        let euid = current_euid();
        let addr = resolve_session_bus_address(explicit_address)?;
        let mut ch = Channel::open_private(&addr).map_err(|err| {
            let mapped = map_dbus_error(&err);
            if mapped == StoreError::Io {
                StoreError::Unavailable
            } else {
                mapped
            }
        })?;
        if !ch.is_connected() {
            return Err(StoreError::Unavailable);
        }

        // Verify kernel peer UID (`SO_PEERCRED`) on the connected Unix domain
        // socket BEFORE sending `Hello` or any Secret Service RPC.
        ch.set_watch_enabled(true);
        let fd = ch.watch().fd;
        ch.set_watch_enabled(false);
        verify_socket_peer_uid(fd, euid)?;

        register_with_timeout(&ch)?;
        let conn = Connection::from(ch);
        let owner = resolve_pinned_secret_service_owner(&conn, euid)?;
        Ok(Self { conn, owner })
    }

    fn call_property_get(
        &self,
        object_path: &str,
        iface: &str,
        prop: &str,
    ) -> Result<Option<Message>, StoreError> {
        let path = dbus::Path::new(object_path).map_err(|_| StoreError::Corrupt)?;
        let mut msg = Message::new_method_call(self.owner.as_str(), path, IFACE_PROPERTIES, "Get")
            .map_err(|_| StoreError::Io)?;
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append(iface);
            ap.append(prop);
        }
        match self.conn.send_with_reply_and_block(msg, DBUS_TIMEOUT) {
            Ok(reply) => Ok(Some(reply)),
            Err(err) if is_no_such_object(&err) => Ok(None),
            Err(err) => Err(map_dbus_error(&err)),
        }
    }
}

impl SecretServiceRpc for DbusSecretService {
    fn verify_service_available(&self) -> Result<(), StoreError> {
        // Peer socket UID (`SO_PEERCRED`), unique bus owner (`GetNameOwner`),
        // and daemon UID (`GetConnectionUnixUser`) were already verified and
        // pinned during `connect()`; confirm the pinned owner is still alive.
        let mut msg = Message::new_method_call(
            DBUS_DAEMON_BUS,
            DBUS_DAEMON_PATH,
            DBUS_DAEMON_IFACE,
            "GetConnectionUnixUser",
        )
        .map_err(|_| StoreError::Io)?;
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append(self.owner.as_str());
        }
        let reply = self
            .conn
            .send_with_reply_and_block(msg, DBUS_TIMEOUT)
            .map_err(|err| map_dbus_error(&err))?;
        let mut iter = reply.iter_init();
        let owner_uid: u32 = iter.get().ok_or(StoreError::Corrupt)?;
        if iter.next() {
            return Err(StoreError::Corrupt);
        }
        if owner_uid != current_euid() {
            return Err(StoreError::PermissionDenied);
        }
        Ok(())
    }

    fn read_default_collection(&self) -> Result<String, StoreError> {
        let mut msg = Message::new_method_call(
            self.owner.as_str(),
            SECRET_SERVICE_PATH,
            IFACE_SERVICE,
            "ReadAlias",
        )
        .map_err(|_| StoreError::Io)?;
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append("default");
        }
        let reply = self
            .conn
            .send_with_reply_and_block(msg, DBUS_TIMEOUT)
            .map_err(|err| map_dbus_error(&err))?;

        let mut iter = reply.iter_init();
        let path: dbus::Path<'_> = iter.get().ok_or(StoreError::Corrupt)?;
        if iter.next() {
            return Err(StoreError::Corrupt);
        }
        bounded_path_string(path)
    }

    fn is_collection_locked(&self, collection: &str) -> Result<bool, StoreError> {
        let Some(reply) = self.call_property_get(collection, IFACE_COLLECTION, "Locked")? else {
            return Err(StoreError::Unavailable);
        };
        decode_bool_property_reply(&reply)
    }

    fn search_collection(
        &self,
        collection: &str,
        attrs: &BTreeMap<String, String>,
    ) -> Result<Vec<String>, StoreError> {
        let path = dbus::Path::new(collection).map_err(|_| StoreError::Corrupt)?;
        let mut msg =
            Message::new_method_call(self.owner.as_str(), path, IFACE_COLLECTION, "SearchItems")
                .map_err(|_| StoreError::Io)?;
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append(attrs);
        }
        let reply = self
            .conn
            .send_with_reply_and_block(msg, DBUS_TIMEOUT)
            .map_err(|err| map_dbus_error(&err))?;
        decode_search_items_reply(&reply)
    }

    fn item_attributes(&self, item: &str) -> Result<Option<BTreeMap<String, String>>, StoreError> {
        let Some(reply) = self.call_property_get(item, IFACE_ITEM, "Attributes")? else {
            return Ok(None);
        };
        decode_attributes_property_reply(&reply).map(Some)
    }

    fn is_item_locked(&self, item: &str) -> Result<Option<bool>, StoreError> {
        let Some(reply) = self.call_property_get(item, IFACE_ITEM, "Locked")? else {
            return Ok(None);
        };
        decode_bool_property_reply(&reply).map(Some)
    }

    fn open_plain_session(&self) -> Result<String, StoreError> {
        let mut msg = Message::new_method_call(
            self.owner.as_str(),
            SECRET_SERVICE_PATH,
            IFACE_SERVICE,
            "OpenSession",
        )
        .map_err(|_| StoreError::Io)?;
        {
            let mut iter = IterAppend::new(&mut msg);
            iter.append("plain");
            iter.append(Variant(""));
        }
        let reply = self
            .conn
            .send_with_reply_and_block(msg, DBUS_TIMEOUT)
            .map_err(|err| map_dbus_error(&err))?;

        let mut iter = reply.iter_init();
        let mut out_var: Iter<'_> = iter.recurse(ArgType::Variant).ok_or(StoreError::Corrupt)?;
        match out_var.arg_type() {
            ArgType::String => {
                let s: &str = out_var.get().ok_or(StoreError::Corrupt)?;
                if !s.is_empty() || out_var.next() {
                    return Err(StoreError::Corrupt);
                }
            }
            ArgType::Array => {
                let bytes: &[u8] = out_var.get().ok_or(StoreError::Corrupt)?;
                if !bytes.is_empty() || out_var.next() {
                    return Err(StoreError::Corrupt);
                }
            }
            _ => return Err(StoreError::Corrupt),
        }
        if !iter.next() {
            return Err(StoreError::Corrupt);
        }
        let session_path: dbus::Path<'_> = iter.get().ok_or(StoreError::Corrupt)?;
        if iter.next() {
            return Err(StoreError::Corrupt);
        }
        bounded_path_string(session_path)
    }

    fn close_session(&self, session: &str) {
        let Ok(path) = dbus::Path::new(session) else {
            return;
        };
        let Ok(msg) = Message::new_method_call(self.owner.as_str(), path, IFACE_SESSION, "Close")
        else {
            return;
        };
        let _ = self.conn.send_with_reply_and_block(msg, DBUS_TIMEOUT);
    }

    fn get_secret(&self, item: &str, session: &str) -> Result<Option<RawSecret>, StoreError> {
        let item_path = dbus::Path::new(item).map_err(|_| StoreError::Corrupt)?;
        let session_path = dbus::Path::new(session).map_err(|_| StoreError::Corrupt)?;
        let mut msg =
            Message::new_method_call(self.owner.as_str(), item_path, IFACE_ITEM, "GetSecret")
                .map_err(|_| StoreError::Io)?;
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append(session_path);
        }
        match self.conn.send_with_reply_and_block(msg, DBUS_TIMEOUT) {
            Ok(reply) => decode_get_secret_reply(&reply).map(Some),
            Err(err) if is_no_such_object(&err) => Ok(None),
            Err(err) => Err(map_dbus_error(&err)),
        }
    }

    fn create_item(
        &self,
        collection: &str,
        label: &str,
        attrs: &BTreeMap<String, String>,
        session: &str,
        secret: &[u8],
        content_type: &str,
    ) -> Result<(String, String), StoreError> {
        let collection_path = dbus::Path::new(collection).map_err(|_| StoreError::Corrupt)?;
        let session_path = dbus::Path::new(session).map_err(|_| StoreError::Corrupt)?;
        let attrs_map: HashMap<String, String> =
            attrs.iter().map(|(k, v)| (k.clone(), v.clone())).collect();

        let mut props: HashMap<&str, Variant<Box<dyn RefArg>>> = HashMap::with_capacity(2);
        props.insert(
            "org.freedesktop.Secret.Item.Label",
            Variant(Box::new(label.to_owned()) as Box<dyn RefArg>),
        );
        props.insert(
            "org.freedesktop.Secret.Item.Attributes",
            Variant(Box::new(attrs_map) as Box<dyn RefArg>),
        );

        let empty_params: &[u8] = &[];
        let secret_tuple = (session_path, empty_params, secret, content_type);

        let mut msg = Message::new_method_call(
            self.owner.as_str(),
            collection_path,
            IFACE_COLLECTION,
            "CreateItem",
        )
        .map_err(|_| StoreError::Io)?;
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append(props);
            ap.append(secret_tuple);
            ap.append(true);
        }
        let reply = self
            .conn
            .send_with_reply_and_block(msg, DBUS_TIMEOUT)
            .map_err(|err| map_dbus_error(&err))?;

        let mut iter = reply.iter_init();
        let item_path: dbus::Path<'_> = iter.get().ok_or(StoreError::Corrupt)?;
        if !iter.next() {
            return Err(StoreError::Corrupt);
        }
        let prompt_path: dbus::Path<'_> = iter.get().ok_or(StoreError::Corrupt)?;
        if iter.next() {
            return Err(StoreError::Corrupt);
        }
        let item = bounded_path_string(item_path)?;
        let prompt = bounded_path_string(prompt_path)?;
        Ok((item, prompt))
    }

    fn delete_item(&self, item: &str) -> Result<Option<String>, StoreError> {
        let path = dbus::Path::new(item).map_err(|_| StoreError::Corrupt)?;
        let msg = Message::new_method_call(self.owner.as_str(), path, IFACE_ITEM, "Delete")
            .map_err(|_| StoreError::Io)?;
        match self.conn.send_with_reply_and_block(msg, DBUS_TIMEOUT) {
            Ok(reply) => {
                let mut iter = reply.iter_init();
                let prompt_path: dbus::Path<'_> = iter.get().ok_or(StoreError::Corrupt)?;
                if iter.next() {
                    return Err(StoreError::Corrupt);
                }
                Ok(Some(bounded_path_string(prompt_path)?))
            }
            Err(err) if is_no_such_object(&err) => Ok(None),
            Err(err) => Err(map_dbus_error(&err)),
        }
    }

    fn dismiss_prompt(&self, prompt: &str) {
        let Ok(path) = dbus::Path::new(prompt) else {
            return;
        };
        let Ok(msg) = Message::new_method_call(self.owner.as_str(), path, IFACE_PROMPT, "Dismiss")
        else {
            return;
        };
        let _ = self.conn.send_with_reply_and_block(msg, DBUS_TIMEOUT);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_secret_reply(
        session: &str,
        params: &[u8],
        value: &[u8],
        content_type: &str,
    ) -> Message {
        let mut msg = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_ITEM,
            "GetSecret",
        )
        .unwrap();
        let sp = dbus::Path::new(session).unwrap();
        {
            let mut ap = IterAppend::new(&mut msg);
            ap.append((sp, params, value, content_type));
        }
        msg
    }

    #[test]
    fn peer_cred_checks_reject_invalid_fd_nonpositive_pid_and_wrong_uid() {
        let me = current_euid();
        assert_eq!(verify_peer_cred_values(1234, me, me), Ok(()));
        assert_eq!(
            verify_peer_cred_values(1234, me.wrapping_add(1), me),
            Err(StoreError::PermissionDenied)
        );
        assert_eq!(
            verify_peer_cred_values(0, me, me),
            Err(StoreError::PermissionDenied)
        );
        assert_eq!(
            verify_peer_cred_values(-1, me, me),
            Err(StoreError::PermissionDenied)
        );
        assert_eq!(
            verify_socket_peer_uid(-1, me),
            Err(StoreError::PermissionDenied)
        );
    }

    #[test]
    fn zero_copy_get_secret_decoder_enforces_bounds_and_wire_types() {
        let ok_msg = make_secret_reply(
            "/org/freedesktop/secrets/session/s1",
            &[],
            b"exact-secret",
            "text/plain; charset=utf-8",
        );
        let decoded = decode_get_secret_reply(&ok_msg).unwrap();
        assert_eq!(decoded.session, "/org/freedesktop/secrets/session/s1");
        assert!(decoded.parameters.is_empty());
        assert_eq!(decoded.value.as_slice(), b"exact-secret");
        assert_eq!(decoded.content_type, "text/plain; charset=utf-8");

        // Non-empty parameters -> Corrupt before value copy.
        let with_params = make_secret_reply(
            "/org/freedesktop/secrets/session/s1",
            &[1, 2, 3],
            b"secret",
            "text/plain",
        );
        assert_eq!(
            decode_get_secret_reply(&with_params).unwrap_err(),
            StoreError::Corrupt
        );

        // Empty value -> Corrupt.
        let empty = make_secret_reply(
            "/org/freedesktop/secrets/session/s1",
            &[],
            &[],
            "text/plain",
        );
        assert_eq!(
            decode_get_secret_reply(&empty).unwrap_err(),
            StoreError::Corrupt
        );

        // Oversized value (> 256 KiB) -> ValueTooLarge.
        let big = vec![b'a'; MAX_VALUE_BYTES + 1];
        let over = make_secret_reply(
            "/org/freedesktop/secrets/session/s1",
            &[],
            &big,
            "text/plain",
        );
        assert_eq!(
            decode_get_secret_reply(&over).unwrap_err(),
            StoreError::ValueTooLarge
        );

        // Oversized content-type -> Corrupt.
        let long_ct = "a".repeat(MAX_CONTENT_TYPE_LEN + 1);
        let bad_ct = make_secret_reply("/org/freedesktop/secrets/session/s1", &[], b"ok", &long_ct);
        assert_eq!(
            decode_get_secret_reply(&bad_ct).unwrap_err(),
            StoreError::Corrupt
        );

        // Wrong wire type -> Corrupt (never Io).
        let mut wrong = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_ITEM,
            "GetSecret",
        )
        .unwrap();
        {
            let mut ap = IterAppend::new(&mut wrong);
            ap.append("not-a-struct");
        }
        assert_eq!(
            decode_get_secret_reply(&wrong).unwrap_err(),
            StoreError::Corrupt
        );
    }

    #[test]
    fn bounded_search_and_attribute_decoders_enforce_caps_and_types() {
        let mut too_many = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login",
            IFACE_COLLECTION,
            "SearchItems",
        )
        .unwrap();
        let many_paths: Vec<dbus::Path<'static>> = (0..=MAX_SEARCH_ITEMS)
            .map(|i| {
                dbus::Path::new(format!("/org/freedesktop/secrets/collection/login/{i}")).unwrap()
            })
            .collect();
        {
            let mut ap = IterAppend::new(&mut too_many);
            ap.append(many_paths);
        }
        assert_eq!(
            decode_search_items_reply(&too_many),
            Err(StoreError::Corrupt)
        );

        // Wrong type on Properties.Get -> Corrupt.
        let mut bad_bool = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login",
            IFACE_PROPERTIES,
            "Get",
        )
        .unwrap();
        {
            let mut ap = IterAppend::new(&mut bad_bool);
            ap.append(Variant("not-a-bool"));
        }
        assert_eq!(
            decode_bool_property_reply(&bad_bool),
            Err(StoreError::Corrupt)
        );

        // Oversized attributes dict (> MAX_ITEM_ATTRIBUTES) -> Corrupt.
        let mut big_attrs = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_PROPERTIES,
            "Get",
        )
        .unwrap();
        let mut map: HashMap<String, String> = HashMap::new();
        for i in 0..=MAX_ITEM_ATTRIBUTES {
            map.insert(format!("k{i}"), "v".to_owned());
        }
        {
            let mut ap = IterAppend::new(&mut big_attrs);
            ap.append(Variant(map));
        }
        assert_eq!(
            decode_attributes_property_reply(&big_attrs),
            Err(StoreError::Corrupt)
        );
    }

    #[test]
    fn resolve_session_bus_address_from_rejects_empty_and_unset_env() {
        let me = current_euid();
        assert_eq!(
            resolve_session_bus_address_from(None, None, None, me),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            resolve_session_bus_address_from(
                None,
                Some(OsStr::new("")),
                Some(OsStr::new("/run/user/1000")),
                me
            ),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            resolve_session_bus_address_from(None, None, Some(OsStr::new("")), me),
            Err(StoreError::Unavailable)
        );
        assert_eq!(
            resolve_session_bus_address_from(None, None, Some(OsStr::new("relative/dir")), me),
            Err(StoreError::PermissionDenied)
        );
    }

    #[test]
    fn empty_zero_arg_replies_return_corrupt_without_panicking() {
        let empty_msg = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_ITEM,
            "GetSecret",
        )
        .unwrap();

        assert_eq!(
            decode_get_secret_reply(&empty_msg).unwrap_err(),
            StoreError::Corrupt
        );
        assert_eq!(
            decode_search_items_reply(&empty_msg),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            decode_attributes_property_reply(&empty_msg),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            decode_bool_property_reply(&empty_msg),
            Err(StoreError::Corrupt)
        );

        let mut wrong_var = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_PROPERTIES,
            "Get",
        )
        .unwrap();
        {
            let mut ap = IterAppend::new(&mut wrong_var);
            ap.append(Variant("not-an-array"));
        }
        assert_eq!(
            decode_attributes_property_reply(&wrong_var),
            Err(StoreError::Corrupt)
        );
    }

    #[test]
    fn attributes_decoder_rejects_duplicate_and_repeated_empty_keys() {
        let mut dup_msg = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_PROPERTIES,
            "Get",
        )
        .unwrap();
        let dup_pairs = [("k", "v1"), ("k", "v2")];
        let dup_dict = dbus::arg::Dict::new(dup_pairs.iter().copied());
        {
            let mut ap = IterAppend::new(&mut dup_msg);
            ap.append(Variant(dup_dict));
        }
        assert_eq!(
            decode_attributes_property_reply(&dup_msg),
            Err(StoreError::Corrupt)
        );

        let mut flood_msg = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login/1",
            IFACE_PROPERTIES,
            "Get",
        )
        .unwrap();
        let repeated_empty = vec![("", ""); MAX_ITEM_ATTRIBUTES + 1];
        let flood_dict = dbus::arg::Dict::new(repeated_empty.iter().copied());
        {
            let mut ap = IterAppend::new(&mut flood_msg);
            ap.append(Variant(flood_dict));
        }
        assert_eq!(
            decode_attributes_property_reply(&flood_msg),
            Err(StoreError::Corrupt)
        );
    }

    #[test]
    fn bounded_path_string_enforces_max_object_path_len() {
        let exact = format!("/{}", "a".repeat(MAX_OBJECT_PATH_LEN - 1));
        assert_eq!(
            bounded_path_string(dbus::Path::new(exact.clone()).unwrap()),
            Ok(exact)
        );

        let over = format!("/{}", "a".repeat(MAX_OBJECT_PATH_LEN));
        assert_eq!(
            bounded_path_string(dbus::Path::new(over.clone()).unwrap()),
            Err(StoreError::Corrupt)
        );

        let over_secret = make_secret_reply(&over, &[], b"ok", "text/plain");
        assert_eq!(
            decode_get_secret_reply(&over_secret).unwrap_err(),
            StoreError::Corrupt
        );

        let mut over_search = Message::new_method_call(
            "org.freedesktop.secrets",
            "/org/freedesktop/secrets/collection/login",
            IFACE_COLLECTION,
            "SearchItems",
        )
        .unwrap();
        {
            let mut ap = IterAppend::new(&mut over_search);
            ap.append(vec![dbus::Path::new(over).unwrap()]);
        }
        assert_eq!(
            decode_search_items_reply(&over_search),
            Err(StoreError::Corrupt)
        );
    }
}
