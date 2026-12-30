//! The real desk on macOS: the accessibility API (HIServices), CoreGraphics and ImageIO, called from the shell, whose
//! process is the one macOS gives Accessibility and Screen capture to (the app the person turned on in System
//! Settings). Nothing here asks macOS for a permission: the two checks only read whether it was given
//! (`AXIsProcessTrusted`, `CGPreflightScreenCaptureAccess`), and the functions that would prompt
//! (`AXIsProcessTrustedWithOptions` with its prompt option, `CGRequestScreenCaptureAccess`) are never named
//! (`mod.rs`'s test holds the folder to that).
//!
//! Each declaration below is copied from the macOS 26 SDK's own headers (`HIServices/AXUIElement.h`,
//! `CoreGraphics/CGWindow.h`, `CGEvent.h`, `CGSession.h`, `CGGeometry.h`, `ImageIO/CGImageDestination.h`) and the
//! constants' values from `AXAttributeConstants.h`, `AXRoleConstants.h` and `AXActionConstants.h`, so no new crate is
//! needed; the Core Foundation types are the `core-foundation` crate's, which the app already builds.
//!
//! Lifted from Orca (`native/computer-use-macos`, MIT): the lock check (`SessionLockProbe.swift`, the session
//! dictionary's `CGSSessionScreenIsLocked`), the window's number through `_AXUIElementGetWindow` looked up at run time
//! (`AccessibilityWindowIdentity.swift`), single-window capture via ScreenCaptureKit (`capture.rs`), and which windows
//! count (`main.swift`, `candidate`: the normal level, at least 48 points each way, not see-through).

use std::ffi::{c_void, CString};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use core_foundation::array::{CFArray, CFArrayRef};
use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::data::CFData;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_foundation::url::CFURL;

use super::capture::{macos as sck, RgbaFrame};
use super::keys::{char_codes, Chord, Keyboard, Layout};
use super::room::{clean, App, Desk, Focus, Handle, MenuShortcut, Node, Place, Win, APPEND_HELD_CHANGED, INSERT_NOT_SETTABLE, MAX_ADDRESS_SCAN, MAX_DEPTH, MAX_NODES, MENU_DEPTH, NO_FOCUS, SECURE};
use super::stop::{UserEventKind, EVENT_TAG};
use super::vision::macos as vision_mac;

type AXUIElementRef = *const c_void;
/// `AXError`: 0 is success (`AXError.h`).
type AXError = i32;
const AX_ERR_ATTR_UNSUPPORTED: AXError = -25205;
const AX_ERR_NO_VALUE: AXError = -25212;
type CGEventRef = *const c_void;

#[repr(C)]
#[derive(Clone, Copy)]
struct CGPoint {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct CGSize {
    width: f64,
    height: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct CGRect {
    origin: CGPoint,
    size: CGSize,
}

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct CFRange {
    location: isize,
    length: isize,
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
    fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
    fn AXUIElementCreateSystemWide() -> AXUIElementRef;
    fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> AXError;
    fn AXUIElementCopyAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: *mut CFTypeRef) -> AXError;
    fn AXUIElementGetAttributeValueCount(element: AXUIElementRef, attribute: CFStringRef, count: *mut isize) -> AXError;
    fn AXUIElementCopyAttributeValues(
        element: AXUIElementRef,
        attribute: CFStringRef,
        index: isize,
        max_values: isize,
        values: *mut CFArrayRef,
    ) -> AXError;
    fn AXUIElementIsAttributeSettable(element: AXUIElementRef, attribute: CFStringRef, settable: *mut u8) -> AXError;
    fn AXUIElementSetAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: CFTypeRef) -> AXError;
    fn AXUIElementCopyParameterizedAttributeValue(
        element: AXUIElementRef,
        parameterized_attribute: CFStringRef,
        parameter: CFTypeRef,
        result: *mut CFTypeRef,
    ) -> AXError;
    fn AXUIElementPerformAction(element: AXUIElementRef, action: CFStringRef) -> AXError;
    fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, timeout_in_seconds: f32) -> AXError;
    fn AXValueCreate(the_type: u32, value_ptr: *const c_void) -> CFTypeRef;
    fn AXValueGetValue(value: CFTypeRef, the_type: u32, value_ptr: *mut c_void) -> u8;
}

/// `kAXValueTypeCGPoint`, `kAXValueTypeCGSize`, `kAXValueTypeCGRect`, and `kAXValueTypeCFRange` (`AXValue.h`).
const AX_POINT: u32 = 1;
const AX_SIZE: u32 = 2;
const AX_RECT: u32 = 3;
const AX_CFRANGE: u32 = 4;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
    fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> CFArrayRef;
    fn CGRectMakeWithDictionaryRepresentation(dict: CFDictionaryRef, rect: *mut CGRect) -> bool;
    fn CGEventCreateKeyboardEvent(source: *const c_void, virtual_key: u16, key_down: bool) -> CGEventRef;
    fn CGEventCreateMouseEvent(source: *const c_void, mouse_type: u32, pos: CGPoint, button: u32) -> CGEventRef;
    fn CGEventCreateScrollWheelEvent2(source: *const c_void, units: u32, wheel_count: u32, wheel1: i32, wheel2: i32, wheel3: i32) -> CGEventRef;
    fn CGEventSetLocation(event: CGEventRef, location: CGPoint);
    fn CGEventSetFlags(event: CGEventRef, flags: u64);
    fn CGEventSetIntegerValueField(event: CGEventRef, field: u32, value: i64);
    fn CGEventGetIntegerValueField(event: CGEventRef, field: u32) -> i64;
    fn CGEventPost(tap: u32, event: CGEventRef);
    fn CGEventPostToPid(pid: i32, event: CGEventRef);
    static kCGWindowNumber: CFStringRef;
    static kCGWindowLayer: CFStringRef;
    static kCGWindowOwnerPID: CFStringRef;
    static kCGWindowOwnerName: CFStringRef;
    static kCGWindowBounds: CFStringRef;
    static kCGWindowAlpha: CFStringRef;
}

// The keyboard layout (`HIToolbox/TextInputSources.h`, `HIToolbox/Events.h`, `CarbonCore/UnicodeUtilities.h`). The
// header says: "TextInputSources API is not thread safe. If you are a UI application, you must call TextInputSources API
// on the main thread", so [`keyboard`] reads it there.
#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn TISCopyCurrentKeyboardLayoutInputSource() -> CFTypeRef;
    fn TISCreateInputSourceList(properties: CFDictionaryRef, include_all_installed: u8) -> CFArrayRef;
    fn TISGetInputSourceProperty(source: CFTypeRef, key: CFStringRef) -> CFTypeRef;
    fn LMGetKbdType() -> u8;
    fn CopySymbolicHotKeys(out_hot_key_array: *mut CFArrayRef) -> i32;
    static kTISPropertyUnicodeKeyLayoutData: CFStringRef;
    static kTISPropertyLocalizedName: CFStringRef;
    static kTISPropertyInputSourceType: CFStringRef;
    static kTISTypeKeyboardLayout: CFStringRef;
}

#[link(name = "CoreServices", kind = "framework")]
extern "C" {
    #[allow(clippy::too_many_arguments)]
    fn UCKeyTranslate(
        layout: *const c_void,
        virtual_key_code: u16,
        key_action: u16,
        modifier_key_state: u32,
        keyboard_type: u32,
        key_translate_options: u32,
        dead_key_state: *mut u32,
        max_string_length: usize,
        actual_string_length: *mut usize,
        unicode_string: *mut u16,
    ) -> i32;
}

/// `kUCKeyActionDown` and `kUCKeyTranslateNoDeadKeysMask` (`UnicodeUtilities.h`), and the Command key's bit in
/// `UCKeyTranslate`'s modifier state: `cmdKey` (1 << `cmdKeyBit` 8, `Events.h`) shifted down 8, as the header says
/// ("modifierKeyState = ((EventRecord.modifiers) >> 8) & 0xFF").
const KEY_DOWN: u16 = 0;
const NO_DEAD_KEYS: u32 = 1;
const COMMAND_STATE: u32 = ((1 << 8) >> 8) & 0xFF;

/// libdispatch's main queue (`dispatch/queue.h`: `dispatch_get_main_queue()` is `&_dispatch_main_q`).
#[repr(C)]
struct DispatchQueue {
    _opaque: [u8; 0],
}

extern "C" {
    static _dispatch_main_q: DispatchQueue;
    fn dispatch_async_f(queue: *const DispatchQueue, context: *mut c_void, work: extern "C" fn(*mut c_void));
}

/// `work` run on the main thread, its answer waited for at most two seconds: a main thread that is busy, or not running
/// its loop (a test), gives None rather than holding the tool or deadlocking against a lock the caller holds.
fn on_main<T: Send + 'static>(work: fn() -> T) -> Option<T> {
    if unsafe { libc::pthread_main_np() } == 1 {
        return Some(work());
    }
    struct Job<T> {
        work: fn() -> T,
        tx: std::sync::mpsc::Sender<T>,
    }
    extern "C" fn run<T>(ctx: *mut c_void) {
        // SAFETY: `ctx` is the box made below, handed to this function once.
        let job = unsafe { Box::from_raw(ctx as *mut Job<T>) };
        let _ = job.tx.send((job.work)());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let ctx = Box::into_raw(Box::new(Job { work, tx })) as *mut c_void;
    // SAFETY: the main queue lives as long as the process; `run::<T>` takes back the box.
    unsafe { dispatch_async_f(&_dispatch_main_q, ctx, run::<T>) };
    rx.recv_timeout(std::time::Duration::from_secs(2)).ok()
}

/// What each key in [`char_codes`] types on input source `source`, alone and with Command held, read from its
/// `uchr` data; None for a source that is not a keyboard layout with one.
fn layout_of(source: CFTypeRef) -> Option<Layout> {
    // SAFETY: TISGetInputSourceProperty follows the get rule; the data and name are retained while used.
    let data = unsafe { TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) };
    if data.is_null() {
        return None;
    }
    let data: CFData = unsafe { CFData::wrap_under_get_rule(data as _) };
    let name = unsafe { TISGetInputSourceProperty(source, kTISPropertyLocalizedName) };
    let name = if name.is_null() { String::new() } else { unsafe { CFString::wrap_under_get_rule(name as CFStringRef) }.to_string() };
    let uchr = data.bytes().as_ptr() as *const c_void;
    let kind = unsafe { LMGetKbdType() } as u32;
    let typed = |code: u16, state: u32| -> Option<char> {
        let (mut dead, mut n, mut out) = (0u32, 0usize, [0u16; 4]);
        let err = unsafe { UCKeyTranslate(uchr, code, KEY_DOWN, state, kind, NO_DEAD_KEYS, &mut dead, out.len(), &mut n, out.as_mut_ptr()) };
        if err != 0 || n != 1 {
            return None;
        }
        char::from_u32(u32::from(out[0])).filter(|c| !c.is_control())
    };
    Some(Layout { name, keys: char_codes().map(|c| (c, typed(c, 0), typed(c, COMMAND_STATE))).collect() })
}

/// The layout in use and the other keyboard layouts the person has turned on. Called on the main thread.
fn read_keyboard() -> Option<Keyboard> {
    let current = unsafe { TISCopyCurrentKeyboardLayoutInputSource() };
    if current.is_null() {
        return None;
    }
    let current = unsafe { CFType::wrap_under_create_rule(current) };
    let current = layout_of(current.as_CFTypeRef())?;
    let filter = CFDictionary::from_CFType_pairs(&[(unsafe { CFString::wrap_under_get_rule(kTISPropertyInputSourceType) }, unsafe { CFString::wrap_under_get_rule(kTISTypeKeyboardLayout) }.as_CFType())]);
    let list = unsafe { TISCreateInputSourceList(filter.as_concrete_TypeRef(), 0) };
    let others = if list.is_null() {
        Vec::new()
    } else {
        let list: CFArray = unsafe { CFArray::wrap_under_create_rule(list) };
        list.iter().filter(|p| !p.is_null()).filter_map(|p| layout_of(*p)).filter(|l| *l != current).collect()
    };
    Some(Keyboard { current, others })
}

