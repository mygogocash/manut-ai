//! Real Windows DPAPI, NTFS ACL, junction, corruption, and multi-process
//! integration tests for `win-secrets`.

#![cfg(windows)]

use std::ffi::c_void;
use std::fs;
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus};
use std::ptr;
use std::thread;
use std::time::{Duration, Instant};

use win_secrets::{
    FORMAT_VERSION, HEADER_LEN, MAGIC, MAX_FILE_BYTES, MAX_VALUE_BYTES, SecretStore, StoreError,
};
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, GetLastError, HANDLE, HLOCAL, LocalFree,
    STATUS_SUCCESS,
};
use windows_sys::Win32::Security::Authorization::{
    EXPLICIT_ACCESS_W, GRANT_ACCESS, GetNamedSecurityInfoW, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT,
    SetEntriesInAclW, SetNamedSecurityInfoW, TRUSTEE_IS_SID, TRUSTEE_IS_WELL_KNOWN_GROUP,
    TRUSTEE_W,
};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom,
};
use windows_sys::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, ACL_SIZE_INFORMATION, AclSizeInformation,
    CreateWellKnownSid, DACL_SECURITY_INFORMATION, EqualSid, GetAce, GetAclInformation,
    GetSecurityDescriptorControl, GetTokenInformation, INHERITED_ACE, IsValidSid, NO_INHERITANCE,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    SE_DACL_PRESENT, SE_DACL_PROTECTED, SECURITY_MAX_SID_SIZE, TOKEN_QUERY, TOKEN_USER, TokenUser,
    WinLocalSystemSid, WinWorldSid,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ALL_ACCESS, FILE_ATTRIBUTE_REPARSE_POINT, GetDriveTypeW, GetFileAttributesW,
    INVALID_FILE_ATTRIBUTES, RemoveDirectoryW,
};
use windows_sys::Win32::System::SystemServices::ACCESS_ALLOWED_ACE_TYPE;
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows_sys::core::PWSTR;

struct ChildGuard(Option<Child>);

impl ChildGuard {
    fn new(child: Child) -> Self {
        Self(Some(child))
    }

