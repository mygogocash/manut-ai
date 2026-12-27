//! Real Windows read-only backend. Compiled on Windows only; every pure rule
//! lives in the OS-neutral modules beside this one and is tested on any OS.
//!
//! Adapted from the start-up portion of Freefall (`walidboulanouar/freefall`,
//! commit `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026
//! Freefall contributors): `clients/windows/src/win/mod.rs`. Capture, input,
//! hooks, registry consent checks, and title-leaking error reports are left out.

pub mod ax;
pub mod probe;

use std::sync::OnceLock;
use std::time::Duration;

use windows::Win32::System::Com::CoIncrementMTAUsage;

use crate::policy;
use crate::privacy::element_table;
use crate::types::{ReadError, TargetBinding, WindowSnapshot};
use crate::winlist;

static PROCESS_INIT: OnceLock<Result<(), ReadError>> = OnceLock::new();

/// Keep the process COM multithreaded apartment alive across short-lived UIA
/// worker threads without mutating the caller thread's COM apartment (safe on
/// an STA UI thread such as Tauri/WebView2) or process-wide DPI awareness.
pub fn init() -> Result<(), ReadError> {
    *PROCESS_INIT.get_or_init(|| {
        // SAFETY: increments process-wide COM MTA usage once for process lifetime.
        unsafe { CoIncrementMTAUsage() }
            .map(|_| ())
            .map_err(|e| ReadError::ComInitFailed(e.code().0))
    })
}

/// Find an allowed, on-screen app instance by executable name. Refuses the
/// secure desktop, higher integrity processes, password managers, Windows
/// Security, Settings, shared hosts, and own windows before returning a binding.
pub fn find_target(name: &str) -> Result<TargetBinding, ReadError> {
    let desktop = probe::active_desktop_name();
    policy::check_desktop(desktop.as_deref()).map_err(ReadError::Refused)?;

    let windows = probe::windows()?;
    let binding = winlist::find_target(&windows, name, &probe::image_path)?;

    let own_pid = std::process::id();
    let own_integrity = probe::own_integrity_level();
    let owned: Vec<isize> = winlist::paint_order(&windows, binding)
        .into_iter()
        .rev()
        .map(|(h, _)| h)
        .collect();
    if owned.is_empty() {
        return Err(ReadError::NoTargetWindow);
    }
    for hwnd_raw in owned {
        let facts = probe::window_facts(probe::hwnd(hwnd_raw), own_pid, own_integrity, desktop.as_deref())?;
        policy::check_window(&facts).map_err(ReadError::Refused)?;
    }
    Ok(binding)
}

/// Read a bound target's frontmost window title, accessibility tree, and
/// numbered element table using a dedicated UIA worker thread bound strictly
/// to that selected window handle.
pub fn read_window(target: TargetBinding, timeout: Duration) -> Result<WindowSnapshot, ReadError> {
    let desktop = probe::active_desktop_name();
    policy::check_desktop(desktop.as_deref()).map_err(ReadError::Refused)?;

    let windows = probe::windows()?;
    let top_first: Vec<(isize, [f64; 4])> = winlist::paint_order(&windows, target).into_iter().rev().collect();
    let classes: Vec<(isize, String)> = top_first
        .iter()
        .map(|&(h, _)| (h, probe::class_name(probe::hwnd(h))))
        .collect();
    let class_refs: Vec<(isize, &str)> = classes.iter().map(|(h, c)| (*h, c.as_str())).collect();
    let eligible = winlist::ax_windows(&class_refs);
    let top_hwnd = *eligible.first().ok_or(ReadError::NoTargetWindow)?;
    let top_rect = top_first
        .iter()
        .find_map(|&(h, r)| (h == top_hwnd).then_some(r))
        .ok_or(ReadError::NoTargetWindow)?;

    let own_pid = std::process::id();
    let own_integrity = probe::own_integrity_level();
    let facts = probe::window_facts(probe::hwnd(top_hwnd), own_pid, own_integrity, desktop.as_deref())?;
    policy::check_window(&facts).map_err(ReadError::Refused)?;

    let width = top_rect[2].round().max(1.0) as u32;
    let height = top_rect[3].round().max(1.0) as u32;
    let mut reader = ax::WinAx::with_timeout(timeout);
    let tree = reader.read_single_window(top_hwnd, target, top_rect, [width, height])?;
    let (elements, truncated) = element_table(&tree, target, [width, height]);

    Ok(WindowSnapshot {
        binding: target,
        title: facts.title,
        rect: [
            top_rect[0].round() as i64,
            top_rect[1].round() as i64,
            i64::from(width),
            i64::from(height),
        ],
        tree,
        elements,
        truncated,
    })
}

/// Convenience helper: resolve `name` and read its window snapshot with `timeout`.
pub fn read_app(name: &str, timeout: Duration) -> Result<WindowSnapshot, ReadError> {
    let target = find_target(name)?;
    read_window(target, timeout)
}