/// The shortcuts macOS itself answers system-wide and that are turned on, each as its virtual key code and its Carbon
/// modifiers (`cmdKey` 256, `shiftKey` 512, `optionKey` 2048, `controlKey` 4096, and 0x20000 with the Fn key), read
/// with `CopySymbolicHotKeys` (`HIToolbox/CarbonEvents.h`: "the system-wide symbolic hotkeys that are defined in the
/// Keyboard preferences pane", so the person's own changes there count; "It does not include customized
/// application-specific command keys"). Reading them asks nothing. The header says the call is not thread safe, so it
/// runs on the main thread; with no answer, none are known.
pub fn symbolic_hot_keys() -> Vec<(u16, u32)> {
    on_main(read_symbolic_hot_keys).unwrap_or_default()
}

fn read_symbolic_hot_keys() -> Vec<(u16, u32)> {
    let mut list: CFArrayRef = std::ptr::null();
    // the array is the caller's to release (the create rule); its dictionaries go with it
    if unsafe { CopySymbolicHotKeys(&mut list) } != 0 || list.is_null() {
        return Vec::new();
    }
    let list: CFArray = unsafe { CFArray::wrap_under_create_rule(list) };
    let mut out = Vec::new();
    for p in list.iter().filter(|p| !p.is_null()) {
        let d: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(*p as CFDictionaryRef) };
        let num = |k: &str| d.find(CFString::new(k)).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_i64());
        let on = d.find(CFString::new("kHISymbolicHotKeyEnabled")).and_then(|v| v.downcast::<CFBoolean>()).map(bool::from) == Some(true);
        if let (true, Some(code), Some(mods)) = (on, num("kHISymbolicHotKeyCode"), num("kHISymbolicHotKeyModifiers")) {
            if let (Ok(code), Ok(mods)) = (u16::try_from(code), u32::try_from(mods)) {
                out.push((code, mods));
            }
        }
    }
    out
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const c_void);
}

/// `kCGWindowListOptionAll` (0) with `kCGWindowListExcludeDesktopElements` (1 << 4): every window, the desktop's aside.
const LIST_ALL: u32 = 1 << 4;
/// `kCGWindowListOptionOnScreenOnly` (1 << 0) with `kCGWindowListExcludeDesktopElements` (1 << 4): visible on-screen
/// windows only, front-to-back, so minimized or other-Space windows never masquerade as occluding a point.
const LIST_ON_SCREEN: u32 = (1 << 0) | (1 << 4);
/// The largest picture sent.
const PICTURE_BYTES: usize = 6 * 1024 * 1024;

/// An accessibility element, retained, used from whichever thread runs the tool: the accessibility API is a set of
/// messages to the other app, and a Core Foundation object's retain and release are thread-safe.
struct Ax(CFType);
// SAFETY: see above; the element is never mutated through this handle, only sent messages.
unsafe impl Send for Ax {}
unsafe impl Sync for Ax {}

impl Ax {
    /// Takes an element the API created (the create rule); None for a null one.
    fn created(ptr: AXUIElementRef) -> Option<Ax> {
        (!ptr.is_null()).then(|| Ax(unsafe { CFType::wrap_under_create_rule(ptr) }))
    }

    fn ptr(&self) -> AXUIElementRef {
        self.0.as_CFTypeRef()
    }

    fn attr(&self, name: &str) -> Option<CFType> {
        self.attr_checked(name).ok().flatten()
    }

    /// Reads an accessibility attribute while distinguishing absent or unsupported optional attributes (`-25205`,
    /// `-25212`) from genuine read failures (timeouts, invalid elements, disabled API).
    fn attr_checked(&self, name: &str) -> Result<Option<CFType>, AXError> {
        let key = CFString::new(name);
        let mut v: CFTypeRef = std::ptr::null();
        let err = unsafe { AXUIElementCopyAttributeValue(self.ptr(), key.as_concrete_TypeRef(), &mut v) };
        match err {
            0 => Ok((!v.is_null()).then(|| unsafe { CFType::wrap_under_create_rule(v) })),
            AX_ERR_ATTR_UNSUPPORTED | AX_ERR_NO_VALUE => Ok(None),
            other => Err(other),
        }
    }

    fn string(&self, name: &str) -> Option<String> {
        self.attr(name)?.downcast::<CFString>().map(|s| s.to_string())
    }

    fn string_checked(&self, name: &str) -> Result<Option<String>, AXError> {
        Ok(self.attr_checked(name)?.and_then(|v| v.downcast::<CFString>()).map(|s| s.to_string()))
    }

    fn boolean(&self, name: &str) -> Option<bool> {
        self.attr(name)?.downcast::<CFBoolean>().map(bool::from)
    }

    fn elements(&self, name: &str) -> Vec<Ax> {
        self.elements_checked(name).unwrap_or_default()
    }

    /// Reads an array-valued AX attribute, distinguishing genuinely absent/empty attributes (`kAXErrorAttributeUnsupported`
    /// `-25205`, `kAXErrorNoValue` `-25212`) from real read errors (e.g. `kAXErrorCannotComplete` `-25204` timeout or
    /// busy app) so callers can fail closed instead of treating an unreadable subtree as empty.
    fn elements_checked(&self, name: &str) -> Result<Vec<Ax>, AXError> {
        let Some(v) = self.attr_checked(name)? else { return Ok(Vec::new()) };
        let Some(arr) = v.downcast::<CFArray>() else { return Err(-25200) };
        Ok(arr.iter().filter(|p| !p.is_null()).map(|p| Ax(unsafe { CFType::wrap_under_get_rule(*p) })).collect())
    }

    /// Reads child elements only when the array fits within `limit`; checks the count via
    /// `AXUIElementGetAttributeValueCount` before calling `AXUIElementCopyAttributeValues` so an oversized
    /// `AXChildren` array is never materialized.
    fn elements_bounded(&self, name: &str, limit: usize) -> Result<(Vec<Ax>, bool), AXError> {
        let key = CFString::new(name);
        let mut count: isize = 0;
        let err = unsafe { AXUIElementGetAttributeValueCount(self.ptr(), key.as_concrete_TypeRef(), &mut count) };
        match err {
            0 => {}
            AX_ERR_ATTR_UNSUPPORTED | AX_ERR_NO_VALUE => return Ok((Vec::new(), false)),
            other => return Err(other),
        }
        if count <= 0 {
            return Ok((Vec::new(), false));
        }
        let len = usize::try_from(count).unwrap_or(usize::MAX);
        if len > limit {
            return Ok((Vec::new(), true));
        }
        // Request up to `limit + 1` elements so a concurrent child addition between count and copy still signals
        // overflow without materializing an unbounded array.
        let max_values = isize::try_from(limit.saturating_add(1)).unwrap_or(isize::MAX);
        let mut raw_arr: CFArrayRef = std::ptr::null();
        let copy_err = unsafe {
            AXUIElementCopyAttributeValues(self.ptr(), key.as_concrete_TypeRef(), 0, max_values, &mut raw_arr)
        };
        match copy_err {
            0 => {
                if raw_arr.is_null() {
                    return Ok((Vec::new(), false));
                }
                let arr: CFArray = unsafe { CFArray::wrap_under_create_rule(raw_arr) };
                let got = usize::try_from(arr.len()).unwrap_or(usize::MAX);
                if got > limit {
                    return Ok((Vec::new(), true));
                }
                let items = arr
                    .iter()
                    .filter(|p| !p.is_null())
                    .map(|p| Ax(unsafe { CFType::wrap_under_get_rule(*p) }))
                    .collect();
                Ok((items, false))
            }
            AX_ERR_ATTR_UNSUPPORTED | AX_ERR_NO_VALUE => Ok((Vec::new(), false)),
            other => Err(other),
        }
    }

    fn element(&self, name: &str) -> Option<Ax> {
        let v = self.attr(name)?;
        Some(Ax(v))
    }

    /// Reads an element-valued AX attribute, distinguishing genuinely absent attributes (`kAXErrorAttributeUnsupported`
    /// `-25205`, `kAXErrorNoValue` `-25212`) from real AX read errors (e.g. `kAXErrorCannotComplete` `-25204` timeout or
    /// busy app) so callers can fail closed instead of treating an unreadable menu bar as empty.
    fn element_checked(&self, name: &str) -> Result<Option<Ax>, AXError> {
        Ok(self.attr_checked(name)?.map(Ax))
    }

    /// An `AXValue` attribute (`AXPosition`, `AXSize`, `AXSelectedTextRange`) as the structure it wraps.
    fn value<T: Copy>(&self, name: &str, kind: u32, empty: T) -> Option<T> {
        let v = self.attr(name)?;
        let mut out = empty;
        let ok = unsafe { AXValueGetValue(v.as_CFTypeRef(), kind, &mut out as *mut T as *mut c_void) };
        (ok != 0).then_some(out)
    }

    fn is_settable(&self, name: &str) -> bool {
        let key = CFString::new(name);
        let mut settable: u8 = 0;
        let err = unsafe { AXUIElementIsAttributeSettable(self.ptr(), key.as_concrete_TypeRef(), &mut settable) };
        err == 0 && settable != 0
    }

    fn selected_range(&self) -> Option<CFRange> {
        self.value("AXSelectedTextRange", AX_CFRANGE, CFRange { location: 0, length: 0 })
    }

    fn set_selected_range(&self, range: CFRange) -> Result<(), AXError> {
        let ptr = unsafe { AXValueCreate(AX_CFRANGE, &range as *const CFRange as *const c_void) };
        if ptr.is_null() {
            return Err(-25200);
        }
        let val = unsafe { CFType::wrap_under_create_rule(ptr) };
        let err = unsafe { AXUIElementSetAttributeValue(self.ptr(), CFString::new("AXSelectedTextRange").as_concrete_TypeRef(), val.as_CFTypeRef()) };
        if err == 0 { Ok(()) } else { Err(err) }
    }

