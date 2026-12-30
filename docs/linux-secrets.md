# Sealed secrets on Linux (`linux-secrets`, item 190)

`apps/desktop/src-tauri/crates/linux-secrets` is a standalone Rust crate that stores per-user secrets on Linux through
the freedesktop.org Secret Service D-Bus API (`org.freedesktop.secrets`). On macOS and Windows the crate compiles with
no D-Bus dependencies and every call returns `"unavailable"`, mirroring `apps/desktop/src-tauri/crates/win-secrets`
(`docs/windows-secrets.md`, item 417) so the desktop app can depend on both crates when item 294 wires them in.

## What it does

- **Stores per user in the desktop Secret Service.** Each secret is stored inside the `"default"` collection of the
  current user's Secret Service daemon (such as GNOME Keyring, KWallet's Secret Service backend, or KeePassXC) under
  domain-separated lookup attributes:
  - `application = "xyz.manut.desktop"`
  - `schema = "manut-ai:linux-secrets:v1"`
  - `service = "<validated service>"` (for example `xyz.manut.desktop.api`)
  - `account = "<validated account>"` (for example `session`, `outpost`, `shop-cache-key`)
  - Matched items must contain all four required attributes identically; daemon-managed extra attributes (such as
    `xdg:schema`) are tolerated while mismatched items fail closed with `StoreError::Corrupt`.
- **Zero plaintext fallback on disk.** If no local session D-Bus socket or Secret Service daemon is reachable, or if no
  `"default"` collection exists, every operation fails closed with `StoreError::Unavailable` (`"unavailable"`). Nothing
  is ever written to a plaintext file, enforced structurally by `tests/source_audit.rs`.
- **Fail-closed on locked keyrings (never hangs on GUI prompts).** Before reading, checking, writing, or deleting, the
  crate checks `org.freedesktop.Secret.Collection.Locked` and `org.freedesktop.Secret.Item.Locked` and fails closed with
  `StoreError::Locked` (`"locked"`) if either is true. It never invokes `org.freedesktop.Secret.Service.Unlock`. If a
  daemon unexpectedly returns a non-root prompt path from `CreateItem` or `Delete`, the crate validates the prompt path
  against `/org/freedesktop/secrets/...` (returning `StoreError::Corrupt` if malformed), immediately calls
  `org.freedesktop.Secret.Prompt.Dismiss`, and returns `StoreError::Locked`.
