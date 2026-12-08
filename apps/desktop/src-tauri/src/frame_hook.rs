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
//! `app_window_guard`, preview.rs `app_window_may_load_for`). On Linux (item 269b) the hook connects to WebKitGTK's
//! `decide-policy` signal, using `ResponsePolicyDecision::is_main_frame_main_resource` to tell the main window from an
//! embedded frame before any document response commits, refusing disallowed new-window actions, and closing wry's
//! fall-through on navigation actions that lack a URI. On Windows it is not put in place, and wry's hook alone judges.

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

/// What a WebKitGTK `decide-policy` signal hands the Linux hook, separated from GTK's types so the policy rules are
/// tested on every platform (macOS and Linux CI).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PolicyEvent<'a> {
    /// A navigation action (WebKitGTK does not expose `is_main_frame` on navigation actions; wry's handler runs first
    /// when a URI is present, and this closes its fall-through when the URI is missing or no wry handler ran).
    NavigationAction { uri: Option<&'a str> },
    /// A request to open a new window, which counts as the page (matching macOS when `targetFrame` is nil).
    NewWindowAction { uri: Option<&'a str> },
    /// A frame document response, where `main_frame_main_resource` tells the window (`Page`) from an embedded frame
    /// (`Frame`). Both the request URI and the final response URI (after any redirect) are checked before commit.
    Response {
        request_uri: Option<&'a str>,
        response_uri: Option<&'a str>,
        main_frame_main_resource: bool,
    },
    /// Any other policy decision type unknown to this hook.
    Other,
}

/// What the Linux `decide-policy` callback does after inspecting a [`PolicyEvent`].
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PolicyOutcome {
    /// Refuse the navigation or response (`webkit_policy_decision_ignore`) and stop signal emission (`true`).
    Ignore,
    /// Do not decide here (`false`), letting WebKitGTK's default response handler (MIME/download) or wry proceed.
    Pass,
}

/// Pure policy evaluation for WebKitGTK's `decide-policy` signal, matching the macOS hook's fail-closed rules.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn decide_gtk_policy(event: PolicyEvent<'_>, decide: &Decide) -> PolicyOutcome {
    match event {
        PolicyEvent::Response { request_uri, response_uri, main_frame_main_resource } => {
            let navigating = if main_frame_main_resource { Navigating::Page } else { Navigating::Frame };
            let req_url = request_uri.and_then(|u| Url::parse(u).ok());
            if !decide(req_url.as_ref(), navigating) {
                return PolicyOutcome::Ignore;
            }
            if let Some(resp) = response_uri {
                if Some(resp) != request_uri {
                    let resp_url = Url::parse(resp).ok();
                    if !decide(resp_url.as_ref(), navigating) {
                        return PolicyOutcome::Ignore;
                    }
                }
            }
            PolicyOutcome::Pass
        }
        PolicyEvent::NewWindowAction { uri } => {
            let url = uri.and_then(|u| Url::parse(u).ok());
            if decide(url.as_ref(), Navigating::Page) {
                PolicyOutcome::Pass
            } else {
                PolicyOutcome::Ignore
            }
        }
        PolicyEvent::NavigationAction { uri } => {
            let Some(url) = uri.and_then(|u| Url::parse(u).ok()) else {
                let _ = decide(None, Navigating::Page);
                return PolicyOutcome::Ignore;
            };
            // WebKitGTK does not tell main-frame and subframe navigation actions apart here; check `Page` first so normal
            // window loads and outpost origins short-circuit in one call, and allow `Frame`-only URLs (loopback preview)
            // through to the `Response` check, which enforces the exact role before any document commits.
            if decide(Some(&url), Navigating::Page) || decide(Some(&url), Navigating::Frame) {
                PolicyOutcome::Pass
            } else {
                PolicyOutcome::Ignore
            }
        }
        PolicyEvent::Other => PolicyOutcome::Pass,
    }
}

/// Puts the frame-aware navigation hook on `webview`, once per webview (macOS via WKNavigationDelegate, Linux via
/// WebKitGTK's `decide-policy` signal; Windows leaves wry's hook alone).
pub fn install<R: tauri::Runtime>(webview: &tauri::Webview<R>, decide: Decide) {
    #[cfg(target_os = "macos")]
    {
        // SAFETY: Tauri runs the closure on the main thread, with the webview's WKWebView alive for the call.
        let _ = webview.with_webview(move |webview| unsafe { mac::install(webview.inner(), decide) });
    }
    #[cfg(target_os = "linux")]
    {
        let _ = webview.with_webview(move |webview| linux::install(&webview.inner(), decide));
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (webview, decide);
    }
}

