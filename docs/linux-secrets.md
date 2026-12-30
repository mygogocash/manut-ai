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
- **Zero plaintext fallback on disk.** If no local session D-Bus socket or Secret Service daemon is reachable, or if no
  `"default"` collection exists, every operation fails closed with `StoreError::Unavailable` (`"unavailable"`). Nothing
  is ever written to a plaintext file, enforced structurally by `tests/source_audit.rs`.
- **Fail-closed on locked keyrings (never hangs on GUI prompts).** Before reading, checking, writing, or deleting, the
  crate checks `org.freedesktop.Secret.Collection.Locked` and `org.freedesktop.Secret.Item.Locked` and fails closed with
  `StoreError::Locked` (`"locked"`) if either is true. It never invokes `org.freedesktop.Secret.Service.Unlock`. If a
  daemon unexpectedly returns a non-root prompt path from `CreateItem` or `Delete`, the crate immediately calls
  `org.freedesktop.Secret.Prompt.Dismiss` and returns `StoreError::Locked`.
- **Local same-user Unix domain socket only.** The crate connects strictly through `dbus::blocking::Connection::new_address`
  after validating the address string and never calls `Connection::new_session` (which could invoke `dbus-launch` / X11
  autolaunch). Only local `unix:path=...` and `unix:abstract=...` endpoints are accepted; network (`tcp:`, `nonce-tcp:`),
  process-spawning (`unixexec:`), and `autolaunch:` transports are refused with `StoreError::PermissionDenied`.
  Filesystem socket paths must be absolute, free of `.`/`..` segments, non-symlink Unix domain sockets owned by the
  current effective UID (`geteuid`). When `DBUS_SESSION_BUS_ADDRESS` is unset (not empty), the crate checks
  `$XDG_RUNTIME_DIR/bus` only if `$XDG_RUNTIME_DIR` is a non-symlink directory owned by the current effective UID with
  no group/other permission bits (`mode & 0o077 == 0`). After connecting, it verifies
  `org.freedesktop.DBus.GetConnectionUnixUser("org.freedesktop.secrets") == geteuid()`.
- **Strict input and payload bounds.**
  - Account names follow the exact same cross-platform allowlist as `win-secrets` (1 to 200 ASCII characters of
    letters, digits, `.`, `_`, `-`, and `/`; traversal segments, empty segments, leading/trailing dots, and reserved
    device names refused).
  - Service namespaces allow 1 to 128 ASCII characters of letters, digits, `.`, `_`, and `-` with no leading/trailing
    dots or hyphens and no `..`.
  - Item labels allow 1 to 400 UTF-8 bytes, must not be whitespace-only, and refuse all ASCII/Unicode control
    characters and bidirectional spoofing/BOM code points.
  - Secret payloads are bounded to `1..=256 KiB` (`MAX_VALUE_BYTES`); empty secrets return `StoreError::EmptyValue`
    on write and `StoreError::Corrupt` on read, and values larger than 256 KiB return `StoreError::ValueTooLarge`.
  - Every D-Bus RPC uses a 5-second timeout (`DBUS_TIMEOUT`), every Secret Service session is closed in an RAII drop
    guard, duplicate or attribute-mismatched items fail closed with `StoreError::Corrupt`, and `kept()` never opens a
    session or fetches secret bytes.
- **Memory hygiene and leak-free errors.** Returned secrets live in `Zeroizing<String>` or `Zeroizing<Vec<u8>>`,
  `StoreError` is a 1-byte `Copy` enum carrying only fixed ASCII error codes (never secret bytes, D-Bus error strings,
  socket paths, or usernames), and `SecretStore`'s `Debug` always prints `SecretStore { .. }`.

## Parity with `win-secrets` (`docs/windows-secrets.md`)

| Capability | `win-secrets` (Windows, item 417) | `linux-secrets` (Linux, item 190) |
| --- | --- | --- |
| Backend | Per-user Windows DPAPI (`CryptProtectData`, `CRYPTPROTECT_UI_FORBIDDEN`) | Per-user freedesktop.org Secret Service (`org.freedesktop.secrets`, no `Unlock` prompt) |
| API surface | `SecretStore::{open, new, kept, read, write, clear}` | `SecretStore::{open, new, kept, read, read_bytes, write, write_with_label, write_bytes, write_bytes_with_label, clear}` |
| Non-target OS behavior | Compiles with zero Windows deps; returns `StoreError::Unavailable` | Compiles with zero D-Bus deps; returns `StoreError::Unavailable` |
| Account allowlist | 1..=200 ASCII `[A-Za-z0-9._-/]`, no traversal/dots/reserved names | Identical allowlist (`validate_account`) |
| Max value size | 256 KiB (`MAX_VALUE_BYTES`) | 256 KiB (`MAX_VALUE_BYTES`), empty values refused |
| Error hygiene | Zero-payload `StoreError`, `SecretStore { .. }` Debug | Zero-payload 1-byte `StoreError`, `SecretStore { .. }` Debug |
| Secret buffers | `Zeroizing<String>`, DPAPI buffers wiped before `LocalFree` | `Zeroizing<String>` / `Zeroizing<Vec<u8>>` |
| External crates | `zeroize = "=1.9.2"`, `windows-sys = "=0.61.2"` (strict subset of `src-tauri/Cargo.lock`) | `zeroize = "=1.9.2"`, `dbus = "=0.9.12"`, `libc = "=0.2.191"` (strict subset of `src-tauri/Cargo.lock`) |

## What it protects against, and what it does not

- **Protects against:** another user account on the same Linux machine, a copied disk or backup read offline (when the
  user's Secret Service login keyring is encrypted with their password), network/process-spawning `DBUS_SESSION_BUS_ADDRESS`
  redirection, silent plaintext fallback on headless machines, and cross-service or cross-account item collisions.
- **Does not protect against:** another program running under the same Linux UID. On Linux desktop sessions, any
  same-UID process can query `org.freedesktop.secrets` directly over the user's session bus.
- **Session transport (`plain`):** sessions are opened with the Secret Service `"plain"` algorithm over the local
  same-UID Unix domain socket so the crate does not hand-roll Diffie-Hellman or AES-CBC cryptography outside audited
  crates. Because `"plain"` is unencrypted on the local session bus, a same-UID process running `dbus-monitor` could
  observe bytes in transit (which is within the same-UID boundary already noted above). Transport encryption with
  `dh-ietf1024-sha256-aes128-cbc-pkcs7` can be added later if audited crypto crates are introduced.
- **C library boundary (`libdbus-1`):** every Rust-owned secret buffer is wrapped in `zeroize::Zeroizing`, but
  `libdbus-1`'s internal C `DBusMessage` buffer is freed by `dbus_message_unref` without `explicit_bzero`.
- **What `clear` guarantees and does not:** `clear` verifies attributes and deletes every matching item from the
  Secret Service collection (`Ok(true)` if removed, `Ok(false)` if absent), but disk-level wiping of the keyring
  daemon's backing database file is controlled by the Secret Service implementation (for example GNOME Keyring or
  KWallet).

## What stays parked

- **Desktop app wiring (item 294):** `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/Cargo.lock`,
  `apps/desktop/src-tauri/src/api_link.rs`, and `apps/desktop/src-tauri/src/shop_cache_key.rs` are intentionally
  untouched until item 294 wires `win-secrets` and `linux-secrets` into the desktop shell alongside Windows and Linux
  packaging.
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
      - name: Install libdbus development headers and dbus-daemon
        run: |
          sudo apt-get update
          sudo apt-get install -y libdbus-1-dev dbus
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
