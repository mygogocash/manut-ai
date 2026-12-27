//! Read-only Windows process identity, integrity level, active input desktop
//! and top-level window enumeration.
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/windows/src/win/probe.rs`, plus the read-only
//! `GetGUIThreadInfo` helper from `clients/windows/src/win/input.rs`.
//!
//! Changes for Manut AI (item 413):
//! - Removed `DwmGetWindowAttribute` (`Win32_Graphics_Dwm`) and capture-related
//!   fields (`see_through`, `excluded_from_capture`, `password_manager_windows*`)
//!   so no graphics feature is enabled in this read-only crate.
//! - Added mandatory integrity level lookup (`OpenProcessToken` +
//!   `GetTokenInformation(TokenIntegrityLevel)`), active input desktop name
//!   lookup (`OpenInputDesktop` + `GetUserObjectInformationW(UOI_NAME)`),
//!   `is_password_edit_hwnd`, and `window_facts` for fail-closed policy checks.

use std::ffi::c_void;

use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, RECT, WAIT_TIMEOUT};
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, IsValidSid, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
    TokenIntegrityLevel,
};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS, GetUserObjectInformationW, HDESK, OpenInputDesktop,
    UOI_NAME,
};
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetProcessTimes, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, QueryFullProcessImageNameW, WaitForSingleObject,
};
use windows::Win32::UI::WindowsAndMessaging::{
    ES_PASSWORD, EnumChildWindows, EnumWindows, GUITHREADINFO, GWL_EXSTYLE, GWL_STYLE, GetClassNameW,
    GetGUIThreadInfo, GetWindowLongPtrW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsHungAppWindow,
    IsIconic, IsWindow, IsWindowVisible, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
};
use windows::core::{BOOL, PWSTR};

use crate::policy::WindowFacts;
use crate::types::{ProcessProbe, ReadError, TargetBinding, WindowInfo};
use crate::winlist::{self, BoundedCollect, MAX_HOSTED_CHILD_WINDOWS, MAX_TOP_LEVEL_WINDOWS, RawWindow};

/// Upper bound on token buffer allocation (bytes) when reading integrity level.
const MAX_TOKEN_INFO_BYTES: u32 = 4096;

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        // SAFETY: `self.0` was opened by OpenProcess or OpenProcessToken and is closed once.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

struct OwnedDesktop(HDESK);

impl Drop for OwnedDesktop {
    fn drop(&mut self) {
        // SAFETY: `self.0` was opened by OpenInputDesktop and is closed once.
        unsafe {
            let _ = CloseDesktop(self.0);
        }
    }
}

fn open_process_query(pid: u32) -> Option<OwnedHandle> {
    if pid == 0 {
        return None;
    }
    // SAFETY: minimal read-only query right; returned handle is owned by OwnedHandle.
    unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
        .ok()
        .map(OwnedHandle)
}

fn open_process_for_wait(pid: u32) -> Option<OwnedHandle> {
    if pid == 0 {
        return None;
    }
    // SAFETY: read-only query and synchronize rights for WaitForSingleObject(0);
    // returned handle is owned by OwnedHandle.
    unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, false, pid) }
        .ok()
        .map(OwnedHandle)
}

/// Creation time of a live process in FILETIME ticks; `None` when the PID does
/// not exist, has exited, or cannot be opened.
pub fn start_time(pid: u32) -> Option<u64> {
    let proc = open_process_for_wait(pid)?;
    // SAFETY: zero-timeout wait on our own process handle; WAIT_TIMEOUT means still running.
    if unsafe { WaitForSingleObject(proc.0, 0) } != WAIT_TIMEOUT {
        return None;
    }
    let (mut created, mut exited, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    // SAFETY: four valid mutable FILETIME pointers live for the duration of the call.
    unsafe { GetProcessTimes(proc.0, &mut created, &mut exited, &mut kernel, &mut user) }.ok()?;
    let t = winlist::filetime(created.dwLowDateTime, created.dwHighDateTime);
    (t != 0).then_some(t)
}

/// Memoize `start_time` per PID for one tree conversion.
pub fn memo_start_time() -> impl Fn(u32) -> Option<u64> {
    let seen = std::cell::RefCell::new(std::collections::HashMap::new());
    move |pid| *seen.borrow_mut().entry(pid).or_insert_with(|| start_time(pid))
}

/// Full Win32 image path of a live process; `None` when unreadable.
pub fn image_path(pid: u32) -> Option<String> {
    let proc = open_process_query(pid)?;
    let mut buf = vec![0u16; 1024];
    let mut len = buf.len() as u32;
    // SAFETY: `buf` holds `len` writable UTF-16 code units; `len` receives the written count.
    unsafe { QueryFullProcessImageNameW(proc.0, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len) }.ok()?;
    let n = (len as usize).min(buf.len());
    Some(String::from_utf16_lossy(&buf[..n]))
}

/// Read the mandatory integrity RID from an open process handle's token.
fn integrity_level_of_handle(process: HANDLE) -> Option<u32> {
    let mut raw_token = HANDLE::default();
    // SAFETY: `process` is a valid process handle and `raw_token` is a valid out pointer.
    unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut raw_token) }.ok()?;
    let token = OwnedHandle(raw_token);

    let mut needed = 0u32;
    // SAFETY: sizing query with null buffer writes the required byte length into `needed`.
    let _ = unsafe { GetTokenInformation(token.0, TokenIntegrityLevel, None, 0, &mut needed) };
    let min_bytes = size_of::<TOKEN_MANDATORY_LABEL>();
    if (needed as usize) < min_bytes || needed > MAX_TOKEN_INFO_BYTES {
        return None;
    }

    // Allocate `usize`-aligned storage so casting to `*const TOKEN_MANDATORY_LABEL` is aligned.
    let word_count = (needed as usize).div_ceil(size_of::<usize>());
    let mut buf = vec![0usize; word_count];
    let buf_bytes = (buf.len() * size_of::<usize>()) as u32;
    // SAFETY: `buf` is properly aligned and has `buf_bytes` writable bytes.
    unsafe {
        GetTokenInformation(
            token.0,
            TokenIntegrityLevel,
            Some(buf.as_mut_ptr().cast()),
            buf_bytes,
            &mut needed,
        )
    }
    .ok()?;
    if (needed as usize) < min_bytes || (needed as usize) > buf.len() * size_of::<usize>() {
        return None;
    }

    // SAFETY: `buf` is `usize`-aligned (at least the alignment of TOKEN_MANDATORY_LABEL)
    // and GetTokenInformation initialized at least `size_of::<TOKEN_MANDATORY_LABEL>()` bytes.
    let label = unsafe { &*(buf.as_ptr().cast::<TOKEN_MANDATORY_LABEL>()) };
    let sid = label.Label.Sid;
    if sid.0.is_null() {
        return None;
    }
    // SAFETY: `sid` points inside `buf` and was written by GetTokenInformation; IsValidSid validates it.
    if !unsafe { IsValidSid(sid) }.as_bool() {
        return None;
    }
    // SAFETY: `sid` passed IsValidSid and stays live in `buf`.
    let count_ptr = unsafe { GetSidSubAuthorityCount(sid) };
    if count_ptr.is_null() {
        return None;
    }
    // SAFETY: `count_ptr` is non-null and points inside the validated SID in `buf`.
    let count = unsafe { *count_ptr };
    if count == 0 {
        return None;
    }
    // SAFETY: `count - 1` is strictly less than the validated sub-authority count.
    let rid_ptr = unsafe { GetSidSubAuthority(sid, u32::from(count - 1)) };
    if rid_ptr.is_null() {
        return None;
    }
    // SAFETY: `rid_ptr` is non-null and points to the final RID inside the validated SID.
    Some(unsafe { *rid_ptr })
}

/// Mandatory integrity RID of this process; `None` if unreadable (fail closed).
pub fn own_integrity_level() -> Option<u32> {
    // SAFETY: GetCurrentProcess returns a valid pseudo-handle that does not need closing.
    let me = unsafe { GetCurrentProcess() };
    integrity_level_of_handle(me)
}

/// Mandatory integrity RID of `pid`; `None` when the process cannot be opened
/// or its token cannot be queried (which policy refuses as higher integrity).
pub fn integrity_level(pid: u32) -> Option<u32> {
    let proc = open_process_query(pid)?;
    integrity_level_of_handle(proc.0)
}

/// Name of the active interactive input desktop (`UOI_NAME`, e.g. `"Default"`),
/// or `None` when the input desktop cannot be opened (such as on the UAC or
/// Winlogon secure desktop).
pub fn active_desktop_name() -> Option<String> {
    // SAFETY: read-only desktop open for object name query; closed by OwnedDesktop on drop.
    let desk = unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS) }
        .ok()
        .map(OwnedDesktop)?;
    let mut buf = [0u16; 128];
    let mut needed = 0u32;
    // SAFETY: `desk.0` is a valid HDESK handle and `buf` has `buf.len() * 2` writable bytes.
    unsafe {
        GetUserObjectInformationW(
            HANDLE(desk.0.0),
            UOI_NAME,
            Some(buf.as_mut_ptr().cast()),
            (buf.len() * 2) as u32,
            Some(&mut needed),
        )
    }
    .ok()?;
    let mut units = (needed as usize / 2).min(buf.len());
    while units > 0 && buf[units - 1] == 0 {
        units -= 1;
    }
    Some(String::from_utf16_lossy(&buf[..units]))
}

pub fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut c_void)
}

pub fn pid_of(h: HWND) -> u32 {
    let mut pid = 0u32;
    // SAFETY: `pid` is a valid out pointer; an invalid HWND leaves `pid` at 0.
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    pid
}

pub fn is_window(h: HWND) -> bool {
    // SAFETY: read-only handle validity check.
    unsafe { IsWindow(Some(h)) }.as_bool()
}

pub fn is_hung(h: HWND) -> bool {
    // SAFETY: read-only responsiveness query; never sends messages to `h`.
    unsafe { IsHungAppWindow(h) }.as_bool()
}

unsafe extern "system" fn collect(h: HWND, lparam: LPARAM) -> BOOL {
    // SAFETY: `lparam` is the `&mut BoundedCollect<HWND>` pointer passed to
    // EnumWindows or EnumChildWindows in this module and remains exclusively
    // borrowed for the synchronous call.
    let out = unsafe { &mut *(lparam.0 as *mut BoundedCollect<HWND>) };
    BOOL(i32::from(out.push(h)))
}

/// Every top-level window, topmost first. Fails distinctly on Win32
/// `EnumWindows` errors or if more than `MAX_TOP_LEVEL_WINDOWS` windows exist,
/// reserving `Ok(Vec::new())` for a genuinely empty desktop.
pub fn raw_windows() -> Result<Vec<RawWindow>, ReadError> {
    let mut collector = BoundedCollect::<HWND>::new(MAX_TOP_LEVEL_WINDOWS);
    // SAFETY: `collect` only pushes into `collector`, which lives for the full EnumWindows call.
    let res = unsafe {
        EnumWindows(
            Some(collect),
            LPARAM(&mut collector as *mut BoundedCollect<HWND> as isize),
        )
    };
    if collector.overflowed() {
        return Err(ReadError::WindowEnumerationLimitExceeded);
    }
    if let Err(e) = res {
        return Err(ReadError::WindowEnumerationFailed(e.code().0));
    }
    let hwnds = collector.into_result()?;
    hwnds.into_iter().map(raw_window).collect()
}

pub fn class_name(h: HWND) -> String {
    let mut buf = [0u16; 256];
    // SAFETY: `buf` is a valid writable UTF-16 slice; a stale HWND returns 0.
    let n = unsafe { GetClassNameW(h, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// Window title as UTF-8. For a window owned by another process, Windows'
/// `GetWindowTextW` copies the caption directly from kernel memory without
/// sending `WM_GETTEXT`, so it never blocks on a hung target window.
pub fn title(raw: isize) -> String {
    let mut buf = [0u16; 512];
    // SAFETY: `buf` is a valid writable UTF-16 slice; a stale HWND returns 0.
    let n = unsafe { GetWindowTextW(hwnd(raw), &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// Defense-in-depth check: true if `h` is a Win32 `Edit` or `RichEdit*` control
/// with the `ES_PASSWORD` window style set.
pub fn is_password_edit_hwnd(h: HWND) -> bool {
    if h.0.is_null() {
        return false;
    }
    let class = class_name(h).to_ascii_lowercase();
    if class != "edit" && !class.starts_with("richedit") {
        return false;
    }
    // SAFETY: read-only style lookup; a stale handle returns 0.
    let style = unsafe { GetWindowLongPtrW(h, GWL_STYLE) as u32 };
    style & (ES_PASSWORD as u32) != 0
}

fn hosted(h: HWND, class: &str) -> Result<Vec<(String, u32, isize)>, ReadError> {
    if class != winlist::FRAME_HOST_CLASS {
        return Ok(Vec::new());
    }
    let mut collector = BoundedCollect::<HWND>::new(MAX_HOSTED_CHILD_WINDOWS);
    // SAFETY: `collect` only pushes into `collector`, which outlives EnumChildWindows.
    let _ = unsafe {
        EnumChildWindows(
            Some(h),
            Some(collect),
            LPARAM(&mut collector as *mut BoundedCollect<HWND> as isize),
        )
    };
    let children = collector.into_result()?;
    Ok(children
        .into_iter()
        .map(|c| (class_name(c), pid_of(c), c.0 as isize))
        .collect())
}

fn frame_host(pid: u32, class: &str) -> bool {
    class == winlist::FRAME_HOST_CLASS && image_path(pid).is_some_and(|p| winlist::is_frame_host_image(&p))
}

/// The owning app process and UIA root window handle for top-level window `h`
/// (a Store app's `CoreWindow`, else `h` itself).
pub fn owner_of(h: HWND) -> Result<(u32, isize), ReadError> {
    let class = class_name(h);
    let pid = pid_of(h);
    let raw = RawWindow {
        hwnd: h.0 as isize,
        pid,
        hosted: hosted(h, &class)?,
        frame_host: frame_host(pid, &class),
        class,
        ..Default::default()
    };
    Ok(winlist::owner(&raw))
}

/// Build `WindowFacts` for `policy::check_window` before UI Automation touches `h`.
///
/// Evaluates non-title refusals (desktop, own PID, unattributed frame host,
/// integrity level, executable name, and window class) first and skips
/// `GetWindowTextW` altogether when the window is already refused.
pub fn window_facts(
    h: HWND,
    own_pid: u32,
    own_integrity: Option<u32>,
    desktop: Option<&str>,
) -> Result<WindowFacts, ReadError> {
    let class = class_name(h);
    let raw_pid = pid_of(h);
    let is_host = frame_host(raw_pid, &class);
    let raw = RawWindow {
        hwnd: h.0 as isize,
        pid: raw_pid,
        hosted: hosted(h, &class)?,
        frame_host: is_host,
        class: class.clone(),
        ..Default::default()
    };
    let (owner_pid, _) = winlist::owner(&raw);
    let unattributed_frame_host = winlist::is_unattributed_frame_host(&raw);
    let mut facts = WindowFacts {
        pid: owner_pid,
        own_pid,
        exe_path: image_path(owner_pid),
        title: String::new(),
        class,
        integrity: integrity_level(owner_pid),
        own_integrity,
        desktop: desktop.map(str::to_string),
        unattributed_frame_host,
    };
    // Skip GetWindowTextW when the window is already refused by desktop,
    // integrity, class, or executable name, or belongs to our own process
    // (where Win32 GetWindowTextW sends synchronous WM_GETTEXT).
    if raw_pid != own_pid && owner_pid != own_pid && crate::policy::check_window_without_title(&facts).is_ok() {
        facts.title = title(h.0 as isize);
    }
    Ok(facts)
}

/// The target thread's focused or caret child window (via `GetGUIThreadInfo`),
/// verified to belong to `target`. Read-only and never sends window messages.
pub fn thread_focus_window(root_hwnd: HWND, target: TargetBinding) -> Option<isize> {
    // SAFETY: read-only thread id and GUI thread info queries; `cbSize` is initialized.
    let (focus, caret) = unsafe {
        let thread = GetWindowThreadProcessId(root_hwnd, None);
        if thread == 0 {
            return None;
        }
        let mut gui = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        if GetGUIThreadInfo(thread, &mut gui).is_err() {
            return None;
        }
        (gui.hwndFocus, gui.hwndCaret)
    };
    for candidate in [focus, caret] {
        if !candidate.0.is_null()
            && pid_of(candidate) == target.pid
            && start_time(target.pid) == Some(target.start_time)
        {
            return Some(candidate.0 as isize);
        }
    }
    None
}

fn raw_window(h: HWND) -> Result<RawWindow, ReadError> {
    // SAFETY: read-only window state and bounds queries; a stale handle fails harmlessly.
    let (visible, iconic, ex, bounds) = unsafe {
        let mut r = RECT::default();
        let _ = GetWindowRect(h, &mut r);
        (
            IsWindowVisible(h).as_bool(),
            IsIconic(h).as_bool(),
            GetWindowLongPtrW(h, GWL_EXSTYLE) as u32,
            [r.left, r.top, r.right, r.bottom],
        )
    };
    let class = class_name(h);
    let pid = pid_of(h);
    Ok(RawWindow {
        hwnd: h.0 as isize,
        pid,
        hosted: hosted(h, &class)?,
        frame_host: frame_host(pid, &class),
        class,
        visible,
        // DWMWA_CLOAKED is omitted to keep zero graphics features in this read-only crate.
        cloaked: false,
        iconic,
        tool: ex & WS_EX_TOOLWINDOW.0 != 0 && ex & WS_EX_APPWINDOW.0 == 0,
        bounds,
    })
}

/// Visible top-level windows with their owning app instance, topmost first.
pub fn windows() -> Result<Vec<(isize, WindowInfo)>, ReadError> {
    let raws = raw_windows()?;
    Ok(winlist::window_infos(&raws, &start_time))
}

/// Real Windows process probe backed by `OpenProcess` + `GetProcessTimes`.
pub struct WinProbe;

impl ProcessProbe for WinProbe {
    fn start_time(&self, pid: u32) -> Option<u64> {
        start_time(pid)
    }
}
