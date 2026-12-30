//! Windows DPAPI, NTFS ACL, reparse-point refusal, locking, and atomic swap.

use std::ffi::{OsStr, c_void};
use std::marker::PhantomData;
use std::mem::{MaybeUninit, offset_of, size_of};
use std::os::windows::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf, Prefix};
use std::ptr::{self, NonNull};
use std::thread;
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND,
    ERROR_INSUFFICIENT_BUFFER, ERROR_LOCK_VIOLATION, ERROR_PATH_NOT_FOUND, ERROR_SHARING_VIOLATION,
    ERROR_SUCCESS, GENERIC_READ, GENERIC_WRITE, GetLastError, HANDLE, HLOCAL, INVALID_HANDLE_VALUE,
    LocalFree, STATUS_SUCCESS,
};
use windows_sys::Win32::Security::Authorization::{
    EXPLICIT_ACCESS_W, GetSecurityInfo, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, SET_ACCESS,
    SetEntriesInAclW, SetSecurityInfo, TRUSTEE_IS_SID, TRUSTEE_IS_USER,
    TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_W,
};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom, CRYPT_INTEGER_BLOB,
    CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
};
use windows_sys::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_FLAGS, ACE_HEADER, ACL, ACL_SIZE_INFORMATION, AclSizeInformation,
    CreateWellKnownSid, DACL_SECURITY_INFORMATION, EqualSid, GetAce, GetAclInformation,
    GetLengthSid, GetSecurityDescriptorControl, GetTokenInformation, INHERIT_ONLY_ACE,
    INHERITED_ACE, InitializeSecurityDescriptor, IsValidSid, NO_INHERITANCE,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    SE_DACL_PRESENT, SE_DACL_PROTECTED, SECURITY_ATTRIBUTES, SECURITY_DESCRIPTOR,
    SECURITY_MAX_SID_SIZE, SUB_CONTAINERS_AND_OBJECTS_INHERIT, SetSecurityDescriptorControl,
    SetSecurityDescriptorDacl, SetSecurityDescriptorOwner, TOKEN_OWNER, TOKEN_QUERY, TOKEN_USER,
    TokenOwner, TokenUser, WinLocalSystemSid,
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, CREATE_NEW, CreateDirectoryW, CreateFileW, DELETE, DeleteFileW,
    FILE_ALL_ACCESS, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_DISPOSITION_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_FLAG_WRITE_THROUGH, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE,
    FILE_SHARE_READ, FILE_SHARE_WRITE, FileDispositionInfo, FindClose, FindFirstFileW,
    FindNextFileW, FlushFileBuffers, GetDriveTypeW, GetFileAttributesW, GetFileInformationByHandle,
    GetFileSizeEx, INVALID_FILE_ATTRIBUTES, LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY,
    LockFileEx, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW, OPEN_ALWAYS,
    OPEN_EXISTING, READ_CONTROL, ReadFile, SetFileInformationByHandle, UnlockFileEx,
    WIN32_FIND_DATAW, WRITE_DAC, WriteFile,
};
use windows_sys::Win32::System::IO::OVERLAPPED;
use windows_sys::Win32::System::SystemServices::{
    ACCESS_ALLOWED_ACE_TYPE, SECURITY_DESCRIPTOR_REVISION,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows_sys::core::PWSTR;
use zeroize::{Zeroize, Zeroizing};

use crate::StoreError;
use crate::account::account_file_name;
use crate::format::{
    HEADER_LEN, MAX_CIPHERTEXT_BYTES, MAX_FILE_BYTES, MAX_VALUE_BYTES, decode_envelope,
    encode_envelope,
};
use crate::sha256::hex_lower;

/// Application-specific DPAPI entropy label. Combined with a NUL separator and
/// the validated account name so a sealed file copied to another account fails
/// to unseal.
const ENTROPY_LABEL: &[u8] = b"manut-ai:win-secrets:v1\0";

/// Cross-process lock file inside the store directory.
const LOCK_FILE_NAME: &str = "store.lock";

/// Maximum wait time when another writer holds the store lock.
const LOCK_TIMEOUT: Duration = Duration::from_secs(5);

/// Prefix and suffix of temporary files written before atomic replacement.
const TMP_PREFIX: &str = "tmp-";
const TMP_SUFFIX: &str = ".tmp";

/// Bounded retry budget for transient NTFS sharing/delete-pending conflicts on
/// `MoveFileExW` and `CreateFileW` (for example concurrent reads or antivirus
/// scans on freshly closed temp files).
const SWAP_RETRIES: usize = 10;
const SWAP_RETRY_DELAY: Duration = Duration::from_millis(10);
const READ_OPEN_RETRIES: usize = 5;
const READ_OPEN_RETRY_DELAY: Duration = Duration::from_millis(5);

/// RAII wrapper around a Win32 `HANDLE`.
struct WinHandle(HANDLE);

impl WinHandle {
    fn from_raw(handle: HANDLE) -> Option<Self> {
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            None
        } else {
            Some(Self(handle))
        }
    }

    fn raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for WinHandle {
    fn drop(&mut self) {
        // SAFETY: `self.0` is a valid owned Win32 handle checked at construction.
        unsafe {
            CloseHandle(self.0);
        }
    }
}

/// RAII wrapper around memory allocated by Windows `LocalAlloc` (`SetEntriesInAclW`,
/// `GetSecurityInfo`).
struct LocalMem(*mut c_void);

impl LocalMem {
    fn as_ptr(&self) -> *mut c_void {
        self.0
    }
}

impl Drop for LocalMem {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: `self.0` was allocated by a Win32 API that requires `LocalFree`.
            unsafe {
                LocalFree(self.0 as HLOCAL);
            }
            self.0 = ptr::null_mut();
        }
    }
}

/// RAII guard for a `CRYPT_INTEGER_BLOB` returned by `CryptProtectData` or
/// `CryptUnprotectData`. Always wipes the buffer with `zeroize` before calling
/// `LocalFree`, and intentionally implements neither `Debug` nor `Display`.
struct DpapiBlob(CRYPT_INTEGER_BLOB);

impl DpapiBlob {
    fn as_slice(&self) -> &[u8] {
        if self.0.pbData.is_null() || self.0.cbData == 0 {
            &[]
        } else {
            // SAFETY: DPAPI allocated `cbData` initialized bytes at `pbData`.
            unsafe { core::slice::from_raw_parts(self.0.pbData, self.0.cbData as usize) }
        }
    }
}

impl Drop for DpapiBlob {
    fn drop(&mut self) {
        if !self.0.pbData.is_null() {
            if self.0.cbData > 0 {
                // SAFETY: DPAPI allocated `cbData` writable bytes at `pbData`.
                let bytes = unsafe {
                    core::slice::from_raw_parts_mut(self.0.pbData, self.0.cbData as usize)
                };
                bytes.zeroize();
            }
            // SAFETY: DPAPI allocated `pbData` with `LocalAlloc`.
            unsafe {
                LocalFree(self.0.pbData as HLOCAL);
            }
            self.0.pbData = ptr::null_mut();
            self.0.cbData = 0;
        }
    }
}

/// RAII wrapper around a `FindFirstFileW` search handle.
struct FindHandle(HANDLE);

impl Drop for FindHandle {
    fn drop(&mut self) {
        // SAFETY: `self.0` is a valid search handle from `FindFirstFileW`.
        unsafe {
            FindClose(self.0);
        }
    }
}

/// RAII guard for an exclusive `LockFileEx` byte lock on `store.lock`.
struct WriteLock {
    handle: WinHandle,
}

impl Drop for WriteLock {
    fn drop(&mut self) {
        let mut overlapped = OVERLAPPED::default();
        // SAFETY: unlocks the 1-byte range locked at offset 0 on this handle.
        unsafe {
            UnlockFileEx(self.handle.raw(), 0, 1, 0, &mut overlapped);
        }
    }
}

/// Self-contained, 8-byte-aligned copy of a Windows SID.
#[derive(Clone, Copy)]
struct OwnedSid {
    words: [u64; 16],
}

