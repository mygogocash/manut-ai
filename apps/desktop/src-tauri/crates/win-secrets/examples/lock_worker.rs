//! Multi-process test helper for `tests/windows_store.rs`.
//!
//! Lives under `examples/` so it is never linked into the library and never
//! weakens `src/`'s zero-process-start source audit. Accepts only positional
//! CLI arguments (no environment variables read or written):
//! - `write <dir> <account> <worker_tag> <iters> <go_file>`: waits until
//!   `<go_file>` exists, then writes `<iters>` distinct made-up payloads to
//!   `<account>`.
//! - `hold-lock <dir> <ready_file> <release_file>`: acquires an exclusive
//!   Win32 `LockFileEx` lock on `<dir>\store.lock`, creates `<ready_file>`, and
//!   holds the lock until `<release_file>` appears (or a 30-second safety cap).

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() {
    if let Err(msg) = run_windows() {
        eprintln!("lock_worker failed: {msg}");
        std::process::exit(1);
    }
}

#[cfg(windows)]
fn run_windows() -> Result<(), String> {
    use std::fs;
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::ptr;
    use std::thread;
    use std::time::{Duration, Instant};

    use win_secrets::SecretStore;
    use windows_sys::Win32::Foundation::{
        CloseHandle, GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
        FILE_SHARE_WRITE, LOCKFILE_EXCLUSIVE_LOCK, LockFileEx, OPEN_ALWAYS, UnlockFileEx,
    };
    use windows_sys::Win32::System::IO::OVERLAPPED;

    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        return Err("missing mode".into());
    }

    match args[1].as_str() {
        "write" => {
            if args.len() != 7 {
                return Err(
                    "expected: write <dir> <account> <worker_tag> <iters> <go_file>".into(),
                );
            }
            let dir = PathBuf::from(&args[2]);
            let account = &args[3];
            let tag = &args[4];
            let iters: usize = args[5].parse().map_err(|_| "bad iters".to_string())?;
            let go_file = PathBuf::from(&args[6]);

            let store = SecretStore::open(&dir).map_err(|e| format!("open: {e}"))?;

            let deadline = Instant::now() + Duration::from_secs(20);
            while !go_file.exists() {
                if Instant::now() >= deadline {
                    return Err("timed out waiting for go signal".into());
                }
                thread::sleep(Duration::from_millis(5));
            }

            for i in 0..iters {
                let body = format!(
                    "worker:{tag}:iter:{i:04}:thai:ร้านมะลิ:{}:end:{i:04}",
                    "x".repeat(512)
                );
                store
                    .write(account, &body)
                    .map_err(|e| format!("write {i}: {e}"))?;
            }
            Ok(())
        }
        "hold-lock" => {
            if args.len() != 5 {
                return Err("expected: hold-lock <dir> <ready_file> <release_file>".into());
            }
            let dir = PathBuf::from(&args[2]);
            let ready_file = PathBuf::from(&args[3]);
            let release_file = PathBuf::from(&args[4]);

            // Ensure the store folder exists before opening `store.lock`.
            let _ = SecretStore::open(&dir).map_err(|e| format!("open: {e}"))?;
            let lock_path = dir.join("store.lock");
            let mut wide: Vec<u16> = lock_path.as_os_str().encode_wide().collect();
            wide.push(0);

            let handle = unsafe {
                CreateFileW(
                    wide.as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    ptr::null(),
                    OPEN_ALWAYS,
                    FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
                    ptr::null_mut(),
                )
            };
            if handle.is_null() || handle == INVALID_HANDLE_VALUE {
                return Err("could not open store.lock".into());
            }

            let mut overlapped = OVERLAPPED::default();
            let locked =
                unsafe { LockFileEx(handle, LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, &mut overlapped) };
            if locked == 0 {
                unsafe {
                    CloseHandle(handle);
                }
                return Err("LockFileEx failed".into());
            }

            fs::write(&ready_file, b"ready").map_err(|_| "write ready_file".to_string())?;

            let deadline = Instant::now() + Duration::from_secs(30);
            while !release_file.exists() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }

            let mut unlock_ov = OVERLAPPED::default();
            unsafe {
                UnlockFileEx(handle, 0, 1, 0, &mut unlock_ov);
                CloseHandle(handle);
            }
            Ok(())
        }
        _ => Err("unknown mode".into()),
    }
}
