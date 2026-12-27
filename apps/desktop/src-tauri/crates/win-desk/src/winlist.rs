//! Top-level window filtering and process identity, pure.
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/windows/src/winlist.rs`. Capture helpers
//! (`stale_monitor_keys`, `shared_windows`, `password_manager_rects*`),
//! background input target selection (`background_key_target`, `ChildWindow`,
//! `KeyTarget`, `LastClick`, `ThreadFocus`, `first_window`), and the
//! title-printing `find_target_in` / `considered` error builder are left out
//! so this crate is read-only and never leaks window titles into error messages.

use crate::policy::Refusal;
use crate::types::{ReadError, TargetBinding, WindowInfo};

/// Maximum number of top-level windows collected in one `EnumWindows` pass.
pub const MAX_TOP_LEVEL_WINDOWS: usize = 4_096;

/// Maximum number of child windows collected inside one `ApplicationFrameWindow`
/// Store host during `EnumChildWindows`.
pub const MAX_HOSTED_CHILD_WINDOWS: usize = 256;

/// Bounded buffer for Win32 enumeration callbacks (`EnumWindows` /
/// `EnumChildWindows`). Stops cleanly at `limit` and turns overflow into
/// `ReadError::WindowEnumerationLimitExceeded` instead of returning a partial
/// ownership list.
#[derive(Debug)]
pub struct BoundedCollect<T> {
    items: Vec<T>,
    limit: usize,
    overflowed: bool,
}

impl<T> BoundedCollect<T> {
    pub fn new(limit: usize) -> Self {
        Self {
            items: Vec::new(),
            limit,
            overflowed: false,
        }
    }

    /// Push `item` if space remains. Returns `false` and marks overflow once
    /// `limit + 1` items are offered so the Win32 callback can stop immediately.
    pub fn push(&mut self, item: T) -> bool {
        if self.items.len() >= self.limit {
            self.overflowed = true;
            return false;
        }
        self.items.push(item);
        true
    }

    pub fn overflowed(&self) -> bool {
        self.overflowed
    }

    pub fn into_result(self) -> Result<Vec<T>, ReadError> {
        if self.overflowed {
            Err(ReadError::WindowEnumerationLimitExceeded)
        } else {
            Ok(self.items)
        }
    }
}

/// Join a Windows `FILETIME` pair (100 ns ticks since 1601) into one `u64`
/// process creation timestamp that pins a PID to one process instance.
pub fn filetime(low: u32, high: u32) -> u64 {
    ((high as u64) << 32) | low as u64
}

/// One top-level window as `EnumWindows` reports it, in z-order (topmost first).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RawWindow {
    /// `HWND` as an integer, so decision logic stays OS-neutral.
    pub hwnd: isize,
    pub pid: u32,
    pub visible: bool,
    /// Cloaked on another virtual desktop or suspended Store frame.
    pub cloaked: bool,
    pub iconic: bool,
    /// `WS_EX_TOOLWINDOW` without `WS_EX_APPWINDOW`.
    pub tool: bool,
    /// Window rectangle `[left, top, right, bottom]` in screen pixels.
    pub bounds: [i32; 4],
    /// `GetClassNameW`.
    pub class: String,
    /// A Store app frame's child windows as `(class, pid, hwnd)`; empty otherwise.
    pub hosted: Vec<(String, u32, isize)>,
    /// True when the window's own process image is `ApplicationFrameHost.exe`.
    pub frame_host: bool,
}

/// The frame every Store (UWP) app is drawn in. It belongs to
/// `ApplicationFrameHost.exe`, which all Store apps share.
pub const FRAME_HOST_CLASS: &str = "ApplicationFrameWindow";
/// The Store app's own window inside that frame, owned by the app's process.
pub const CORE_WINDOW_CLASS: &str = "Windows.UI.Core.CoreWindow";
/// The process that draws every Store app frame.
pub const FRAME_HOST_IMAGE: &str = "ApplicationFrameHost.exe";
/// The executable that hosts console programs on Windows 11.
pub const TERMINAL_IMAGE: &str = "WindowsTerminal";

/// Top-level windows of the Windows shell that `explorer.exe` owns besides its
/// folder windows: the desktop (`Progman`, `WorkerW`), the taskbars, and the
/// desktop window's own class.
pub const SHELL_CLASSES: [&str; 5] = [
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "#32769",
];

/// Whether `class` is one of the shell's desktop or taskbar windows.
pub fn is_shell_window(class: &str) -> bool {
    SHELL_CLASSES.contains(&class)
}

/// Window classes of a File Explorer folder window.
pub const FOLDER_CLASSES: [&str; 2] = ["CabinetWClass", "ExploreWClass"];

/// The windows UI Automation reads for a target, from its windows as
/// `(hwnd, class)` in the order given. File Explorer owns the desktop and the
/// taskbars too; while it has a folder window open, the shell's windows (and
/// any window whose class could not be read) are left out.
pub fn ax_windows(windows: &[(isize, &str)]) -> Vec<isize> {
    let folder = windows.iter().any(|(_, class)| FOLDER_CLASSES.contains(class));
    windows
        .iter()
        .filter(|(_, class)| !folder || !(class.is_empty() || is_shell_window(class)))
        .map(|(h, _)| *h)
        .collect()
}

/// Whether the image path names `ApplicationFrameHost.exe` (any folder, any case).
pub fn is_frame_host_image(image_path: &str) -> bool {
    image_path
        .rsplit(['\\', '/'])
        .next()
        .is_some_and(|f| f.eq_ignore_ascii_case(FRAME_HOST_IMAGE))
}

/// The app process a top-level window belongs to, and the window UI Automation
/// starts from. A Store app frame is attributed to the app's own process
/// through its `CoreWindow` child; only a window whose class is
/// `ApplicationFrameWindow` *and* whose process is `ApplicationFrameHost.exe`
/// is re-attributed.
pub fn owner(w: &RawWindow) -> (u32, isize) {
    if w.class == FRAME_HOST_CLASS
        && w.frame_host
        && let Some((_, pid, hwnd)) = w
            .hosted
            .iter()
            .find(|(class, pid, _)| class == CORE_WINDOW_CLASS && *pid != w.pid)
    {
        return (*pid, *hwnd);
    }
    (w.pid, w.hwnd)
}

/// True when `w` is an `ApplicationFrameHost` Store frame whose hosted
/// `CoreWindow` was not found (suspended or starting Store app).
pub fn is_unattributed_frame_host(w: &RawWindow) -> bool {
    w.class == FRAME_HOST_CLASS && w.frame_host && owner(w).0 == w.pid
}

impl RawWindow {
    pub fn on_screen(&self) -> bool {
        self.visible
            && !self.cloaked
            && !self.iconic
            && self.bounds[2] > self.bounds[0]
            && self.bounds[3] > self.bounds[1]
    }

    pub fn rect(&self) -> [f64; 4] {
        let [l, t, r, b] = self.bounds;
        [
            f64::from(l),
            f64::from(t),
            f64::from(r) - f64::from(l),
            f64::from(b) - f64::from(t),
        ]
    }
}

/// Visible windows with their owning app instance; windows whose process start
/// time cannot be read are dropped. Order kept: topmost first.
pub fn window_infos(raws: &[RawWindow], start_time: &dyn Fn(u32) -> Option<u64>) -> Vec<(isize, WindowInfo)> {
    raws.iter()
        .filter(|w| w.visible)
        .filter_map(|w| {
            let (pid, _) = owner(w);
            let start_time = start_time(pid)?;
            Some((
                w.hwnd,
                WindowInfo {
                    owner: TargetBinding { pid, start_time },
                    rect: w.rect(),
                    on_screen: w.on_screen(),
                },
            ))
        })
        .collect()
}

/// The target's on-screen windows, bottom first (paint order).
pub fn paint_order(windows: &[(isize, WindowInfo)], binding: TargetBinding) -> Vec<(isize, [f64; 4])> {
    windows
        .iter()
        .rev()
        .filter(|(_, w)| w.owner == binding && w.on_screen)
        .map(|(h, w)| (*h, w.rect))
        .collect()
}

fn exe_stem(path: &str, any_case: bool) -> &str {
    let file = path.rsplit(['\\', '/']).next().unwrap_or(path);
    match file.rsplit_once('.') {
        Some((stem, ext)) if ext == "exe" || ext == "EXE" || (any_case && ext.eq_ignore_ascii_case("exe")) => stem,
        _ => file,
    }
}

/// Match an executable image path against an app name by file stem,
/// case-insensitively (`notepad`, `Notepad.exe`, `NOTEPAD.Exe`, or a full path).
pub fn exe_matches(image_path: &str, name: &str) -> bool {
    [false, true].into_iter().any(|any_case| {
        let want = exe_stem(name, any_case);
        !want.is_empty() && exe_stem(image_path, any_case).eq_ignore_ascii_case(want)
    })
}

/// Refuse shared host names that draw other programs' windows.
fn refusal(name: &str) -> Option<Refusal> {
    if exe_matches(name, TERMINAL_IMAGE) || exe_matches(name, FRAME_HOST_IMAGE) {
        return Some(Refusal::SharedHost);
    }
    None
}

/// Pick the app instance for `name`: the process of the topmost on-screen
/// window whose executable matches. Returns structured `ReadError` with no
/// window titles or file paths.
pub fn find_target(
    windows: &[(isize, WindowInfo)],
    name: &str,
    image: &dyn Fn(u32) -> Option<String>,
) -> Result<TargetBinding, ReadError> {
    if let Some(refused) = refusal(name) {
        return Err(ReadError::Refused(refused));
    }
    windows
        .iter()
        .filter(|(_, w)| w.on_screen)
        .find(|(_, w)| image(w.owner.pid).is_some_and(|p| exe_matches(&p, name)))
        .map(|(_, w)| w.owner)
        .ok_or(ReadError::NoTargetWindow)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(hwnd: isize, pid: u32, bounds: [i32; 4]) -> RawWindow {
        RawWindow {
            hwnd,
            pid,
            visible: true,
            bounds,
            ..Default::default()
        }
    }

    #[test]
    fn filetime_joins_the_halves() {
        assert_eq!(filetime(0x0000_0001, 0x01DB_0000), 0x01DB_0000_0000_0001);
    }

    #[test]
    fn lists_visible_uncloaked_windows_with_their_instance() {
        let mut cloaked = raw(3, 20, [0, 0, 100, 100]);
        cloaked.cloaked = true;
        let mut minimized = raw(4, 10, [0, 0, 100, 100]);
        minimized.iconic = true;
        let mut hidden = raw(5, 10, [0, 0, 100, 100]);
        hidden.visible = false;
        let raws = [
            raw(1, 10, [100, 50, 500, 350]),
            raw(2, 99, [0, 0, 10, 10]),
            cloaked,
            minimized,
            hidden,
        ];
        let start = |pid: u32| (pid != 99).then_some(pid as u64 * 1000);
        let list = window_infos(&raws, &start);
        assert_eq!(list.len(), 3);
        assert_eq!(
            list[0].1,
            WindowInfo {
                owner: TargetBinding {
                    pid: 10,
                    start_time: 10000
                },
                rect: [100.0, 50.0, 400.0, 300.0],
                on_screen: true
            }
        );
        assert!(!list[1].1.on_screen);
        assert!(!list[2].1.on_screen);
    }

    #[test]
    fn a_store_app_frame_belongs_to_the_app_not_the_frame_host() {
        let mut frame = raw(1, 500, [0, 0, 300, 400]);
        frame.class = FRAME_HOST_CLASS.into();
        frame.frame_host = true;
        frame.hosted = vec![
            ("ApplicationFrameTitleBarWindow".into(), 500, 11),
            (CORE_WINDOW_CLASS.into(), 42, 12),
        ];
        assert_eq!(owner(&frame), (42, 12));
        assert!(!is_unattributed_frame_host(&frame));

        let mut imposter = frame.clone();
        imposter.frame_host = false;
        assert_eq!(owner(&imposter), (500, 1));

        // Suspended: CoreWindow gone, stays with host and flagged unattributed.
        frame.hosted.truncate(1);
        assert_eq!(owner(&frame), (500, 1));
        assert!(is_unattributed_frame_host(&frame));
    }

    #[test]
    fn names_the_frame_host_image_in_any_folder_and_case() {
        assert!(is_frame_host_image(r"C:\Windows\System32\ApplicationFrameHost.exe"));
        assert!(is_frame_host_image(r"C:\WINDOWS\system32\applicationframehost.EXE"));
        assert!(!is_frame_host_image(r"C:\Windows\Temp\ApplicationFrameHost.exe.evil"));
        assert!(!is_frame_host_image(""));
    }

    #[test]
    fn finds_target_by_exe_and_refuses_shared_hosts() {
        let a = TargetBinding { pid: 1, start_time: 5 };
        let b = TargetBinding { pid: 2, start_time: 6 };
        let w = |owner, on_screen| WindowInfo {
            owner,
            rect: [0.0, 0.0, 1.0, 1.0],
            on_screen,
        };
        let list = vec![(1, w(a, false)), (2, w(b, true)), (3, w(a, true))];
        let image = |pid: u32| {
            Some(if pid == 1 {
                r"C:\a\notepad.exe".to_string()
            } else {
                r"C:\b\calc.exe".to_string()
            })
        };
        assert_eq!(find_target(&list, "notepad", &image), Ok(a));
        assert_eq!(find_target(&list, "Notepad.ExE", &image), Ok(a));
        assert_eq!(find_target(&list, "word", &image), Err(ReadError::NoTargetWindow));
        assert_eq!(
            find_target(&list, "WindowsTerminal", &image),
            Err(ReadError::Refused(Refusal::SharedHost))
        );
        assert_eq!(
            find_target(&list, "ApplicationFrameHost.exe", &image),
            Err(ReadError::Refused(Refusal::SharedHost))
        );
    }

    #[test]
    fn file_explorer_reads_its_folder_window_not_the_desktop_icons() {
        let explorer = [
            (1, "Progman"),
            (2, "Shell_TrayWnd"),
            (3, "CabinetWClass"),
            (4, "WorkerW"),
            (5, "Shell_SecondaryTrayWnd"),
            (6, "CabinetWClass"),
        ];
        assert_eq!(ax_windows(&explorer), vec![3, 6]);
        let no_folder = [
            (1, "Progman"),
            (2, "Shell_TrayWnd"),
            (3, "XamlExplorerHostIslandWindow"),
        ];
        assert_eq!(ax_windows(&no_folder), vec![1, 2, 3]);
    }

    #[test]
    fn extreme_bounds_do_not_overflow_when_computing_rect() {
        let w = raw(1, 10, [i32::MIN, i32::MIN, i32::MAX, i32::MAX]);
        let r = w.rect();
        assert!(r[2] > 0.0 && r[3] > 0.0);
    }

    #[test]
    fn bounded_collect_accepts_exact_limit_and_fails_at_limit_plus_one() {
        for limit in [MAX_TOP_LEVEL_WINDOWS, MAX_HOSTED_CHILD_WINDOWS] {
            let mut exact = BoundedCollect::new(limit);
            for i in 0..limit {
                assert!(exact.push(i));
            }
            assert!(!exact.overflowed());
            assert_eq!(exact.into_result().map(|v| v.len()), Ok(limit));

            let mut over = BoundedCollect::new(limit);
            for i in 0..limit {
                assert!(over.push(i));
            }
            assert!(!over.push(limit));
            assert!(over.overflowed());
            assert_eq!(over.into_result(), Err(ReadError::WindowEnumerationLimitExceeded));
        }
    }
}