    /// Screen bounds (`AXBoundsForRange`) for a UTF-16 `CFRange`, rounded outward to whole Quartz points.
    fn bounds_for_range(&self, location: usize, length: usize) -> Option<[i64; 4]> {
        let range = CFRange { location: isize::try_from(location).ok()?, length: isize::try_from(length).ok()? };
        let param_ptr = unsafe { AXValueCreate(AX_CFRANGE, &range as *const CFRange as *const c_void) };
        if param_ptr.is_null() {
            return None;
        }
        let param = unsafe { CFType::wrap_under_create_rule(param_ptr) };
        let mut out_ptr: CFTypeRef = std::ptr::null();
        let err = unsafe {
            AXUIElementCopyParameterizedAttributeValue(
                self.ptr(),
                CFString::new("AXBoundsForRange").as_concrete_TypeRef(),
                param.as_CFTypeRef(),
                &mut out_ptr,
            )
        };
        if err != 0 || out_ptr.is_null() {
            return None;
        }
        let out = unsafe { CFType::wrap_under_create_rule(out_ptr) };
        let mut rect = CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: CGSize { width: 0.0, height: 0.0 } };
        let ok = unsafe { AXValueGetValue(out.as_CFTypeRef(), AX_RECT, &mut rect as *mut CGRect as *mut c_void) };
        const MAX_COORD: f64 = 1_000_000.0;
        if ok == 0
            || !rect.origin.x.is_finite()
            || !rect.origin.y.is_finite()
            || !rect.size.width.is_finite()
            || !rect.size.height.is_finite()
            || rect.origin.x.abs() > MAX_COORD
            || rect.origin.y.abs() > MAX_COORD
            || rect.size.width <= 0.0
            || rect.size.height <= 0.0
            || rect.size.width > MAX_COORD
            || rect.size.height > MAX_COORD
        {
            return None;
        }
        let x0 = rect.origin.x.floor() as i64;
        let y0 = rect.origin.y.floor() as i64;
        let x1 = (rect.origin.x + rect.size.width).ceil() as i64;
        let y1 = (rect.origin.y + rect.size.height).ceil() as i64;
        let w = x1.checked_sub(x0)?;
        let h = y1.checked_sub(y0)?;
        (w > 0 && h > 0).then_some([x0, y0, w, h])
    }

    /// Its position and size on screen in whole points: `AXPosition` is global, from the top-left of the screen with the
    /// menu bar, as the window list's bounds are.
    fn frame(&self) -> Option<[i64; 4]> {
        let p = self.value("AXPosition", AX_POINT, CGPoint { x: 0.0, y: 0.0 })?;
        let s = self.value("AXSize", AX_SIZE, CGSize { width: 0.0, height: 0.0 })?;
        Some([p.x.round() as i64, p.y.round() as i64, s.width.round() as i64, s.height.round() as i64])
    }

    /// An address attribute (`AXURL`, `AXDocument`) as text, whether the app gives a URL or a string, distinguishing
    /// absent/unsupported attributes from genuine AX read errors.
    fn address_checked(&self, name: &str) -> Result<Option<String>, AXError> {
        let Some(v) = self.attr_checked(name)? else { return Ok(None) };
        if let Some(u) = v.downcast::<CFURL>() {
            return Ok(Some(u.get_string().to_string()));
        }
        Ok(v.downcast::<CFString>().map(|s| s.to_string()))
    }

    /// All document, top-level web-area, and bounded nested-iframe page addresses inside this window, together with
    /// whether any top-level `AXWebArea` omitted `AXURL`. Window chrome outside `AXWebArea` is walked fail-closed up
    /// to [`MAX_ADDRESS_SCAN`] elements and [`MAX_DEPTH`] levels; nested descendants inside each `AXWebArea` are
    /// probed within a separate [`MAX_ADDRESS_SCAN`] / [`MAX_DEPTH`] budget so embedded iframes are discovered without
    /// failing ordinary large web pages. Any genuine accessibility read error fails closed (`Err`).
    fn web_addresses(&self) -> Result<(Vec<String>, bool), String> {
        let mut addresses = Vec::new();
        let mut unaddressed_web_area = false;
        let mut push = |addr: Option<String>| -> bool {
            if let Some(a) = addr.filter(|a| !clean(a).trim().is_empty()) {
                if !addresses.contains(&a) {
                    addresses.push(a);
                }
                true
            } else {
                false
            }
        };
        let _ = push(self.address_checked("AXDocument").map_err(|e| ax_error(e, "reading the window's address"))?);
        let mut queue = std::collections::VecDeque::new();
        queue.push_back((Ax(self.0.clone()), 0usize, false));
        let mut chrome_seen = 1usize;
        let mut dom_seen = 0usize;
        while let Some((el, depth, in_web_area)) = queue.pop_front() {
            let role = el
                .string_checked("AXRole")
                .map_err(|e| ax_error(e, "reading the window's controls"))?
                .unwrap_or_default();
            let is_web_area = role == "AXWebArea";
            if is_web_area {
                let url = el.address_checked("AXURL").map_err(|e| ax_error(e, "reading the page's address"))?;
                let verified = url.as_deref().is_some_and(super::places::is_verified_web_origin);
                let _ = push(url);
                if !verified && !in_web_area {
                    unaddressed_web_area = true;
                }
            }
            let next_in_web = in_web_area || is_web_area;
            if depth >= MAX_DEPTH {
                if !next_in_web {
                    let (_, has_more) = el
                        .elements_bounded("AXChildren", 0)
                        .map_err(|e| ax_error(e, "reading the window's controls"))?;
                    if has_more {
                        return Err("That window's structure is too deep to verify every page address, so computer use will not touch it.".into());
                    }
                }
                continue;
            }
            if !next_in_web {
                let remaining = MAX_ADDRESS_SCAN.saturating_sub(chrome_seen);
                let (children, truncated) = el
                    .elements_bounded("AXChildren", remaining)
                    .map_err(|e| ax_error(e, "reading the window's controls"))?;
                if truncated {
                    return Err("That window has too many controls to verify every page address, so computer use will not touch it.".into());
                }
                chrome_seen += children.len();
                for child in children {
                    queue.push_back((child, depth + 1, false));
                }
            } else {
                let remaining = MAX_ADDRESS_SCAN.saturating_sub(dom_seen);
                if remaining == 0 {
                    continue;
                }
                let (children, truncated) = el
                    .elements_bounded("AXChildren", remaining)
                    .map_err(|e| ax_error(e, "reading the window's controls"))?;
                if truncated {
                    dom_seen = MAX_ADDRESS_SCAN;
                    continue;
                }
                dom_seen += children.len();
                for child in children {
                    queue.push_back((child, depth + 1, true));
                }
            }
        }
        Ok((addresses, unaddressed_web_area))
    }

    /// Reads this window's stable number, title and verified page addresses from one `AXWindow` handle.
    fn window_state_self(&self) -> Result<Win, String> {
        let (addresses, unaddressed_web_area) = self.web_addresses()?;
        let title = self
            .string_checked("AXTitle")
            .map_err(|e| ax_error(e, "reading the window's title"))?
            .unwrap_or_default();
        Ok(Win { number: window_number(self), title, addresses, unaddressed_web_area })
    }

    /// The window this element is in, its title, and every verified address it shows: the window's document, every
    /// web area in window chrome / bounded nested iframes, and every web area ancestor containing the element. Returns
    /// None if discovery is incomplete or any accessibility read fails.
    fn window_facts(&self) -> Option<Win> {
        let role = self.string_checked("AXRole").ok()??;
        let win = if role == "AXWindow" { Ax(self.0.clone()) } else { self.element_checked("AXWindow").ok()?? };
        let (mut addresses, mut unaddressed_web_area) = win.web_addresses().ok()?;
        let mut here = Ax(self.0.clone());
        let mut reached_win = false;
        for _ in 0..=MAX_DEPTH + 1 {
            if here.0 == win.0 {
                reached_win = true;
                break;
            }
            if here.string_checked("AXRole").ok()?.as_deref() == Some("AXWebArea") {
                let url = here.address_checked("AXURL").ok()?;
                let verified = url.as_deref().is_some_and(super::places::is_verified_web_origin);
                if let Some(a) = url.filter(|a| !clean(a).trim().is_empty()) {
                    if !addresses.contains(&a) {
                        addresses.push(a);
                    }
                }
                if !verified {
                    unaddressed_web_area = true;
                }
            }
            let parent = here.element_checked("AXParent").ok()??;
            here = parent;
        }
        if !reached_win {
            return None;
        }
        let title = win.string_checked("AXTitle").ok()?.unwrap_or_default();
        Some(Win { number: window_number(&win), title, addresses, unaddressed_web_area })
    }

    /// What the element holds, as text, when it is text, a number or a check box's state. Never called for a
    /// password field. Distinguishes absent/unsupported attributes from genuine AX read errors.
    fn value_text_checked(&self) -> Result<Option<String>, AXError> {
        let Some(v) = self.attr_checked("AXValue")? else { return Ok(None) };
        if let Some(s) = v.downcast::<CFString>() {
            return Ok(Some(s.to_string()));
        }
        if let Some(b) = v.downcast::<CFBoolean>() {
            return Ok(Some(bool::from(b).to_string()));
        }
        Ok(v.downcast::<CFNumber>().and_then(|n| n.to_f64()).map(|f| if f.fract() == 0.0 { format!("{}", f as i64) } else { f.to_string() }))
    }

    /// The element as a node: its role first, so a password field's value is never asked for. Returns `Err` when
    /// reading `AXRole`, `AXSubrole`, label attributes, a non-secure element's `AXValue`, or `AXURL`/`AXDocument`
    /// fails with a genuine AX error so callers fail closed.
    fn node_checked(self, depth: usize) -> Result<Option<Node>, AXError> {
        let Some(role) = self.string_checked("AXRole")? else { return Ok(None) };
        let subrole = self.string_checked("AXSubrole")?.unwrap_or_default();
        let secure = role == SECURE || subrole == SECURE;
        let mut label = String::new();
        for k in ["AXTitle", "AXDescription", "AXPlaceholderValue"] {
            if let Some(t) = self.string_checked(k)? {
                if !t.trim().is_empty() {
                    label = t;
                    break;
                }
            }
        }
        let value = if secure { None } else { self.value_text_checked()? };
        let enabled = self.boolean("AXEnabled").unwrap_or(true);
        // the page a web area shows, and the document a window shows: what tells one of Manut AI's own pages
        let address = match role.as_str() {
            "AXWebArea" => self.address_checked("AXURL")?,
            "AXWindow" => self.address_checked("AXDocument")?,
            _ => None,
        };
        Ok(Some(Node { depth, role, subrole, label, value, enabled, address, handle: Arc::new(self) as Handle }))
    }

    /// The element as a node: its role first, so a password field's value is never asked for.
    fn node(self, depth: usize) -> Option<Node> {
        self.node_checked(depth).ok().flatten()
    }
}

fn ax_error(err: AXError, what: &str) -> String {
    match err {
        -25211 => "macOS has not given Manut AI Accessibility.".into(),
        -25202 => format!("The control is gone, so {what} did not happen."),
        -25204 => format!("The app did not answer in time, so {what} may not have happened."),
        -25206 | -25205 => format!("That control does not take {what}."),
        _ => format!("{what} failed (accessibility error {err})."),
    }
}

/// The element a handle holds, when it is one of this desk's.
fn ax(handle: &Handle) -> Option<&Ax> {
    handle.downcast_ref::<Ax>()
}

/// The window number of a window element.
fn window_number(win: &Ax) -> Option<u32> {
    let get = get_window()?;
    let mut id: u32 = 0;
    (unsafe { get(win.ptr(), &mut id) } == 0 && id != 0).then_some(id)
}

/// The program file process `pid` runs, or empty when it cannot be read.
fn path_of(pid: i32) -> String {
    let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr() as *mut c_void, buf.len() as u32) };
    if n <= 0 {
        return String::new();
    }
    String::from_utf8_lossy(&buf[..n as usize]).into_owned()
}

/// Whether process `pid` runs as this user, both its real and its effective user (`proc_pidinfo`'s `pbi_ruid` and
/// `pbi_uid`); false when that cannot be read.
fn runs_as_me(pid: i32) -> bool {
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
    let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, &mut info as *mut _ as *mut c_void, size) };
    let me = unsafe { libc::getuid() };
    n == size && info.pbi_uid == me && info.pbi_ruid == me
}

/// The bundle identifier of process `pid` as the system knows it (`NSRunningApplication`'s `bundleIdentifier`, which
/// AppKit's header says is the `CFBundleIdentifier` of the app's `Info.plist`, for any kind of bundle), else read from the
/// `Info.plist` of whatever bundle its program `path` is in, else empty. AppKit tracks only "user applications", so the
/// second read is what finds macOS's own prompts that run from a `.bundle`.
fn bundle_of(pid: i32, path: &str) -> String {
    let known = objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(pid).and_then(|a| a.bundleIdentifier()).map(|b| b.to_string());
    known.filter(|b| !b.trim().is_empty()).unwrap_or_else(|| bundle_in(path))
}

