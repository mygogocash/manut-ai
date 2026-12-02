//! `manut://terminal/<link id>` links opened from outside (a browser, Slack, a bot's message in another app). The OS
//! hands the link to manut through the deep-link plugin (on Windows and Linux a second launch carries it, and the
//! single-instance plugin passes it to the running manut). manut only ever takes a link of exactly that shape: the id
//! is 10 characters of lowercase base32 and nothing else may follow it. A link that passes brings the main window to
//! the front and goes to the page as the bare id (event `term-link`); the page opens the TERMINALS session with that
//! id, or says it is not on this computer. Links that arrive before the page listens wait in a small queue the page
//! takes once (`term_link_take`). Nothing is started, typed or read here.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime};

/// How many links wait for the page at most (the oldest go first).
const QUEUE_MAX: usize = 8;

/// The link id in `url` when it is `manut://terminal/<id>` (one trailing slash allowed), else None.
pub fn link_id(url: &str) -> Option<String> {
    let rest = url.trim().strip_prefix("manut://terminal/")?;
    let id = rest.strip_suffix('/').unwrap_or(rest);
    let ok = id.len() == 10 && id.bytes().all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b));
    ok.then(|| id.to_string())
}

/// A TERMINALS session's link id alone, as [`link_id`] checks it: exactly 10 characters of lowercase base32.
pub fn is_link_id(id: &str) -> bool {
    link_id(&format!("manut://terminal/{id}")).as_deref() == Some(id)
}

/// Links that arrived before the page asked for them.
#[derive(Default)]
pub struct TermLinks {
    queue: Mutex<Vec<String>>,
}

impl TermLinks {
    /// Keep the ids of the links among `urls` that pass; returns those ids in order.
    pub fn push<'a>(&self, urls: impl IntoIterator<Item = &'a str>) -> Vec<String> {
        let ids: Vec<String> = urls.into_iter().filter_map(link_id).collect();
        if !ids.is_empty() {
            let mut q = self.queue.lock().unwrap_or_else(|e| e.into_inner());
            q.extend(ids.iter().cloned());
            let over = q.len().saturating_sub(QUEUE_MAX);
            q.drain(..over);
        }
        ids
    }

    /// Everything waiting, once.
    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.queue.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

/// Whether a link brings the main window forward itself. With one window there is nothing to choose, and it always did. With the second
/// window made, the terminal a link names may be shown there, and only the page knows which session a link's id is (item 163l): main's
/// page finds the window that holds it and brings that one forward, so main is not raised behind the person's back first.
pub fn raises_main(second_window_held: bool) -> bool {
    !second_window_held
}

/// Links the OS handed over: the ones that pass are queued and sent to main's page, which opens the session. The window that comes
/// forward is main when the app has one window, and the page's choice when it has two (`raises_main`).
pub fn arrived<R: Runtime>(app: &AppHandle<R>, urls: &[String]) {
    let Some(links) = app.try_state::<TermLinks>() else { return };
    let ids = links.push(urls.iter().map(String::as_str));
    if ids.is_empty() {
        return;
    }
    let second = app.try_state::<crate::windows::Windows>().is_some_and(|w| w.0.lock().is_ok_and(|r| r.is_secondary(crate::windows::SECONDARY)));
    if raises_main(second) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
    // to main's page alone: no other window listens for it, and a link is no event for every window
    for id in ids {
        let _ = app.emit_to(crate::MAIN, "term-link", id);
    }
}

/// The link ids that arrived before the page listened (each handed out once).
#[tauri::command]
pub fn term_link_take(links: tauri::State<'_, TermLinks>) -> Vec<String> {
    links.take()
}

#[cfg(test)]
mod tests {
    use super::{arrived, link_id, raises_main, TermLinks, QUEUE_MAX};

