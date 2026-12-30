//! Linux freedesktop.org Secret Service D-Bus backend (`org.freedesktop.secrets`).
//!
//! Security invariants:
//! - Connects strictly via `Connection::new_address` after validating that the
//!   session bus address uses local Unix domain sockets only (never `tcp:`,
//!   never `unixexec:`, never `autolaunch:`, never `dbus-launch`).
//! - Verifies filesystem socket ownership (`uid == geteuid()`) and socket file
//!   type (`S_IFSOCK`, rejecting symlinks) before connecting.
//! - Verifies `org.freedesktop.secrets` is owned by the current effective UID
//!   via `org.freedesktop.DBus.GetConnectionUnixUser`.
//! - Never writes plaintext fallback files to disk and never invokes
//!   `org.freedesktop.Secret.Service.Unlock` (fail-closed on locked keyrings).
//! - Applies a bounded 5-second timeout to every D-Bus RPC and wraps all
//!   secret byte buffers in `Zeroizing<Vec<u8>>`.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::path::Path;
use std::time::Duration;

use dbus::Message;
use dbus::arg::{Iter, IterAppend, RefArg, Variant};
use dbus::blocking::stdintf::org_freedesktop_dbus::Properties;
use dbus::blocking::{BlockingSender, Connection};
use zeroize::Zeroizing;

use crate::StoreError;
use crate::address::{
    UnixBusEndpoint, format_unix_path_address, validate_dbus_address, validate_socket_path,
};
use crate::protocol::{RawSecret, SecretServiceRpc};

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

/// D-Bus daemon bus name, path, and interface for UID verification.
const DBUS_DAEMON_BUS: &str = "org.freedesktop.DBus";
const DBUS_DAEMON_PATH: &str = "/org/freedesktop/DBus";
const DBUS_DAEMON_IFACE: &str = "org.freedesktop.DBus";

/// Error names used for fail-closed error classification.
const ERR_IS_LOCKED: &str = "org.freedesktop.Secret.Error.IsLocked";
const ERR_NO_SUCH_OBJECT: &str = "org.freedesktop.Secret.Error.NoSuchObject";
const ERR_NO_SESSION: &str = "org.freedesktop.Secret.Error.NoSession";

/// Hard upper bound for every blocking D-Bus call so an unresponsive daemon
/// never hangs the caller indefinitely.
const DBUS_TIMEOUT: Duration = Duration::from_secs(5);