    fn wait(&mut self) -> ExitStatus {
        self.0
            .take()
            .expect("child already waited")
            .wait()
            .expect("wait child")
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

struct TempRoot {
    path: PathBuf,
    junctions: Vec<PathBuf>,
}

impl TempRoot {
    fn new(tag: &str) -> Self {
        let mut bytes = [0u8; 10];
        let status = unsafe {
            BCryptGenRandom(
                ptr::null_mut(),
                bytes.as_mut_ptr(),
                bytes.len() as u32,
                BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        };
        assert_eq!(status, STATUS_SUCCESS);
        let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let path = std::env::temp_dir().join(format!("manut-ws-{tag}-{hex}"));
        fs::create_dir_all(&path).expect("create temp root");
        Self {
            path,
            junctions: Vec::new(),
        }
    }

    fn path(&self) -> &Path {
        &self.path
    }

    fn register_junction(&mut self, junc: PathBuf) {
        self.junctions.push(junc);
    }
}

impl Drop for TempRoot {
    fn drop(&mut self) {
        for junc in &self.junctions {
            let mut wide: Vec<u16> = junc.as_os_str().encode_wide().collect();
            wide.push(0);
            unsafe {
                RemoveDirectoryW(wide.as_ptr());
            }
        }
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn to_wide(path: &Path) -> Vec<u16> {
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    wide.push(0);
    wide
}

fn find_only_sealed_file(dir: &Path) -> PathBuf {
    let files: Vec<PathBuf> = fs::read_dir(dir)
        .expect("read store dir")
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("s-") && n.ends_with(".sealed"))
        })
        .collect();
    assert_eq!(
        files.len(),
        1,
        "expected 1 sealed file in {dir:?}, got {files:?}"
    );
    files.into_iter().next().unwrap()
}

fn make_thai_payload(exact_bytes: usize) -> String {
    if exact_bytes == 0 {
        return String::new();
    }
    if exact_bytes == 1 {
        return "a".to_string();
    }
    let prefix = "ร้านมะลิ-ทดสอบ\r\nบรรทัดสอง\n";
    assert!(prefix.len() <= exact_bytes);
    let mut out = String::with_capacity(exact_bytes);
    out.push_str(prefix);
    while out.len() + 32 <= exact_bytes {
        out.push_str("ข้อมูลลับ12\r\n");
    }
    while out.len() < exact_bytes {
        out.push('z');
    }
    assert_eq!(out.len(), exact_bytes);
    out
}

/// Independent pure-Rust SHA-256 for test-only digest recomputation so we can
/// prove DPAPI itself rejects ciphertext tampering even with a matching envelope
/// digest.
fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    #[rustfmt::skip]
    const H0: [u32; 8] = [
        0x6a09_e667, 0xbb67_ae85, 0x3c6e_f372, 0xa54f_f53a,
        0x510e_527f, 0x9b05_688c, 0x1f83_d9ab, 0x5be0_cd19,
    ];
    #[rustfmt::skip]
    const K: [u32; 64] = [
        0x428a_2f98, 0x7137_4491, 0xb5c0_fbcf, 0xe9b5_dba5,
        0x3956_c25b, 0x59f1_11f1, 0x923f_82a4, 0xab1c_5ed5,
        0xd807_aa98, 0x1283_5b01, 0x2431_85be, 0x550c_7dc3,
        0x72be_5d74, 0x80de_b1fe, 0x9bdc_06a7, 0xc19b_f174,
        0xe49b_69c1, 0xefbe_4786, 0x0fc1_9dc6, 0x240c_a1cc,
        0x2de9_2c6f, 0x4a74_84aa, 0x5cb0_a9dc, 0x76f9_88da,
        0x983e_5152, 0xa831_c66d, 0xb003_27c8, 0xbf59_7fc7,
        0xc6e0_0bf3, 0xd5a7_9147, 0x06ca_6351, 0x1429_2967,
        0x27b7_0a85, 0x2e1b_2138, 0x4d2c_6dfc, 0x5338_0d13,
        0x650a_7354, 0x766a_0abb, 0x81c2_c92e, 0x9272_2c85,
        0xa2bf_e8a1, 0xa81a_664b, 0xc24b_8b70, 0xc76c_51a3,
        0xd192_e819, 0xd699_0624, 0xf40e_3585, 0x106a_a070,
        0x19a4_c116, 0x1e37_6c08, 0x2748_774c, 0x34b0_bcb5,
        0x391c_0cb3, 0x4ed8_aa4a, 0x5b9c_ca4f, 0x682e_6ff3,
        0x748f_82ee, 0x78a5_636f, 0x84c8_7814, 0x8cc7_0208,
        0x90be_fffa, 0xa450_6ceb, 0xbef9_a3f7, 0xc671_78f2,
    ];
    let mut padded = data.to_vec();
    let bits = (data.len() as u64) * 8;
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bits.to_be_bytes());
    let mut h = H0;
    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes(chunk[i * 4..(i + 1) * 4].try_into().unwrap());
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..(i + 1) * 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn lock_worker_exe() -> PathBuf {
    let exe = std::env::current_exe().expect("current_exe");
    for ancestor in exe.ancestors().skip(1) {
        let candidate = ancestor.join("examples").join("lock_worker.exe");
        if candidate.is_file() {
            return candidate;
        }
    }
    panic!("lock_worker example must be built before running windows_store (from {exe:?})");
}

fn assert_dacl_is_only_current_user_and_system(path: &Path) {
    // Query current user SID from process token.
    let mut raw_token: HANDLE = ptr::null_mut();
    assert_ne!(
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw_token) },
        0
    );
    let mut needed: u32 = 0;
    unsafe { GetTokenInformation(raw_token, TokenUser, ptr::null_mut(), 0, &mut needed) };
    assert_eq!(unsafe { GetLastError() }, ERROR_INSUFFICIENT_BUFFER);
    let words = (needed as usize).div_ceil(size_of::<usize>());
    let mut token_buf = vec![0usize; words];
    assert_ne!(
        unsafe {
            GetTokenInformation(
                raw_token,
                TokenUser,
                token_buf.as_mut_ptr().cast::<c_void>(),
                (words * size_of::<usize>()) as u32,
                &mut needed,
            )
        },
        0
    );
    let user_sid = unsafe { (*(token_buf.as_ptr().cast::<TOKEN_USER>())).User.Sid };
    assert_ne!(unsafe { IsValidSid(user_sid) }, 0);

    // Build SYSTEM well-known SID.
    const _: () = assert!(SECURITY_MAX_SID_SIZE as usize <= size_of::<[u64; 16]>());
    let mut sys_words = [0u64; 16];
    let mut sys_size: u32 = size_of::<[u64; 16]>() as u32;
    assert_ne!(
        unsafe {
            CreateWellKnownSid(
                WinLocalSystemSid,
                ptr::null_mut(),
                sys_words.as_mut_ptr().cast::<c_void>(),
                &mut sys_size,
            )
        },
        0
    );
    let system_sid = sys_words.as_ptr() as PSID;

    // Read DACL back from Windows via GetNamedSecurityInfoW.
    let wide = to_wide(path);
    let mut dacl: *mut ACL = ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = ptr::null_mut();
    let status = unsafe {
        GetNamedSecurityInfoW(
            wide.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut dacl,
            ptr::null_mut(),
            &mut sd,
        )
    };
    assert_eq!(status, ERROR_SUCCESS, "GetNamedSecurityInfoW failed");
    assert!(!sd.is_null());
    assert!(!dacl.is_null(), "DACL must not be NULL");

    let mut control: u16 = 0;
    let mut revision: u32 = 0;
    assert_ne!(
        unsafe { GetSecurityDescriptorControl(sd, &mut control, &mut revision) },
        0
    );
    assert_ne!(control & SE_DACL_PRESENT, 0, "SE_DACL_PRESENT must be set");
    assert_ne!(
        control & SE_DACL_PROTECTED,
        0,
        "SE_DACL_PROTECTED must be set (inheritance disabled)"
    );

    let mut size_info = ACL_SIZE_INFORMATION {
        AceCount: 0,
        AclBytesInUse: 0,
        AclBytesFree: 0,
    };
    assert_ne!(
        unsafe {
            GetAclInformation(
                dacl,
                (&mut size_info as *mut ACL_SIZE_INFORMATION).cast::<c_void>(),
                size_of::<ACL_SIZE_INFORMATION>() as u32,
                AclSizeInformation,
            )
        },
        0
    );
    assert!(size_info.AceCount >= 1);

    let mut saw_user = false;
    let mut saw_system = false;
    for i in 0..size_info.AceCount {
        let mut ace_ptr: *mut c_void = ptr::null_mut();
        assert_ne!(unsafe { GetAce(dacl, i, &mut ace_ptr) }, 0);
        let header = unsafe { ptr::read_unaligned(ace_ptr as *const ACE_HEADER) };
        assert_eq!(
            header.AceType, ACCESS_ALLOWED_ACE_TYPE as u8,
            "unexpected ACE type"
        );
        assert_eq!(
            header.AceFlags as u32 & INHERITED_ACE,
            0,
            "no inherited ACE may remain on the folder"
        );
        let allowed = ace_ptr as *const ACCESS_ALLOWED_ACE;
        let sid = unsafe { ptr::addr_of!((*allowed).SidStart) } as PSID;
        let is_user = unsafe { EqualSid(sid, user_sid) } != 0;
        let is_system = unsafe { EqualSid(sid, system_sid) } != 0;
        assert!(
            is_user || is_system,
            "unexpected third-party SID found in DACL at ACE {i}"
        );
        saw_user |= is_user;
        saw_system |= is_system;
    }

    assert!(saw_user, "current user SID must be present in DACL");
    assert!(saw_system, "SYSTEM SID must be present in DACL");

    unsafe {
        LocalFree(sd as HLOCAL);
        CloseHandle(raw_token);
    }
}