impl OwnedSid {
    fn from_raw(sid: PSID) -> Result<Self, StoreError> {
        if sid.is_null() {
            return Err(StoreError::PermissionDenied);
        }
        // SAFETY: `sid` is checked non-null; `IsValidSid` validates its header.
        if unsafe { IsValidSid(sid) } == 0 {
            return Err(StoreError::PermissionDenied);
        }
        // SAFETY: `sid` was validated by `IsValidSid`.
        let len = unsafe { GetLengthSid(sid) } as usize;
        if len == 0 || len > size_of::<[u64; 16]>() {
            return Err(StoreError::PermissionDenied);
        }
        let mut out = Self { words: [0u64; 16] };
        // SAFETY: `sid` has `len` readable bytes and `out.words` has 128 writable bytes.
        unsafe {
            ptr::copy_nonoverlapping(sid as *const u8, out.words.as_mut_ptr() as *mut u8, len);
        }
        Ok(out)
    }

    fn from_valid_bytes(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < crate::ace::MIN_SID_BYTES || bytes.len() > size_of::<[u64; 16]>() {
            return None;
        }
        let mut raw = [0u8; size_of::<[u64; 16]>()];
        raw[..bytes.len()].copy_from_slice(bytes);
        let mut words = [0u64; 16];
        for (slot, chunk) in words.iter_mut().zip(raw.chunks_exact(8)) {
            *slot = u64::from_ne_bytes(chunk.try_into().ok()?);
        }
        let out = Self { words };
        // SAFETY: `out.words` is 8-byte aligned and holds the full copied SID bytes.
        if unsafe { IsValidSid(out.as_psid()) } == 0 {
            return None;
        }
        // SAFETY: `out.as_psid()` was validated by `IsValidSid`.
        let len = unsafe { GetLengthSid(out.as_psid()) } as usize;
        if len != bytes.len() {
            return None;
        }
        Some(out)
    }

    fn as_psid(&self) -> PSID {
        self.words.as_ptr() as PSID
    }
}

/// SIDs queried once from the current process token plus well-known `SYSTEM`.
struct ProcessSids {
    user: OwnedSid,
    owner: OwnedSid,
    system: OwnedSid,
}

impl ProcessSids {
    fn query() -> Result<Self, StoreError> {
        let mut raw_token: HANDLE = ptr::null_mut();
        // SAFETY: `GetCurrentProcess()` returns a pseudo-handle valid for the process.
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw_token) } == 0 {
            return Err(StoreError::PermissionDenied);
        }
        let token = WinHandle::from_raw(raw_token).ok_or(StoreError::PermissionDenied)?;

        let user = query_token_user_sid(token.raw())?;
        let owner = query_token_owner_sid(token.raw())?;
        let system = build_system_sid()?;
        Ok(Self {
            user,
            owner,
            system,
        })
    }
}

fn query_token_buffer(token: HANDLE, class: i32) -> Result<Vec<usize>, StoreError> {
    let mut needed: u32 = 0;
    // SAFETY: first call probes required byte count with null buffer.
    unsafe {
        GetTokenInformation(token, class, ptr::null_mut(), 0, &mut needed);
    }
    let err = unsafe { GetLastError() };
    if err != ERROR_INSUFFICIENT_BUFFER || needed == 0 {
        return Err(StoreError::PermissionDenied);
    }
    let word_count = (needed as usize).div_ceil(size_of::<usize>());
    let mut buf = vec![0usize; word_count];
    let byte_len =
        u32::try_from(word_count * size_of::<usize>()).map_err(|_| StoreError::PermissionDenied)?;
    // SAFETY: `buf` is pointer-aligned and holds at least `needed` writable bytes.
    if unsafe {
        GetTokenInformation(
            token,
            class,
            buf.as_mut_ptr().cast::<c_void>(),
            byte_len,
            &mut needed,
        )
    } == 0
    {
        return Err(StoreError::PermissionDenied);
    }
    Ok(buf)
}

fn query_token_user_sid(token: HANDLE) -> Result<OwnedSid, StoreError> {
    let buf = query_token_buffer(token, TokenUser)?;
    if buf.len() * size_of::<usize>() < size_of::<TOKEN_USER>() {
        return Err(StoreError::PermissionDenied);
    }
    // SAFETY: `buf` is pointer-aligned and populated by `GetTokenInformation(TokenUser)`.
    let token_user = unsafe { &*(buf.as_ptr().cast::<TOKEN_USER>()) };
    OwnedSid::from_raw(token_user.User.Sid)
}

fn query_token_owner_sid(token: HANDLE) -> Result<OwnedSid, StoreError> {
    let buf = query_token_buffer(token, TokenOwner)?;
    if buf.len() * size_of::<usize>() < size_of::<TOKEN_OWNER>() {
        return Err(StoreError::PermissionDenied);
    }
    // SAFETY: `buf` is pointer-aligned and populated by `GetTokenInformation(TokenOwner)`.
    let token_owner = unsafe { &*(buf.as_ptr().cast::<TOKEN_OWNER>()) };
    OwnedSid::from_raw(token_owner.Owner)
}

fn build_system_sid() -> Result<OwnedSid, StoreError> {
    const _: () = assert!(SECURITY_MAX_SID_SIZE as usize <= size_of::<[u64; 16]>());
    let mut out = OwnedSid { words: [0u64; 16] };
    let mut size: u32 = size_of::<[u64; 16]>() as u32;
    // SAFETY: `out.words` is 8-byte aligned and holds 128 bytes (>= SECURITY_MAX_SID_SIZE).
    if unsafe {
        CreateWellKnownSid(
            WinLocalSystemSid,
            ptr::null_mut(),
            out.words.as_mut_ptr().cast::<c_void>(),
            &mut size,
        )
    } == 0
    {
        return Err(StoreError::PermissionDenied);
    }
    if unsafe { IsValidSid(out.as_psid()) } == 0 {
        return Err(StoreError::PermissionDenied);
    }
    Ok(out)
}

/// Owned Windows `ACL` allowing only the current user and `SYSTEM`.
struct StrictAcl {
    mem: LocalMem,
}

impl StrictAcl {
    fn build(sids: &ProcessSids, inheritance: ACE_FLAGS) -> Result<Self, StoreError> {
        let same_as_system = unsafe { EqualSid(sids.user.as_psid(), sids.system.as_psid()) } != 0;

        let entries = [
            EXPLICIT_ACCESS_W {
                grfAccessPermissions: FILE_ALL_ACCESS,
                grfAccessMode: SET_ACCESS,
                grfInheritance: inheritance,
                Trustee: TRUSTEE_W {
                    pMultipleTrustee: ptr::null_mut(),
                    MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                    TrusteeForm: TRUSTEE_IS_SID,
                    TrusteeType: TRUSTEE_IS_USER,
                    ptstrName: sids.user.as_psid() as PWSTR,
                },
            },
            EXPLICIT_ACCESS_W {
                grfAccessPermissions: FILE_ALL_ACCESS,
                grfAccessMode: SET_ACCESS,
                grfInheritance: inheritance,
                Trustee: TRUSTEE_W {
                    pMultipleTrustee: ptr::null_mut(),
                    MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                    TrusteeForm: TRUSTEE_IS_SID,
                    TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
                    ptstrName: sids.system.as_psid() as PWSTR,
                },
            },
        ];

        let count = if same_as_system { 1 } else { 2 };
        let mut raw_acl: *mut ACL = ptr::null_mut();
        // SAFETY: `entries[..count]` holds valid SID pointers for the duration of this call.
        let status =
            unsafe { SetEntriesInAclW(count, entries.as_ptr(), ptr::null(), &mut raw_acl) };
        if status != ERROR_SUCCESS || raw_acl.is_null() {
            return Err(StoreError::PermissionDenied);
        }
        Ok(Self {
            mem: LocalMem(raw_acl.cast::<c_void>()),
        })
    }

    fn as_ptr(&self) -> *const ACL {
        self.mem.as_ptr() as *const ACL
    }
}

/// Absolute `SECURITY_DESCRIPTOR` whose lifetime is bound at compile time to
/// the backing [`StrictAcl`] and [`ProcessSids`].
struct ProtectedSd<'a> {
    sd: SECURITY_DESCRIPTOR,
    _acl: PhantomData<&'a StrictAcl>,
    _sids: PhantomData<&'a ProcessSids>,
}

