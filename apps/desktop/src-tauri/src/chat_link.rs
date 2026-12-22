//! `manut://chat/<workspace>/<chat>` links opened from outside (the hand-off page a copied chat link opens, item 331b,
//! apps/web/src/open/OpenPage.tsx; docs/decisions/331b-chat-link.md). The OS hands the link to manut through the deep-link
//! plugin, as it hands `manut://terminal/<id>` (term_link.rs), and manut takes a link of exactly this shape only: the
//! workspace's id (a letter or digit, then letters, digits, `.`, `_`, `:` and `-`, at most 128) and the chat's id exactly
//! as the API makes one (`cht-` then 9, 3 and 8 characters), one trailing slash allowed and nothing else after it. A link
//! names a chat and grants nothing, so it carries nothing else to read.
//!
//! A link that passes brings the main window to the front (a chat is shown in main, never in the second window) and goes to
//! main's page as `{ workspace, chat }` (event `chat-link`); the page opens that chat when this Mac is signed in to that
//! workspace, and otherwise says plainly that the chat is not in this app, with the browser as the way. Links that arrive
//! before the page listens wait in a small queue the page takes once (`chat_link_take`). Nothing is started, sent, approved
//! or read here.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// How many links wait for the page at most (the oldest go first).
const QUEUE_MAX: usize = 8;

/// The chat a link names: the two ids, as the link wrote them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ChatLink {
    pub workspace: String,
    pub chat: String,
}

/// A workspace id a link may carry: a letter or digit, then letters, digits, `.`, `_`, `:` and `-`, 1 to 128 in all.
fn is_workspace(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 128
        && bytes[0].is_ascii_alphanumeric()
        && bytes.iter().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// A chat id exactly as the API makes one (apps/api/src/chat-store.ts, `THREAD_ID`): `cht-`, 9 of `0-9a-z`, `-`, 3 of
/// `0-9a-z`, `-`, 8 of `0-9a-f`.
fn is_chat(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("cht-") else { return false };
    let parts: Vec<&str> = rest.split('-').collect();
    let base36 = |s: &str| s.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase());
    let hex = |s: &str| s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    parts.len() == 3
        && parts[0].len() == 9
        && base36(parts[0])
        && parts[1].len() == 3
        && base36(parts[1])
        && parts[2].len() == 8
        && hex(parts[2])
}

/// The chat in `url` when it is `manut://chat/<workspace>/<chat>` (one trailing slash allowed), else None.
pub fn chat_link(url: &str) -> Option<ChatLink> {
    let rest = url.trim().strip_prefix("manut://chat/")?;
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let (workspace, chat) = rest.split_once('/')?;
    (is_workspace(workspace) && is_chat(chat)).then(|| ChatLink { workspace: workspace.to_string(), chat: chat.to_string() })
}

/// Links that arrived before the page asked for them.
#[derive(Default)]
pub struct ChatLinks {
    queue: Mutex<Vec<ChatLink>>,
}

