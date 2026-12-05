//! A navigation hook that knows the page from its frames, for any of the app's webviews.
//!
//! wry's own navigation hook (Tauri's `on_navigation`) is told only a navigation's address. On macOS WebKit asks the
//! WKWebView's navigation delegate about every navigation with a navigation action that names the frame it is for, and
//! wry's delegate passes only the address on. This module puts a delegate of its own in front of wry's: it asks a
//! [`Decide`] with the address and whether the page (the main frame) or one of its frames is moving, cancels what that
//! refuses, and hands everything else, and every other message wry's delegate takes, to wry's delegate as it came, which
//! then asks wry's hook as before. So the hook can only refuse more than wry's hook does, never let through what wry's
//! hook refuses.
//!
//! Lifted out of the outpost's browser (item 269), where it was first written for the outpost's guard, so the app's own
//! windows can hold the window to the app's pages and the frame beside a lane to loopback pages (lib.rs
//! `app_window_guard`, preview.rs `app_window_may_load_for`). Elsewhere than macOS it is not put in place, and wry's hook
//! alone judges.

use std::sync::Arc;
use tauri::Url;

/// What a navigation is for: the page itself (its main frame, or a new window), or one of the page's frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Navigating {
    Page,
    Frame,
}

/// Whether a navigation may go ahead: its address (none when WebKit's address could not be read as one, which a decision
/// should refuse) and what it is for. Asked on the main thread, once per navigation.
pub type Decide = Arc<dyn Fn(Option<&Url>, Navigating) -> bool + Send + Sync>;

/// The frames the hook keeps, newest last, each under an id of the registry's own, so a script can later be run in one of
/// them (the outpost's sign-in form inside a frame). Past `MAX_FRAMES` the oldest is let go of, and the registry then says
/// "evicted" for its id and not "unknown": a frame let go of for room is still in the page, so a sign-in step must not read
/// it as a frame that went (and fall back to the surrounding page, which has no account fields and would pass for done).
/// Kept on every hooked webview since the hook moved here from the outpost (item 269); only the outpost reads it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) struct FrameRegistry<T> {
    kept: Vec<(u64, T)>,
    next: u64,
}

/// What the registry knows of an id.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, PartialEq)]
pub(crate) enum Lookup<T> {
    Found(T),
    /// Kept once and let go of for room; the frame itself may still be in the page.
    Evicted,
    /// Never kept.
    Unknown,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl<T: Clone> FrameRegistry<T> {
    /// How many frames are kept, the newest: a sign-in page holds a few.
    const MAX_FRAMES: usize = 32;

    fn new() -> Self {
        Self { kept: Vec::new(), next: 1 }
    }

    fn keep(&mut self, frame: T) -> u64 {
        let id = self.next;
        self.next += 1;
        self.kept.push((id, frame));
        let over = self.kept.len().saturating_sub(Self::MAX_FRAMES);
        self.kept.drain(..over);
        id
    }

    fn ids(&self) -> Vec<u64> {
        self.kept.iter().map(|(id, _)| *id).collect()
    }

    fn lookup(&self, id: u64) -> Lookup<T> {
        match self.kept.iter().find(|(kept, _)| *kept == id) {
            Some((_, frame)) => Lookup::Found(frame.clone()),
            None if id >= 1 && id < self.next => Lookup::Evicted,
            None => Lookup::Unknown,
        }
    }
}

/// Puts the hook in front of the navigation delegate wry gave `window`'s webview, once per webview (macOS only).
pub fn install<R: tauri::Runtime>(webview: &tauri::Webview<R>, decide: Decide) {
    #[cfg(target_os = "macos")]
    {
        // SAFETY: Tauri runs the closure on the main thread, with the webview's WKWebView alive for the call.
        let _ = webview.with_webview(move |webview| unsafe { mac::install(webview.inner(), decide) });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, decide);
    }
}