/// The bundle identifier of the bundle whose program is at `path` (`<name>.<kind>/Contents/MacOS/<program>`, any kind:
/// `.app`, `.bundle`, `.xpc`, `.appex`), from its `Info.plist`, or empty.
fn bundle_in(path: &str) -> String {
    let Some(at) = path.rfind("/Contents/MacOS/") else { return String::new() };
    let root = &path[..at];
    // Skip the first Unicode scalar rather than byte index 1 so non-ASCII bundle names never panic on a UTF-8 boundary.
    if !root.rsplit('/').next().is_some_and(|name| name.chars().skip(1).any(|c| c == '.')) {
        return String::new();
    }
    let plist = format!("{root}/Contents/Info.plist");
    plist::Value::from_file(plist)
        .ok()
        .and_then(|v| v.as_dictionary().and_then(|d| d.get("CFBundleIdentifier")).and_then(|b| b.as_string()).map(str::to_string))
        .unwrap_or_default()
}

/// `_AXUIElementGetWindow`, which HIServices exports without declaring: the window number of a window element, found
/// at run time as Orca does, so a macOS without it only loses pictures.
type GetWindow = unsafe extern "C" fn(AXUIElementRef, *mut u32) -> AXError;

fn get_window() -> Option<GetWindow> {
    let name = CString::new("_AXUIElementGetWindow").ok()?;
    let sym = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
    // SAFETY: HIServices exports `AXError _AXUIElementGetWindow(AXUIElementRef, CGWindowID *)` under this name.
    (!sym.is_null()).then(|| unsafe { std::mem::transmute::<*mut c_void, GetWindow>(sym) })
}

/// `kCGEventSourceUserData` (`CGEventTypes.h`): carries [`EVENT_TAG`] on every input event Manut AI posts itself.
const EVENT_SOURCE_USER_DATA: u32 = 42;
/// `kCGMouseEventWindowUnderMousePointer` and `kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent`
/// (`CGEventTypes.h`): resolve the target window of global mouse/scroll events when `NSEvent.windowNumber` is 0.
const MOUSE_EVENT_WINDOW_UNDER_POINTER: u32 = 91;
const MOUSE_EVENT_WINDOW_UNDER_POINTER_CAN_HANDLE: u32 = 92;
/// `kCGHIDEventTap` (`CGEventTypes.h`): used for pointer input and releasing stuck keys or buttons on Stop.
const HID_EVENT_TAP: u32 = 0;
/// `kCGScrollEventUnitLine` (`CGEventTypes.h`).
const CG_SCROLL_UNIT_LINE: u32 = 1;
/// `kCGEventLeftMouseDown`, `kCGEventLeftMouseUp`, `kCGEventRightMouseUp`, `kCGEventMouseMoved`, `kCGEventOtherMouseUp`.
const CG_LEFT_MOUSE_DOWN: u32 = 1;
const CG_LEFT_MOUSE_UP: u32 = 2;
const CG_RIGHT_MOUSE_UP: u32 = 4;
const CG_MOUSE_MOVED: u32 = 5;
const CG_OTHER_MOUSE_UP: u32 = 26;
/// Modifier virtual key codes (`HIToolbox/Events.h`): Command, Shift, Option, Control.
const MODIFIER_KEY_CODES: [u16; 4] = [0x37, 0x38, 0x3A, 0x3B];
/// Escape virtual key code (`HIToolbox/Events.h`: `kVK_Escape`, layout-independent).
const ESCAPE_KEY_CODE: u16 = 0x35;
/// Device-independent modifier bits of `NSEventModifierFlags` (CapsLock, Shift, Control, Option, Command, Function).
const NS_MODIFIER_MASK: u64 = (1 << 16) | (1 << 17) | (1 << 18) | (1 << 19) | (1 << 20) | (1 << 23);
/// Global `NSEvent` mask: Left/Right/OtherMouseDown, MouseMoved, KeyDown, FlagsChanged, ScrollWheel.
const GLOBAL_MONITOR_MASK: u64 = (1 << 1) | (1 << 3) | (1 << 5) | (1 << 10) | (1 << 12) | (1 << 22) | (1 << 25);
/// Local `NSEvent` mask: KeyDown only, so Esc twice inside Manut AI's own windows stops a busy job without touching TCC.
const LOCAL_MONITOR_MASK: u64 = 1 << 10;

/// Keys and mouse buttons currently held down by Manut AI, so Stop / take over can release every one of them.
#[derive(Default)]
struct HeldInput {
    /// `(pid, virtual_key_code)` pairs whose key-down has been posted and whose key-up has not finished yet.
    keys: Vec<(i32, u16)>,
    /// Mouse buttons (`0` left, `1` right, `2` middle) currently held down, with their last point.
    buttons: Vec<(u32, CGPoint)>,
}

/// The Mac.
pub struct Mac {
    held: Mutex<HeldInput>,
}

impl Mac {
    /// The desk, with the accessibility API's wait for another app's answer set for this process (two seconds), so an
    /// app that hangs cannot hold a tool for long.
    pub fn new() -> Mac {
        if let Some(sys) = Ax::created(unsafe { AXUIElementCreateSystemWide() }) {
            unsafe { AXUIElementSetMessagingTimeout(sys.ptr(), 2.0) };
        }
        Mac { held: Mutex::new(HeldInput::default()) }
    }

    fn app(pid: i32) -> Option<Ax> {
        Ax::created(unsafe { AXUIElementCreateApplication(pid) })
    }

    fn window(pid: i32, window: usize) -> Result<Ax, String> {
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        app.elements_checked("AXWindows")
            .map_err(|e| ax_error(e, "reading the app's windows"))?
            .into_iter()
            .nth(window)
            .ok_or_else(|| "that window is no longer open".to_string())
    }

    fn window_by_id(pid: i32, id: u32) -> Result<Ax, String> {
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        app.elements_checked("AXWindows")
            .map_err(|e| ax_error(e, "reading the app's windows"))?
            .into_iter()
            .find(|w| window_number(w) == Some(id))
            .ok_or_else(|| "that window is no longer open".to_string())
    }

    fn walk_tree_checked(root: Ax) -> Result<(Vec<Node>, bool), String> {
        let mut out = Vec::new();
        let mut complete = true;
        let mut stack = vec![(root, 0usize)];
        while let Some((el, depth)) = stack.pop() {
            if out.len() >= MAX_NODES {
                complete = false;
                break;
            }
            let children = match el.elements_checked("AXChildren") {
                Ok(c) if depth < MAX_DEPTH => c,
                Ok(c) => {
                    if !c.is_empty() {
                        complete = false;
                    }
                    Vec::new()
                }
                Err(e) => return Err(ax_error(e, "reading the window's controls")),
            };
            match el.node_checked(depth) {
                Ok(Some(n)) => out.push(n),
                Ok(None) => {}
                Err(e) => return Err(ax_error(e, "reading the window's controls")),
            }
            for c in children.into_iter().rev() {
                stack.push((c, depth + 1));
            }
        }
        Ok((out, complete))
    }
}

/// Whether the screen is locked or asleep, read fresh each time (Orca's `SessionLockProbe`), or another person's
/// session is in front (`kCGSessionOnConsoleKey`, which `CGSession.h` spells `kCGSSessionOnConsoleKey`). With no
/// session dictionary at all nothing can be told, and that counts as locked.
pub fn session_locked() -> bool {
    let d = unsafe { CGSessionCopyCurrentDictionary() };
    if d.is_null() {
        return true;
    }
    let d: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_create_rule(d) };
    let flag = |k: &str| d.find(CFString::new(k)).and_then(|v| v.downcast::<CFBoolean>()).map(bool::from);
    flag("CGSSessionScreenIsLocked") == Some(true) || flag("kCGSSessionOnConsoleKey") == Some(false)
}

/// Whether macOS lets this app use accessibility, read without asking.
pub fn accessibility_granted() -> bool {
    unsafe { AXIsProcessTrusted() != 0 }
}

/// Whether macOS lets this app capture the screen, read without asking.
pub fn screen_granted() -> bool {
    unsafe { CGPreflightScreenCaptureAccess() }
}

impl Desk for Mac {
    fn accessibility(&self) -> bool {
        accessibility_granted()
    }

    fn screen(&self) -> bool {
        screen_granted()
    }

    fn locked(&self) -> bool {
        session_locked()
    }

    fn own_pid(&self) -> i32 {
        std::process::id() as i32
    }

