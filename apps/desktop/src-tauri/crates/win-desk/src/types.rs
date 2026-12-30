//! Local types and read-only traits for reading Windows accessibility trees.
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/core/src/backend.rs`, `clients/core/src/privacy.rs`
//! and `clients/protocol/src/lib.rs` (`AxElement`). Protocol serialization,
//! capture, input, and all acting methods (`act`, `AxAction`) are left out so
//! this crate can only read.

use std::fmt;

use crate::policy::Refusal;

/// One app process instance. A PID alone can be reused by Windows after a
/// process exits; the creation time pins the binding to one live process.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct TargetBinding {
    pub pid: u32,
    /// Windows process creation time in FILETIME ticks (100 ns intervals since 1601).
    pub start_time: u64,
}

/// A top-level window as Windows lists it, with bounds in screen pixels.
#[derive(Debug, Clone, PartialEq)]
pub struct WindowInfo {
    pub owner: TargetBinding,
    pub rect: [f64; 4],
    pub on_screen: bool,
}

/// Answers whether a PID is still the same live process instance.
pub trait ProcessProbe {
    fn start_time(&self, pid: u32) -> Option<u64>;
}

/// One normalized accessibility node, with bounds in frame pixels.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct AxNode {
    /// Normalized role: button, field, link, tab, menuitem, cell, row,
    /// checkbox, radio, combobox, slider, text, image, group, window, document.
    pub role: String,
    pub title: Option<String>,
    pub label: Option<String>,
    pub placeholder: Option<String>,
    pub id: Option<String>,
    pub value: Option<String>,
    pub enabled: bool,
    /// Password or other protected text: listed by role (`SECURE_ROLE`) and
    /// frame only, never a name or value, and nothing under it is read.
    pub secure: bool,
    /// Keyboard focus state, read so callers know when a password field holds
    /// focus without ever reading its content.
    pub focused: bool,
    pub owner: Option<TargetBinding>,
    pub rect: [i64; 4],
    /// A dialog, modal window, or Win32 `#32770` dialog box whose text
    /// provides context for elements inside it.
    pub dialog: bool,
    /// Scrolled or collapsed out of view; never listed in the element table,
    /// though visible descendants may be.
    pub offscreen: bool,
    /// Among the first `MAX_NODES` nodes seen before offscreen filtering.
    pub first_read: bool,
    pub children: Vec<AxNode>,
}

/// One numbered row of a window's element table. Local replacement for
/// Freefall's protocol `AxElement` with no wire serialization.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct AxElement {
    pub n: Option<u32>,
    pub role: String,
    pub title: Option<String>,
    pub label: Option<String>,
    pub placeholder: Option<String>,
    pub id: Option<String>,
    pub value: Option<String>,
    /// `Some(false)` for a disabled element; `None` when enabled.
    pub enabled: Option<bool>,
    /// Title and text of the enclosing dialog, when inside one; never set on a
    /// password element.
    pub dialog: Option<String>,
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

/// A read-only snapshot of a bound target's accessibility tree and table.
#[derive(Debug, Clone, PartialEq)]
pub struct WindowSnapshot {
    pub binding: TargetBinding,
    /// Title of the target's frontmost read window, as UTF-8.
    pub title: String,
    /// Bounding box `[x, y, width, height]` of the read region in screen pixels.
    pub rect: [i64; 4],
    /// Normalized accessibility tree for `binding` only: foreign-process
    /// subtrees are never read and are pruned, and password nodes are scrubbed
    /// with no children. Structural containers and `first_read` offscreen
    /// nodes remain here for `privacy::focused_element` and
    /// `privacy::gate_table`; use `elements` for the visible numbered table.
    pub tree: Vec<AxNode>,
    /// Filtered, visible, numbered element table from `privacy::element_table`.
    pub elements: Vec<AxElement>,
    pub truncated: bool,
}

/// Structured error for read-only window operations. Carries no `String` fields
/// so no window title, control text, secret, or executable path can ever appear
/// in an error message or debug dump.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadError {
    /// Called on a non-Windows platform.
    UnsupportedPlatform,
    /// The target or active desktop was refused by security policy before any read.
    Refused(Refusal),
    /// The target process exited or its PID was reused before or during the read.
    TargetExited,
    /// No readable on-screen window matched the requested app or target.
    NoTargetWindow,
    /// Reading a window via UI Automation exceeded the per-window time limit.
    TimedOut,
    /// Too many previous worker threads are still stuck waiting on hung windows.
    WorkerPoolBusy,
    /// Spawning the dedicated UI Automation worker thread failed.
    WorkerSpawnFailed,
    /// The UI Automation worker thread exited without returning a result.
    WorkerDisconnected,
    /// COM initialization failed with the given HRESULT.
    ComInitFailed(i32),
    /// Creating the UI Automation COM object failed with the given HRESULT.
    UiaUnavailable(i32),
    /// A static UI Automation setup step failed with the given HRESULT.
    UiaSetupFailed(&'static str, i32),
    /// Win32 top-level window enumeration (`EnumWindows`) failed.
    WindowEnumerationFailed(i32),
    /// Window enumeration reached its named safety limit before completing.
    WindowEnumerationLimitExceeded,
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ReadError::UnsupportedPlatform => write!(f, "win-desk runs on Windows only"),
            ReadError::Refused(why) => write!(f, "window refused: {why}"),
            ReadError::TargetExited => write!(f, "target process exited or its PID was reused"),
            ReadError::NoTargetWindow => write!(f, "no readable window matched the target"),
            ReadError::TimedOut => write!(f, "UI Automation read timed out"),
            ReadError::WorkerPoolBusy => write!(f, "too many unresponsive UI Automation reads in flight"),
            ReadError::WorkerSpawnFailed => write!(f, "failed to spawn UI Automation worker thread"),
            ReadError::WorkerDisconnected => write!(f, "UI Automation worker thread exited unexpectedly"),
            ReadError::ComInitFailed(hr) => write!(f, "COM initialization failed (0x{:08x})", *hr as u32),
            ReadError::UiaUnavailable(hr) => write!(f, "UI Automation is unavailable (0x{:08x})", *hr as u32),
            ReadError::UiaSetupFailed(step, hr) => {
                write!(f, "UI Automation setup failed at {step} (0x{:08x})", *hr as u32)
            }
            ReadError::WindowEnumerationFailed(hr) => {
                write!(f, "Win32 window enumeration failed (0x{:08x})", *hr as u32)
            }
            ReadError::WindowEnumerationLimitExceeded => {
                write!(f, "Win32 window enumeration exceeded safety limit")
            }
        }
    }
}

impl std::error::Error for ReadError {}

/// Read-only accessibility backend seam. Unlike Freefall's `Accessibility`,
/// this trait has no `act` method: this crate can only read.
pub trait Accessibility {
    /// Read the bound target's accessibility tree, with rects mapped into the
    /// frame showing `region` at `frame` pixels. Reads only that process and
    /// refuses blocked windows before inspecting them.
    fn tree(
        &mut self,
        target: TargetBinding,
        region: [f64; 4],
        frame: [u32; 2],
    ) -> Result<Vec<AxNode>, ReadError>;
}