- **Local same-user Unix domain socket with kernel `SO_PEERCRED` and unique-owner pinning.**
  - The crate connects strictly via `dbus::channel::Channel::open_private` after validating the address string and
    never calls `Connection::new_session` / `Channel::get_private` (which could invoke `dbus-launch` / X11 autolaunch).
  - Only local `unix:path=...` and `unix:abstract=...` endpoints (up to 107 bytes, matching Linux `sockaddr_un.sun_path`,
    with unescaped bytes restricted to the D-Bus specification's `[0-9A-Za-z_\-/.\\*]` set) are accepted; network
    (`tcp:`, `nonce-tcp:`), process-spawning (`unixexec:`), and `autolaunch:` transports are refused with
    `StoreError::PermissionDenied`.
  - Filesystem socket paths must be absolute, free of `.`/`..`/empty segments, non-symlink Unix domain sockets owned by
    the current effective UID (`geteuid`). When `DBUS_SESSION_BUS_ADDRESS` is unset (not empty), the crate checks
    `$XDG_RUNTIME_DIR/bus` only if `$XDG_RUNTIME_DIR` is a non-symlink directory owned by the current effective UID with
    no group/other permission bits (`mode & 0o077 == 0`). `SecretStore::open` pins the resolved address for the
    lifetime of the handle.
  - Immediately after `Channel::open_private` and **before** sending `org.freedesktop.DBus.Hello`, the crate verifies
    kernel `SO_PEERCRED` (`cred.pid > 0 && cred.uid == geteuid()`) on the connected socket descriptor, closing
    abstract-socket squatting, ancestor-symlink tricks, and `lstat`-to-`connect` TOCTOU races uniformly.
  - `org.freedesktop.DBus.Hello` is sent explicitly under the 5-second `DBUS_TIMEOUT` (rather than `libdbus`'s 25-second
    `dbus_bus_register` default). The crate then resolves `org.freedesktop.DBus.GetNameOwner("org.freedesktop.secrets")`,
    verifies `org.freedesktop.DBus.GetConnectionUnixUser(&unique_owner) == geteuid()`, and sends all subsequent Secret
    Service RPCs to that pinned unique bus name.
- **Strict input, protocol, and payload bounds.**
  - Account names follow the exact same cross-platform allowlist as `win-secrets` (1 to 200 ASCII characters of
    letters, digits, `.`, `_`, `-`, and `/`; traversal segments, empty segments, leading/trailing dots, and reserved
    device names refused).
  - Service namespaces allow 1 to 128 ASCII characters of letters, digits, `.`, `_`, and `-` with no leading/trailing
    dots or hyphens and no `..`.
  - Item labels allow 1 to 400 UTF-8 bytes, must not be whitespace-only, and refuse all ASCII/Unicode control
    characters and bidirectional spoofing/BOM code points.
  - Secret payloads are bounded to `1..=256 KiB` (`MAX_VALUE_BYTES`); empty secrets return `StoreError::EmptyValue`
    on write and `StoreError::Corrupt` on read, and values larger than 256 KiB return `StoreError::ValueTooLarge`.
  - `SearchItems` replies are capped at 64 paths (bounded during wire decoding and in `clear`), `Item.Attributes`
    decoding is capped at 64 entries / 8 KiB, wire type mismatches map directly to `StoreError::Corrupt`, every Secret
    Service session is closed in an RAII drop guard, duplicate or attribute-mismatched items fail closed with
    `StoreError::Corrupt`, and `kept()` never opens a session or fetches secret bytes.
- **Zero-copy secret decoding, memory hygiene, and leak-free errors.** `GetSecret` borrows `parameters` and `value`
  zero-copy directly from `DBusMessage` (`dbus_message_iter_get_fixed_array` via `Get<'a> for &'a [u8]`), validates
  `parameters.is_empty()` and `1..=256 KiB` before allocating once at exact capacity inside `Zeroizing<Vec<u8>>` (zero
  unwiped `Vec` growth reallocations and zero pre-check allocation DoS). Returned secrets live in `Zeroizing<String>` or
  `Zeroizing<Vec<u8>>`, `StoreError` is a 1-byte `Copy` enum carrying only fixed ASCII error codes (never secret bytes,
  D-Bus error strings, socket paths, or usernames), and `SecretStore`'s `Debug` always prints `SecretStore { .. }`.

## Parity with `win-secrets` (`docs/windows-secrets.md`)

| Capability | `win-secrets` (Windows, item 417) | `linux-secrets` (Linux, item 190) |
| --- | --- | --- |
| Backend | Per-user Windows DPAPI (`CryptProtectData`, `CRYPTPROTECT_UI_FORBIDDEN`) | Per-user freedesktop.org Secret Service (`org.freedesktop.secrets`, no `Unlock` prompt) |
| API surface | `SecretStore::{open, new, kept, read, write, clear}` | `SecretStore::{open, new, kept, read, read_bytes, write, write_with_label, write_bytes, write_bytes_with_label, clear}` |
| Non-target OS behavior | Compiles with zero Windows deps; returns `StoreError::Unavailable` | Compiles with zero D-Bus deps; returns `StoreError::Unavailable` |
| Account allowlist | 1..=200 ASCII `[A-Za-z0-9._-/]`, no traversal/dots/reserved names | Identical allowlist (`validate_account`) |
| Max value size | 256 KiB (`MAX_VALUE_BYTES`) | 256 KiB (`MAX_VALUE_BYTES`), empty values refused |
| Error hygiene | Zero-payload `StoreError`, `SecretStore { .. }` Debug | Zero-payload 1-byte `StoreError`, `SecretStore { .. }` Debug |
| Secret buffers | `Zeroizing<String>`, DPAPI buffers wiped before `LocalFree` | Zero-copy `GetSecret` -> exact-capacity `Zeroizing<Vec<u8>>` / `Zeroizing<String>` |
| External crates | `zeroize = "=1.9.2"`, `windows-sys = "=0.61.2"` (strict subset of `src-tauri/Cargo.lock`) | `zeroize = "=1.9.2"`, `dbus = "=0.9.12"`, `libc = "=0.2.191"` (strict subset of `src-tauri/Cargo.lock`) |

## What it protects against, and what it does not

- **Protects against:** another user account on the same Linux machine (enforced via kernel `SO_PEERCRED` on both
  filesystem and abstract Unix sockets plus `GetNameOwner`/`GetConnectionUnixUser`), a copied disk or backup read
  offline (when the user's Secret Service login keyring is encrypted with their password), network/process-spawning
  `DBUS_SESSION_BUS_ADDRESS` redirection, silent plaintext fallback on headless machines, and cross-service or
  cross-account item collisions.
- **Does not protect against:** another program running under the same Linux UID. On Linux desktop sessions, any
  same-UID process can query `org.freedesktop.secrets` directly over the user's session bus.
- **Session transport (`plain`):** sessions are opened with the Secret Service `"plain"` algorithm over the local
  same-UID Unix domain socket so the crate does not hand-roll Diffie-Hellman or AES-CBC cryptography outside audited
  crates. Because `"plain"` is unencrypted on the local session bus, a same-UID process running `dbus-monitor` could
  observe bytes in transit (which is within the same-UID boundary already noted above). Transport encryption with
  `dh-ietf1024-sha256-aes128-cbc-pkcs7` can be added later if audited crypto crates are introduced.
- **C library boundaries (`libdbus-1`):**
  - Every Rust-owned secret buffer is allocated at exact capacity directly inside `zeroize::Zeroizing` (zero Rust heap
    growth reallocations), while `libdbus-1`'s internal C `DBusMessage` buffer is freed by `dbus_message_unref` without
    `explicit_bzero`.
  - Every D-Bus RPC including `org.freedesktop.DBus.Hello` enforces the 5-second `DBUS_TIMEOUT`, while `libdbus`'s
    underlying `dbus_connection_open_private` performs its initial synchronous socket connect/SASL setup before RPC
    timeouts apply.
- **What `clear` guarantees and does not:** `clear` verifies attributes and deletes every matching item (up to 64
  candidates) from the Secret Service collection (`Ok(true)` if removed, `Ok(false)` if absent), but disk-level wiping
  of the keyring daemon's backing database file is controlled by the Secret Service implementation (for example GNOME
  Keyring or KWallet).

## What stays parked

- **Desktop app wiring (item 294):** `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/Cargo.lock`,
  `apps/desktop/src-tauri/src/api_link.rs`, `apps/desktop/src-tauri/src/shop_cache_key.rs`, and
  `apps/desktop/THIRD_PARTY_NOTICES.md` are intentionally untouched until item 294 wires `win-secrets` and
  `linux-secrets` into the desktop shell alongside Windows and Linux packaging (and aligns empty-value handling across
  platforms).
- **Real Linux desktop hardware check:** verification against live desktop keyrings (GNOME Keyring unlocked at login,
  GNOME Keyring locked, KWallet Secret Service, and headless SSH without Secret Service) remains to be run on a real
  Linux desktop machine.
- **Dedicated CI workflow (owner approval required):** `.github/workflows/linux-secrets.yml` is NOT included in this
  change because `.github/workflows/**` requires owner review. Below is the proposed standalone path-filtered workflow
  mirroring `.github/workflows/win-secrets.yml`:

```yaml
name: Linux secrets store

on:
  pull_request:
    paths:
      - "apps/desktop/src-tauri/crates/linux-secrets/**"
      - ".github/workflows/linux-secrets.yml"
  workflow_dispatch:

concurrency:
  group: linux-secrets-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  linux:
    name: Linux Secret Service store and fmt
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: Install libdbus development headers, pkg-config, and dbus-daemon
        run: |
          sudo apt-get update
          sudo apt-get install -y libdbus-1-dev pkg-config dbus
      - name: Install pinned Rust toolchain with rustfmt and clippy
        run: |
          rustup show active-toolchain
          rustc --version
          cargo --version
          rustfmt --version
      - name: Check formatting
        run: |
          cargo fmt --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --check
      - name: Check and clippy all targets (--locked)
        env:
          RUSTFLAGS: "-D warnings"
        run: |
          cargo check --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets
          cargo clippy --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets -- -D warnings
      - name: Run unit, source audit, and Linux D-Bus integration tests (--locked)
        env:
          RUSTFLAGS: "-D warnings"
        run: |
          cargo test --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets

  macos:
    name: macOS unavailable stub
    runs-on: macos-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: Install pinned Rust toolchain
        run: |
          rustup show active-toolchain
          rustc --version
          cargo --version
      - name: Check and test unavailable stub (--locked)
        env:
          RUSTFLAGS: "-D warnings"
        run: |
          cargo check --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets
          cargo test --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets

  windows:
    name: Windows unavailable stub
    runs-on: windows-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: Install pinned Rust toolchain
        run: |
          rustup show active-toolchain
          rustc --version
          cargo --version
      - name: Check and test unavailable stub (--locked)
        env:
          RUSTFLAGS: "-D warnings"
        run: |
          cargo check --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets
          cargo test --locked --manifest-path apps/desktop/src-tauri/crates/linux-secrets/Cargo.toml --all-targets
```
