# Sealed secrets on Windows (`win-secrets`, item 417)

`apps/desktop/src-tauri/crates/win-secrets` is a standalone Rust crate that seals per-user secrets on Windows using the
Windows Data Protection API (DPAPI). On macOS and Linux the crate compiles with no Windows dependencies and every call
returns `"unavailable"`, so the desktop app can depend on it everywhere when a later slice wires it in.

## What it does

- **Seals per user with Windows DPAPI.** Each secret is encrypted with `CryptProtectData` for the current Windows user
  with `CRYPTPROTECT_UI_FORBIDDEN` and never the local-machine flag. A fixed application label plus the account name is
  passed as `pOptionalEntropy`, so a sealed file copied or renamed to another account name fails to open.
- **One file per account.** Allowed account names are 1 to 200 ASCII characters of letters, digits, `.`, `_`, `-` and
  `/`, with traversal segments (`.` and `..`), empty segments, trailing dots, drive letters, backslashes and Windows
  reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9`) refused. Each account maps to
  a fixed-length lowercase filename (`s-<sha256-hex>.sealed`) so two accounts that differ only in letter case keep two
  separate values on case-insensitive NTFS.
- **Bounded, versioned envelope.** Every sealed file starts with a 46-byte header (`MNWSECRT`, little-endian `u16`
  version `1`, little-endian `u32` ciphertext length, and a 32-byte SHA-256 digest over header and ciphertext). Values
  are limited to 256 KiB (UTF-8 bytes), and files larger than 1 MiB are refused before being read whole.
- **Atomic replacement and cross-process locking.** Writes acquire an exclusive `LockFileEx` lock on `store.lock`
  (returning `locked` after 5 seconds), remove any leftover `tmp-*.tmp` files from interrupted writes, write a randomly
  named temp file in the same folder, flush it with `FlushFileBuffers`, close it, and replace the target file with
  `MoveFileExW` (`MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH`). Reads ignore leftover temp files.
- **Private folder and file access lists.** The store folder must sit on a local drive (UNC paths, mapped network
  drives reported as `DRIVE_REMOTE`, relative paths and bare drive roots are refused). It is created if missing with a
  protected Windows DACL (`SE_DACL_PROTECTED`, inheritance disabled) granting access only to the current user
  (`TokenUser`) and `SYSTEM`. If the folder or `store.lock` already exists with wider access and belongs to the current
  user (or the current process's default owner), its DACL is tightened and verified. Before reading or checking an
  existing account file, its own owner and protected `[TokenUser, SYSTEM]` DACL are verified fail-closed (so a file with
  a weakened ACE is never decrypted); `write` tightens an eligible user-owned target before atomically replacing it. Any
  foreign owner, symlink, NTFS junction or multi-link hardlink (`nNumberOfLinks != 1`, including on the write target) is
  refused.
- **Memory hygiene and leak-free errors.** Returned secrets live in `Zeroizing<String>`, every DPAPI buffer is zeroized
  before `LocalFree`, `StoreError` carries only short fixed ASCII codes (never secret bytes, ciphertext or user paths),
  and `SecretStore`'s `Debug` omits the folder path.

## What it protects against, and what it does not

- **Protects against:** another user account on the same computer, a copied disk or backup read on another computer or
  under another user account, and a sealed file copied to another account's name.
- **Does not protect against:** another program running under the same Windows user account. Windows Credential Manager
  does not protect against same-user programs either.
- **Administrator password reset:** if an administrator resets the Windows sign-in password instead of the user changing
  it with the old password, the user's DPAPI master key may no longer unlock and sealed files may stop opening. When
  that happens, the person signs in or pastes their key again.
- **Why not Windows Credential Manager:** one generic credential entry in Windows Credential Manager holds at most
  2,560 bytes (`CRED_MAX_CREDENTIAL_BLOB_SIZE`), which is too small for sign-in session tokens.
- **What `clear` guarantees and does not:** `clear` removes the sealed file from the folder and reports whether one was
  there (`Ok(true)` or `Ok(false)`), but it does not promise that the underlying disk blocks, SSD wear-leveling space or
  filesystem journal no longer hold previous ciphertext bytes.