    fn apps(&self) -> Vec<App> {
        let list = unsafe { CGWindowListCopyWindowInfo(LIST_ALL, 0) };
        if list.is_null() {
            return Vec::new();
        }
        let list: CFArray = unsafe { CFArray::wrap_under_create_rule(list) };
        let mut out: Vec<App> = Vec::new();
        for p in list.iter() {
            if p.is_null() {
                continue;
            }
            let d: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(*p as CFDictionaryRef) };
            let num = |k: CFStringRef| d.find(unsafe { CFString::wrap_under_get_rule(k) }).and_then(|v| v.downcast::<CFNumber>());
            let layer = num(unsafe { kCGWindowLayer }).and_then(|n| n.to_i64());
            let alpha = num(unsafe { kCGWindowAlpha }).and_then(|n| n.to_f64()).unwrap_or(1.0);
            let Some(pid) = num(unsafe { kCGWindowOwnerPID }).and_then(|n| n.to_i64()) else { continue };
            let big = d
                .find(unsafe { CFString::wrap_under_get_rule(kCGWindowBounds) })
                .and_then(|v| v.downcast::<CFDictionary>())
                .map(|b| {
                    let mut r = CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: CGSize { width: 0.0, height: 0.0 } };
                    let read = unsafe { CGRectMakeWithDictionaryRepresentation(b.as_concrete_TypeRef(), &mut r) };
                    read && r.size.width >= 48.0 && r.size.height >= 48.0
                })
                .unwrap_or(false);
            if layer != Some(0) || alpha <= 0.01 || !big || out.iter().any(|a| a.pid == pid as i32) {
                continue;
            }
            let name = d
                .find(unsafe { CFString::wrap_under_get_rule(kCGWindowOwnerName) })
                .and_then(|v| v.downcast::<CFString>())
                .map(|s| s.to_string())
                .unwrap_or_default();
            let path = path_of(pid as i32);
            out.push(App { pid: pid as i32, name, bundle: bundle_of(pid as i32, &path), path, mine: runs_as_me(pid as i32) });
        }
        out
    }

    fn windows(&self, pid: i32) -> Result<Vec<String>, String> {
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        let wins = app.elements_checked("AXWindows").map_err(|e| ax_error(e, "reading the app's windows"))?;
        Ok(wins.iter().map(|w| w.string("AXTitle").unwrap_or_default()).collect())
    }

    fn window_state(&self, pid: i32, window: usize) -> Result<Win, String> {
        Mac::window(pid, window)?.window_state_self()
    }

    fn window_state_by_id(&self, pid: i32, id: u32) -> Result<Win, String> {
        Mac::window_by_id(pid, id)?.window_state_self()
    }

    fn window_numbers(&self, pid: i32) -> Result<Vec<Option<u32>>, String> {
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        let arr = app
            .attr("AXWindows")
            .and_then(|v| v.downcast::<CFArray>())
            .ok_or("could not read the app's windows")?;
        Ok(arr
            .iter()
            .filter(|p| !p.is_null())
            .map(|p| window_number(&Ax(unsafe { CFType::wrap_under_get_rule(*p) })))
            .collect())
    }

    fn tree(&self, pid: i32, window: usize) -> Result<Vec<Node>, String> {
        self.tree_checked(pid, window).map(|(nodes, _)| nodes)
    }

    fn tree_checked(&self, pid: i32, window: usize) -> Result<(Vec<Node>, bool), String> {
        Mac::walk_tree_checked(Mac::window(pid, window)?)
    }

    fn tree_checked_by_id(&self, pid: i32, id: u32) -> Result<(Vec<Node>, bool), String> {
        Mac::walk_tree_checked(Mac::window_by_id(pid, id)?)
    }

    fn capture_rgba(&self, pid: i32, window: usize) -> Result<Option<RgbaFrame>, String> {
        let win = Mac::window(pid, window)?;
        get_window().ok_or("this macOS does not say which window it is")?;
        let id = window_number(&win).ok_or("this window has no picture (it may be minimized)")?;
        sck::capture_window_rgba(id, None).map(Some)
    }

    fn capture_rgba_within(&self, pid: i32, window: usize, budget: std::time::Duration) -> Result<Option<RgbaFrame>, String> {
        let win = Mac::window(pid, window)?;
        get_window().ok_or("this macOS does not say which window it is")?;
        let id = window_number(&win).ok_or("this window has no picture (it may be minimized)")?;
        sck::capture_window_rgba_within(id, None, budget).map(Some)
    }

    fn capture_rgba_by_number(&self, pid: i32, target_wid: u32) -> Result<Option<(RgbaFrame, u32)>, String> {
        get_window().ok_or("this macOS does not say which window it is")?;
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        let belongs = app
            .elements_checked("AXWindows")
            .map_err(|e| ax_error(e, "reading the app's windows"))?
            .iter()
            .any(|w| window_number(w) == Some(target_wid));
        if !belongs {
            return Err("that window is no longer open".into());
        }
        let frame = sck::capture_window_rgba(target_wid, None)?;
        Ok(Some((frame, target_wid)))
    }

    fn capture_rgba_by_number_within(
        &self,
        pid: i32,
        target_wid: u32,
        budget: std::time::Duration,
    ) -> Result<Option<(RgbaFrame, u32)>, String> {
        get_window().ok_or("this macOS does not say which window it is")?;
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        let belongs = app
            .elements_checked("AXWindows")
            .map_err(|e| ax_error(e, "reading the app's windows"))?
            .iter()
            .any(|w| window_number(w) == Some(target_wid));
        if !belongs {
            return Err("that window is no longer open".into());
        }
        let frame = sck::capture_window_rgba_within(target_wid, None, budget)?;
        Ok(Some((frame, target_wid)))
    }

    fn window_at_point(&self, x: f64, y: f64) -> Option<(i32, u32)> {
        let list = unsafe { CGWindowListCopyWindowInfo(LIST_ON_SCREEN, 0) };
        if list.is_null() {
            return None;
        }
        let list: CFArray = unsafe { CFArray::wrap_under_create_rule(list) };
        for p in list.iter() {
            if p.is_null() {
                continue;
            }
            let d: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(*p as CFDictionaryRef) };
            let num = |k: CFStringRef| d.find(unsafe { CFString::wrap_under_get_rule(k) }).and_then(|v| v.downcast::<CFNumber>());
            let layer = num(unsafe { kCGWindowLayer }).and_then(|n| n.to_i64()).unwrap_or(0);
            let alpha = num(unsafe { kCGWindowAlpha }).and_then(|n| n.to_f64()).unwrap_or(1.0);
            if layer < 0 || alpha <= 0.01 {
                continue;
            }
            let Some(pid) = num(unsafe { kCGWindowOwnerPID }).and_then(|n| n.to_i64()) else { continue };
            let Some(wid) = num(unsafe { kCGWindowNumber }).and_then(|n| n.to_i64()) else { continue };
            let hit = d
                .find(unsafe { CFString::wrap_under_get_rule(kCGWindowBounds) })
                .and_then(|v| v.downcast::<CFDictionary>())
                .map(|b| {
                    let mut r = CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: CGSize { width: 0.0, height: 0.0 } };
                    let read = unsafe { CGRectMakeWithDictionaryRepresentation(b.as_concrete_TypeRef(), &mut r) };
                    read && r.size.width > 0.0 && r.size.height > 0.0
                        && x >= r.origin.x
                        && x < r.origin.x + r.size.width
                        && y >= r.origin.y
                        && y < r.origin.y + r.size.height
                })
                .unwrap_or(false);
            if hit {
                return Some((pid as i32, wid as u32));
            }
        }
        None
    }

    fn encode_png(&self, frame: &RgbaFrame) -> Result<Vec<u8>, String> {
        let out = sck::rgba_to_png_macos(frame)?;
        if out.len() > PICTURE_BYTES {
            return Err("the picture is too large to send".into());
        }
        Ok(out)
    }

    fn text_bounds(&self, handle: &Handle, utf16_start: usize, utf16_len: usize) -> Option<[i64; 4]> {
        ax(handle)?.bounds_for_range(utf16_start, utf16_len)
    }

    fn scan_picture_links(&self, frame: &RgbaFrame, budget: std::time::Duration) -> Result<Vec<[f64; 4]>, String> {
        vision_mac::scan_links_in_frame(frame, budget)
    }

    fn can_insert_text(&self, handle: &Handle) -> bool {
        let Some(el) = ax(handle) else { return false };
        el.is_settable("AXSelectedTextRange") && el.is_settable("AXSelectedText") && el.string("AXValue").is_some()
    }

    fn again(&self, handle: &Handle) -> Option<Node> {
        let el = ax(handle)?;
        Ax(el.0.clone()).node(0)
    }

    fn place(&self, handle: &Handle) -> Option<Place> {
        let el = Ax(ax(handle)?.0.clone());
        let role = el.string("AXRole")?;
        let win = if role == "AXWindow" { Ax(el.0.clone()) } else { el.element("AXWindow")? };
        // the control's index among its parent's children at each level, up to the window
        let mut path = Vec::new();
        let mut here = el;
        for _ in 0..=MAX_DEPTH + 1 {
            if here.0 == win.0 {
                path.reverse();
                return Some(Place { window: window_number(&win), path, frame: Ax(ax(handle)?.0.clone()).frame() });
            }
            let parent = here.element("AXParent")?;
            path.push(parent.elements("AXChildren").iter().position(|c| c.0 == here.0)?);
            here = parent;
        }
        None
    }

    fn window_of(&self, handle: &Handle) -> Option<Win> {
        ax(handle)?.window_facts()
    }

    fn focus(&self, pid: i32) -> Option<Focus> {
        let app = Mac::app(pid)?;
        let front = app.element_checked("AXFocusedWindow").ok()?;
        // Fail closed (`None` -> `NO_FOCUS`) on any genuine AX error reading `AXFocusedUIElement` or its `AXRole`
        // so an unreadable password field or cross-window focus mismatch can never downgrade to `control: None`.
        let focused_el = app.element_checked("AXFocusedUIElement").ok()?;
        let el = match focused_el {
            None => None,
            Some(e) => match e.string_checked("AXRole") {
                Ok(Some(r)) if r == "AXWindow" || r == "AXApplication" => None,
                Ok(Some(_)) => Some(e),
                Ok(None) | Err(_) => return None,
            },
        };
        let Some(el) = el else {
            return Some(Focus { window: front?.window_facts()?, control: None });
        };
        let window = el.window_facts()?;
        let number = window.number;
        // the control's window must be the one macOS says has the keyboard; when the two disagree, where the key
        // would go cannot be told
        if front.is_some_and(|f| window_number(&f) != number) {
            return None;
        }
        let node = Ax(el.0.clone()).node_checked(0).ok()??;
        let place = self.place(&node.handle)?;
        Some(Focus { window, control: Some((node, place)) })
    }

    fn front(&self) -> Option<i32> {
        // the system-wide element's focused application (`kAXFocusedApplicationAttribute`), and its process
        // (`AXUIElementGetPid`): the app the person was typing in when they pressed the snapshot's key, since a Carbon hot
        // key does not bring Manut AI to the front
        let sys = Ax::created(unsafe { AXUIElementCreateSystemWide() })?;
        let app = sys.element("AXFocusedApplication")?;
        let mut pid: i32 = 0;
        let err = unsafe { AXUIElementGetPid(app.ptr(), &mut pid) };
        (err == 0 && pid > 0).then_some(pid)
    }

    fn press(&self, handle: &Handle) -> Result<(), String> {
        let el = ax(handle).ok_or("not a control of this Mac")?;
        let err = unsafe { AXUIElementPerformAction(el.ptr(), CFString::new("AXPress").as_concrete_TypeRef()) };
        if err == 0 { Ok(()) } else { Err(ax_error(err, "the click")) }
    }

    fn set_value(&self, handle: &Handle, text: &str) -> Result<(), String> {
        let el = ax(handle).ok_or("not a control of this Mac")?;
        let v = CFString::new(text);
        let err = unsafe { AXUIElementSetAttributeValue(el.ptr(), CFString::new("AXValue").as_concrete_TypeRef(), v.as_CFTypeRef()) };
        if err == 0 { Ok(()) } else { Err(ax_error(err, "the typing")) }
    }

    /// Appends `text` at the end of `handle` via `AXSelectedTextRange` (UTF-16 units) + `AXSelectedText` ONLY
    /// (adapted from Freefall's `Executor.swift::axType` step 1; never falls back to overwriting `AXValue`). Both
    /// attributes must be settable, the live value must still equal `expected_before` (and match `AXNumberOfCharacters`
    /// when exposed), and the person's prior selection is always put back afterwards.
    fn type_text(&self, handle: &Handle, _pid: i32, expected_before: &str, text: &str) -> Result<(), String> {
        let el = ax(handle).ok_or("not a control of this Mac")?;
        if !el.is_settable("AXSelectedTextRange") || !el.is_settable("AXSelectedText") {
            return Err(INSERT_NOT_SETTABLE.into());
        }
        let existing = el.string("AXValue").ok_or("Computer use could not read the field's current text before appending.")?;
        if existing != expected_before {
            return Err(APPEND_HELD_CHANGED.into());
        }
        let end_utf16 = existing.encode_utf16().count();
        if let Some(num_chars) = el
            .attr("AXNumberOfCharacters")
            .and_then(|v| v.downcast::<CFNumber>())
            .and_then(|n| n.to_i64())
        {
            if usize::try_from(num_chars).ok() != Some(end_utf16) {
                return Err(INSERT_NOT_SETTABLE.into());
            }
        }
        let saved = el.selected_range();
        struct RestoreSelection<'a> {
            el: &'a Ax,
            saved: Option<CFRange>,
        }
        impl Drop for RestoreSelection<'_> {
            fn drop(&mut self) {
                if let Some(r) = self.saved {
                    let _ = self.el.set_selected_range(r);
                }
            }
        }
        let _restore = RestoreSelection { el, saved };

        let end_range = CFRange {
            location: isize::try_from(end_utf16).map_err(|_| "the field is too long to append to")?,
            length: 0,
        };
        el.set_selected_range(end_range).map_err(|err| ax_error(err, "moving the caret to the end"))?;
        // Verify the caret actually moved to the UTF-16 end so we never overwrite a selection or insert mid-text.
        if el.selected_range() != Some(end_range) {
            return Err(INSERT_NOT_SETTABLE.into());
        }
        let v = CFString::new(text);
        let err = unsafe { AXUIElementSetAttributeValue(el.ptr(), CFString::new("AXSelectedText").as_concrete_TypeRef(), v.as_CFTypeRef()) };
        if err == 0 { Ok(()) } else { Err(ax_error(err, "appending text")) }
    }

    fn scroll(&self, _pid: i32, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> {
        let pos = CGPoint { x, y };
        // Position the pointer at the target point with a tagged move event so the scroll lands inside the target pane.
        let mv = unsafe { CGEventCreateMouseEvent(std::ptr::null(), CG_MOUSE_MOVED, pos, 0) };
        if !mv.is_null() {
            unsafe {
                CGEventSetIntegerValueField(mv, EVENT_SOURCE_USER_DATA, EVENT_TAG);
                CGEventPost(HID_EVENT_TAP, mv);
                CFRelease(mv);
            }
        }
        // In CoreGraphics, positive wheel1 scrolls UP and negative wheel1 scrolls DOWN; negate our `dy`/`dx`.
        let ev = unsafe { CGEventCreateScrollWheelEvent2(std::ptr::null(), CG_SCROLL_UNIT_LINE, 2, -dy, -dx, 0) };
        if ev.is_null() {
            return Err("macOS could not make the scroll event".into());
        }
        unsafe {
            CGEventSetLocation(ev, pos);
            CGEventSetIntegerValueField(ev, EVENT_SOURCE_USER_DATA, EVENT_TAG);
            CGEventPost(HID_EVENT_TAP, ev);
            CFRelease(ev);
        }
        Ok(())
    }

    fn click_at(&self, _pid: i32, x: f64, y: f64) -> Result<(), String> {
        let pos = CGPoint { x, y };
        let mv = unsafe { CGEventCreateMouseEvent(std::ptr::null(), CG_MOUSE_MOVED, pos, 0) };
        if !mv.is_null() {
            unsafe {
                CGEventSetIntegerValueField(mv, EVENT_SOURCE_USER_DATA, EVENT_TAG);
                CGEventPost(HID_EVENT_TAP, mv);
                CFRelease(mv);
            }
        }
        let down = unsafe { CGEventCreateMouseEvent(std::ptr::null(), CG_LEFT_MOUSE_DOWN, pos, 0) };
        if down.is_null() {
            return Err("macOS could not make the mouse click".into());
        }
        self.held.lock().unwrap_or_else(|e| e.into_inner()).buttons.push((0, pos));
        unsafe {
            CGEventSetIntegerValueField(down, EVENT_SOURCE_USER_DATA, EVENT_TAG);
            CGEventPost(HID_EVENT_TAP, down);
            CFRelease(down);
        }
        let up = unsafe { CGEventCreateMouseEvent(std::ptr::null(), CG_LEFT_MOUSE_UP, pos, 0) };
        if up.is_null() {
            // Keep button 0 tracked in `held.buttons` so Stop / release_held can release it.
            return Err(format!("macOS could not release the mouse button, so it may still be held. {}", super::stop::UNCLEAR_GUIDANCE));
        }
        unsafe {
            CGEventSetIntegerValueField(up, EVENT_SOURCE_USER_DATA, EVENT_TAG);
            CGEventPost(HID_EVENT_TAP, up);
            CFRelease(up);
        }
        self.held.lock().unwrap_or_else(|e| e.into_inner()).buttons.retain(|(b, _)| *b != 0);
        Ok(())
    }

    fn keyboard(&self) -> Result<Keyboard, String> {
        on_main(read_keyboard).flatten().ok_or_else(|| "macOS did not say which keyboard layout is in use, so no key is pressed.".into())
    }

    fn key(&self, pid: i32, chord: &Chord, code: u16) -> Result<(), String> {
        // Defense in depth at the Mac event boundary: never post a key unless the target app is currently active,
        // never post into a terminal emulator or a focused password field, and always use `CGEventPostToPid` (never
        // `CGEventPost`, which targets whichever app happens to be active).
        if self.front() != Some(pid) {
            return Err("Another app is in front now, so the key was not pressed. Look again and ask again.".into());
        }
        let path = path_of(pid);
        let bundle = bundle_of(pid, &path);
        if super::room::is_key_refused_terminal(&bundle, &path) {
            return Err("Computer use never sends keys or paste shortcuts to terminal apps; use Manut AI's terminal tool instead.".into());
        }
        let Some(focus) = self.focus(pid) else {
            return Err(NO_FOCUS.into());
        };
        if focus.control.as_ref().is_some_and(|(n, _)| super::room::Room::tidy(n.clone()).secure()) {
            return Err("The keyboard is in a password field, and computer use never types into one.".into());
        }
        for down in [true, false] {
            let e = unsafe { CGEventCreateKeyboardEvent(std::ptr::null(), code, down) };
            if e.is_null() {
                if !down {
                    // Key-down was already posted: keep (pid, code) in `held.keys` so Stop / release_held can still
                    // release it, and tell the caller the outcome is unclear.
                    return Err(format!("macOS could not release the key press, so the key may still be held. {}", super::stop::UNCLEAR_GUIDANCE));
                }
                return Err("macOS could not make the key press".into());
            }
            if down {
                self.held.lock().unwrap_or_else(|e| e.into_inner()).keys.push((pid, code));
            }
            unsafe {
                CGEventSetFlags(e, chord.flags());
                // Tag every event Manut AI posts so the input monitor never mistakes our own keys (including Esc) for
                // the person's.
                CGEventSetIntegerValueField(e, EVENT_SOURCE_USER_DATA, EVENT_TAG);
                CGEventPostToPid(pid, e);
                CFRelease(e);
            }
            if !down {
                self.held.lock().unwrap_or_else(|e| e.into_inner()).keys.retain(|k| *k != (pid, code));
            }
        }
        Ok(())
    }

    fn activate(&self, pid: i32) -> Result<(), String> {
        let app = objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
            .ok_or("the app cannot be reached")?;
        // Cooperative activation only (empty options, NEVER the deprecated ActivateIgnoringOtherApps): on macOS 14+,
        // `activateFromApplication:options:` explicitly names Manut AI as the yielding app so a third app can never be
        // stolen on a race; on older macOS, `activateWithOptions(empty)` is strictly cooperative.
        let opts = objc2_app_kit::NSApplicationActivationOptions::empty();
        let can_from: objc2::runtime::Bool =
            unsafe { objc2::msg_send![&*app, respondsToSelector: objc2::sel!(activateFromApplication:options:)] };
        let ok = if can_from.as_bool() {
            let current = objc2_app_kit::NSRunningApplication::currentApplication();
            app.activateFromApplication_options(&current, opts)
        } else {
            app.activateWithOptions(opts)
        };
        if ok {
            Ok(())
        } else {
            Err("macOS did not bring the app to the front.".into())
        }
    }

    fn menu_item_shortcut(&self, pid: i32, path: &[String]) -> Option<MenuShortcut> {
        if path.len() < 2 {
            return None;
        }
        let app = Mac::app(pid)?;
        let mut here = app.element("AXMenuBar")?;
        let mut enabled = true;
        for (i, title) in path.iter().enumerate() {
            let item = here
                .elements("AXChildren")
                .into_iter()
                .find(|c| c.string("AXTitle").is_some_and(|t| clean(&t).trim() == title.trim()))?;
            enabled = enabled && item.boolean("AXEnabled") != Some(false);
            if i + 1 == path.len() {
                let cmd_char = item.string("AXMenuItemCmdChar").filter(|s| !s.is_empty());
                let virtual_key = item
                    .attr("AXMenuItemCmdVirtualKey")
                    .and_then(|v| v.downcast::<CFNumber>())
                    .and_then(|n| n.to_i64())
                    .and_then(|n| u16::try_from(n).ok());
                let modifiers = item
                    .attr("AXMenuItemCmdModifiers")
                    .and_then(|v| v.downcast::<CFNumber>())
                    .and_then(|n| n.to_i64())
                    .and_then(|n| u32::try_from(n).ok())
                    .unwrap_or(0);
                return Some(MenuShortcut {
                    path: path.iter().map(|s| clean(s).trim().to_string()).collect(),
                    enabled,
                    cmd_char,
                    virtual_key,
                    modifiers,
                });
            }
            here = item.elements("AXChildren").into_iter().next()?;
        }
        None
    }

    fn menu_shortcuts(&self, pid: i32) -> (Vec<MenuShortcut>, bool) {
        const MAX_MENU_ITEMS: usize = 500;
        const MAX_MENU_SCANNED: usize = 2_000;
        let Some(app) = Mac::app(pid) else { return (Vec::new(), true) };
        let bar = match app.element_checked("AXMenuBar") {
            Ok(Some(bar)) => bar,
            // App genuinely has no menu bar (`kAXErrorAttributeUnsupported` / `kAXErrorNoValue`).
            Ok(None) => return (Vec::new(), false),
            // Busy/unreadable menu bar: fail closed as truncated so modified shortcuts never bypass menu safety checks.
            Err(_) => return (Vec::new(), true),
        };
        let mut out = Vec::new();
        let mut visited = 0usize;
        let mut scanned = 0usize;
        let mut truncated = false;

        fn walk(
            menu: &Ax,
            prefix: &[String],
            parent_enabled: bool,
            out: &mut Vec<MenuShortcut>,
            visited: &mut usize,
            scanned: &mut usize,
            truncated: &mut bool,
        ) {
            let children = match menu.elements_checked("AXChildren") {
                Ok(c) => c,
                Err(_) => {
                    *truncated = true;
                    return;
                }
            };
            for item in children {
                if *scanned >= MAX_MENU_SCANNED {
                    *truncated = true;
                    return;
                }
                *scanned += 1;
                let title = match item.string_checked("AXTitle") {
                    Ok(Some(t)) => clean(&t).trim().to_string(),
                    Ok(None) => String::new(),
                    Err(_) => {
                        *truncated = true;
                        continue;
                    }
                };
                // Do not count empty separator lines against the named-item cap (bounded by `MAX_MENU_SCANNED`).
                if title.is_empty() {
                    continue;
                }
                if *visited >= MAX_MENU_ITEMS {
                    *truncated = true;
                    return;
                }
                *visited += 1;
                let item_enabled = match item.attr_checked("AXEnabled") {
                    Ok(None) => parent_enabled,
                    Ok(Some(v)) => match v.downcast::<CFBoolean>() {
                        Some(b) => parent_enabled && bool::from(b),
                        None => {
                            *truncated = true;
                            parent_enabled
                        }
                    },
                    Err(_) => {
                        *truncated = true;
                        parent_enabled
                    }
                };
                let mut path = prefix.to_vec();
                path.push(title);
                let sub_children = match item.elements_checked("AXChildren") {
                    Ok(c) => c,
                    Err(_) => {
                        *truncated = true;
                        continue;
                    }
                };
                if let Some(submenu) = sub_children.into_iter().next() {
                    if path.len() < MENU_DEPTH {
                        walk(&submenu, &path, item_enabled, out, visited, scanned, truncated);
                    } else {
                        // A submenu exists deeper than `MENU_DEPTH`: mark truncated instead of treating it as a leaf.
                        *truncated = true;
                    }
                } else {
                    let cmd_char = match item.string_checked("AXMenuItemCmdChar") {
                        Ok(opt) => opt.filter(|s| !s.is_empty()),
                        Err(_) => {
                            *truncated = true;
                            continue;
                        }
                    };
                    let virtual_key = match item.attr_checked("AXMenuItemCmdVirtualKey") {
                        Ok(None) => None,
                        Ok(Some(v)) => {
                            let parsed = v
                                .downcast::<CFNumber>()
                                .and_then(|n| n.to_i64())
                                .and_then(|n| u16::try_from(n).ok());
                            if parsed.is_none() {
                                *truncated = true;
                                continue;
                            }
                            parsed
                        }
                        Err(_) => {
                            *truncated = true;
                            continue;
                        }
                    };
                    let modifiers = match item.attr_checked("AXMenuItemCmdModifiers") {
                        Ok(None) => 0,
                        Ok(Some(v)) => {
                            let Some(parsed) = v
                                .downcast::<CFNumber>()
                                .and_then(|n| n.to_i64())
                                .and_then(|n| u32::try_from(n).ok())
                            else {
                                *truncated = true;
                                continue;
                            };
                            parsed
                        }
                        Err(_) => {
                            *truncated = true;
                            continue;
                        }
                    };
                    out.push(MenuShortcut { path, enabled: item_enabled, cmd_char, virtual_key, modifiers });
                }
            }
        }

        let bar_items = match bar.elements_checked("AXChildren") {
            Ok(c) => c,
            Err(_) => return (out, true),
        };
        for bar_item in bar_items {
            // Walk the Apple menu too so `room.rs` refuses any shortcut bound to an Apple menu item instead of
            // falling through to `Target::Key`.
            let top_title = match bar_item.string_checked("AXTitle") {
                Ok(Some(t)) => clean(&t).trim().to_string(),
                Ok(None) => String::new(),
                Err(_) => {
                    truncated = true;
                    continue;
                }
            };
            if top_title.is_empty() {
                continue;
            }
            let top_enabled = match bar_item.attr_checked("AXEnabled") {
                Ok(None) => true,
                Ok(Some(v)) => match v.downcast::<CFBoolean>() {
                    Some(b) => bool::from(b),
                    None => {
                        truncated = true;
                        true
                    }
                },
                Err(_) => {
                    truncated = true;
                    true
                }
            };
            match bar_item.elements_checked("AXChildren") {
                Ok(children) => {
                    if let Some(menu) = children.into_iter().next() {
                        walk(&menu, &[top_title], top_enabled, &mut out, &mut visited, &mut scanned, &mut truncated);
                    }
                }
                Err(_) => {
                    truncated = true;
                }
            }
        }
        (out, truncated)
    }

    fn release_held(&self) {
        let (keys, buttons) = {
            let mut h = self.held.lock().unwrap_or_else(|e| e.into_inner());
            (std::mem::take(&mut h.keys), std::mem::take(&mut h.buttons))
        };
        for (pid, code) in keys {
            let e = unsafe { CGEventCreateKeyboardEvent(std::ptr::null(), code, false) };
            if !e.is_null() {
                unsafe {
                    CGEventSetFlags(e, 0);
                    CGEventSetIntegerValueField(e, EVENT_SOURCE_USER_DATA, EVENT_TAG);
                    CGEventPostToPid(pid, e);
                    CFRelease(e);
                }
            }
            // Also post key-up for standard modifier keys to that process so no modifier stays stuck.
            for mcode in MODIFIER_KEY_CODES {
                let m = unsafe { CGEventCreateKeyboardEvent(std::ptr::null(), mcode, false) };
                if !m.is_null() {
                    unsafe {
                        CGEventSetFlags(m, 0);
                        CGEventSetIntegerValueField(m, EVENT_SOURCE_USER_DATA, EVENT_TAG);
                        CGEventPostToPid(pid, m);
                        CFRelease(m);
                    }
                }
            }
        }
        for (button, pos) in buttons {
            let mouse_type = match button {
                1 => CG_RIGHT_MOUSE_UP,
                2 => CG_OTHER_MOUSE_UP,
                _ => CG_LEFT_MOUSE_UP,
            };
            let e = unsafe { CGEventCreateMouseEvent(std::ptr::null(), mouse_type, pos, button) };
            if !e.is_null() {
                unsafe {
                    CGEventSetIntegerValueField(e, EVENT_SOURCE_USER_DATA, EVENT_TAG);
                    CGEventPost(HID_EVENT_TAP, e);
                    CFRelease(e);
                }
            }
        }
    }

    fn menu(&self, pid: i32, path: &[String]) -> Result<(), String> {
        let app = Mac::app(pid).ok_or("the app cannot be reached")?;
        let mut here = app.element("AXMenuBar").ok_or("the app has no menu bar")?;
        for (i, title) in path.iter().enumerate() {
            let item = here
                .elements("AXChildren")
                .into_iter()
                // a menu's title as the card showed it: without invisible format characters
                .find(|c| c.string("AXTitle").is_some_and(|t| clean(&t).trim() == title.trim()))
                .ok_or_else(|| format!("There is no menu item “{title}” there, so nothing was chosen."))?;
            if i + 1 == path.len() {
                if item.boolean("AXEnabled") == Some(false) {
                    return Err(format!("“{title}” is greyed out, so nothing was chosen."));
                }
                let err = unsafe { AXUIElementPerformAction(item.ptr(), CFString::new("AXPress").as_concrete_TypeRef()) };
                return if err == 0 { Ok(()) } else { Err(ax_error(err, "choosing the menu item")) };
            }
            // a menu bar item or a submenu's item holds its menu as its one child
            here = item.elements("AXChildren").into_iter().next().ok_or_else(|| format!("“{title}” has no menu under it."))?;
        }
        Err("No menu item was named.".into())
    }
}

