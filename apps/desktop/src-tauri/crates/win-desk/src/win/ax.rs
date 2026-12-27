//! Read-only UI Automation backend for Windows.
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/windows/src/win/ax.rs`.
//!
//! Changes for Manut AI (item 413):
//! - Read-only: `act`, `patterns`, `store`, and all acting UIA patterns
//!   (Invoke, Toggle, SelectionItem, ExpandCollapse, LegacyIAccessible,
//!   SetValue, SetFocus) are completely removed.
//! - Runs every window's UI Automation read on a dedicated worker thread with a
//!   process-wide bounded worker budget (`MAX_INFLIGHT_WORKERS = 4`), a hard
//!   per-window time limit, and `IUIAutomation2` connection/transaction
//!   timeouts so a hung window yields `ReadError::TimedOut` instead of blocking.
//! - Evaluates `policy::check_window` (secure desktop, higher integrity,
//!   password manager, Windows Security, Settings, own app) before calling
//!   `ElementFromHandleBuildCache`.
//! - Caches ONLY non-text structural metadata across the subtree; never caches
//!   `Name`, `AutomationId`, `HelpText`, `ClassName`, or `ValuePattern.Value`.
//!   Stops immediately on foreign-process subtrees (`process_id != target.pid`)
//!   and password boxes (cached or live `CurrentIsPassword` / `ES_PASSWORD`,
//!   failing closed on error), and re-checks live password state right before
//!   and after reading `ValuePattern.CurrentValue`.

use std::sync::OnceLock;
use std::time::Duration;

use windows::Win32::Foundation::{ERROR_TIMEOUT, RPC_E_TIMEOUT};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, CUIAutomation8, IUIAutomation, IUIAutomation2, IUIAutomationCacheRequest, IUIAutomationElement,
    IUIAutomationValuePattern, TreeScope_Subtree, UIA_BoundingRectanglePropertyId, UIA_ControlTypePropertyId,
    UIA_E_TIMEOUT, UIA_HasKeyboardFocusPropertyId, UIA_IsDialogPropertyId, UIA_IsEnabledPropertyId,
    UIA_IsOffscreenPropertyId, UIA_IsPasswordPropertyId, UIA_NativeWindowHandlePropertyId, UIA_PROPERTY_ID,
    UIA_ProcessIdPropertyId, UIA_ValuePatternId, UIA_WindowIsModalPropertyId,
};
use windows::core::Interface;

use super::probe;
use crate::policy;
use crate::types::{Accessibility, AxNode, ReadError, TargetBinding};
use crate::uia::{self, Budget, UiaElement, property};
use crate::winlist;
use crate::{DEFAULT_WINDOW_TIMEOUT, WorkerBudget};

// Verify at compile time that our pure cached non-text UIA property constants
// match the Windows SDK. Text properties are deliberately omitted.
const _: () = {
    assert!(UIA_BoundingRectanglePropertyId.0 == property::BOUNDING_RECTANGLE);
    assert!(UIA_ProcessIdPropertyId.0 == property::PROCESS_ID);
    assert!(UIA_ControlTypePropertyId.0 == property::CONTROL_TYPE);
    assert!(UIA_IsEnabledPropertyId.0 == property::IS_ENABLED);
    assert!(UIA_IsPasswordPropertyId.0 == property::IS_PASSWORD);
    assert!(UIA_WindowIsModalPropertyId.0 == property::WINDOW_IS_MODAL);
    assert!(UIA_IsDialogPropertyId.0 == property::IS_DIALOG);
    assert!(UIA_HasKeyboardFocusPropertyId.0 == property::HAS_KEYBOARD_FOCUS);
    assert!(UIA_NativeWindowHandlePropertyId.0 == property::NATIVE_WINDOW_HANDLE);
    assert!(UIA_IsOffscreenPropertyId.0 == property::IS_OFFSCREEN);
};

/// HRESULT codes Windows UI Automation and COM RPC return on timeouts.
const HRESULT_WIN32_TIMEOUT: i32 = (0x8007_0000u32 | ERROR_TIMEOUT.0) as i32;
const HRESULT_RPC_TIMEOUT: i32 = RPC_E_TIMEOUT.0;
const HRESULT_UIA_TIMEOUT: i32 = UIA_E_TIMEOUT as i32;

/// Process-wide cap on concurrent UIA worker threads so repeated reads against
/// hung windows cannot leak unbounded threads across `WinAx` instances.
static GLOBAL_WORKERS: OnceLock<WorkerBudget> = OnceLock::new();

fn global_workers() -> &'static WorkerBudget {
    GLOBAL_WORKERS.get_or_init(WorkerBudget::default)
}

struct ComGuard(bool);

impl ComGuard {
    fn init_mta() -> Result<Self, ReadError> {
        // SAFETY: initializes COM MTA on this dedicated worker thread.
        let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        if hr.is_ok() {
            Ok(ComGuard(true))
        } else {
            Err(ReadError::ComInitFailed(hr.0))
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: balances the successful CoInitializeEx on this same thread.
            unsafe { CoUninitialize() };
        }
    }
}

fn cached_bool(e: &IUIAutomationElement, id: i32) -> bool {
    // SAFETY: read-only cached property lookup on an element from this thread's UIA client.
    unsafe { e.GetCachedPropertyValue(UIA_PROPERTY_ID(id)) }
        .ok()
        .and_then(|v| bool::try_from(&v).ok())
        .unwrap_or(false)
}

/// Live password check used right before fetching element text or field values
/// so a control that flips to a password field after caching cannot be read.
/// Fails closed (`true`) when `CurrentIsPassword` cannot be read.
fn live_is_password(e: &IUIAutomationElement) -> bool {
    // SAFETY: read-only live UIA property lookup; `Err` fails closed as password.
    let uia_pw = unsafe { e.CurrentIsPassword() }
        .map(|b| b.as_bool())
        .unwrap_or(true);
    if uia_pw {
        return true;
    }
    // Defense in depth: verify Win32 ES_PASSWORD on both cached and live native handles.
    // SAFETY: read-only cached native window handle lookup.
    let cached_hwnd = unsafe { e.CachedNativeWindowHandle() }.ok();
    if cached_hwnd.is_some_and(probe::is_password_edit_hwnd) {
        return true;
    }
    // SAFETY: read-only live native window handle lookup.
    let current_hwnd = unsafe { e.CurrentNativeWindowHandle() }.ok();
    current_hwnd.is_some_and(probe::is_password_edit_hwnd)
}

/// Cached UIA element wrapper for `uia::read_subtree`, carrying the target
/// thread's focus window handle (`0` when unknown).
struct CachedElement(IUIAutomationElement, isize);

impl uia::Cached for CachedElement {
    fn process_id(&self) -> u32 {
        // SAFETY: read-only cached process ID lookup; unreadable returns 0 (foreign, skipped).
        unsafe { self.0.CachedProcessId() }
            .ok()
            .and_then(|pid| u32::try_from(pid).ok())
            .unwrap_or(0)
    }

    fn has_focus(&self) -> bool {
        // SAFETY: read-only cached property lookups on an element from this thread's UIA client.
        let (focus, hwnd) = unsafe {
            (
                self.0.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
                self.0.CachedNativeWindowHandle().map(|h| h.0 as isize).unwrap_or(0),
            )
        };
        focus || (self.1 != 0 && hwnd == self.1)
    }

    fn is_offscreen(&self) -> Option<bool> {
        // SAFETY: read-only cached property lookup on an element from this thread's UIA client.
        unsafe { self.0.CachedIsOffscreen() }.ok().map(|b| b.as_bool())
    }

    fn is_password(&self) -> bool {
        // SAFETY: read-only cached property lookup; unknown (`Err`) fails closed as password.
        let uia_pw = unsafe { self.0.CachedIsPassword() }
            .map(|b| b.as_bool())
            .unwrap_or(true);
        if uia_pw {
            return true;
        }
        // Check live `CurrentIsPassword` and Win32 `ES_PASSWORD` BEFORE
        // `read_subtree` ever descends into this node's children.
        live_is_password(&self.0)
    }

    fn rect(&self) -> [i64; 4] {
        // SAFETY: read-only cached bounding rectangle lookup.
        let r = unsafe { self.0.CachedBoundingRectangle() }.unwrap_or_default();
        [
            i64::from(r.left),
            i64::from(r.top),
            i64::from(r.right) - i64::from(r.left),
            i64::from(r.bottom) - i64::from(r.top),
        ]
    }

    fn children(&self) -> impl Iterator<Item = Self> {
        // SAFETY: read-only cached children list from this element's cache request.
        let list = unsafe { self.0.GetCachedChildren() }.ok();
        // SAFETY: `Length()` is a read-only COM call on the returned array interface.
        let n = list.as_ref().and_then(|l| unsafe { l.Length() }.ok()).unwrap_or(0);
        let focus = self.1;
        (0..n).filter_map(move |i| {
            // SAFETY: `i` is in `0..n`, within the array bounds returned by `Length()`.
            unsafe { list.as_ref()?.GetElement(i) }
                .ok()
                .map(|c| CachedElement(c, focus))
        })
    }
}

fn password_placeholder(e: &IUIAutomationElement, rect: [i64; 4]) -> UiaElement {
    // SAFETY: read-only non-text cached metadata; never reads Name, ID, HelpText, ClassName or Value.
    let (is_enabled, has_keyboard_focus, native_window, process_id) = unsafe {
        (
            e.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(false),
            e.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
            e.CachedNativeWindowHandle().map(|h| h.0 as isize).unwrap_or(0),
            e.CachedProcessId()
                .ok()
                .and_then(|pid| u32::try_from(pid).ok())
                .unwrap_or(0),
        )
    };
    UiaElement {
        control_type: uia::control::EDIT,
        is_enabled,
        is_password: true,
        has_keyboard_focus,
        native_window,
        process_id,
        rect,
        ..Default::default()
    }
}

/// Extract one UIA element into a pure `UiaElement`.
///
/// Text properties (`CurrentName`, `CurrentAutomationId`, `CurrentHelpText`,
/// `CurrentClassName`, and `ValuePattern.CurrentValue`) are fetched ONLY after
/// verifying the element belongs to `target_pid` and is not a password control
/// (neither cached nor live).
fn read_element(ce: &CachedElement, force_password: bool, target_pid: u32) -> UiaElement {
    let rect = uia::Cached::rect(ce);
    let e = &ce.0;
    if force_password || uia::Cached::is_password(ce) || live_is_password(e) {
        return password_placeholder(e, rect);
    }

    let cached_pid = uia::Cached::process_id(ce);
    // SAFETY: read-only live process ID check before fetching any text from `e`.
    let live_pid = unsafe { e.CurrentProcessId() }
        .ok()
        .and_then(|pid| u32::try_from(pid).ok())
        .unwrap_or(0);
    if target_pid == 0 || cached_pid != target_pid || live_pid != target_pid {
        // Foreign or vanished element: return empty metadata with process_id 0
        // so `to_ax_for_target` drops it without reading any text.
        return UiaElement {
            process_id: 0,
            rect,
            ..Default::default()
        };
    }

    // SAFETY: read-only cached metadata and live text queries on a confirmed
    // non-password element belonging to `target_pid`, clipped to MAX_TEXT_CHARS.
    let mut out = unsafe {
        let control_type = e.CachedControlType().map(|c| c.0).unwrap_or(0);
        UiaElement {
            control_type,
            name: e.CurrentName().map(|s| uia::clip_text(&s.to_string())).unwrap_or_default(),
            automation_id: e
                .CurrentAutomationId()
                .map(|s| uia::clip_text(&s.to_string()))
                .unwrap_or_default(),
            help_text: e
                .CurrentHelpText()
                .map(|s| uia::clip_text(&s.to_string()))
                .unwrap_or_default(),
            is_enabled: e.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(false),
            is_password: false,
            has_keyboard_focus: e.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
            native_window: e.CachedNativeWindowHandle().map(|h| h.0 as isize).unwrap_or(0),
            process_id: cached_pid,
            class_name: e
                .CurrentClassName()
                .map(|s| uia::clip_text(&s.to_string()))
                .unwrap_or_default(),
            is_dialog: cached_bool(e, property::IS_DIALOG),
            is_modal: cached_bool(e, property::WINDOW_IS_MODAL),
            rect,
            ..Default::default()
        }
    };

    if uia::reads_value(out.control_type, false, false) {
        // Re-verify live password state right before reading `CurrentValue`.
        if live_is_password(e) {
            return password_placeholder(e, rect);
        }
        // SAFETY: read-only ValuePattern.CurrentValue on a confirmed non-password text field.
        if let Ok(pattern) = unsafe { e.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) }
            && let Ok(val) = unsafe { pattern.CurrentValue() }
        {
            // Re-verify after the RPC in case the field toggled to password concurrently.
            if live_is_password(e) {
                return password_placeholder(e, rect);
            }
            out.value = Some(uia::clip_value(&val.to_string()));
        }
    }
    out
}

fn create_uia_and_cache(uia_timeout_ms: u32) -> Result<(IUIAutomation, IUIAutomationCacheRequest), ReadError> {
    // SAFETY: COM MTA is initialized by ComGuard on this worker thread.
    let uia: IUIAutomation = unsafe {
        CoCreateInstance::<_, IUIAutomation>(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)
            .or_else(|_| CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER))
    }
    .map_err(|e| ReadError::UiaUnavailable(e.code().0))?;

    if let Ok(uia2) = uia.cast::<IUIAutomation2>() {
        // SAFETY: read-only timeout configuration on this thread's own UIA client.
        unsafe {
            let _ = uia2.SetConnectionTimeout(uia_timeout_ms);
            let _ = uia2.SetTransactionTimeout(uia_timeout_ms);
        }
    }

    // SAFETY: builds a read-only cache request containing ONLY non-text
    // structural properties; text and ValuePattern.Value are never cached.
    let cache = unsafe {
        let cache = uia
            .CreateCacheRequest()
            .map_err(|e| ReadError::UiaSetupFailed("create_cache_request", e.code().0))?;
        for id in property::CACHED {
            cache
                .AddProperty(UIA_PROPERTY_ID(id))
                .map_err(|e| ReadError::UiaSetupFailed("add_property", e.code().0))?;
        }
        for id in property::DIALOG {
            // Older Windows builds may not recognize IsDialog; keep the others.
            let _ = cache.AddProperty(UIA_PROPERTY_ID(id));
        }
        cache
            .SetTreeScope(TreeScope_Subtree)
            .map_err(|e| ReadError::UiaSetupFailed("tree_scope", e.code().0))?;
        let cond = uia
            .ControlViewCondition()
            .map_err(|e| ReadError::UiaSetupFailed("control_view", e.code().0))?;
        cache
            .SetTreeFilter(&cond)
            .map_err(|e| ReadError::UiaSetupFailed("tree_filter", e.code().0))?;
        cache
    };

    Ok((uia, cache))
}

fn read_one_window_sync(
    top_raw: isize,
    target: TargetBinding,
    own_pid: u32,
    own_integrity: Option<u32>,
    uia_timeout_ms: u32,
    budget: Budget,
) -> Result<(Option<UiaElement>, Budget), ReadError> {
    let _com = ComGuard::init_mta()?;
    let top_hwnd = probe::hwnd(top_raw);

    // Refresh the active input desktop freshly inside the worker right before
    // UIA touches the window so a desktop transition to Winlogon/UAC is caught.
    let desktop = probe::active_desktop_name();
    let facts = probe::window_facts(top_hwnd, own_pid, own_integrity, desktop.as_deref())?;
    policy::check_window(&facts).map_err(ReadError::Refused)?;

    if probe::start_time(target.pid) != Some(target.start_time) {
        return Err(ReadError::TargetExited);
    }
    let (pid, root_raw) = probe::owner_of(top_hwnd)?;
    if pid != target.pid {
        return Ok((None, budget));
    }
    let root_hwnd = probe::hwnd(root_raw);
    if probe::is_hung(root_hwnd) || probe::is_hung(top_hwnd) {
        return Err(ReadError::TimedOut);
    }

    let (uia, cache) = create_uia_and_cache(uia_timeout_ms)?;

    // SAFETY: `root_hwnd` was verified to belong to the allowed target just above.
    let root = match unsafe { uia.ElementFromHandleBuildCache(root_hwnd, &cache) } {
        Ok(r) => r,
        Err(e) => {
            let hr = e.code().0;
            if matches!(hr, HRESULT_WIN32_TIMEOUT | HRESULT_RPC_TIMEOUT | HRESULT_UIA_TIMEOUT)
                || probe::is_hung(root_hwnd)
            {
                return Err(ReadError::TimedOut);
            }
            if !probe::is_window(root_hwnd) {
                return Ok((None, budget));
            }
            return Err(ReadError::UiaSetupFailed("element_from_handle", hr));
        }
    };

    let focus = probe::thread_focus_window(root_hwnd, target).unwrap_or(0);
    let cached = CachedElement(root, focus);
    let mut budget = budget;
    let target_pid = target.pid;
    let mut elem = uia::read_subtree(
        &cached,
        target_pid,
        false,
        0,
        None,
        &mut budget,
        &mut |ce, force_pw| read_element(ce, force_pw, target_pid),
    );
    if let Some(ref mut e) = elem {
        uia::mark_focus_window(e, focus);
    }
    Ok((elem, budget))
}

fn map_rects(e: &mut UiaElement, region: [f64; 4], frame: [u32; 2]) {
    let r = e.rect;
    e.rect = uia::frame_rect([r[0] as f64, r[1] as f64, r[2] as f64, r[3] as f64], region, frame);
    for c in &mut e.children {
        map_rects(c, region, frame);
    }
}

/// Read-only Windows UI Automation client with per-window worker timeouts
/// enforced against a process-wide worker budget.
pub struct WinAx {
    timeout: Duration,
}

impl Default for WinAx {
    fn default() -> Self {
        Self::new()
    }
}

impl WinAx {
    pub fn new() -> Self {
        Self::with_timeout(DEFAULT_WINDOW_TIMEOUT)
    }

    pub fn with_timeout(timeout: Duration) -> Self {
        Self {
            timeout: timeout.max(Duration::from_millis(50)),
        }
    }

    fn uia_timeout_ms(&self) -> u32 {
        // Give UIA's internal transaction timeout a slightly longer deadline than
        // our worker channel timeout so `ReadError::TimedOut` fires reliably at
        // `self.timeout` while still letting the background COM call abort soon after.
        self.timeout
            .saturating_add(Duration::from_millis(500))
            .as_millis()
            .clamp(200, 10_000) as u32
    }

    /// Read ONLY the selected top-level `hwnd_raw` belonging to `target`,
    /// binding the snapshot tree strictly to that single window handle.
    pub fn read_single_window(
        &mut self,
        hwnd_raw: isize,
        target: TargetBinding,
        region: [f64; 4],
        frame: [u32; 2],
    ) -> Result<Vec<AxNode>, ReadError> {
        let desktop = probe::active_desktop_name();
        policy::check_desktop(desktop.as_deref()).map_err(ReadError::Refused)?;

        let own_pid = std::process::id();
        let own_integrity = probe::own_integrity_level();
        if probe::start_time(target.pid) != Some(target.start_time) {
            return Err(ReadError::TargetExited);
        }

        let facts = probe::window_facts(probe::hwnd(hwnd_raw), own_pid, own_integrity, desktop.as_deref())?;
        policy::check_window(&facts).map_err(ReadError::Refused)?;

        let uia_timeout_ms = self.uia_timeout_ms();
        let timeout = self.timeout;
        let (elem, _) = global_workers().run_with_timeout(timeout, move || {
            read_one_window_sync(
                hwnd_raw,
                target,
                own_pid,
                own_integrity,
                uia_timeout_ms,
                Budget::default(),
            )
        })?;
        let Some(mut e) = elem else {
            return Err(ReadError::NoTargetWindow);
        };
        map_rects(&mut e, region, frame);
        let start = probe::memo_start_time();
        let Some(ax) = uia::to_ax_for_target(&e, target, &start) else {
            return Err(ReadError::NoTargetWindow);
        };
        Ok(vec![ax])
    }
}

impl Accessibility for WinAx {
    fn tree(
        &mut self,
        target: TargetBinding,
        region: [f64; 4],
        frame: [u32; 2],
    ) -> Result<Vec<AxNode>, ReadError> {
        let desktop = probe::active_desktop_name();
        policy::check_desktop(desktop.as_deref()).map_err(ReadError::Refused)?;

        let own_pid = std::process::id();
        let own_integrity = probe::own_integrity_level();
        if probe::start_time(target.pid) != Some(target.start_time) {
            return Err(ReadError::TargetExited);
        }

        let windows = probe::windows()?;
        let classes: Vec<(isize, String)> = winlist::paint_order(&windows, target)
            .into_iter()
            .rev()
            .map(|(hwnd, _)| (hwnd, probe::class_name(probe::hwnd(hwnd))))
            .collect();
        let class_refs: Vec<(isize, &str)> = classes.iter().map(|(h, c)| (*h, c.as_str())).collect();
        let to_read = winlist::ax_windows(&class_refs);
        if to_read.is_empty() {
            return Err(ReadError::NoTargetWindow);
        }

        // Check every candidate window against policy before spawning any UIA read.
        for &hwnd_raw in &to_read {
            let facts = probe::window_facts(probe::hwnd(hwnd_raw), own_pid, own_integrity, desktop.as_deref())?;
            policy::check_window(&facts).map_err(ReadError::Refused)?;
        }

        let uia_timeout_ms = self.uia_timeout_ms();
        let mut budget = Budget::default();
        let mut results = Vec::new();
        for hwnd_raw in to_read {
            let timeout = self.timeout;
            let (elem, next_budget) = global_workers().run_with_timeout(timeout, move || {
                read_one_window_sync(
                    hwnd_raw,
                    target,
                    own_pid,
                    own_integrity,
                    uia_timeout_ms,
                    budget,
                )
            })?;
            budget = next_budget;
            if let Some(mut e) = elem {
                map_rects(&mut e, region, frame);
                results.push(e);
            }
        }

        let start = probe::memo_start_time();
        Ok(results
            .iter()
            .filter_map(|e| uia::to_ax_for_target(e, target, &start))
            .collect())
    }
}