impl<'a> ProtectedSd<'a> {
    fn new(acl: &'a StrictAcl, sids: &'a ProcessSids) -> Result<Self, StoreError> {
        let mut sd = SECURITY_DESCRIPTOR::default();
        let sd_ptr = (&mut sd as *mut SECURITY_DESCRIPTOR).cast::<c_void>() as PSECURITY_DESCRIPTOR;
        // SAFETY: `sd` is a properly aligned stack-allocated `SECURITY_DESCRIPTOR`.
        if unsafe { InitializeSecurityDescriptor(sd_ptr, SECURITY_DESCRIPTOR_REVISION) } == 0 {
            return Err(StoreError::PermissionDenied);
        }
        // SAFETY: `sids` is borrowed for `'a`, outliving `Self`, and
        // `sids.user.as_psid()` points to a validated, 8-byte-aligned SID.
        if unsafe { SetSecurityDescriptorOwner(sd_ptr, sids.user.as_psid(), 0) } == 0 {
            return Err(StoreError::PermissionDenied);
        }
        // SAFETY: `acl` is borrowed for `'a`, outliving `Self`.
        if unsafe { SetSecurityDescriptorDacl(sd_ptr, 1, acl.as_ptr(), 0) } == 0 {
            return Err(StoreError::PermissionDenied);
        }
        // SAFETY: marks the DACL protected against parent inheritance.
        if unsafe { SetSecurityDescriptorControl(sd_ptr, SE_DACL_PROTECTED, SE_DACL_PROTECTED) }
            == 0
        {
            return Err(StoreError::PermissionDenied);
        }
        Ok(Self {
            sd,
            _acl: PhantomData,
            _sids: PhantomData,
        })
    }

    fn as_security_attributes(&mut self) -> SECURITY_ATTRIBUTES {
        SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: (&mut self.sd as *mut SECURITY_DESCRIPTOR).cast::<c_void>(),
            bInheritHandle: 0,
        }
    }
}

struct SecurityAudit {
    owner_is_ours: bool,
    dacl_is_strict: bool,
}

fn inspect_handle_security(
    handle: HANDLE,
    sids: &ProcessSids,
) -> Result<SecurityAudit, StoreError> {
    let mut owner_sid = MaybeUninit::<PSID>::uninit();
    let mut dacl = MaybeUninit::<*mut ACL>::uninit();
    let mut raw_sd = MaybeUninit::<PSECURITY_DESCRIPTOR>::uninit();

    // SAFETY: `handle` is an open file or directory handle with `READ_CONTROL`.
    let status = unsafe {
        GetSecurityInfo(
            handle,
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            owner_sid.as_mut_ptr(),
            ptr::null_mut(),
            dacl.as_mut_ptr(),
            ptr::null_mut(),
            raw_sd.as_mut_ptr(),
        )
    };
    if status != ERROR_SUCCESS {
        return Err(StoreError::PermissionDenied);
    }
    // SAFETY: `GetSecurityInfo` returned `ERROR_SUCCESS`, initializing all
    // requested out-pointers (`raw_sd`, `owner_sid`, `dacl`).
    let raw_sd = unsafe { raw_sd.assume_init() };
    if raw_sd.is_null() {
        return Err(StoreError::PermissionDenied);
    }
    let sd_guard = LocalMem(raw_sd);
    let owner_sid = unsafe { owner_sid.assume_init() };
    let dacl = NonNull::new(unsafe { dacl.assume_init() });

    let owner_is_ours = !owner_sid.is_null()
        && unsafe { IsValidSid(owner_sid) } != 0
        && (unsafe { EqualSid(owner_sid, sids.user.as_psid()) } != 0
            || unsafe { EqualSid(owner_sid, sids.owner.as_psid()) } != 0
            || unsafe { EqualSid(owner_sid, sids.system.as_psid()) } != 0);

    let mut control: u16 = 0;
    let mut revision: u32 = 0;
    if unsafe { GetSecurityDescriptorControl(sd_guard.as_ptr(), &mut control, &mut revision) } == 0
    {
        return Err(StoreError::PermissionDenied);
    }

    let dacl_is_strict = verify_strict_dacl(control, dacl, sids)?;
    Ok(SecurityAudit {
        owner_is_ours,
        dacl_is_strict,
    })
}

fn verify_strict_dacl(
    control: u16,
    dacl: Option<NonNull<ACL>>,
    sids: &ProcessSids,
) -> Result<bool, StoreError> {
    // Compile-time guard verifying our safe binary ACE parser matches Win32 ABI layout.
    const _: () = {
        assert!(size_of::<ACL>() == crate::ace::ACL_HEADER_LEN);
        assert!(size_of::<ACE_HEADER>() == crate::ace::ACE_HEADER_LEN);
        assert!(size_of::<ACCESS_ALLOWED_ACE>() == crate::ace::MIN_ACCESS_ALLOWED_ACE_LEN);
        assert!(offset_of!(ACCESS_ALLOWED_ACE, Mask) == crate::ace::ACE_MASK_OFFSET);
        assert!(offset_of!(ACCESS_ALLOWED_ACE, SidStart) == crate::ace::ACE_SID_OFFSET);
        assert!(SECURITY_MAX_SID_SIZE as usize == crate::ace::MAX_SID_BYTES);
    };

    // A NULL DACL grants Everyone full access; require an explicit protected DACL.
    if (control & SE_DACL_PRESENT) == 0 || (control & SE_DACL_PROTECTED) == 0 {
        return Ok(false);
    }
    let Some(dacl_nn) = dacl else {
        return Ok(false);
    };
    let dacl_ptr = dacl_nn.as_ptr().cast_const();

    let mut size_info = ACL_SIZE_INFORMATION {
        AceCount: 0,
        AclBytesInUse: 0,
        AclBytesFree: 0,
    };
    // SAFETY: `dacl_ptr` is a valid non-null ACL inside the live security descriptor.
    if unsafe {
        GetAclInformation(
            dacl_ptr,
            (&mut size_info as *mut ACL_SIZE_INFORMATION).cast::<c_void>(),
            size_of::<ACL_SIZE_INFORMATION>() as u32,
            AclSizeInformation,
        )
    } == 0
    {
        return Err(StoreError::PermissionDenied);
    }

    if size_info.AceCount == 0 {
        return Ok(false);
    }

    let acl_len = size_info.AclBytesInUse as usize;
    if acl_len < size_of::<ACL>() || acl_len > u16::MAX as usize {
        return Err(StoreError::PermissionDenied);
    }
    // SAFETY: `dacl_ptr` is a non-null ACL inside the live security descriptor
    // with `acl_len` valid bytes in use, and `u8` has alignment 1.
    let acl_bytes = unsafe { core::slice::from_raw_parts(dacl_ptr.cast::<u8>(), acl_len) };
    let dacl_addr = dacl_ptr.addr();

    let mut saw_user = false;
    let mut saw_system = false;

    for idx in 0..size_info.AceCount {
        let mut raw_ace = MaybeUninit::<*mut c_void>::uninit();
        // SAFETY: `idx < size_info.AceCount` and `dacl_ptr` is a validated ACL.
        if unsafe { GetAce(dacl_ptr, idx, raw_ace.as_mut_ptr()) } == 0 {
            return Err(StoreError::PermissionDenied);
        }
        // SAFETY: `GetAce` succeeded and initialized `raw_ace`.
        let Some(ace_nn) = NonNull::new(unsafe { raw_ace.assume_init() }) else {
            return Err(StoreError::PermissionDenied);
        };
        let Some(ace_offset) =
            crate::ace::checked_ace_offset(dacl_addr, acl_len, ace_nn.as_ptr().addr())
        else {
            return Err(StoreError::PermissionDenied);
        };
        let Some(sid_bytes) = crate::ace::parse_strict_access_allowed_ace(
            &acl_bytes[ace_offset..],
            ACCESS_ALLOWED_ACE_TYPE as u8,
            INHERITED_ACE | INHERIT_ONLY_ACE,
            FILE_ALL_ACCESS,
        ) else {
            return Ok(false);
        };
        let Some(ace_sid) = OwnedSid::from_valid_bytes(sid_bytes) else {
            return Ok(false);
        };

        let is_user = unsafe { EqualSid(ace_sid.as_psid(), sids.user.as_psid()) } != 0;
        let is_system = unsafe { EqualSid(ace_sid.as_psid(), sids.system.as_psid()) } != 0;
        if !is_user && !is_system {
            return Ok(false);
        }
        saw_user |= is_user;
        saw_system |= is_system;
    }

    Ok(saw_user && saw_system)
}

fn to_wide_os(os: &OsStr) -> Result<Vec<u16>, StoreError> {
    let mut wide: Vec<u16> = os.encode_wide().collect();
    if wide.is_empty() || wide.contains(&0) {
        return Err(StoreError::InvalidFolder);
    }
    wide.push(0);
    Ok(wide)
}