/// Callback invoked on observed user input: `(kind, tag, timestamp_s, event_pid, event_window)`.
pub type InputCallback = Arc<dyn Fn(UserEventKind, i64, f64, Option<i32>, Option<u32>) + Send + Sync>;

/// Observes user keyboard and mouse input on macOS through AppKit's `NSEvent` monitors
/// (`addGlobalMonitorForEventsMatchingMask:handler:` and `addLocalMonitorForEventsMatchingMask:handler:`), which use the
/// existing Accessibility permission (`AXIsProcessTrusted`) and never add Input Monitoring.
///
/// Installed on the main thread only while at least one computer-use chat is attached and Accessibility is granted, and
/// removed when the last chat detaches.
pub struct InputMonitor {
    /// Opaque `NSEvent` monitor handles as raw addresses so they can be removed on the main thread on Drop.
    handles: Arc<Mutex<Vec<usize>>>,
    /// Keeps the Objective-C blocks alive until `removeMonitor:` runs.
    _blocks: Arc<Mutex<Vec<Box<dyn std::any::Any + Send>>>>,
}

/// `NSEventType` -> `UserEventKind` mapping (`AppKit/NSEvent.h`).
fn classify_nsevent(ty: usize, key_code: u16, flags: u64) -> Option<UserEventKind> {
    match ty {
        1 | 3 | 25 => Some(UserEventKind::MouseDown),
        2 | 4 | 26 => Some(UserEventKind::MouseUp),
        5 => Some(UserEventKind::MouseMove),
        10 => Some(UserEventKind::KeyDown { escape: key_code == ESCAPE_KEY_CODE }),
        11 => Some(UserEventKind::KeyUp),
        12 => Some(UserEventKind::FlagsChanged { flags: Some(flags & NS_MODIFIER_MASK) }),
        22 => Some(UserEventKind::Scroll),
        _ => None,
    }
}