/// Linux WebKitGTK hook connected to the `decide-policy` signal.
#[cfg(target_os = "linux")]
mod linux {
    use super::{decide_gtk_policy, Decide, PolicyEvent, PolicyOutcome};
    use webkit2gtk::glib::prelude::{Cast, ObjectExt};
    use webkit2gtk::{
        NavigationPolicyDecision, NavigationPolicyDecisionExt, PolicyDecisionExt, PolicyDecisionType,
        ResponsePolicyDecision, ResponsePolicyDecisionExt, URIRequestExt, URIResponseExt, WebView, WebViewExt,
    };

    /// Per-webview GObject data key preventing a second `install` from connecting a duplicate handler.
    const HOOK_KEY: &str = "manut-frame-hook";

    /// Connects the `decide-policy` signal handler on `webview`, once per webview.
    pub fn install(webview: &WebView, decide: Decide) {
        // SAFETY: `HOOK_KEY` is only written by this module as a `bool` marker on the GTK main thread.
        if unsafe { webview.data::<bool>(HOOK_KEY) }.is_some() {
            return;
        }
        // SAFETY: as above; GObject retains the marker for the lifetime of `webview`.
        unsafe { webview.set_data(HOOK_KEY, true) };
        webview.connect_decide_policy(move |_view, policy_decision, policy_type| {
            let outcome = match policy_type {
                PolicyDecisionType::Response => {
                    if let Some(response) = policy_decision.dynamic_cast_ref::<ResponsePolicyDecision>() {
                        let req = response.request().and_then(|r| r.uri());
                        let resp = response.response().and_then(|r| r.uri());
                        decide_gtk_policy(
                            PolicyEvent::Response {
                                request_uri: req.as_deref(),
                                response_uri: resp.as_deref(),
                                main_frame_main_resource: response.is_main_frame_main_resource(),
                            },
                            &decide,
                        )
                    } else {
                        // Fail closed if WebKitGTK ever hands a non-ResponsePolicyDecision for a Response event.
                        decide_gtk_policy(
                            PolicyEvent::Response {
                                request_uri: None,
                                response_uri: None,
                                main_frame_main_resource: true,
                            },
                            &decide,
                        )
                    }
                }
                PolicyDecisionType::NewWindowAction => {
                    let uri = policy_decision
                        .dynamic_cast_ref::<NavigationPolicyDecision>()
                        .and_then(|policy| policy.navigation_action())
                        .and_then(|action| action.request())
                        .and_then(|req| req.uri());
                    decide_gtk_policy(PolicyEvent::NewWindowAction { uri: uri.as_deref() }, &decide)
                }
                PolicyDecisionType::NavigationAction => {
                    let uri = policy_decision
                        .dynamic_cast_ref::<NavigationPolicyDecision>()
                        .and_then(|policy| policy.navigation_action())
                        .and_then(|action| action.request())
                        .and_then(|req| req.uri());
                    decide_gtk_policy(PolicyEvent::NavigationAction { uri: uri.as_deref() }, &decide)
                }
                _ => decide_gtk_policy(PolicyEvent::Other, &decide),
            };
            match outcome {
                PolicyOutcome::Ignore => {
                    policy_decision.ignore();
                    true
                }
                PolicyOutcome::Pass => false,
            }
        });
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
    use super::{decide_gtk_policy, Decide, FrameRegistry, Lookup, Navigating, PolicyEvent, PolicyOutcome};
    use std::sync::Arc;
    use tauri::Url;

    fn app_decide(dev: Option<&str>) -> Decide {
        let dev = dev.map(str::to_owned);
        Arc::new(move |url: Option<&Url>, navigating: Navigating| {
            url.is_some_and(|u| crate::preview::app_window_may_load_for(u.as_str(), navigating, dev.as_deref()))
        })
    }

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

    #[test]
    fn gtk_policy_distinguishes_main_frame_and_subframe_responses_and_checks_redirects() {
        let decide = app_decide(Some("http://localhost:5207"));
        // Main frame allows the app's own pages, about:blank, and the debug dev server.
        for ok in ["tauri://localhost/", "tauri://localhost/index.html", "http://localhost:5207/", "about:blank"] {
            assert_eq!(
                decide_gtk_policy(
                    PolicyEvent::Response { request_uri: Some(ok), response_uri: Some(ok), main_frame_main_resource: true },
                    &decide,
                ),
                PolicyOutcome::Pass,
                "main frame should allow {ok}",
            );
        }
        // Main frame refuses preview servers, other loopback addresses, and external sites.
        for bad in [
            "http://localhost:5173/",
            "http://127.0.0.1:8080/",
            "http://[::1]:5173/",
            "https://example.com/",
            "file:///etc/passwd",
            "about:srcdoc",
            "",
        ] {
            assert_eq!(
                decide_gtk_policy(
                    PolicyEvent::Response { request_uri: Some(bad), response_uri: Some(bad), main_frame_main_resource: true },
                    &decide,
                ),
                PolicyOutcome::Ignore,
                "main frame must refuse {bad}",
            );
        }
        // Subframe allows loopback preview pages and empty frames, and refuses the app's own pages and debug dev server.
        for ok in ["http://localhost:5173/", "http://localhost:5173/checkout?x=1", "http://127.0.0.1:3000/", "about:blank", "about:srcdoc"] {
            assert_eq!(
                decide_gtk_policy(
                    PolicyEvent::Response { request_uri: Some(ok), response_uri: Some(ok), main_frame_main_resource: false },
                    &decide,
                ),
                PolicyOutcome::Pass,
                "subframe should allow {ok}",
            );
        }
        for bad in [
            "tauri://localhost/",
            "tauri://localhost/settings",
            "http://localhost:5207/",
            "http://localhost:5207/app",
            "https://example.com/",
            "http://localhost.evil.example/",
        ] {
            assert_eq!(
                decide_gtk_policy(
                    PolicyEvent::Response { request_uri: Some(bad), response_uri: Some(bad), main_frame_main_resource: false },
                    &decide,
                ),
                PolicyOutcome::Ignore,
                "subframe must refuse {bad}",
            );
        }
        // Redirects from an allowed request URI to a forbidden response URI (or vice versa) must fail closed.
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("http://localhost:5173/redirect"),
                    response_uri: Some("https://example.com/"),
                    main_frame_main_resource: false,
                },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("http://localhost:5173/redirect"),
                    response_uri: Some("tauri://localhost/"),
                    main_frame_main_resource: false,
                },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("http://localhost:5207/"),
                    response_uri: Some("http://localhost:5173/"),
                    main_frame_main_resource: true,
                },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        // Missing or unparseable URIs fail closed for both main frame and subframe.
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response { request_uri: None, response_uri: None, main_frame_main_resource: true },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response { request_uri: Some("not a url"), response_uri: None, main_frame_main_resource: false },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("http://localhost:5173/"),
                    response_uri: Some("not a url"),
                    main_frame_main_resource: false,
                },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
    }

    #[test]
    fn gtk_policy_handles_new_window_and_navigation_actions_fail_closed() {
        let decide = app_decide(None);
        // New-window actions follow the main-page rule: preview and external URLs are refused.
        assert_eq!(decide_gtk_policy(PolicyEvent::NewWindowAction { uri: Some("https://example.com/") }, &decide), PolicyOutcome::Ignore);
        assert_eq!(decide_gtk_policy(PolicyEvent::NewWindowAction { uri: Some("http://localhost:5173/") }, &decide), PolicyOutcome::Ignore);
        assert_eq!(decide_gtk_policy(PolicyEvent::NewWindowAction { uri: None }, &decide), PolicyOutcome::Ignore);
        assert_eq!(decide_gtk_policy(PolicyEvent::NewWindowAction { uri: Some("tauri://localhost/") }, &decide), PolicyOutcome::Pass);
        // Navigation actions with missing or external URIs fail closed; app and loopback URIs pass to Response.
        assert_eq!(decide_gtk_policy(PolicyEvent::NavigationAction { uri: None }, &decide), PolicyOutcome::Ignore);
        assert_eq!(decide_gtk_policy(PolicyEvent::NavigationAction { uri: Some("not-a-url") }, &decide), PolicyOutcome::Ignore);
        assert_eq!(decide_gtk_policy(PolicyEvent::NavigationAction { uri: Some("https://example.com/") }, &decide), PolicyOutcome::Ignore);
        assert_eq!(decide_gtk_policy(PolicyEvent::NavigationAction { uri: Some("http://localhost:5173/") }, &decide), PolicyOutcome::Pass);
        assert_eq!(decide_gtk_policy(PolicyEvent::NavigationAction { uri: Some("tauri://localhost/") }, &decide), PolicyOutcome::Pass);
        assert_eq!(decide_gtk_policy(PolicyEvent::Other, &decide), PolicyOutcome::Pass);
    }

    #[test]
    fn gtk_policy_never_allows_what_app_window_may_load_refuses() {
        let table: serde_json::Value = serde_json::from_str(include_str!("../../src/code/__fixtures__/loopback.json")).unwrap();
        let mut urls: Vec<String> = ["ok", "bad"]
            .into_iter()
            .flat_map(|k| table[k].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()))
            .collect();
        for extra in [
            "https://example.com/",
            "tauri://localhost.evil.example/",
            "ipc://localhost/preview_open",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<p>x</p>",
            "http://localhost:5207/",
            "http://localhost:5207@evil.example/",
        ] {
            urls.push(extra.to_owned());
        }
        for dev in [None, Some("http://localhost:5207")] {
            let decide = app_decide(dev);
            for url in &urls {
                let canonical = Url::parse(url).ok();
                for main in [true, false] {
                    if decide_gtk_policy(
                        PolicyEvent::Response { request_uri: Some(url), response_uri: Some(url), main_frame_main_resource: main },
                        &decide,
                    ) == PolicyOutcome::Pass
                    {
                        let parsed = canonical.as_ref().expect("PolicyOutcome::Pass requires a parseable URL");
                        assert!(crate::preview::app_window_may_load(parsed.as_str()), "Response(main={main}) allowed {url}");
                    }
                }
                if decide_gtk_policy(PolicyEvent::NavigationAction { uri: Some(url) }, &decide) == PolicyOutcome::Pass {
                    let parsed = canonical.as_ref().expect("PolicyOutcome::Pass requires a parseable URL");
                    assert!(crate::preview::app_window_may_load(parsed.as_str()), "NavigationAction allowed {url}");
                }
            }
        }
    }

    #[test]
    fn gtk_policy_passes_exact_role_and_records_refusals_by_frame_or_page() {
        use std::sync::Mutex;
        let seen: Arc<Mutex<Vec<(Option<String>, Navigating)>>> = Arc::new(Mutex::new(Vec::new()));
        let decide: Decide = {
            let seen = seen.clone();
            Arc::new(move |url: Option<&Url>, navigating| {
                seen.lock().unwrap().push((url.map(|u| u.as_str().to_owned()), navigating));
                url.is_some_and(|u| u.origin().ascii_serialization() == "https://shop.example")
            })
        };
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("https://shop.example/orders"),
                    response_uri: Some("https://shop.example/orders"),
                    main_frame_main_resource: true,
                },
                &decide,
            ),
            PolicyOutcome::Pass,
        );
        // Same request and response URI calls the decision function once, with Page.
        assert_eq!(*seen.lock().unwrap(), vec![(Some("https://shop.example/orders".to_owned()), Navigating::Page)]);
        seen.lock().unwrap().clear();
        // A disallowed subframe response calls the decision function with Frame and refuses.
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("https://tracker.other/pixel"),
                    response_uri: Some("https://tracker.other/pixel"),
                    main_frame_main_resource: false,
                },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        assert_eq!(*seen.lock().unwrap(), vec![(Some("https://tracker.other/pixel".to_owned()), Navigating::Frame)]);
        seen.lock().unwrap().clear();
        // A redirect checks the response URI too, with the same role.
        assert_eq!(
            decide_gtk_policy(
                PolicyEvent::Response {
                    request_uri: Some("https://shop.example/go"),
                    response_uri: Some("https://phish.other/"),
                    main_frame_main_resource: true,
                },
                &decide,
            ),
            PolicyOutcome::Ignore,
        );
        assert_eq!(
            *seen.lock().unwrap(),
            vec![
                (Some("https://shop.example/go".to_owned()), Navigating::Page),
                (Some("https://phish.other/".to_owned()), Navigating::Page),
            ],
        );
    }
}