/// Returns the current process effective UID via POSIX `geteuid(2)`.
fn current_euid() -> u32 {
    // SAFETY: `geteuid()` is a pure POSIX query with no pointers or invariants
    // that can fail.
    unsafe { libc::geteuid() }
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

    if let Some(raw) = explicit {
        return validate_and_verify_address(raw, euid);
    }

    if let Some(env_val) = std::env::var_os("DBUS_SESSION_BUS_ADDRESS") {
        let raw = env_val.to_str().ok_or(StoreError::PermissionDenied)?;
        if raw.is_empty() {
            return Err(StoreError::Unavailable);
        }
        return validate_and_verify_address(raw, euid);
    }

    // Fallback when DBUS_SESSION_BUS_ADDRESS is unset: check the standard
    // systemd user bus at `$XDG_RUNTIME_DIR/bus` if the runtime directory is
    // strictly private (0700) and owned by the current effective UID.
    let Some(runtime_val) = std::env::var_os("XDG_RUNTIME_DIR") else {
        return Err(StoreError::Unavailable);
    };
    let runtime_str = runtime_val.to_str().ok_or(StoreError::PermissionDenied)?;
    if runtime_str.is_empty() {
        return Err(StoreError::Unavailable);
    }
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
        ERR_IS_LOCKED => StoreError::Locked,
        "org.freedesktop.DBus.Error.AccessDenied" | "org.freedesktop.DBus.Error.AuthFailed" => {
            StoreError::PermissionDenied
        }
        "org.freedesktop.DBus.Error.ServiceUnknown"
        | "org.freedesktop.DBus.Error.NameHasNoOwner"
        | "org.freedesktop.DBus.Error.FileNotFound"
        | "org.freedesktop.DBus.Error.NoServer"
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

/// Live Linux D-Bus client for `org.freedesktop.secrets`.
pub(crate) struct DbusSecretService {
    conn: Connection,
}

impl DbusSecretService {
    pub(crate) fn connect(explicit_address: Option<&str>) -> Result<Self, StoreError> {
        let addr = resolve_session_bus_address(explicit_address)?;
        let conn = Connection::new_address(&addr).map_err(|err| {
            let mapped = map_dbus_error(&err);
            if mapped == StoreError::Io {
                StoreError::Unavailable
            } else {
                mapped
            }
        })?;
        Ok(Self { conn })
    }
}

impl SecretServiceRpc for DbusSecretService {
    fn verify_service_available(&self) -> Result<(), StoreError> {
        let proxy = self
            .conn
            .with_proxy(DBUS_DAEMON_BUS, DBUS_DAEMON_PATH, DBUS_TIMEOUT);
        let (owner_uid,): (u32,) = proxy
            .method_call(
                DBUS_DAEMON_IFACE,
                "GetConnectionUnixUser",
                (SECRET_SERVICE_BUS,),
            )
            .map_err(|err| map_dbus_error(&err))?;

        if owner_uid != current_euid() {
            return Err(StoreError::PermissionDenied);
        }
        Ok(())
    }

    fn read_default_collection(&self) -> Result<String, StoreError> {
        let proxy = self
            .conn
            .with_proxy(SECRET_SERVICE_BUS, SECRET_SERVICE_PATH, DBUS_TIMEOUT);
        let (path,): (dbus::Path<'static>,) = proxy
            .method_call(IFACE_SERVICE, "ReadAlias", ("default",))
            .map_err(|err| map_dbus_error(&err))?;
        Ok(path.to_string())
    }

    fn is_collection_locked(&self, collection: &str) -> Result<bool, StoreError> {
        let path = dbus::Path::new(collection).map_err(|_| StoreError::Corrupt)?;
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        proxy
            .get::<bool>(IFACE_COLLECTION, "Locked")
            .map_err(|err| map_dbus_error(&err))
    }

    fn search_collection(
        &self,
        collection: &str,
        attrs: &BTreeMap<String, String>,
    ) -> Result<Vec<String>, StoreError> {
        let path = dbus::Path::new(collection).map_err(|_| StoreError::Corrupt)?;
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        let (paths,): (Vec<dbus::Path<'static>>,) = proxy
            .method_call(IFACE_COLLECTION, "SearchItems", (attrs,))
            .map_err(|err| map_dbus_error(&err))?;
        Ok(paths.into_iter().map(|p| p.to_string()).collect())
    }

    fn item_attributes(&self, item: &str) -> Result<Option<BTreeMap<String, String>>, StoreError> {
        let path = dbus::Path::new(item).map_err(|_| StoreError::Corrupt)?;
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        match proxy.get::<BTreeMap<String, String>>(IFACE_ITEM, "Attributes") {
            Ok(attrs) => Ok(Some(attrs)),
            Err(err) if is_no_such_object(&err) => Ok(None),
            Err(err) => Err(map_dbus_error(&err)),
        }
    }

    fn is_item_locked(&self, item: &str) -> Result<Option<bool>, StoreError> {
        let path = dbus::Path::new(item).map_err(|_| StoreError::Corrupt)?;
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        match proxy.get::<bool>(IFACE_ITEM, "Locked") {
            Ok(locked) => Ok(Some(locked)),
            Err(err) if is_no_such_object(&err) => Ok(None),
            Err(err) => Err(map_dbus_error(&err)),
        }
    }

    fn open_plain_session(&self) -> Result<String, StoreError> {
        let mut msg = Message::new_method_call(
            SECRET_SERVICE_BUS,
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
        let _output: Variant<Iter<'_>> = iter.get().ok_or(StoreError::Corrupt)?;
        if !iter.next() {
            return Err(StoreError::Corrupt);
        }
        let session_path: dbus::Path<'_> = iter.get().ok_or(StoreError::Corrupt)?;
        Ok(session_path.to_string())
    }

    fn close_session(&self, session: &str) {
        let Ok(path) = dbus::Path::new(session) else {
            return;
        };
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        let _: Result<(), dbus::Error> = proxy.method_call(IFACE_SESSION, "Close", ());
    }

    fn get_secret(&self, item: &str, session: &str) -> Result<Option<RawSecret>, StoreError> {
        let item_path = dbus::Path::new(item).map_err(|_| StoreError::Corrupt)?;
        let session_path = dbus::Path::new(session).map_err(|_| StoreError::Corrupt)?;
        let proxy = self
            .conn
            .with_proxy(SECRET_SERVICE_BUS, item_path, DBUS_TIMEOUT);
        type WireSecret = (dbus::Path<'static>, Vec<u8>, Vec<u8>, String);
        match proxy.method_call::<(WireSecret,), _, _, _>(IFACE_ITEM, "GetSecret", (session_path,))
        {
            Ok(((ret_session, raw_params, raw_value, content_type),)) => Ok(Some(RawSecret {
                session: ret_session.to_string(),
                parameters: Zeroizing::new(raw_params),
                value: Zeroizing::new(raw_value),
                content_type,
            })),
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

        let proxy = self
            .conn
            .with_proxy(SECRET_SERVICE_BUS, collection_path, DBUS_TIMEOUT);
        let (item_path, prompt_path): (dbus::Path<'static>, dbus::Path<'static>) = proxy
            .method_call(IFACE_COLLECTION, "CreateItem", (props, secret_tuple, true))
            .map_err(|err| map_dbus_error(&err))?;

        Ok((item_path.to_string(), prompt_path.to_string()))
    }

    fn delete_item(&self, item: &str) -> Result<Option<String>, StoreError> {
        let path = dbus::Path::new(item).map_err(|_| StoreError::Corrupt)?;
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        match proxy.method_call::<(dbus::Path<'static>,), _, _, _>(IFACE_ITEM, "Delete", ()) {
            Ok((prompt_path,)) => Ok(Some(prompt_path.to_string())),
            Err(err) if is_no_such_object(&err) => Ok(None),
            Err(err) => Err(map_dbus_error(&err)),
        }
    }

    fn dismiss_prompt(&self, prompt: &str) {
        let Ok(path) = dbus::Path::new(prompt) else {
            return;
        };
        let proxy = self.conn.with_proxy(SECRET_SERVICE_BUS, path, DBUS_TIMEOUT);
        let _: Result<(), dbus::Error> = proxy.method_call(IFACE_PROMPT, "Dismiss", ());
    }
}