/// Resolves the window number for an `NSEvent`: prefers a positive `windowNumber`, falling back to `CGEvent`'s
/// window-under-pointer fields for global mouse/scroll events whose `NSEvent.windowNumber` is 0.
fn resolve_event_window(ns_window: isize, cg_handle_window: i64, cg_under_window: i64) -> Option<u32> {
    u32::try_from(ns_window)
        .ok()
        .filter(|&n| n > 0)
        .or_else(|| u32::try_from(cg_handle_window).ok().filter(|&n| n > 0))
        .or_else(|| u32::try_from(cg_under_window).ok().filter(|&n| n > 0))
}

fn global_monitor_enabled_from(val: Option<&str>) -> bool {
    val == Some("1")
}

/// Global `NSEvent` monitoring across other apps stays off by default until real-Mac verification (owner check 19 in
/// `docs/computer-use.md`) confirms macOS does not prompt for Input Monitoring when only Accessibility is granted.
/// Set `MANUT_COMPUTER_GLOBAL_MONITOR=1` when running owner check 19; the in-process local monitor always runs safely.
fn global_monitor_enabled() -> bool {
    let v = std::env::var("MANUT_COMPUTER_GLOBAL_MONITOR").ok();
    global_monitor_enabled_from(v.as_deref())
}

/// Non-blocking read of the frontmost app's pid on the main thread through `NSWorkspace`.
unsafe fn frontmost_pid() -> Option<i32> {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let ws: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
    if ws.is_null() {
        return None;
    }
    let app: *mut AnyObject = msg_send![ws, frontmostApplication];
    if app.is_null() {
        return None;
    }
    let pid: i32 = msg_send![app, processIdentifier];
    (pid > 0).then_some(pid)
}

unsafe fn dispatch_nsevent(ev: &objc2::runtime::AnyObject, local: bool, holds_pointer: &AtomicBool, cb: &InputCallback) {
    use objc2::msg_send;
    let ty: usize = msg_send![ev, type];
    // Fast-path: ignore MouseMove with one relaxed atomic load when Manut does not hold the real OS pointer, avoiding
    // any ObjC/mutex work on the main thread during normal cursor movement.
    if ty == 5 && !holds_pointer.load(Ordering::Relaxed) {
        return;
    }
    let key_code: u16 = if ty == 10 || ty == 11 { msg_send![ev, keyCode] } else { 0 };
    let flags: u64 = if ty == 12 {
        let f: usize = msg_send![ev, modifierFlags];
        f as u64
    } else {
        0
    };
    let Some(kind) = classify_nsevent(ty, key_code, flags) else { return };
    let cg: CGEventRef = msg_send![ev, CGEvent];
    let tag = if !cg.is_null() { CGEventGetIntegerValueField(cg, EVENT_SOURCE_USER_DATA) } else { 0 };
    let t: f64 = msg_send![ev, timestamp];
    let win_num: isize = msg_send![ev, windowNumber];
    let is_pointer_event = matches!(kind, UserEventKind::MouseDown | UserEventKind::MouseUp | UserEventKind::MouseMove | UserEventKind::Scroll);
    let (cg_handle_win, cg_under_win) = if win_num <= 0 && is_pointer_event && !cg.is_null() {
        (CGEventGetIntegerValueField(cg, MOUSE_EVENT_WINDOW_UNDER_POINTER_CAN_HANDLE), CGEventGetIntegerValueField(cg, MOUSE_EVENT_WINDOW_UNDER_POINTER))
    } else {
        (0, 0)
    };
    let event_window = resolve_event_window(win_num, cg_handle_win, cg_under_win);
    // For global mouse/scroll events where CGEvent gave us the exact window under the pointer, do not fall back to
    // frontmost_pid() (which may still be another app on a click into a background worked window).
    let event_pid = if local {
        Some(std::process::id() as i32)
    } else if is_pointer_event && event_window.is_some() {
        None
    } else {
        frontmost_pid()
    };
    cb(kind, tag, t, event_pid, event_window);
}