fn to_wide(path: &Path) -> Result<Vec<u16>, StoreError> {
    to_wide_os(path.as_os_str())
}

/// Normalizes and validates the caller-provided store directory path.
///
/// Requires an absolute local-disk path (drive prefix + root dir) and refuses
/// empty paths, relative/drive-relative/root-relative paths, parent-dir
/// traversal (`..`), UNC/device prefixes, and bare drive roots so ancestor
/// reparse-point checks are complete and we never mutate ACLs on a network
/// share or drive root.
fn validate_store_path(dir: &Path) -> Result<PathBuf, StoreError> {
    if dir.as_os_str().is_empty() {
        return Err(StoreError::InvalidFolder);
    }
    let mut normalized = PathBuf::new();
    let mut has_disk_prefix = false;
    let mut has_root = false;
    let mut has_normal = false;
    for comp in dir.components() {
        match comp {
            Component::Prefix(p) => match p.kind() {
                Prefix::Disk(_) | Prefix::VerbatimDisk(_) => {
                    has_disk_prefix = true;
                    normalized.push(comp.as_os_str());
                }
                _ => return Err(StoreError::InvalidFolder),
            },
            Component::RootDir => {
                has_root = true;
                normalized.push(comp.as_os_str());
            }
            Component::Normal(part) => {
                if part.is_empty() {
                    return Err(StoreError::InvalidFolder);
                }
                has_normal = true;
                normalized.push(part);
            }
            Component::CurDir => {}
            Component::ParentDir => return Err(StoreError::InvalidFolder),
        }
    }
    if !has_disk_prefix || !has_root || !has_normal || normalized.parent().is_none() {
        return Err(StoreError::InvalidFolder);
    }
    Ok(normalized)
}

/// Win32 `GetDriveTypeW` return codes (`winbase.h`).
const DRIVE_UNKNOWN: u32 = 0;
const DRIVE_NO_ROOT_DIR: u32 = 1;
const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const DRIVE_CDROM: u32 = 5;
const DRIVE_RAMDISK: u32 = 6;

/// Fail-closed drive-type allowlist: permits local writable volumes and refuses
/// mapped network shares (`DRIVE_REMOTE`), unmounted/invalid roots, CD-ROMs,
/// and unknown drive types.
fn is_allowed_local_drive_type(drive_type: u32) -> bool {
    match drive_type {
        DRIVE_FIXED | DRIVE_REMOVABLE | DRIVE_RAMDISK => true,
        DRIVE_UNKNOWN | DRIVE_NO_ROOT_DIR | DRIVE_REMOTE | DRIVE_CDROM => false,
        _ => false,
    }
}

fn drive_root_wide(dir: &Path) -> Result<Vec<u16>, StoreError> {
    let Some(Component::Prefix(prefix)) = dir.components().next() else {
        return Err(StoreError::InvalidFolder);
    };
    let letter = match prefix.kind() {
        Prefix::Disk(d) | Prefix::VerbatimDisk(d) => d as char,
        _ => return Err(StoreError::InvalidFolder),
    };
    if !letter.is_ascii_alphabetic() {
        return Err(StoreError::InvalidFolder);
    }
    Ok(vec![letter as u16, b':' as u16, b'\\' as u16, 0])
}

/// Refuses mapped network drives (`DRIVE_REMOTE`) and unmounted or unknown
/// drive roots before opening or modifying any folder or file.
fn reject_remote_or_unknown_drive(dir: &Path) -> Result<(), StoreError> {
    let root = drive_root_wide(dir)?;
    // SAFETY: `root` is a NUL-terminated UTF-16 drive root (`X:\`).
    let drive_type = unsafe { GetDriveTypeW(root.as_ptr()) };
    if !is_allowed_local_drive_type(drive_type) {
        return Err(StoreError::InvalidFolder);
    }
    Ok(())
}

/// Refuses any existing non-root ancestor directory that is a reparse point
/// (NTFS junction or symbolic link), failing closed if ancestor attributes
/// cannot be queried for any reason other than missing path.
fn reject_reparse_ancestors(path: &Path) -> Result<(), StoreError> {
    let mut cur = path.parent();
    while let Some(ancestor) = cur {
        // Stop at bare drive roots (`C:\`).
        if ancestor.as_os_str().is_empty() || ancestor.parent().is_none() {
            break;
        }
        let wide = to_wide(ancestor)?;
        // SAFETY: `wide` is NUL-terminated UTF-16.
        let attrs = unsafe { GetFileAttributesW(wide.as_ptr()) };
        if attrs == INVALID_FILE_ATTRIBUTES {
            let err = unsafe { GetLastError() };
            match err {
                ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => {}
                ERROR_ACCESS_DENIED => return Err(StoreError::PermissionDenied),
                _ => return Err(StoreError::Io),
            }
        } else {
            if (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
                return Err(StoreError::InvalidFolder);
            }
            if (attrs & FILE_ATTRIBUTE_DIRECTORY) == 0 {
                return Err(StoreError::InvalidFolder);
            }
        }
        cur = ancestor.parent();
    }
    Ok(())
}

fn file_info(handle: HANDLE) -> Result<BY_HANDLE_FILE_INFORMATION, StoreError> {
    let mut info = BY_HANDLE_FILE_INFORMATION {
        dwFileAttributes: 0,
        ftCreationTime: windows_sys::Win32::Foundation::FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        },
        ftLastAccessTime: windows_sys::Win32::Foundation::FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        },
        ftLastWriteTime: windows_sys::Win32::Foundation::FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        },
        dwVolumeSerialNumber: 0,
        nFileSizeHigh: 0,
        nFileSizeLow: 0,
        nNumberOfLinks: 0,
        nFileIndexHigh: 0,
        nFileIndexLow: 0,
    };
    // SAFETY: `handle` is an open Win32 file/directory handle.
    if unsafe { GetFileInformationByHandle(handle, &mut info) } == 0 {
        return Err(StoreError::Io);
    }
    Ok(info)
}

fn open_existing_dir_no_follow(path: &Path, access: u32) -> Result<Option<WinHandle>, StoreError> {
    let wide = to_wide(path)?;
    // SAFETY: `wide` is NUL-terminated UTF-16. `FILE_FLAG_OPEN_REPARSE_POINT`
    // ensures junctions and symlinks are opened as reparse points rather than
    // silently followed.
    let raw = unsafe {
        CreateFileW(
            wide.as_ptr(),
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            ptr::null_mut(),
        )
    };
    if let Some(handle) = WinHandle::from_raw(raw) {
        return Ok(Some(handle));
    }
    let err = unsafe { GetLastError() };
    match err {
        ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(None),
        ERROR_ACCESS_DENIED => Err(StoreError::PermissionDenied),
        _ => Err(StoreError::Io),
    }
}

