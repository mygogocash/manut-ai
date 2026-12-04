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
        WKDownload, WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate, WKNavigationResponse,
        WKNavigationResponsePolicy, WKWebView,
    };
    use std::ffi::c_void;
    use tauri::Url;

    pub struct Ivars {
        decide: Decide,
        wry: Weak<ProtocolObject<dyn WKNavigationDelegate>>,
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
                let (address, navigating) = unsafe { what(action) };
                let url = address.as_deref().and_then(|address| Url::parse(address).ok());
                let allowed = (self.ivars().decide)(url.as_ref(), navigating);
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
            let this = mtm.alloc::<Hook>().set_ivars(Ivars { decide, wry: Weak::new(wry) });
            // SAFETY: NSObject's init, on a hook whose ivars are set.
            unsafe { msg_send![super(this), init] }
        }

        /// wry's delegate, while it is there and takes `selector`.
        fn wry(&self, selector: Sel) -> Option<Retained<ProtocolObject<dyn WKNavigationDelegate>>> {
            self.ivars().wry.load().filter(|wry| wry.respondsToSelector(selector))
        }
    }

    /// The address a navigation is for, and whether it is for the page or one of its frames. A navigation with no
    /// target frame would open a new window, which counts as the page.
    ///
    /// SAFETY: `action` is a live navigation action, as WebKit hands one to the delegate.
    unsafe fn what(action: &WKNavigationAction) -> (Option<String>, Navigating) {
        // SAFETY: the caller's promise.
        let navigating = match unsafe { action.targetFrame() } {
            // SAFETY: a frame info WebKit answered.
            Some(frame) if !unsafe { frame.isMainFrame() } => Navigating::Frame,
            _ => Navigating::Page,
        };
        // SAFETY: the caller's promise.
        let request = unsafe { action.request() };
        (request.URL().and_then(|url| url.absoluteString()).map(|address| address.to_string()), navigating)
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