impl ChatLinks {
    /// Keep the links among `urls` that pass; returns them in order.
    pub fn push<'a>(&self, urls: impl IntoIterator<Item = &'a str>) -> Vec<ChatLink> {
        let links: Vec<ChatLink> = urls.into_iter().filter_map(chat_link).collect();
        if !links.is_empty() {
            let mut q = self.queue.lock().unwrap_or_else(|e| e.into_inner());
            q.extend(links.iter().cloned());
            let over = q.len().saturating_sub(QUEUE_MAX);
            q.drain(..over);
        }
        links
    }

    /// Everything waiting, once.
    pub fn take(&self) -> Vec<ChatLink> {
        std::mem::take(&mut *self.queue.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

/// Links the OS handed over: the ones that pass are queued, main comes forward, and each goes to main's page alone.
pub fn arrived<R: Runtime>(app: &AppHandle<R>, urls: &[String]) {
    let Some(links) = app.try_state::<ChatLinks>() else { return };
    let passed = links.push(urls.iter().map(String::as_str));
    if passed.is_empty() {
        return;
    }
    // A chat is shown in main whatever the second window holds, so main comes forward for every chat link.
    if let Some(w) = app.get_webview_window(crate::MAIN) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    // to main's page alone: no other window listens for it, and a link is no event for every window
    for link in passed {
        let _ = app.emit_to(crate::MAIN, "chat-link", link);
    }
}

/// The chat links that arrived before the page listened (each handed out once).
#[tauri::command]
pub fn chat_link_take(links: tauri::State<'_, ChatLinks>) -> Vec<ChatLink> {
    links.take()
}

#[cfg(test)]
mod tests {
    use super::{arrived, chat_link, ChatLink, ChatLinks, QUEUE_MAX};

    const CHAT: &str = "cht-mq3k9x2ab-7fd-1a2b3c4d";

    fn link(workspace: &str) -> ChatLink {
        ChatLink { workspace: workspace.into(), chat: CHAT.into() }
    }

    #[test]
    fn takes_only_a_chat_link_with_well_formed_ids() {
        assert_eq!(chat_link(&format!("manut://chat/pilot:2b0c6f1e-7d3a-4c55-9e0f-1a2b3c4d5e6f/{CHAT}")), Some(link("pilot:2b0c6f1e-7d3a-4c55-9e0f-1a2b3c4d5e6f")));
        assert_eq!(chat_link(&format!(" manut://chat/shop_northlight/{CHAT}/ ")), Some(link("shop_northlight")));
        assert_eq!(chat_link(&format!("manut://chat/{}/{CHAT}", "a".repeat(128))), Some(link(&"a".repeat(128))));
        let long = "a".repeat(129);
        for bad in [
            format!("manut://chat/shop/{CHAT}?x=1"),
            format!("manut://chat/shop/{CHAT}#x"),
            format!("manut://chat/shop/{CHAT}/x"),
            format!("manut://chat/shop/{CHAT}//"),
            format!("manut://chat/shop//{CHAT}"),
            format!("manut://chat//{CHAT}"),
            format!("manut://chat/{CHAT}"),
            "manut://chat/shop".to_string(),
            "manut://chat/".to_string(),
            format!("manut://chat/../{CHAT}"),
            format!("manut://chat/.shop/{CHAT}"),
            format!("manut://chat/-shop/{CHAT}"),
            format!("manut://chat/{long}/{CHAT}"),
            format!("manut://chat/sh%2Fop/{CHAT}"),
            format!("manut://chat/sh op/{CHAT}"),
            format!("manut://chat/shöp/{CHAT}"),
            "manut://chat/shop/cht-MQ3K9X2AB-7fd-1a2b3c4d".to_string(),
            "manut://chat/shop/cht-mq3k9x2ab-7fd-1a2b3c4".to_string(),
            "manut://chat/shop/cht-mq3k9x2ab-7fd-1a2b3c4dd".to_string(),
            "manut://chat/shop/cht-mq3k9x2ab-7fd-1a2b3c4g".to_string(),
            "manut://chat/shop/cht-mq3k9x2a-7fd0-1a2b3c4d".to_string(),
            "manut://chat/shop/cht-mq3k9x2ab-7fd-1a2b-3c4d".to_string(),
            "manut://chat/shop/chat-new-abc-1".to_string(),
            format!("manut://Chat/shop/{CHAT}"),
            format!("manut:chat/shop/{CHAT}"),
            format!("manut://terminal/shop/{CHAT}"),
            format!("https://chat/shop/{CHAT}"),
            format!("manut://chat:80/shop/{CHAT}"),
            "manut://terminal/abcdefgh23".to_string(),
            String::new(),
        ] {
            assert_eq!(chat_link(&bad), None, "{bad}");
        }
    }

    /// The link goes to main's page, and to no other window, and a terminal link is not taken for a chat.
    #[test]
    fn a_link_is_sent_to_mains_page_alone() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use tauri::{Listener, Manager};
        let app = tauri::test::mock_builder().manage(ChatLinks::default()).build(tauri::generate_context!(test = true)).unwrap();
        let make = |label: &str| tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
        let (main, secondary) = (make("main"), make("secondary"));
        let count = |view: &tauri::WebviewWindow<tauri::test::MockRuntime>| {
            let n = Arc::new(AtomicUsize::new(0));
            let counted = n.clone();
            view.listen("chat-link", move |_| {
                counted.fetch_add(1, Ordering::SeqCst);
            });
            n
        };
        let (to_main, to_secondary) = (count(&main), count(&secondary));
        arrived(app.handle(), &[format!("manut://chat/shop/{CHAT}"), "manut://terminal/aaaaaaaaaa".to_string(), "manut://evil/x".to_string()]);
        assert_eq!((to_main.load(Ordering::SeqCst), to_secondary.load(Ordering::SeqCst)), (1, 0));
        // read from the source: one emit, to main, and no broadcast
        let source = include_str!("chat_link.rs");
        let body = &source[source.find("pub fn arrived").unwrap()..source.find("/// The chat links that arrived before").unwrap()];
        assert!(body.contains("emit_to(crate::MAIN, \"chat-link\", link)") && !body.contains("app.emit("));
        // the link waits in the queue for a page that was not listening yet
        assert_eq!(app.state::<ChatLinks>().take(), vec![link("shop")]);
    }

    #[test]
    fn queues_passing_links_once_and_keeps_the_newest_few() {
        let q = ChatLinks::default();
        assert_eq!(q.push([format!("manut://chat/a/{CHAT}").as_str(), "manut://evil/x", format!("manut://chat/b/{CHAT}/").as_str()]), vec![link("a"), link("b")]);
        assert_eq!(q.take(), vec![link("a"), link("b")]);
        assert!(q.take().is_empty());
        let many: Vec<String> = (0..QUEUE_MAX + 3).map(|i| format!("manut://chat/w{i}/{CHAT}")).collect();
        q.push(many.iter().map(String::as_str));
        let kept = q.take();
        assert_eq!(kept.len(), QUEUE_MAX);
        assert_eq!(kept[0], link("w3"));
    }
}