fn create_missing_parents(dir: &Path) -> Result<(), StoreError> {
    let Some(parent) = dir.parent() else {
        return Err(StoreError::InvalidFolder);
    };
    if parent.as_os_str().is_empty() || parent.parent().is_none() {
        return Ok(());
    }
    let mut to_create = Vec::new();
    let mut cur = parent;
    while !cur.as_os_str().is_empty() && cur.parent().is_some() {
        let wide = to_wide(cur)?;
        let attrs = unsafe { GetFileAttributesW(wide.as_ptr()) };
        if attrs != INVALID_FILE_ATTRIBUTES {
            if (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0
                || (attrs & FILE_ATTRIBUTE_DIRECTORY) == 0
            {
                return Err(StoreError::InvalidFolder);
            }
            break;
        }
        to_create.push(cur.to_path_buf());
        match cur.parent() {
            Some(p) => cur = p,
            None => break,
        }
    }
    for ancestor in to_create.into_iter().rev() {
        let wide = to_wide(&ancestor)?;
        // SAFETY: `wide` is NUL-terminated UTF-16.
        if unsafe { CreateDirectoryW(wide.as_ptr(), ptr::null()) } == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_ALREADY_EXISTS {
                return Err(if err == ERROR_ACCESS_DENIED {
                    StoreError::PermissionDenied
                } else {
                    StoreError::Io
                });
            }
        }
        let attrs = unsafe { GetFileAttributesW(wide.as_ptr()) };
        if attrs == INVALID_FILE_ATTRIBUTES
            || (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0
            || (attrs & FILE_ATTRIBUTE_DIRECTORY) == 0
        {
            return Err(StoreError::InvalidFolder);
        }
    }
    Ok(())
}

fn tighten_dir_dacl(
    dir: &Path,
    expected_id: (u32, u32, u32),
    sids: &ProcessSids,
) -> Result<(), StoreError> {
    let write_handle =
        open_existing_dir_no_follow(dir, READ_CONTROL | WRITE_DAC | FILE_LIST_DIRECTORY)?
            .ok_or(StoreError::InvalidFolder)?;
    let info = file_info(write_handle.raw())?;
    if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
        || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == 0
    {
        return Err(StoreError::InvalidFolder);
    }
    let current_id = (
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    );
    if current_id != expected_id {
        return Err(StoreError::InvalidFolder);
    }

    let strict_acl = StrictAcl::build(sids, SUB_CONTAINERS_AND_OBJECTS_INHERIT)?;
    // SAFETY: applies protected DACL directly on the verified directory handle,
    // preventing TOCTOU symlink/junction substitution.
    let status = unsafe {
        SetSecurityInfo(
            write_handle.raw(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            strict_acl.as_ptr(),
            ptr::null(),
        )
    };
    if status != ERROR_SUCCESS {
        return Err(StoreError::PermissionDenied);
    }

    let recheck = inspect_handle_security(write_handle.raw(), sids)?;
    if !recheck.owner_is_ours || !recheck.dacl_is_strict {
        return Err(StoreError::PermissionDenied);
    }
    Ok(())
}

/// Creates `dir` if missing, refuses links/junctions and foreign owners, and
/// ensures the folder's protected DACL grants access only to the current user
/// and `SYSTEM`.
pub(crate) fn ensure_store_dir(raw_dir: &Path) -> Result<PathBuf, StoreError> {
    let dir = validate_store_path(raw_dir)?;
    reject_remote_or_unknown_drive(&dir)?;
    reject_reparse_ancestors(&dir)?;
    let sids = ProcessSids::query()?;

    if open_existing_dir_no_follow(&dir, READ_CONTROL | FILE_LIST_DIRECTORY)?.is_none() {
        create_missing_parents(&dir)?;
        let strict_acl = StrictAcl::build(&sids, SUB_CONTAINERS_AND_OBJECTS_INHERIT)?;
        let mut sd = ProtectedSd::new(&strict_acl, &sids)?;
        let sa = sd.as_security_attributes();
        let wide = to_wide(&dir)?;
        // SAFETY: `wide` is NUL-terminated UTF-16 and `sa` references live `sd`/`strict_acl`/`sids`.
        if unsafe { CreateDirectoryW(wide.as_ptr(), &sa) } == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_ALREADY_EXISTS {
                return Err(if err == ERROR_ACCESS_DENIED {
                    StoreError::PermissionDenied
                } else {
                    StoreError::Io
                });
            }
        }
    }

    verify_or_tighten_existing_dir(&dir, &sids)?;
    Ok(dir)
}

/// Verifies `dir` when it exists (refusing links/junctions/foreign owners and
/// tightening any wider DACL owned by us). Returns `Ok(None)` if `dir` does not
/// exist yet.
fn verify_store_dir_if_present(
    raw_dir: &Path,
) -> Result<Option<(PathBuf, ProcessSids)>, StoreError> {
    let dir = validate_store_path(raw_dir)?;
    reject_remote_or_unknown_drive(&dir)?;
    reject_reparse_ancestors(&dir)?;
    let sids = ProcessSids::query()?;
    match open_existing_dir_no_follow(&dir, READ_CONTROL | FILE_LIST_DIRECTORY)? {
        None => Ok(None),
        Some(handle) => {
            verify_or_tighten_dir_handle(&dir, handle, &sids)?;
            Ok(Some((dir, sids)))
        }
    }
}

fn verify_or_tighten_existing_dir(dir: &Path, sids: &ProcessSids) -> Result<(), StoreError> {
    let handle = open_existing_dir_no_follow(dir, READ_CONTROL | FILE_LIST_DIRECTORY)?
        .ok_or(StoreError::InvalidFolder)?;
    verify_or_tighten_dir_handle(dir, handle, sids)
}

fn verify_or_tighten_dir_handle(
    dir: &Path,
    handle: WinHandle,
    sids: &ProcessSids,
) -> Result<(), StoreError> {
    let info = file_info(handle.raw())?;
    if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
        || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == 0
    {
        return Err(StoreError::InvalidFolder);
    }

    let audit = inspect_handle_security(handle.raw(), sids)?;
    if !audit.owner_is_ours {
        return Err(StoreError::PermissionDenied);
    }
    if audit.dacl_is_strict {
        return Ok(());
    }

    let id = (
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    );
    drop(handle);
    tighten_dir_dacl(dir, id, sids)
}

/// Verifies that an opened file handle refers to a regular, single-link,
/// non-reparse-point file.
fn verify_regular_file_handle(handle: HANDLE) -> Result<BY_HANDLE_FILE_INFORMATION, StoreError> {
    let info = file_info(handle)?;
    if (info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) != 0 {
        return Err(StoreError::InvalidFolder);
    }
    if info.nNumberOfLinks != 1 {
        return Err(StoreError::InvalidFolder);
    }
    Ok(info)
}

fn tighten_file_dacl(
    path_wide: &[u16],
    expected_id: (u32, u32, u32),
    sids: &ProcessSids,
    strict_acl: &StrictAcl,
) -> Result<WinHandle, StoreError> {
    // SAFETY: opens the verified file without following reparse points so we
    // can tighten its DACL directly on the handle.
    let raw = unsafe {
        CreateFileW(
            path_wide.as_ptr(),
            GENERIC_READ | GENERIC_WRITE | READ_CONTROL | WRITE_DAC,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            ptr::null_mut(),
        )
    };
    let handle = WinHandle::from_raw(raw).ok_or(StoreError::PermissionDenied)?;
    let info = verify_regular_file_handle(handle.raw())?;
    let current_id = (
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    );
    if current_id != expected_id {
        return Err(StoreError::InvalidFolder);
    }

    let status = unsafe {
        SetSecurityInfo(
            handle.raw(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            strict_acl.as_ptr(),
            ptr::null(),
        )
    };
    if status != ERROR_SUCCESS {
        return Err(StoreError::PermissionDenied);
    }

    let recheck = inspect_handle_security(handle.raw(), sids)?;
    if !recheck.owner_is_ours || !recheck.dacl_is_strict {
        return Err(StoreError::PermissionDenied);
    }
    Ok(handle)
}

fn acquire_write_lock(dir: &Path, sids: &ProcessSids) -> Result<WriteLock, StoreError> {
    let lock_path = dir.join(LOCK_FILE_NAME);
    let wide = to_wide(&lock_path)?;

    let strict_acl = StrictAcl::build(sids, NO_INHERITANCE)?;
    let mut sd = ProtectedSd::new(&strict_acl, sids)?;
    let sa = sd.as_security_attributes();

    // SAFETY: `wide` is NUL-terminated UTF-16 and `sa` points to live `sd`,
    // `strict_acl`, and `sids`.
    // `FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT` lets us open
    // a junction/directory in `store.lock`'s place and refuse it cleanly.
    let raw = unsafe {
        CreateFileW(
            wide.as_ptr(),
            GENERIC_READ | GENERIC_WRITE | READ_CONTROL,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            &sa,
            OPEN_ALWAYS,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            ptr::null_mut(),
        )
    };
    let mut handle = WinHandle::from_raw(raw).ok_or_else(|| {
        let err = unsafe { GetLastError() };
        if err == ERROR_ACCESS_DENIED {
            StoreError::PermissionDenied
        } else {
            StoreError::Io
        }
    })?;

    let info = verify_regular_file_handle(handle.raw())?;
    let audit = inspect_handle_security(handle.raw(), sids)?;
    if !audit.owner_is_ours {
        return Err(StoreError::PermissionDenied);
    }
    if !audit.dacl_is_strict {
        let id = (
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        );
        drop(handle);
        handle = tighten_file_dacl(&wide, id, sids, &strict_acl)?;
    }

    let deadline = Instant::now() + LOCK_TIMEOUT;
    let mut delay = Duration::from_millis(5);
    loop {
        let mut overlapped = OVERLAPPED::default();
        // SAFETY: attempts a non-blocking exclusive lock on byte 0.
        let ok = unsafe {
            LockFileEx(
                handle.raw(),
                LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
                0,
                1,
                0,
                &mut overlapped,
            )
        };
        if ok != 0 {
            return Ok(WriteLock { handle });
        }
        let err = unsafe { GetLastError() };
        if err != ERROR_LOCK_VIOLATION {
            return Err(StoreError::Io);
        }
        let now = Instant::now();
        if now >= deadline {
            return Err(StoreError::Locked);
        }
        let remaining = deadline.saturating_duration_since(now);
        thread::sleep(delay.min(remaining));
        delay = (delay + Duration::from_millis(5)).min(Duration::from_millis(25));
    }
}

/// Removes leftover `tmp-*.tmp` files left behind by an interrupted write.
/// Must be called only while holding [`WriteLock`].
fn cleanup_leftover_temps(dir: &Path) {
    let pattern_path = dir.join(format!("{TMP_PREFIX}*{TMP_SUFFIX}"));
    let Ok(pattern_wide) = to_wide(&pattern_path) else {
        return;
    };

    let mut data = WIN32_FIND_DATAW::default();
    // SAFETY: `pattern_wide` is NUL-terminated UTF-16.
    let raw = unsafe { FindFirstFileW(pattern_wide.as_ptr(), &mut data) };
    if raw == INVALID_HANDLE_VALUE || raw.is_null() {
        return;
    }
    let search = FindHandle(raw);

    loop {
        if (data.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) == 0
        {
            let name_len = data
                .cFileName
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(data.cFileName.len());
            if let Ok(name) = String::from_utf16(&data.cFileName[..name_len]) {
                if name.starts_with(TMP_PREFIX)
                    && name.ends_with(TMP_SUFFIX)
                    && !name.contains('\\')
                    && !name.contains('/')
                {
                    let candidate = dir.join(name);
                    if let Ok(wide) = to_wide(&candidate) {
                        // SAFETY: open without following reparse points and delete via the
                        // verified handle (zero TOCTOU).
                        let raw_f = unsafe {
                            CreateFileW(
                                wide.as_ptr(),
                                DELETE | FILE_READ_ATTRIBUTES,
                                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                                ptr::null(),
                                OPEN_EXISTING,
                                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                                ptr::null_mut(),
                            )
                        };
                        if let Some(handle) = WinHandle::from_raw(raw_f) {
                            if verify_regular_file_handle(handle.raw()).is_ok() {
                                let disp = FILE_DISPOSITION_INFO { DeleteFile: true };
                                unsafe {
                                    SetFileInformationByHandle(
                                        handle.raw(),
                                        FileDispositionInfo,
                                        (&disp as *const FILE_DISPOSITION_INFO).cast::<c_void>(),
                                        size_of::<FILE_DISPOSITION_INFO>() as u32,
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }

        // SAFETY: `search.0` is an open handle from `FindFirstFileW`.
        if unsafe { FindNextFileW(search.0, &mut data) } == 0 {
            break;
        }
    }
}

fn random_temp_name() -> Result<String, StoreError> {
    let mut bytes = [0u8; 16];
    // SAFETY: fills 16 bytes with OS CSPRNG output via CNG.
    let status = unsafe {
        BCryptGenRandom(
            ptr::null_mut(),
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != STATUS_SUCCESS {
        return Err(StoreError::Io);
    }
    Ok(format!("{TMP_PREFIX}{}{TMP_SUFFIX}", hex_lower(&bytes)))
}

fn build_entropy(account: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(ENTROPY_LABEL.len() + account.len());
    out.extend_from_slice(ENTROPY_LABEL);
    out.extend_from_slice(account.as_bytes());
    out
}

fn dpapi_seal(account: &str, value: &str) -> Result<Vec<u8>, StoreError> {
    if value.len() > MAX_VALUE_BYTES {
        return Err(StoreError::ValueTooLarge);
    }

    let mut plain = Zeroizing::new(value.as_bytes().to_vec());
    let mut empty_byte = [0u8; 1];
    let mut entropy = build_entropy(account);

    let data_in = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plain.len()).map_err(|_| StoreError::ValueTooLarge)?,
        pbData: if plain.is_empty() {
            empty_byte.as_mut_ptr()
        } else {
            plain.as_mut_ptr()
        },
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(entropy.len()).map_err(|_| StoreError::InvalidAccount)?,
        pbData: entropy.as_mut_ptr(),
    };
    let mut raw_out = CRYPT_INTEGER_BLOB::default();

    // Per-user DPAPI sealing with UI forbidden; never passes any machine-scope flag.
    // SAFETY: input blobs point to live buffers for the duration of the call.
    let ok = unsafe {
        CryptProtectData(
            &data_in,
            ptr::null(),
            &entropy_blob,
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut raw_out,
        )
    };
    let out_guard = DpapiBlob(raw_out);
    if ok == 0 {
        return Err(StoreError::Dpapi);
    }

    let sealed = out_guard.as_slice();
    if sealed.is_empty() || sealed.len() > MAX_CIPHERTEXT_BYTES {
        return Err(StoreError::Dpapi);
    }
    Ok(sealed.to_vec())
}

fn dpapi_unseal(account: &str, ciphertext: &[u8]) -> Result<Zeroizing<String>, StoreError> {
    if ciphertext.is_empty() || ciphertext.len() > MAX_CIPHERTEXT_BYTES {
        return Err(StoreError::Corrupt);
    }

    let mut ct_buf = ciphertext.to_vec();
    let mut entropy = build_entropy(account);

    let data_in = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(ct_buf.len()).map_err(|_| StoreError::FileTooLarge)?,
        pbData: ct_buf.as_mut_ptr(),
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(entropy.len()).map_err(|_| StoreError::InvalidAccount)?,
        pbData: entropy.as_mut_ptr(),
    };
    let mut raw_out = CRYPT_INTEGER_BLOB::default();

    // SAFETY: input blobs point to live buffers and `ppszDataDescr` is null so
    // Windows allocates no description string.
    let ok = unsafe {
        CryptUnprotectData(
            &data_in,
            ptr::null_mut(),
            &entropy_blob,
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut raw_out,
        )
    };
    let out_guard = DpapiBlob(raw_out);
    if ok == 0 {
        return Err(StoreError::Dpapi);
    }

    let plain_slice = out_guard.as_slice();
    if plain_slice.len() > MAX_VALUE_BYTES {
        return Err(StoreError::ValueTooLarge);
    }
    let mut plain_bytes = Zeroizing::new(Vec::with_capacity(plain_slice.len()));
    plain_bytes.extend_from_slice(plain_slice);
    // Wipe and `LocalFree` the Windows-allocated plaintext buffer immediately.
    drop(out_guard);

    if core::str::from_utf8(&plain_bytes).is_err() {
        return Err(StoreError::Corrupt);
    }
    // Move the validated buffer into `String` without copying or reallocating.
    let text =
        String::from_utf8(std::mem::take(&mut *plain_bytes)).map_err(|_| StoreError::Corrupt)?;
    Ok(Zeroizing::new(text))
}

fn write_all_handle(handle: HANDLE, mut bytes: &[u8]) -> Result<(), StoreError> {
    while !bytes.is_empty() {
        let chunk = bytes.len().min(u32::MAX as usize) as u32;
        let mut written: u32 = 0;
        // SAFETY: `bytes` has at least `chunk` readable bytes.
        if unsafe { WriteFile(handle, bytes.as_ptr(), chunk, &mut written, ptr::null_mut()) } == 0 {
            return Err(StoreError::Io);
        }
        if written == 0 {
            return Err(StoreError::Io);
        }
        bytes = &bytes[written as usize..];
    }
    Ok(())
}

fn read_bounded_handle(handle: HANDLE, expected_size: usize) -> Result<Vec<u8>, StoreError> {
    let mut out = Vec::with_capacity(expected_size.min(MAX_FILE_BYTES));
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let remaining = (MAX_FILE_BYTES + 1).saturating_sub(out.len());
        if remaining == 0 {
            return Err(StoreError::FileTooLarge);
        }
        let to_read = chunk.len().min(remaining) as u32;
        let mut got: u32 = 0;
        let ptr = chunk.as_mut_ptr();
        // SAFETY: `chunk` has at least `to_read` writable bytes.
        let ok = unsafe { ReadFile(handle, ptr, to_read, &mut got, ptr::null_mut()) };
        if ok == 0 {
            return Err(StoreError::Io);
        }
        if got == 0 {
            break;
        }
        out.extend_from_slice(&chunk[..got as usize]);
        if out.len() > MAX_FILE_BYTES {
            return Err(StoreError::FileTooLarge);
        }
    }
    Ok(out)
}

/// Verifies that an already-open account file handle is a single-link regular
/// non-reparse-point file owned by us with a strict protected `[user, SYSTEM]`
/// DACL, failing closed if another local user had access to tamper or replay it.
fn verify_strict_account_file_handle(
    handle: HANDLE,
    sids: &ProcessSids,
) -> Result<BY_HANDLE_FILE_INFORMATION, StoreError> {
    let info = verify_regular_file_handle(handle)?;
    let audit = inspect_handle_security(handle, sids)?;
    if !audit.owner_is_ours || !audit.dacl_is_strict {
        return Err(StoreError::PermissionDenied);
    }
    Ok(info)
}

/// Tightens an existing user-owned target account file's DACL in-place while
/// verifying its file identity and single-link regular-file status.
fn tighten_target_file_dacl(
    target_wide: &[u16],
    expected_id: (u32, u32, u32),
    sids: &ProcessSids,
    strict_acl: &StrictAcl,
) -> Result<(), StoreError> {
    let raw = unsafe {
        CreateFileW(
            target_wide.as_ptr(),
            READ_CONTROL | WRITE_DAC,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            ptr::null_mut(),
        )
    };
    let handle = WinHandle::from_raw(raw).ok_or(StoreError::PermissionDenied)?;
    let info = verify_regular_file_handle(handle.raw())?;
    let current_id = (
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    );
    if current_id != expected_id {
        return Err(StoreError::InvalidFolder);
    }

    let status = unsafe {
        SetSecurityInfo(
            handle.raw(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            strict_acl.as_ptr(),
            ptr::null(),
        )
    };
    if status != ERROR_SUCCESS {
        return Err(StoreError::PermissionDenied);
    }

    let recheck = inspect_handle_security(handle.raw(), sids)?;
    if !recheck.owner_is_ours || !recheck.dacl_is_strict {
        return Err(StoreError::PermissionDenied);
    }
    Ok(())
}

/// Inspects an existing write target without following reparse points under the
/// write lock: refuses junctions, symlinks, directories, hardlinks
/// (`nNumberOfLinks != 1`), and foreign owners, and tightens a weakened DACL on
/// our own target file before atomic replacement.
fn verify_or_tighten_existing_write_target(
    target_wide: &[u16],
    sids: &ProcessSids,
    strict_acl: &StrictAcl,
) -> Result<(), StoreError> {
    let raw = unsafe {
        CreateFileW(
            target_wide.as_ptr(),
            FILE_READ_ATTRIBUTES | READ_CONTROL,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            ptr::null_mut(),
        )
    };
    let Some(handle) = WinHandle::from_raw(raw) else {
        let err = unsafe { GetLastError() };
        return match err {
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(()),
            ERROR_ACCESS_DENIED => Err(StoreError::PermissionDenied),
            _ => Err(StoreError::Io),
        };
    };

    let info = verify_regular_file_handle(handle.raw())?;
    let audit = inspect_handle_security(handle.raw(), sids)?;
    if !audit.owner_is_ours {
        return Err(StoreError::PermissionDenied);
    }
    if !audit.dacl_is_strict {
        let id = (
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        );
        drop(handle);
        tighten_target_file_dacl(target_wide, id, sids, strict_acl)?;
    }
    Ok(())
}

pub(crate) fn kept(raw_dir: &Path, account: &str) -> Result<bool, StoreError> {
    let file_name = account_file_name(account)?;
    let Some((dir, sids)) = verify_store_dir_if_present(raw_dir)? else {
        return Ok(false);
    };
    let target = dir.join(file_name);
    let wide = to_wide(&target)?;

    // Open metadata-only without following reparse points and without reading bytes.
    // `FILE_FLAG_BACKUP_SEMANTICS` allows opening a directory or junction at `target`
    // so `verify_strict_account_file_handle` refuses it cleanly.
    let mut handle = None;
    for attempt in 0..=READ_OPEN_RETRIES {
        let raw = unsafe {
            CreateFileW(
                wide.as_ptr(),
                FILE_READ_ATTRIBUTES | READ_CONTROL,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                ptr::null_mut(),
            )
        };
        if let Some(h) = WinHandle::from_raw(raw) {
            handle = Some(h);
            break;
        }
        let err = unsafe { GetLastError() };
        match err {
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => return Ok(false),
            ERROR_SHARING_VIOLATION | ERROR_ACCESS_DENIED if attempt < READ_OPEN_RETRIES => {
                thread::sleep(READ_OPEN_RETRY_DELAY);
            }
            ERROR_ACCESS_DENIED => return Err(StoreError::PermissionDenied),
            _ => return Err(StoreError::Io),
        }
    }
    let handle = handle.ok_or(StoreError::Io)?;

    verify_strict_account_file_handle(handle.raw(), &sids)?;
    Ok(true)
}

pub(crate) fn read(raw_dir: &Path, account: &str) -> Result<Option<Zeroizing<String>>, StoreError> {
    let file_name = account_file_name(account)?;
    let Some((dir, sids)) = verify_store_dir_if_present(raw_dir)? else {
        return Ok(None);
    };
    let target = dir.join(file_name);
    let wide = to_wide(&target)?;

    let mut handle = None;
    for attempt in 0..=READ_OPEN_RETRIES {
        // SAFETY: `wide` is NUL-terminated UTF-16; `FILE_FLAG_BACKUP_SEMANTICS`
        // plus `FILE_FLAG_OPEN_REPARSE_POINT` opens a junction/directory handle
        // directly so `verify_strict_account_file_handle` refuses it cleanly.
        let raw = unsafe {
            CreateFileW(
                wide.as_ptr(),
                GENERIC_READ | READ_CONTROL,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                ptr::null_mut(),
            )
        };
        if let Some(h) = WinHandle::from_raw(raw) {
            handle = Some(h);
            break;
        }
        let err = unsafe { GetLastError() };
        match err {
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => return Ok(None),
            ERROR_SHARING_VIOLATION | ERROR_ACCESS_DENIED if attempt < READ_OPEN_RETRIES => {
                thread::sleep(READ_OPEN_RETRY_DELAY);
            }
            ERROR_ACCESS_DENIED => return Err(StoreError::PermissionDenied),
            _ => return Err(StoreError::Io),
        }
    }
    let handle = handle.ok_or(StoreError::Io)?;

    verify_strict_account_file_handle(handle.raw(), &sids)?;

    // Check file size BEFORE allocating or reading the whole file.
    let mut file_size: i64 = 0;
    // SAFETY: `handle` is an open regular file handle.
    if unsafe { GetFileSizeEx(handle.raw(), &mut file_size) } == 0 {
        return Err(StoreError::Io);
    }
    if file_size <= 0 {
        return Err(StoreError::Corrupt);
    }
    if (file_size as u64) > (MAX_FILE_BYTES as u64) {
        return Err(StoreError::FileTooLarge);
    }
    if (file_size as usize) < HEADER_LEN {
        return Err(StoreError::Corrupt);
    }

    let raw_bytes = read_bounded_handle(handle.raw(), file_size as usize)?;
    drop(handle);

    let ciphertext = decode_envelope(&raw_bytes)?;
    let secret = dpapi_unseal(account, ciphertext)?;
    Ok(Some(secret))
}

pub(crate) fn write(raw_dir: &Path, account: &str, value: &str) -> Result<(), StoreError> {
    write_inner(raw_dir, account, value, false)
}

fn write_inner(
    raw_dir: &Path,
    account: &str,
    value: &str,
    stop_before_swap: bool,
) -> Result<(), StoreError> {
    let file_name = account_file_name(account)?;
    if value.len() > MAX_VALUE_BYTES {
        return Err(StoreError::ValueTooLarge);
    }

    let dir = ensure_store_dir(raw_dir)?;
    let sids = ProcessSids::query()?;
    let _lock = acquire_write_lock(&dir, &sids)?;

    // Re-verify the store directory after acquiring the write lock.
    verify_or_tighten_existing_dir(&dir, &sids)?;

    // Any `tmp-*.tmp` present while we hold the exclusive write lock is a
    // leftover from an interrupted earlier write.
    cleanup_leftover_temps(&dir);

    let file_acl = StrictAcl::build(&sids, NO_INHERITANCE)?;
    let target_path = dir.join(file_name);
    let target_wide = to_wide(&target_path)?;

    // Reject a hardlinked, junction/symlink, or foreign-owned target before
    // creating any temp file, and tighten a weakened user-owned target DACL.
    verify_or_tighten_existing_write_target(&target_wide, &sids, &file_acl)?;

    let ciphertext = dpapi_seal(account, value)?;
    let envelope = encode_envelope(&ciphertext)?;

    let mut sd = ProtectedSd::new(&file_acl, &sids)?;
    let sa = sd.as_security_attributes();

    // Create a brand-new randomly named temp file in the same folder.
    let (tmp_wide, tmp_handle) = {
        let mut created = None;
        for _ in 0..8 {
            let name = random_temp_name()?;
            let path = dir.join(name);
            let wide = to_wide(&path)?;
            // SAFETY: `CREATE_NEW` never opens or follows an existing path.
            let raw = unsafe {
                CreateFileW(
                    wide.as_ptr(),
                    GENERIC_WRITE | WRITE_DAC,
                    0,
                    &sa,
                    CREATE_NEW,
                    FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_WRITE_THROUGH,
                    ptr::null_mut(),
                )
            };
            if let Some(handle) = WinHandle::from_raw(raw) {
                created = Some((wide, handle));
                break;
            }
            let err = unsafe { GetLastError() };
            if err != ERROR_ALREADY_EXISTS {
                return Err(if err == ERROR_ACCESS_DENIED {
                    StoreError::PermissionDenied
                } else {
                    StoreError::Io
                });
            }
        }
        created.ok_or(StoreError::Io)?
    };

    let write_result = (|| -> Result<(), StoreError> {
        // Lock down the file's protected DACL directly on its open handle before
        // writing any bytes.
        let sec_status = unsafe {
            SetSecurityInfo(
                tmp_handle.raw(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                ptr::null_mut(),
                ptr::null_mut(),
                file_acl.as_ptr(),
                ptr::null(),
            )
        };
        if sec_status != ERROR_SUCCESS {
            return Err(StoreError::PermissionDenied);
        }
        write_all_handle(tmp_handle.raw(), &envelope)?;
        // SAFETY: flushes buffered writes to disk before closing and renaming.
        if unsafe { FlushFileBuffers(tmp_handle.raw()) } == 0 {
            return Err(StoreError::Io);
        }
        Ok(())
    })();

    // Close the temp handle before removing or swapping it on Windows.
    drop(tmp_handle);

    if let Err(err) = write_result {
        // SAFETY: best-effort cleanup of our own failed temp file.
        unsafe {
            DeleteFileW(tmp_wide.as_ptr());
        }
        return Err(err);
    }

    if stop_before_swap {
        return Ok(());
    }

    let mut swap_err = StoreError::Io;
    for attempt in 0..=SWAP_RETRIES {
        if let Err(err) = verify_or_tighten_existing_write_target(&target_wide, &sids, &file_acl) {
            unsafe {
                DeleteFileW(tmp_wide.as_ptr());
            }
            return Err(err);
        }

        // SAFETY: both paths reside in `dir` on the same volume; omitting
        // `MOVEFILE_COPY_ALLOWED` keeps replacement strictly atomic.
        if unsafe {
            MoveFileExW(
                tmp_wide.as_ptr(),
                target_wide.as_ptr(),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        } != 0
        {
            return Ok(());
        }
        let err = unsafe { GetLastError() };
        swap_err = if err == ERROR_ACCESS_DENIED {
            StoreError::PermissionDenied
        } else {
            StoreError::Io
        };
        if (err == ERROR_SHARING_VIOLATION || err == ERROR_ACCESS_DENIED) && attempt < SWAP_RETRIES
        {
            thread::sleep(SWAP_RETRY_DELAY);
            continue;
        }
        break;
    }

    unsafe {
        DeleteFileW(tmp_wide.as_ptr());
    }
    Err(swap_err)
}

pub(crate) fn clear(raw_dir: &Path, account: &str) -> Result<bool, StoreError> {
    let file_name = account_file_name(account)?;
    let Some((dir, sids)) = verify_store_dir_if_present(raw_dir)? else {
        return Ok(false);
    };
    let _lock = acquire_write_lock(&dir, &sids)?;
    verify_or_tighten_existing_dir(&dir, &sids)?;

    let target = dir.join(file_name);
    let wide = to_wide(&target)?;

    // SAFETY: opens the target without following reparse points so we verify
    // the exact file handle before marking it for deletion.
    let raw = unsafe {
        CreateFileW(
            wide.as_ptr(),
            DELETE | FILE_READ_ATTRIBUTES | READ_CONTROL,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            ptr::null_mut(),
        )
    };
    let Some(handle) = WinHandle::from_raw(raw) else {
        let err = unsafe { GetLastError() };
        return match err {
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(false),
            ERROR_ACCESS_DENIED => Err(StoreError::PermissionDenied),
            _ => Err(StoreError::Io),
        };
    };

    verify_regular_file_handle(handle.raw())?;
    let audit = inspect_handle_security(handle.raw(), &sids)?;
    if !audit.owner_is_ours {
        return Err(StoreError::PermissionDenied);
    }

    let disp = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: marks the verified handle itself for deletion (zero TOCTOU).
    if unsafe {
        SetFileInformationByHandle(
            handle.raw(),
            FileDispositionInfo,
            (&disp as *const FILE_DISPOSITION_INFO).cast::<c_void>(),
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    } == 0
    {
        return Err(StoreError::Io);
    }

    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SecretStore;

    fn temp_dir(tag: &str) -> PathBuf {
        let mut rand = [0u8; 12];
        let status = unsafe {
            BCryptGenRandom(
                ptr::null_mut(),
                rand.as_mut_ptr(),
                rand.len() as u32,
                BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        };
        assert_eq!(status, STATUS_SUCCESS);
        std::env::temp_dir().join(format!("manut-win-secrets-unit-{tag}-{}", hex_lower(&rand)))
    }

    #[test]
    fn write_stopped_before_swap_leaves_old_value_readable_and_cleans_up_on_next_write() {
        let dir = temp_dir("stop-before-swap");
        let store = SecretStore::open(&dir).expect("open store");
        store
            .write("acct", "old-secret-value")
            .expect("initial write");

        // Stop right after writing and flushing the temp file, before MoveFileExW.
        write_inner(&dir, "acct", "interrupted-new-value", true)
            .expect("test-only stop before swap");

        // Verify a leftover temp file is actually on disk.
        let temps_before: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| name.starts_with(TMP_PREFIX) && name.ends_with(TMP_SUFFIX))
            .collect();
        assert_eq!(
            temps_before.len(),
            1,
            "expected exactly one leftover temp file before next write"
        );

        // Reading ignores the leftover and returns the old value intact.
        let read_back = store.read("acct").expect("read after interrupted write");
        assert_eq!(
            read_back.as_deref().map(String::as_str),
            Some("old-secret-value")
        );

        // The next write removes the leftover temp file and commits the new value.
        store
            .write("acct", "committed-next-value")
            .expect("next write");
        assert_eq!(
            store.read("acct").unwrap().as_deref().map(String::as_str),
            Some("committed-next-value")
        );

        let temps_after: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| name.starts_with(TMP_PREFIX) && name.ends_with(TMP_SUFFIX))
            .collect();
        assert!(
            temps_after.is_empty(),
            "leftover temp file must be removed on next write: {temps_after:?}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drive_type_classifier_accepts_only_local_drives() {
        assert!(is_allowed_local_drive_type(DRIVE_FIXED));
        assert!(is_allowed_local_drive_type(DRIVE_REMOVABLE));
        assert!(is_allowed_local_drive_type(DRIVE_RAMDISK));

        assert!(!is_allowed_local_drive_type(DRIVE_REMOTE));
        assert!(!is_allowed_local_drive_type(DRIVE_UNKNOWN));
        assert!(!is_allowed_local_drive_type(DRIVE_NO_ROOT_DIR));
        assert!(!is_allowed_local_drive_type(DRIVE_CDROM));
        assert!(!is_allowed_local_drive_type(99));

        // The runner's local temp directory resides on a local drive.
        let temp = validate_store_path(&std::env::temp_dir()).expect("valid temp path");
        assert_eq!(reject_remote_or_unknown_drive(&temp), Ok(()));
    }
}