fn assert_owner_is_current_user(path: &Path) {
    // Query current user SID (`TokenUser`) from the process token.
    let mut raw_token: HANDLE = ptr::null_mut();
    assert_ne!(
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw_token) },
        0
    );
    let mut needed: u32 = 0;
    unsafe { GetTokenInformation(raw_token, TokenUser, ptr::null_mut(), 0, &mut needed) };
    assert_eq!(unsafe { GetLastError() }, ERROR_INSUFFICIENT_BUFFER);
    let words = (needed as usize).div_ceil(size_of::<usize>());
    let mut token_buf = vec![0usize; words];
    let ok = unsafe {
        GetTokenInformation(
            raw_token,
            TokenUser,
            token_buf.as_mut_ptr().cast::<c_void>(),
            (words * size_of::<usize>()) as u32,
            &mut needed,
        )
    };
    unsafe {
        CloseHandle(raw_token);
    }
    assert_ne!(ok, 0);
    let user_sid = unsafe { (*(token_buf.as_ptr().cast::<TOKEN_USER>())).User.Sid };
    assert_ne!(unsafe { IsValidSid(user_sid) }, 0);

    // Read the object's owner SID back from Windows via GetNamedSecurityInfoW.
    let wide = to_wide(path);
    let mut owner_sid: PSID = ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = ptr::null_mut();
    let status = unsafe {
        GetNamedSecurityInfoW(
            wide.as_ptr(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner_sid,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            &mut sd,
        )
    };
    assert_eq!(
        status, ERROR_SUCCESS,
        "GetNamedSecurityInfoW(OWNER) failed for {path:?}"
    );
    assert!(!sd.is_null());
    let valid = !owner_sid.is_null() && unsafe { IsValidSid(owner_sid) } != 0;
    let owned_by_user = valid && unsafe { EqualSid(owner_sid, user_sid) } != 0;
    unsafe {
        LocalFree(sd as HLOCAL);
    }
    assert!(valid, "owner SID must be non-null and valid for {path:?}");
    assert!(
        owned_by_user,
        "expected {path:?} to be owned by the current user SID"
    );
}

#[test]
fn roundtrip_write_read_replace_clear_for_1_2560_64kib_and_256kib_with_thai_and_newlines() {
    let root = TempRoot::new("roundtrip");
    let store = SecretStore::open(root.path().join("vault")).expect("open store");

    for size in [0usize, 1, 2_560, 64 * 1024, 256 * 1024] {
        let account = format!("xyz.manut.desktop.api/size-{size}");
        let initial = make_thai_payload(size);
        let replacement = if size <= 1 {
            "b".to_string()
        } else {
            let mut r = make_thai_payload(size);
            r.replace_range(r.len() - 1..r.len(), "Q");
            r
        };

        assert_eq!(store.kept(&account), Ok(false));
        assert_eq!(store.read(&account).unwrap(), None);
        assert_eq!(store.clear(&account), Ok(false));

        store.write(&account, &initial).expect("write initial");
        assert_eq!(store.kept(&account), Ok(true));
        let got = store
            .read(&account)
            .expect("read initial")
            .expect("present");
        assert_eq!(got.as_str(), initial.as_str(), "mismatch at size {size}");

        store.write(&account, &replacement).expect("write replace");
        let got2 = store
            .read(&account)
            .expect("read replace")
            .expect("present");
        assert_eq!(
            got2.as_str(),
            replacement.as_str(),
            "replace mismatch at size {size}"
        );

        assert_eq!(store.clear(&account), Ok(true));
        assert_eq!(store.clear(&account), Ok(false));
        assert_eq!(store.kept(&account), Ok(false));
        assert_eq!(store.read(&account).unwrap(), None);
    }
}

#[test]
fn refuses_256kib_plus_one_byte_and_keeps_prior_value() {
    let root = TempRoot::new("oversize");
    let store = SecretStore::open(root.path().join("vault")).expect("open store");
    store.write("openai", "kept-before").expect("initial write");

    let too_big_ascii = "a".repeat(MAX_VALUE_BYTES + 1);
    assert_eq!(
        store.write("openai", &too_big_ascii),
        Err(StoreError::ValueTooLarge)
    );

    // Multi-byte Thai text over 256 KiB in UTF-8 bytes even with fewer characters.
    let mut too_big_thai = "ก".repeat((MAX_VALUE_BYTES / 3) + 1);
    while too_big_thai.len() <= MAX_VALUE_BYTES {
        too_big_thai.push('ก');
    }
    assert_eq!(
        store.write("openai", &too_big_thai),
        Err(StoreError::ValueTooLarge)
    );

    assert_eq!(
        store.read("openai").unwrap().as_deref().map(String::as_str),
        Some("kept-before")
    );
}