/// The delegate itself. It lives as long as the webview: the webview's delegate property does not keep what it names, so
/// the hook is kept on the WKWebView itself (an associated object), and it holds wry's delegate weakly, so neither keeps
/// the other, or the webview, alive. wry keeps its own delegate for as long as the webview lives; should it be gone,
/// nothing is let through.
#[cfg(target_os = "macos")]
pub(crate) mod mac {
    use super::{Decide, Navigating};
    use block2::DynBlock;
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject, Sel};
    use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_web_kit::{
        WKDownload, WKFrameInfo, WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate,
        WKNavigationResponse, WKNavigationResponsePolicy, WKWebView,
    };
    use std::cell::RefCell;
    use std::ffi::c_void;
    use tauri::Url;

    pub struct Ivars {
        decide: Decide,
        wry: Weak<ProtocolObject<dyn WKNavigationDelegate>>,
        /// The frames the decision let load, newest last, each with an id of the hook's own. WebKit's frame info names its
        /// frame for as long as the frame is in the page, through its own navigations too; a frame navigating again is kept
        /// again, under a new id.
        frames: RefCell<super::FrameRegistry<Retained<WKFrameInfo>>>,
    }

    define_class!(
        // SAFETY: NSObject has no subclassing requirements, and the hook does not implement Drop.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Ivars]
        struct Hook;

        // SAFETY: NSObjectProtocol has no safety requirements.
        unsafe impl NSObjectProtocol for Hook {}

        // SAFETY: each method's signature is the protocol's, as wry's delegate declares it, and each handler is called
        // exactly once, by the hook or by wry's delegate.
        unsafe impl WKNavigationDelegate for Hook {
            #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
            fn decide(&self, webview: &WKWebView, action: &WKNavigationAction, handler: &DynBlock<dyn Fn(WKNavigationActionPolicy)>) {
                // SAFETY: WebKit hands the method a live navigation action.
                let (address, navigating, frame) = unsafe { what(action) };
                let url = address.as_deref().and_then(|address| Url::parse(address).ok());
                let allowed = (self.ivars().decide)(url.as_ref(), navigating);
                // Only a frame the decision let load is kept: a refused one stays empty, and nothing is ever run in it.
                if let (true, Some(frame)) = (allowed, frame) {
                    self.ivars().frames.borrow_mut().keep(frame);
                }
                match self.wry(sel!(webView:decidePolicyForNavigationAction:decisionHandler:)) {
                    // SAFETY: wry's delegate takes this message (just asked), with what WebKit handed the hook.
                    Some(wry) if allowed => unsafe { wry.webView_decidePolicyForNavigationAction_decisionHandler(webview, action, handler) },
                    _ => handler.call((WKNavigationActionPolicy::Cancel,)),
                }
            }

            #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
            fn respond(&self, webview: &WKWebView, response: &WKNavigationResponse, handler: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>) {
                match self.wry(sel!(webView:decidePolicyForNavigationResponse:decisionHandler:)) {
                    // SAFETY: as above.
                    Some(wry) => unsafe { wry.webView_decidePolicyForNavigationResponse_decisionHandler(webview, response, handler) },
                    None => handler.call((WKNavigationResponsePolicy::Cancel,)),
                }
            }

            #[unsafe(method(webView:didCommitNavigation:))]
            fn committed(&self, webview: &WKWebView, navigation: Option<&WKNavigation>) {
                if let Some(wry) = self.wry(sel!(webView:didCommitNavigation:)) {
                    // SAFETY: as above.
                    unsafe { wry.webView_didCommitNavigation(webview, navigation) }
                }
            }

            #[unsafe(method(webView:didFinishNavigation:))]
            fn finished(&self, webview: &WKWebView, navigation: Option<&WKNavigation>) {
                if let Some(wry) = self.wry(sel!(webView:didFinishNavigation:)) {
                    // SAFETY: as above.
                    unsafe { wry.webView_didFinishNavigation(webview, navigation) }
                }
            }

            #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
            fn action_download(&self, webview: &WKWebView, action: &WKNavigationAction, download: &WKDownload) {
                if let Some(wry) = self.wry(sel!(webView:navigationAction:didBecomeDownload:)) {
                    // SAFETY: as above.
                    unsafe { wry.webView_navigationAction_didBecomeDownload(webview, action, download) }
                }
            }

            #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
            fn response_download(&self, webview: &WKWebView, response: &WKNavigationResponse, download: &WKDownload) {
                if let Some(wry) = self.wry(sel!(webView:navigationResponse:didBecomeDownload:)) {
                    // SAFETY: as above.
                    unsafe { wry.webView_navigationResponse_didBecomeDownload(webview, response, download) }
                }
            }

            #[unsafe(method(webViewWebContentProcessDidTerminate:))]
            fn terminated(&self, webview: &WKWebView) {
                if let Some(wry) = self.wry(sel!(webViewWebContentProcessDidTerminate:)) {
                    // SAFETY: as above.
                    unsafe { wry.webViewWebContentProcessDidTerminate(webview) }
                }
            }
        }
    );

    impl Hook {
        fn new(mtm: MainThreadMarker, decide: Decide, wry: &ProtocolObject<dyn WKNavigationDelegate>) -> Retained<Self> {
            let this = mtm.alloc::<Hook>().set_ivars(Ivars { decide, wry: Weak::new(wry), frames: RefCell::new(super::FrameRegistry::new()) });
            // SAFETY: NSObject's init, on a hook whose ivars are set.
            unsafe { msg_send![super(this), init] }
        }

        /// wry's delegate, while it is there and takes `selector`.
        fn wry(&self, selector: Sel) -> Option<Retained<ProtocolObject<dyn WKNavigationDelegate>>> {
            self.ivars().wry.load().filter(|wry| wry.respondsToSelector(selector))
        }
    }

    /// The address a navigation is for, whether it is for the page or one of its frames, and the frame when it is one
    /// of its frames. A navigation with no target frame would open a new window, which counts as the page.
    ///
    /// SAFETY: `action` is a live navigation action, as WebKit hands one to the delegate.
    unsafe fn what(action: &WKNavigationAction) -> (Option<String>, Navigating, Option<Retained<WKFrameInfo>>) {
        // SAFETY: the caller's promise.
        let (navigating, frame) = match unsafe { action.targetFrame() } {
            // SAFETY: a frame info WebKit answered.
            Some(frame) if !unsafe { frame.isMainFrame() } => (Navigating::Frame, Some(frame)),
            _ => (Navigating::Page, None),
        };
        // SAFETY: the caller's promise.
        let request = unsafe { action.request() };
        (request.URL().and_then(|url| url.absoluteString()).map(|address| address.to_string()), navigating, frame)
    }

    /// The hook on `webview`, if one was put there.
    ///
    /// SAFETY: on the main thread, with `webview` a live WKWebView.
    unsafe fn hook_of<'a>(webview: *mut c_void) -> Option<&'a Hook> {
        if webview.is_null() {
            return None;
        }
        let key = &KEY as *const u8 as *const c_void;
        // SAFETY: a live object, and a key only this module uses, under which only a Hook is ever kept; the webview keeps
        // it alive for as long as the webview lives.
        unsafe { (objc2::ffi::objc_getAssociatedObject(webview as *mut AnyObject, key) as *const Hook).as_ref() }
    }

    /// The ids of the frames the hook keeps, oldest first; none when there is no hook (it could not be put in place).
    ///
    /// SAFETY: on the main thread, with `webview` a live WKWebView (Tauri's `PlatformWebview::inner`).
    pub unsafe fn frame_ids(webview: *mut c_void) -> Vec<u64> {
        // SAFETY: the caller's promise.
        unsafe { hook_of(webview) }.map(|hook| hook.ivars().frames.borrow().ids()).unwrap_or_default()
    }

    /// The frame the hook keeps as `id`, or why it does not.
    ///
    /// SAFETY: as for `frame_ids`.
    pub unsafe fn frame(webview: *mut c_void, id: u64) -> super::Lookup<Retained<WKFrameInfo>> {
        // SAFETY: the caller's promise.
        let Some(hook) = (unsafe { hook_of(webview) }) else { return super::Lookup::Unknown };
        hook.ivars().frames.borrow().lookup(id)
    }

    /// Where the hook is kept on its webview: the address of this byte, which nothing else uses.
    static KEY: u8 = 0;

    /// Puts a hook in front of the navigation delegate wry gave `webview`, once per webview.
    ///
    /// SAFETY: on the main thread, with `webview` a live WKWebView (Tauri's `PlatformWebview::inner`).
    pub unsafe fn install(webview: *mut c_void, decide: Decide) {
        let (Some(mtm), false) = (MainThreadMarker::new(), webview.is_null()) else {
            return;
        };
        // SAFETY: the caller's promise.
        let view: &WKWebView = unsafe { &*(webview as *const WKWebView) };
        let key = &KEY as *const u8 as *const c_void;
        let object = webview as *mut AnyObject;
        // SAFETY: a live object, and a key only this module uses. A second hook would only stand in front of the first.
        if !unsafe { objc2::ffi::objc_getAssociatedObject(object, key) }.is_null() {
            return;
        }
        // SAFETY: on the main thread, with a live webview.
        let Some(wry) = (unsafe { view.navigationDelegate() }) else {
            return;
        };
        let hook = Hook::new(mtm, decide, &wry);
        // SAFETY: the webview keeps the hook (retained) for as long as it lives, and then names it as its delegate.
        unsafe {
            objc2::ffi::objc_setAssociatedObject(object, key, Retained::as_ptr(&hook) as *mut AnyObject,
                objc2::ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*hook)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{FrameRegistry, Lookup};

    #[test]
    fn a_frame_let_go_of_for_room_is_evicted_not_unknown() {
        let mut registry = FrameRegistry::new();
        let first = registry.keep("sign-in");
        for _ in 0..FrameRegistry::<&str>::MAX_FRAMES {
            registry.keep("other");
        }
        assert_eq!(registry.lookup(first), Lookup::Evicted);
        assert_eq!(registry.lookup(first + 1000), Lookup::Unknown);
        assert_eq!(registry.lookup(0), Lookup::Unknown);
        assert_eq!(registry.ids().len(), FrameRegistry::<&str>::MAX_FRAMES);
    }

    #[test]
    fn a_kept_frame_is_found() {
        let mut registry = FrameRegistry::new();
        let id = registry.keep("sign-in");
        assert_eq!(registry.lookup(id), Lookup::Found("sign-in"));
    }
}