    #[test]
    fn takes_only_a_terminal_link_with_a_well_formed_id() {
        assert_eq!(link_id("manut://terminal/abcdefgh23").as_deref(), Some("abcdefgh23"));
        assert_eq!(link_id(" manut://terminal/abcdefgh23/ ").as_deref(), Some("abcdefgh23"));
        for bad in [
            "manut://terminal/abcdefgh2",
            "manut://terminal/abcdefgh234",
            "manut://terminal/ABCDEFGH23",
            "manut://terminal/abcdefgh01",
            "manut://terminal/abcdefgh23?x=1",
            "manut://terminal/abcdefgh23#x",
            "manut://terminal/abcdefgh23/x",
            "manut://terminal/abcdefgh23//",
            "manut://terminal/../abcdefgh",
            "manut://terminal/abcdéfgh23",
            "manut://bot/abcdefgh23",
            "manut:terminal/abcdefgh23",
            "https://terminal/abcdefgh23",
            "file:///etc/passwd",
            "",
        ] {
            assert_eq!(link_id(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_link_raises_main_itself_only_while_the_app_has_one_window() {
        assert!(raises_main(false));
        assert!(!raises_main(true), "with the second window made, main's page finds the window that holds the terminal");
    }

    /// The link goes to main's page, which opens the session, and to no other window: it is not an event for every window.
    #[test]
    fn a_link_is_sent_to_mains_page_alone_and_raises_main_only_by_the_one_window_rule() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use tauri::{Listener, Manager};
        let app = tauri::test::mock_builder().manage(TermLinks::default()).manage(crate::windows::Windows::default()).build(tauri::generate_context!(test = true)).unwrap();
        let make = |label: &str| tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
        let (main, secondary) = (make("main"), make("secondary"));
        let count = |view: &tauri::WebviewWindow<tauri::test::MockRuntime>| {
            let n = Arc::new(AtomicUsize::new(0));
            let counted = n.clone();
            view.listen("term-link", move |_| {
                counted.fetch_add(1, Ordering::SeqCst);
            });
            n
        };
        let (to_main, to_secondary) = (count(&main), count(&secondary));
        // one window, and then two: the page hears each link once either way, and the other window hears none
        arrived(app.handle(), &["manut://terminal/aaaaaaaaaa".to_string(), "manut://evil/x".to_string()]);
        app.state::<crate::windows::Windows>().0.lock().unwrap().register_secondary(crate::windows::Target::SessionTerminal { session_id: "s".into() }).unwrap();
        arrived(app.handle(), &["manut://terminal/bbbbbbbbbb".to_string()]);
        assert_eq!((to_main.load(Ordering::SeqCst), to_secondary.load(Ordering::SeqCst)), (2, 0));
        // what decides whether main is raised is read from the source: the rule, and no broadcast
        let source = include_str!("term_link.rs");
        let body = &source[source.find("pub fn arrived").unwrap()..source.find("/// The link ids that arrived before").unwrap()];
        assert!(body.contains("if raises_main(second)") && body.contains("emit_to(crate::MAIN, \"term-link\", id)") && !body.contains("app.emit("));
    }

    #[test]
    fn queues_passing_links_once_and_keeps_the_newest_few() {
        let q = TermLinks::default();
        assert_eq!(q.push(["manut://terminal/aaaaaaaaaa", "manut://evil/x", "manut://terminal/bbbbbbbbbb/"]), vec!["aaaaaaaaaa", "bbbbbbbbbb"]);
        assert_eq!(q.take(), vec!["aaaaaaaaaa", "bbbbbbbbbb"]);
        assert!(q.take().is_empty());
        let many: Vec<String> = (0..QUEUE_MAX + 3).map(|i| format!("manut://terminal/{}", "abcdefghijklmnop".chars().nth(i).unwrap().to_string().repeat(10))).collect();
        q.push(many.iter().map(String::as_str));
        let kept = q.take();
        assert_eq!(kept.len(), QUEUE_MAX);
        assert_eq!(kept[0], "d".repeat(10));
    }
}