impl InputMonitor {
    /// Installs the in-process local `NSEvent` monitor (for Esc twice inside Manut AI's own windows) and, when enabled
    /// for real-Mac verification (`MANUT_COMPUTER_GLOBAL_MONITOR=1`), the global `NSEvent` monitor for other apps.
    /// Returns `None` if Accessibility is not granted.
    pub fn start(holds_pointer: Arc<AtomicBool>, cb: InputCallback) -> Option<InputMonitor> {
        if !accessibility_granted() {
            return None;
        }
        let handles: Arc<Mutex<Vec<usize>>> = Arc::new(Mutex::new(Vec::new()));
        let blocks: Arc<Mutex<Vec<Box<dyn std::any::Any + Send>>>> = Arc::new(Mutex::new(Vec::new()));
        let h_install = handles.clone();
        let b_install = blocks.clone();
        let install_global = global_monitor_enabled();
        struct InstallJob {
            holds_pointer: Arc<AtomicBool>,
            cb: InputCallback,
            install_global: bool,
            handles: Arc<Mutex<Vec<usize>>>,
            blocks: Arc<Mutex<Vec<Box<dyn std::any::Any + Send>>>>,
        }
        extern "C" fn install_on_main(ctx: *mut c_void) {
            use block2::RcBlock;
            use objc2::runtime::AnyObject;
            use objc2::{class, msg_send};
            use std::ptr::NonNull;
            // SAFETY: `ctx` was created by `Box::into_raw` below and runs once on the main queue.
            let job = unsafe { Box::from_raw(ctx as *mut InstallJob) };
            let mut hs = job.handles.lock().unwrap_or_else(|e| e.into_inner());
            let mut bs = job.blocks.lock().unwrap_or_else(|e| e.into_inner());
            struct SendBlock<T>(T);
            // SAFETY: monitor blocks are only dropped after `removeMonitor:` on the main queue.
            unsafe impl<T> Send for SendBlock<T> {}
            if job.install_global {
                let cb_global = job.cb.clone();
                let hp_global = job.holds_pointer.clone();
                let global_block = RcBlock::new(move |ev: NonNull<AnyObject>| {
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        // SAFETY: AppKit passes a valid NSEvent pointer for the duration of the handler.
                        unsafe { dispatch_nsevent(ev.as_ref(), false, &hp_global, &cb_global) };
                    }));
                });
                let g_ptr: *mut AnyObject = unsafe {
                    msg_send![class!(NSEvent), addGlobalMonitorForEventsMatchingMask: GLOBAL_MONITOR_MASK, handler: &*global_block]
                };
                if !g_ptr.is_null() {
                    hs.push(g_ptr as usize);
                }
                bs.push(Box::new(SendBlock(global_block)));
            }
            let cb_local = job.cb;
            let hp_local = job.holds_pointer;
            let local_block = RcBlock::new(move |ev: NonNull<AnyObject>| -> *mut AnyObject {
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    unsafe { dispatch_nsevent(ev.as_ref(), true, &hp_local, &cb_local) };
                }));
                ev.as_ptr()
            });
            let l_ptr: *mut AnyObject = unsafe {
                msg_send![class!(NSEvent), addLocalMonitorForEventsMatchingMask: LOCAL_MONITOR_MASK, handler: &*local_block]
            };
            if !l_ptr.is_null() {
                hs.push(l_ptr as usize);
            }
            bs.push(Box::new(SendBlock(local_block)));
        }
        let ctx = Box::into_raw(Box::new(InstallJob { holds_pointer, cb, install_global, handles: h_install, blocks: b_install })) as *mut c_void;
        if unsafe { libc::pthread_main_np() } == 1 {
            install_on_main(ctx);
        } else {
            unsafe { dispatch_async_f(&_dispatch_main_q, ctx, install_on_main) };
        }
        Some(InputMonitor { handles, _blocks: blocks })
    }
}

impl Drop for InputMonitor {
    fn drop(&mut self) {
        struct RemoveJob {
            handles: Arc<Mutex<Vec<usize>>>,
            blocks: Arc<Mutex<Vec<Box<dyn std::any::Any + Send>>>>,
        }
        extern "C" fn remove_on_main(ctx: *mut c_void) {
            use objc2::runtime::AnyObject;
            use objc2::{class, msg_send};
            let job = unsafe { Box::from_raw(ctx as *mut RemoveJob) };
            let ptrs = std::mem::take(&mut *job.handles.lock().unwrap_or_else(|e| e.into_inner()));
            for addr in ptrs {
                let ptr = addr as *mut AnyObject;
                if !ptr.is_null() {
                    let _: () = unsafe { msg_send![class!(NSEvent), removeMonitor: ptr] };
                }
            }
            job.blocks.lock().unwrap_or_else(|e| e.into_inner()).clear();
        }
        let ctx = Box::into_raw(Box::new(RemoveJob { handles: self.handles.clone(), blocks: self._blocks.clone() })) as *mut c_void;
        if unsafe { libc::pthread_main_np() } == 1 {
            remove_on_main(ctx);
        } else {
            unsafe { dispatch_async_f(&_dispatch_main_q, ctx, remove_on_main) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// macOS's own prompts are not all apps: SecurityAgent (a password prompt) and the Touch ID and password prompt
    /// (`coreautha`) are `.bundle`s, and their bundle identifiers are what the refused list names.
    #[test]
    fn a_prompt_in_any_kind_of_bundle_reads_its_bundle_identifier() {
        let d = std::env::temp_dir().join(format!("mc-bundle-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for (bundle, exe, id) in [("SecurityAgent.bundle", "SecurityAgent", "com.apple.SecurityAgent"), ("coreautha.bundle", "coreautha", "com.apple.LocalAuthentication.UIAgent"), ("TextEdit.app", "TextEdit", "com.apple.TextEdit"), ("Helper.xpc", "Helper", "com.example.helper"), ("งาน.app", "App", "com.example.thai"), ("日本語.app", "App", "com.example.ja")] {
            let root = d.join(bundle).join("Contents");
            std::fs::create_dir_all(root.join("MacOS")).unwrap();
            std::fs::write(root.join("Info.plist"), format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict><key>CFBundleIdentifier</key><string>{id}</string></dict></plist>")).unwrap();
            assert_eq!(bundle_in(&root.join("MacOS").join(exe).to_string_lossy()), id, "{bundle}");
        }
        // a program in no bundle, a leading-dot folder, or a single non-ASCII name without an extension has none and never panics
        assert_eq!(bundle_in("/usr/bin/python3"), "");
        assert_eq!(bundle_in("/Applications/.app/Contents/MacOS/app"), "");
        assert_eq!(bundle_in("/Applications/งาน/Contents/MacOS/app"), "");
        let _ = std::fs::remove_dir_all(&d);
        // and on this Mac, the two prompts' own bundles, as macOS ships them (read from their Info.plist, nothing run)
        for (path, id) in [
            ("/System/Library/Frameworks/Security.framework/Versions/A/MachServices/SecurityAgent.bundle/Contents/MacOS/SecurityAgent", "com.apple.SecurityAgent"),
            ("/System/Library/Frameworks/LocalAuthentication.framework/Support/coreautha.bundle/Contents/MacOS/coreautha", "com.apple.LocalAuthentication.UIAgent"),
        ] {
            if std::path::Path::new(path).exists() {
                assert_eq!(bundle_in(path), id);
            }
        }
    }

    /// The stand-in layouts are this Mac's own: each is read again here through the calls the desk uses, from the
    /// layouts macOS ships (read only: nothing is typed, posted or switched), and the layout in use reads whole. A test
    /// is not a UI application, so the header lets it call these off the main thread, one thread at a time.
    #[test]
    fn the_stand_in_layouts_are_the_ones_this_mac_reads() {
        use crate::computer::stand::{DVORAK, DVORAK_QWERTY_CMD, FRENCH, THAI, US};
        extern "C" {
            static kTISPropertyInputSourceID: CFStringRef;
        }
        let tables: [(&str, &[(u16, Option<char>, Option<char>)]); 5] = [
            ("com.apple.keylayout.US", &US),
            ("com.apple.keylayout.French", &FRENCH),
            ("com.apple.keylayout.Dvorak", &DVORAK),
            ("com.apple.keylayout.DVORAK-QWERTYCMD", &DVORAK_QWERTY_CMD),
            ("com.apple.keylayout.Thai", &THAI),
        ];
        for (id, table) in tables {
            let key = unsafe { CFString::wrap_under_get_rule(kTISPropertyInputSourceID) };
            let filter = CFDictionary::from_CFType_pairs(&[(key, CFString::new(id).as_CFType())]);
            let list = unsafe { TISCreateInputSourceList(filter.as_concrete_TypeRef(), 1) };
            assert!(!list.is_null(), "{id}");
            let list: CFArray = unsafe { CFArray::wrap_under_create_rule(list) };
            let source = *list.iter().next().unwrap_or_else(|| panic!("{id} is not installed"));
            assert_eq!(layout_of(source).unwrap().keys, table, "{id}");
        }
        let kb = read_keyboard().expect("the layout in use");
        assert_eq!(kb.current.keys.len(), char_codes().count());
        assert!(!kb.current.name.is_empty());
    }

    /// macOS's own shortcuts, read as the snapshot's key is checked against them (snap.rs): this Mac's are read by the
    /// same call, which asks nothing, and come as key codes with Carbon's modifier bits (on this Mac on 27 Nov 2026,
    /// 234 of them, ⌘⇧3 as key 20 with 768 among those turned on). A test is not a UI application, so it calls the read
    /// itself, off the main thread, one thread at a time.
    #[test]
    fn this_macs_own_shortcuts_are_read_without_asking() {
        let keys = read_symbolic_hot_keys();
        assert!(!keys.is_empty(), "macOS turns some on by default (Spotlight, the screenshots)");
        assert!(keys.iter().all(|(_, mods)| *mods < 1 << 24), "{keys:?}");
    }

    #[test]
    fn classifies_nsevent_types_and_monitor_masks_accurately() {
        assert_eq!(classify_nsevent(1, 0, 0), Some(UserEventKind::MouseDown));
        assert_eq!(classify_nsevent(3, 0, 0), Some(UserEventKind::MouseDown));
        assert_eq!(classify_nsevent(25, 0, 0), Some(UserEventKind::MouseDown));
        assert_eq!(classify_nsevent(2, 0, 0), Some(UserEventKind::MouseUp));
        assert_eq!(classify_nsevent(5, 0, 0), Some(UserEventKind::MouseMove));
        assert_eq!(classify_nsevent(10, ESCAPE_KEY_CODE, 0), Some(UserEventKind::KeyDown { escape: true }));
        assert_eq!(classify_nsevent(10, 0, 0), Some(UserEventKind::KeyDown { escape: false }));
        assert_eq!(classify_nsevent(11, 0, 0), Some(UserEventKind::KeyUp));
        assert_eq!(classify_nsevent(12, 0, NS_MODIFIER_MASK | 0xFF), Some(UserEventKind::FlagsChanged { flags: Some(NS_MODIFIER_MASK) }));
        assert_eq!(classify_nsevent(22, 0, 0), Some(UserEventKind::Scroll));
        assert_eq!(classify_nsevent(99, 0, 0), None);
        // Every subscribed bit maps cleanly to a known event type.
        for bit in [1u64, 3, 5, 10, 12, 22, 25] {
            assert_ne!(GLOBAL_MONITOR_MASK & (1 << bit), 0, "missing bit {bit}");
        }
        assert_eq!(LOCAL_MONITOR_MASK, 1 << 10);
    }

    #[test]
    fn resolves_window_under_pointer_when_nsevent_window_number_is_zero() {
        assert_eq!(resolve_event_window(42, 99, 77), Some(42));
        assert_eq!(resolve_event_window(0, 99, 77), Some(99));
        assert_eq!(resolve_event_window(-1, 0, 77), Some(77));
        assert_eq!(resolve_event_window(0, 0, 0), None);
        assert_eq!(resolve_event_window(0, -5, -1), None);
    }

    #[test]
    fn global_input_monitor_stays_off_until_explicitly_enabled() {
        // Without MANUT_COMPUTER_GLOBAL_MONITOR=1, the unverified global monitor stays off so no user sees an
        // unexpected Input Monitoring prompt before real-Mac verification (owner check 19) passes.
        assert!(!global_monitor_enabled_from(None));
        assert!(!global_monitor_enabled_from(Some("0")));
        assert!(!global_monitor_enabled_from(Some("true")));
        assert!(global_monitor_enabled_from(Some("1")));
    }

    #[test]
    fn mac_key_tags_posted_events_and_keeps_held_key_on_keyup_failure() {
        let src = include_str!("mac.rs").split("#[cfg(test)]\nmod tests").next().unwrap();
        let start = src.rfind("fn key(&self, pid: i32").unwrap();
        let end = src[start..].find("fn activate(&self, pid: i32)").unwrap();
        let key_fn = &src[start..start + end];
        assert!(key_fn.contains("self.front() != Some(pid)"), "Mac::key must check target app is active before posting");
        assert!(key_fn.contains("CGEventPostToPid(pid, e)"), "Mac::key must post strictly via CGEventPostToPid");
        assert!(!key_fn.contains("CGEventPost("), "Mac::key must NEVER call CGEventPost");
        assert!(key_fn.contains("CGEventSetIntegerValueField(e, EVENT_SOURCE_USER_DATA, EVENT_TAG)"), "Mac::key must tag events");
        assert!(key_fn.contains("UNCLEAR_GUIDANCE"), "key-up creation failure must report unclear outcome");
        assert!(key_fn.contains("may still be held"), "key-up failure must warn key may remain held");
    }
}