#[test]
fn refuses_one_changed_byte_anywhere_in_the_file() {
    let root = TempRoot::new("flip-byte");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open store");
    store.write("acct", "secret-for-flip-test").expect("write");

    let file_path = find_only_sealed_file(&dir);
    let original = fs::read(&file_path).expect("read raw file");
    assert!(original.len() > HEADER_LEN);

    for i in 0..original.len() {
        let mut tampered = original.clone();
        tampered[i] ^= 0x01;
        fs::write(&file_path, &tampered).expect("write tampered");
        let res = store.read("acct");
        assert!(
            res.is_err(),
            "flipping byte {i} of {} was NOT refused!",
            original.len()
        );
    }

    // Even if an attacker recomputes the envelope SHA-256 after modifying a
    // DPAPI ciphertext byte, DPAPI's own keyed MAC must refuse it.
    let mut forged = original.clone();
    let mid = HEADER_LEN + (forged.len() - HEADER_LEN) / 2;
    forged[mid] ^= 0x80;
    let mut hash_input = Vec::with_capacity(14 + (forged.len() - HEADER_LEN));
    hash_input.extend_from_slice(&forged[0..14]);
    hash_input.extend_from_slice(&forged[HEADER_LEN..]);
    let new_digest = sha256_bytes(&hash_input);
    forged[14..46].copy_from_slice(&new_digest);
    fs::write(&file_path, &forged).expect("write forged");
    assert_eq!(store.read("acct"), Err(StoreError::Dpapi));
}

#[test]
fn refuses_a_cut_file() {
    let root = TempRoot::new("cut-file");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open store");
    store.write("acct", "secret-for-cut-test").expect("write");

    let file_path = find_only_sealed_file(&dir);
    let original = fs::read(&file_path).expect("read raw");

    for cut_len in [
        1usize,
        HEADER_LEN - 1,
        HEADER_LEN,
        HEADER_LEN + 1,
        original.len() - 1,
    ] {
        fs::write(&file_path, &original[..cut_len]).expect("write cut");
        assert_eq!(
            store.read("acct"),
            Err(StoreError::Corrupt),
            "cut length {cut_len} must be refused"
        );
    }
}

#[test]
fn refuses_an_empty_file() {
    let root = TempRoot::new("empty-file");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open store");
    store.write("acct", "secret-for-empty-test").expect("write");

    let file_path = find_only_sealed_file(&dir);
    fs::write(&file_path, &[]).expect("truncate to empty");
    assert_eq!(store.read("acct"), Err(StoreError::Corrupt));
}

#[test]
fn refuses_file_over_1_mib_before_reading_it_whole() {
    let root = TempRoot::new("over-1mib");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open store");
    store.write("acct", "small").expect("write");

    let file_path = find_only_sealed_file(&dir);
    // Write 1 MiB + 1 byte directly on disk.
    let f = fs::OpenOptions::new()
        .write(true)
        .truncate(true)
        .open(&file_path)
        .expect("open file");
    f.set_len((MAX_FILE_BYTES + 1) as u64).expect("set len");
    drop(f);

    assert_eq!(store.read("acct"), Err(StoreError::FileTooLarge));
}

#[test]
fn refuses_a_file_copied_to_another_accounts_name() {
    let root = TempRoot::new("copied-account");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open store");

    store
        .write("account-alpha", "alpha-secret")
        .expect("write alpha");
    let alpha_path = find_only_sealed_file(&dir);
    let alpha_bytes = fs::read(&alpha_path).expect("read alpha raw");

    store
        .write("account-beta", "beta-secret")
        .expect("write beta");
    let beta_path: PathBuf = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .find(|p| {
            p != &alpha_path
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("s-") && n.ends_with(".sealed"))
        })
        .expect("find beta file");

    // Overwrite beta's sealed file with alpha's sealed file byte-for-byte.
    fs::write(&beta_path, &alpha_bytes).expect("copy alpha bytes to beta");

    assert_eq!(store.read("account-beta"), Err(StoreError::Dpapi));
    assert_eq!(
        store
            .read("account-alpha")
            .unwrap()
            .as_deref()
            .map(String::as_str),
        Some("alpha-secret")
    );
}

#[test]
fn refuses_an_unknown_version() {
    let root = TempRoot::new("unknown-ver");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open store");
    store.write("acct", "version-test-secret").expect("write");

    let file_path = find_only_sealed_file(&dir);
    let original = fs::read(&file_path).expect("read raw");
    assert_eq!(&original[0..8], MAGIC);
    assert_eq!(
        u16::from_le_bytes([original[8], original[9]]),
        FORMAT_VERSION
    );

    for bad_ver in [0u16, 2u16, 99u16, u16::MAX] {
        let mut modified = original.clone();
        modified[8..10].copy_from_slice(&bad_ver.to_le_bytes());
        fs::write(&file_path, &modified).expect("write bad version");
        assert_eq!(
            store.read("acct"),
            Err(StoreError::UnsupportedVersion),
            "version {bad_ver} must be refused"
        );
    }
}

#[test]
fn refuses_bad_account_dot_dot() {
    let root = TempRoot::new("bad-dotdot");
    let store = SecretStore::open(root.path().join("vault")).expect("open");
    for bad in ["..", "../a", "a/../b", "a/..", ".", "a/./b"] {
        assert_eq!(store.kept(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.read(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.write(bad, "x"), Err(StoreError::InvalidAccount));
        assert_eq!(store.clear(bad), Err(StoreError::InvalidAccount));
    }
}

#[test]
fn refuses_bad_account_drive_letter() {
    let root = TempRoot::new("bad-drive");
    let store = SecretStore::open(root.path().join("vault")).expect("open");
    for bad in ["C:", "C:/secret", "d:foo"] {
        assert_eq!(store.kept(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.read(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.write(bad, "x"), Err(StoreError::InvalidAccount));
        assert_eq!(store.clear(bad), Err(StoreError::InvalidAccount));
    }
}

#[test]
fn refuses_bad_account_backslash() {
    let root = TempRoot::new("bad-backslash");
    let store = SecretStore::open(root.path().join("vault")).expect("open");
    for bad in ["a\\b", "\\foo", "foo\\"] {
        assert_eq!(store.kept(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.read(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.write(bad, "x"), Err(StoreError::InvalidAccount));
        assert_eq!(store.clear(bad), Err(StoreError::InvalidAccount));
    }
}

#[test]
fn refuses_bad_account_reserved_name() {
    let root = TempRoot::new("bad-reserved");
    let store = SecretStore::open(root.path().join("vault")).expect("open");
    for bad in [
        "CON", "con", "CON.txt", "PRN", "AUX", "NUL", "COM1", "LPT9", "svc/CON",
    ] {
        assert_eq!(store.kept(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.read(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.write(bad, "x"), Err(StoreError::InvalidAccount));
        assert_eq!(store.clear(bad), Err(StoreError::InvalidAccount));
    }
}

#[test]
fn refuses_bad_account_trailing_dot() {
    let root = TempRoot::new("bad-trailing-dot");
    let store = SecretStore::open(root.path().join("vault")).expect("open");
    for bad in ["foo.", "a/b.", "a./b"] {
        assert_eq!(store.kept(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.read(bad), Err(StoreError::InvalidAccount));
        assert_eq!(store.write(bad, "x"), Err(StoreError::InvalidAccount));
        assert_eq!(store.clear(bad), Err(StoreError::InvalidAccount));
    }
}

#[test]
fn two_accounts_differing_only_in_letter_case_keep_two_values() {
    let root = TempRoot::new("case-distinct");
    let store = SecretStore::open(root.path().join("vault")).expect("open");

    store
        .write("OpenAI/Key", "upper-secret")
        .expect("write upper");
    store
        .write("openai/key", "lower-secret")
        .expect("write lower");

    assert_eq!(
        store
            .read("OpenAI/Key")
            .unwrap()
            .as_deref()
            .map(String::as_str),
        Some("upper-secret")
    );
    assert_eq!(
        store
            .read("openai/key")
            .unwrap()
            .as_deref()
            .map(String::as_str),
        Some("lower-secret")
    );

    // Clearing one leaves the other untouched.
    assert_eq!(store.clear("OpenAI/Key"), Ok(true));
    assert_eq!(store.kept("OpenAI/Key"), Ok(false));
    assert_eq!(store.kept("openai/key"), Ok(true));
    assert_eq!(
        store
            .read("openai/key")
            .unwrap()
            .as_deref()
            .map(String::as_str),
        Some("lower-secret")
    );
}

#[test]
fn two_processes_writing_same_account_50_times_each_leave_one_whole_value_and_no_leftover() {
    let root = TempRoot::new("two-procs");
    let dir = root.path().join("vault");
    let go_file = root.path().join("go.signal");
    let store = SecretStore::open(&dir).expect("open store");
    let worker = lock_worker_exe();

    let mut child_a = ChildGuard::new(
        Command::new(&worker)
            .args([
                "write",
                dir.to_str().unwrap(),
                "shared-account",
                "A",
                "50",
                go_file.to_str().unwrap(),
            ])
            .spawn()
            .expect("spawn worker A"),
    );
    let mut child_b = ChildGuard::new(
        Command::new(&worker)
            .args([
                "write",
                dir.to_str().unwrap(),
                "shared-account",
                "B",
                "50",
                go_file.to_str().unwrap(),
            ])
            .spawn()
            .expect("spawn worker B"),
    );

    // Release both worker processes simultaneously.
    fs::write(&go_file, b"go").expect("create go signal");

    let status_a = child_a.wait();
    let status_b = child_b.wait();
    assert!(status_a.success(), "worker A failed: {status_a}");
    assert!(status_b.success(), "worker B failed: {status_b}");

    let final_val = store
        .read("shared-account")
        .expect("read final value")
        .expect("value present");
    let text = final_val.as_str();
    assert!(
        text.starts_with("worker:A:iter:") || text.starts_with("worker:B:iter:"),
        "corrupt prefix in final value"
    );
    assert!(text.contains(":thai:ร้านมะลิ:"), "missing Thai payload");
    let iter_str = &text["worker:A:iter:".len().."worker:A:iter:".len() + 4];
    assert!(
        text.ends_with(&format!(":end:{iter_str}")),
        "torn payload detected"
    );

    let leftovers: Vec<String> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("tmp-") || n.ends_with(".tmp"))
        .collect();
    assert!(
        leftovers.is_empty(),
        "leftover temp files remained after concurrent writes: {leftovers:?}"
    );
}

#[test]
fn writer_lock_returns_locked_error_after_waiting_and_succeeds_once_released() {
    let root = TempRoot::new("lock-timeout");
    let dir = root.path().join("vault");
    let ready_file = root.path().join("ready.signal");
    let release_file = root.path().join("release.signal");
    let store = SecretStore::open(&dir).expect("open store");
    let worker = lock_worker_exe();

    let mut holder = ChildGuard::new(
        Command::new(&worker)
            .args([
                "hold-lock",
                dir.to_str().unwrap(),
                ready_file.to_str().unwrap(),
                release_file.to_str().unwrap(),
            ])
            .spawn()
            .expect("spawn lock holder"),
    );

    let wait_ready = Instant::now() + Duration::from_secs(15);
    while !ready_file.exists() {
        assert!(
            Instant::now() < wait_ready,
            "lock holder never signaled ready"
        );
        thread::sleep(Duration::from_millis(10));
    }

    let started = Instant::now();
    let err = store.write("acct", "blocked-write").unwrap_err();
    let elapsed = started.elapsed();
    assert_eq!(err, StoreError::Locked);
    assert!(
        elapsed >= Duration::from_secs(4),
        "expected lock wait of a few seconds, got {elapsed:?}"
    );

    fs::write(&release_file, b"release").expect("signal release");
    let status = holder.wait();
    assert!(status.success(), "lock holder exited with {status}");

    store
        .write("acct", "after-release")
        .expect("write after unlock");
    assert_eq!(
        store.read("acct").unwrap().as_deref().map(String::as_str),
        Some("after-release")
    );
}

#[test]
fn folder_dacl_holds_only_current_user_and_system_for_new_and_existing_folders() {
    let root = TempRoot::new("dacl");

    // 1. Freshly created folder.
    let fresh_dir = root.path().join("fresh-vault");
    let store = SecretStore::open(&fresh_dir).expect("open fresh");
    assert_dacl_is_only_current_user_and_system(&fresh_dir);
    store.write("acct", "sealed-value").expect("write");
    let sealed_file = find_only_sealed_file(&fresh_dir);
    assert_dacl_is_only_current_user_and_system(&sealed_file);

    // 2. Pre-existing folder created with default (wider, inherited) permissions.
    let existing_dir = root.path().join("existing-vault");
    fs::create_dir(&existing_dir).expect("create existing dir with inherited ACL");
    let _store2 = SecretStore::open(&existing_dir).expect("open and tighten existing");
    assert_dacl_is_only_current_user_and_system(&existing_dir);
}

#[test]
fn store_folder_lock_and_sealed_file_are_explicitly_owned_by_current_user() {
    let root = TempRoot::new("explicit-owner");
    let dir = root.path().join("vault");

    let store = SecretStore::open(&dir).expect("open fresh store");
    assert_owner_is_current_user(&dir);
    assert_dacl_is_only_current_user_and_system(&dir);

    store.write("acct", "first-secret").expect("initial write");
    let lock_path = dir.join("store.lock");
    let sealed_file = find_only_sealed_file(&dir);
    assert_owner_is_current_user(&dir);
    assert_owner_is_current_user(&lock_path);
    assert_owner_is_current_user(&sealed_file);
    assert_dacl_is_only_current_user_and_system(&lock_path);
    assert_dacl_is_only_current_user_and_system(&sealed_file);

    // Atomic replacement also assigns explicit current-user ownership.
    store.write("acct", "second-secret").expect("replace write");
    let replaced_file = find_only_sealed_file(&dir);
    assert_owner_is_current_user(&replaced_file);
    assert_dacl_is_only_current_user_and_system(&replaced_file);
    let val = store.read("acct").expect("read replaced");
    assert_eq!(val.as_deref().map(String::as_str), Some("second-secret"));
}

#[test]
fn junction_in_folders_place_is_refused() {
    let mut root = TempRoot::new("junction");
    let real_target = root.path().join("real-target");
    fs::create_dir(&real_target).expect("create real target");

    let junc = root.path().join("vault-junction");
    let output = Command::new("cmd")
        .args([
            "/C",
            "mklink",
            "/J",
            junc.to_str().unwrap(),
            real_target.to_str().unwrap(),
        ])
        .output()
        .expect("run mklink /J");
    assert!(
        output.status.success(),
        "mklink /J failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    root.register_junction(junc.clone());

    let attrs = unsafe { GetFileAttributesW(to_wide(&junc).as_ptr()) };
    assert_ne!(attrs, INVALID_FILE_ATTRIBUTES);
    assert_ne!(
        attrs & FILE_ATTRIBUTE_REPARSE_POINT,
        0,
        "expected junction to carry FILE_ATTRIBUTE_REPARSE_POINT"
    );

    // Direct junction as the store folder is refused.
    assert_eq!(
        SecretStore::open(&junc).unwrap_err(),
        StoreError::InvalidFolder
    );

    // Lazy handle against a junction refuses every operation.
    let lazy = SecretStore::new(&junc);
    assert_eq!(lazy.kept("acct"), Err(StoreError::InvalidFolder));
    assert_eq!(lazy.read("acct"), Err(StoreError::InvalidFolder));
    assert_eq!(lazy.write("acct", "x"), Err(StoreError::InvalidFolder));
    assert_eq!(lazy.clear("acct"), Err(StoreError::InvalidFolder));

    // A folder nested inside a junction is also refused.
    assert_eq!(
        SecretStore::open(junc.join("child")).unwrap_err(),
        StoreError::InvalidFolder
    );

    // A junction placed at an account's sealed file path inside a valid store
    // is refused on kept, read, write, and clear.
    let vault = root.path().join("vault-file-junc");
    let store = SecretStore::open(&vault).expect("open vault");
    store.write("acct", "before").expect("write before");
    let sealed_path = find_only_sealed_file(&vault);
    fs::remove_file(&sealed_path).expect("remove sealed file");
    let file_junc_out = Command::new("cmd")
        .args([
            "/C",
            "mklink",
            "/J",
            sealed_path.to_str().unwrap(),
            real_target.to_str().unwrap(),
        ])
        .output()
        .expect("run mklink /J on account file path");
    assert!(
        file_junc_out.status.success(),
        "mklink /J failed: {}",
        String::from_utf8_lossy(&file_junc_out.stderr)
    );
    root.register_junction(sealed_path);
    assert_eq!(store.kept("acct"), Err(StoreError::InvalidFolder));
    assert_eq!(store.read("acct"), Err(StoreError::InvalidFolder));
    assert_eq!(store.write("acct", "after"), Err(StoreError::InvalidFolder));
    assert_eq!(store.clear("acct"), Err(StoreError::InvalidFolder));
}

#[test]
fn marked_secret_appears_in_no_error_no_debug_and_no_file_in_the_clear() {
    let root = TempRoot::new("no-leak");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open");

    let marker = "MANUT_TEST_MARKER_9f3c7a2e_DO_NOT_LEAK_รหัสลับ";
    store.write("openai", marker).expect("write marker");

    // Check every file in the store directory for plaintext UTF-8 or UTF-16LE.
    let utf8_needle = marker.as_bytes();
    let utf16_needle: Vec<u8> = marker.encode_utf16().flat_map(u16::to_le_bytes).collect();

    for entry in fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_file() {
            let bytes = fs::read(&path).expect("read file");
            assert!(
                !bytes.windows(utf8_needle.len()).any(|w| w == utf8_needle),
                "plaintext UTF-8 marker appeared on disk in {path:?}"
            );
            assert!(
                !bytes.windows(utf16_needle.len()).any(|w| w == utf16_needle),
                "plaintext UTF-16LE marker appeared on disk in {path:?}"
            );
        }
    }

    // Check Debug of store does not leak the path or marker.
    let store_dbg = format!("{store:?}");
    assert!(!store_dbg.contains(marker));
    assert!(!store_dbg.contains(&dir.display().to_string()));

    // Check errors triggered with the marker never echo the marker or folder path.
    let oversize_with_marker = format!("{marker}{}", "x".repeat(MAX_VALUE_BYTES));
    let err_large = store.write("openai", &oversize_with_marker).unwrap_err();
    for text in [err_large.to_string(), format!("{err_large:?}")] {
        assert!(!text.contains(marker));
        assert!(!text.contains(&dir.display().to_string()));
    }

    let err_acct = store.write(&format!("../{marker}"), marker).unwrap_err();
    for text in [err_acct.to_string(), format!("{err_acct:?}")] {
        assert!(!text.contains(marker));
        assert!(!text.contains(&dir.display().to_string()));
    }

    // Corrupt the file and verify the returned error carries neither marker nor path.
    let sealed = find_only_sealed_file(&dir);
    let mut raw = fs::read(&sealed).unwrap();
    raw[0] ^= 0xff;
    fs::write(&sealed, &raw).unwrap();
    let err_corrupt = store.read("openai").unwrap_err();
    for text in [err_corrupt.to_string(), format!("{err_corrupt:?}")] {
        assert!(!text.contains(marker));
        assert!(!text.contains(&dir.display().to_string()));
    }
}

#[test]
fn refuses_hardlink_in_account_files_place() {
    let root = TempRoot::new("hardlink");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open");
    store.write("acct", "secret-val").expect("write");

    let sealed = find_only_sealed_file(&dir);
    let original_bytes = fs::read(&sealed).expect("read original");
    let alias = root.path().join("hardlink-alias.bin");
    fs::hard_link(&sealed, &alias).expect("create hard link");

    assert_eq!(store.kept("acct"), Err(StoreError::InvalidFolder));
    assert_eq!(store.read("acct"), Err(StoreError::InvalidFolder));
    assert_eq!(
        store.write("acct", "replacement-secret"),
        Err(StoreError::InvalidFolder)
    );
    assert_eq!(store.clear("acct"), Err(StoreError::InvalidFolder));

    // Refused write leaves no temp files and keeps original file untouched.
    let leftovers: Vec<String> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("tmp-") || n.ends_with(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "unexpected leftovers: {leftovers:?}");
    assert_eq!(fs::read(&alias).expect("read alias"), original_bytes);

    fs::remove_file(&alias).expect("remove hard link alias");
    assert_eq!(store.kept("acct"), Ok(true));
    let val = store.read("acct").expect("read after unlink");
    assert_eq!(val.as_deref().map(String::as_str), Some("secret-val"));
    store
        .write("acct", "after-unlink")
        .expect("write after unlink");
    let val2 = store.read("acct").expect("read after rewrite");
    assert_eq!(val2.as_deref().map(String::as_str), Some("after-unlink"));
}

#[test]
fn refuses_account_file_with_permissive_dacl_on_read_and_kept_and_tightens_on_write() {
    let root = TempRoot::new("weak-file-dacl");
    let dir = root.path().join("vault");
    let store = SecretStore::open(&dir).expect("open");
    store.write("acct", "original-secret").expect("write");

    let sealed = find_only_sealed_file(&dir);
    assert_dacl_is_only_current_user_and_system(&sealed);

    // Grant Everyone (`WinWorldSid`) explicit access on the account file while
    // leaving the store folder's own DACL strict.
    let mut wide = to_wide(&sealed);
    let mut old_dacl: *mut ACL = ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = ptr::null_mut();
    let status = unsafe {
        GetNamedSecurityInfoW(
            wide.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut old_dacl,
            ptr::null_mut(),
            &mut sd,
        )
    };
    assert_eq!(status, ERROR_SUCCESS);
    assert!(!sd.is_null());
    assert!(!old_dacl.is_null());

    const _: () = assert!(SECURITY_MAX_SID_SIZE as usize <= size_of::<[u64; 16]>());
    let mut world_words = [0u64; 16];
    let mut world_size: u32 = size_of::<[u64; 16]>() as u32;
    let ok = unsafe {
        CreateWellKnownSid(
            WinWorldSid,
            ptr::null_mut(),
            world_words.as_mut_ptr().cast::<c_void>(),
            &mut world_size,
        )
    };
    assert_ne!(ok, 0);

    let ea = EXPLICIT_ACCESS_W {
        grfAccessPermissions: FILE_ALL_ACCESS,
        grfAccessMode: GRANT_ACCESS,
        grfInheritance: NO_INHERITANCE,
        Trustee: TRUSTEE_W {
            pMultipleTrustee: ptr::null_mut(),
            MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
            ptstrName: world_words.as_ptr() as PWSTR,
        },
    };
    let mut wide_acl: *mut ACL = ptr::null_mut();
    let merge_status = unsafe { SetEntriesInAclW(1, &ea, old_dacl, &mut wide_acl) };
    assert_eq!(merge_status, ERROR_SUCCESS);
    assert!(!wide_acl.is_null());

    let set_status = unsafe {
        SetNamedSecurityInfoW(
            wide.as_mut_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            wide_acl,
            ptr::null(),
        )
    };
    unsafe {
        LocalFree(wide_acl as HLOCAL);
        LocalFree(sd as HLOCAL);
    }
    assert_eq!(set_status, ERROR_SUCCESS);

    // Read and kept fail closed on a weakened account file (never decrypt it).
    assert_eq!(store.read("acct"), Err(StoreError::PermissionDenied));
    assert_eq!(store.kept("acct"), Err(StoreError::PermissionDenied));

    // Write tightens and atomically replaces the file with a fresh strict DACL.
    store
        .write("acct", "re-sealed-secret")
        .expect("write replaces weakened file");
    assert_dacl_is_only_current_user_and_system(&sealed);
    assert_eq!(store.kept("acct"), Ok(true));
    let val = store.read("acct").expect("read after re-seal");
    assert_eq!(val.as_deref().map(String::as_str), Some("re-sealed-secret"));
}

#[test]
fn refuses_unmounted_drive_letter_via_drive_type_check() {
    // Find an unused drive letter (DRIVE_NO_ROOT_DIR == 1) and ensure `open`
    // refuses it via `GetDriveTypeW` while the local temp drive succeeds.
    let mut unused_letter = None;
    for letter in (b'D'..=b'Z').rev() {
        let root_w: [u16; 4] = [letter as u16, b':' as u16, b'\\' as u16, 0];
        let dtype = unsafe { GetDriveTypeW(root_w.as_ptr()) };
        if dtype == 1 {
            unused_letter = Some(letter as char);
            break;
        }
    }
    let letter = unused_letter.expect("expected at least one unused drive letter");
    let bad_path = format!("{letter}:\\manut-win-secrets-unmounted");
    assert_eq!(
        SecretStore::open(&bad_path).unwrap_err(),
        StoreError::InvalidFolder
    );
}

#[test]
fn refuses_relative_unc_drive_root_and_regular_file_store_paths() {
    let root = TempRoot::new("bad-paths");

    for bad in [
        "",
        "vault",
        "sub\\vault",
        "C:vault",
        "\\vault",
        "C:\\",
        "\\\\localhost\\share\\vault",
    ] {
        assert_eq!(
            SecretStore::open(bad).unwrap_err(),
            StoreError::InvalidFolder,
            "path {bad:?} must be refused"
        );
    }

    let file_path = root.path().join("not-a-dir");
    fs::write(&file_path, b"plain").expect("create regular file");
    assert_eq!(
        SecretStore::open(&file_path).unwrap_err(),
        StoreError::InvalidFolder
    );
}

#[test]
fn store_lock_dacl_is_tightened_when_preexisting_with_wider_access() {
    let root = TempRoot::new("lock-dacl");
    let dir = root.path().join("vault");
    fs::create_dir(&dir).expect("create dir with inherited ACL");
    let lock_path = dir.join("store.lock");
    fs::write(&lock_path, b"").expect("pre-create store.lock with inherited ACL");

    let store = SecretStore::open(&dir).expect("open store");
    store.write("acct", "after-lock-tighten").expect("write");

    assert_dacl_is_only_current_user_and_system(&dir);
    assert_dacl_is_only_current_user_and_system(&lock_path);
}

#[test]
fn concurrent_reader_succeeds_during_writes() {
    let root = TempRoot::new("concurrent-read");
    let dir = root.path().join("vault");
    let go_file = root.path().join("go.signal");
    let store = SecretStore::open(&dir).expect("open store");
    let worker = lock_worker_exe();

    let mut writer = ChildGuard::new(
        Command::new(&worker)
            .args([
                "write",
                dir.to_str().unwrap(),
                "live-account",
                "W",
                "50",
                go_file.to_str().unwrap(),
            ])
            .spawn()
            .expect("spawn writer"),
    );

    fs::write(&go_file, b"go").expect("signal go");

    let mut seen_some = 0usize;
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if let Some(val) = store.read("live-account").expect("concurrent read") {
            let text = val.as_str();
            assert!(text.starts_with("worker:W:iter:"));
            assert!(text.contains(":thai:ร้านมะลิ:"));
            seen_some += 1;
            if text.starts_with("worker:W:iter:0049:") {
                break;
            }
        }
        thread::sleep(Duration::from_millis(2));
    }

    let status = writer.wait();
    assert!(status.success(), "writer failed: {status}");
    assert!(seen_some > 0, "expected at least one concurrent read");
    let last = store.read("live-account").expect("final read").unwrap();
    assert!(last.as_str().starts_with("worker:W:iter:0049:"));
}
