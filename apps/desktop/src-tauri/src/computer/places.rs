//! Sites and apps computer use never looks at or works (item 393): banks, payment and wallet pages, sites whose own
//! terms bar automated use, password managers, and remote control apps.
//!
//! The list lives as data in `places.json`, compiled into the shell via `include_str!`, so entries can be updated
//! without touching logic. Host matching reuses `room::decoded_address` and `room::host_matches` (the same decoder
//! `own_address` uses) rather than keeping a second decoder.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Deserialize;

use super::nfc::nfc;
use super::room::{clean, decoded_address, host_matches, tidy_address_str, App, DecodedAddress};

const PLACES_JSON: &str = include_str!("places.json");

/// Why a window whose address stays encoded past `DECODE_ROUNDS` is refused even when called through `places` directly.
const OVER_ENCODED: &str = "Computer use never touches a window whose address stays encoded after decoding.";

const DEVTOOLS_REASON: &str =
    "Computer use never touches browser developer tools windows. Ask the person to do this step themselves.";

const UNTITLED_EXTENSION_REASON: &str =
    "Computer use never touches untitled browser extension windows. Ask the person to do this step themselves.";

// Chromium InspectorFrontendHost.ts, Safari WebInspectorUI / Apple User Guide, Firefox toolbox.properties (EN + TH).
const DEVTOOLS_TITLE_PREFIXES: [&str; 9] = [
    "devtools", "web inspector", "developer tools", "web developer tools", "browser toolbox",
    "browser console", "ตัวตรวจสอบเว็บ", "เครื่องมือสำหรับนักพัฒนาเว็บ", "เครื่องมือสำหรับนักพัฒนา",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Group {
    Bank,
    Payment,
    NoBots,
    Passwords,
    RemoteControl,
}

#[derive(Debug, Clone, Deserialize)]
struct GroupSpec {
    reason: String,
}

#[derive(Debug, Clone, Deserialize)]
struct Entry {
    name: String,
    group: Group,
    #[serde(default)]
    hosts: Vec<String>,
    #[serde(default)]
    host_paths: Vec<String>,
    #[serde(default)]
    addresses: Vec<String>,
    #[serde(default)]
    bundles: Vec<String>,
    #[serde(default)]
    programs: Vec<String>,
    #[serde(default)]
    titles: Vec<String>,
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct BrowserSpec {
    #[serde(default)]
    bundles: Vec<String>,
    #[serde(default)]
    programs: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Spec {
    groups: HashMap<Group, GroupSpec>,
    browsers: BrowserSpec,
    entries: Vec<Entry>,
}

struct CompiledEntry {
    hosts: Vec<String>,
    host_paths: Vec<(String, String)>,
    addresses: Vec<String>,
    bundles: Vec<String>,
    programs: Vec<String>,
    titles: Vec<String>,
    reason: String,
}

struct Compiled {
    browser_bundles: Vec<String>,
    browser_programs: Vec<String>,
    entries: Vec<CompiledEntry>,
}

static COMPILED: OnceLock<Compiled> = OnceLock::new();

fn spec() -> &'static Compiled {
    COMPILED.get_or_init(|| {
        let raw: Spec = serde_json::from_str(PLACES_JSON).expect("places.json must parse");
        let browser_bundles = raw.browsers.bundles.into_iter().map(|b| b.to_ascii_lowercase()).collect();
        let browser_programs = raw.browsers.programs.into_iter().map(|p| squash(&p)).collect();
        let entries = raw
            .entries
            .into_iter()
            .map(|e| {
                let template = e
                    .reason
                    .as_deref()
                    .or_else(|| raw.groups.get(&e.group).map(|g| g.reason.as_str()))
                    .expect("every place group must define a reason");
                let reason = template.replace("{name}", &e.name);
                CompiledEntry {
                    hosts: e.hosts.into_iter().map(|h| h.to_ascii_lowercase()).collect(),
                    host_paths: e.host_paths.into_iter().filter_map(|hp| {
                        let (h, p) = hp.split_once('/')?;
                        Some((h.to_ascii_lowercase(), canonical_path(&format!("/{p}"))))
                    }).collect(),
                    addresses: e.addresses.into_iter().map(|a| a.to_ascii_lowercase()).collect(),
                    bundles: e.bundles.into_iter().map(|b| b.to_ascii_lowercase()).collect(),
                    programs: e.programs.into_iter().map(|p| squash(&p)).collect(),
                    titles: e.titles.into_iter().map(|t| normalize_title(&t)).collect(),
                    reason,
                }
            })
            .collect();
        Compiled { browser_bundles, browser_programs, entries }
    })
}

/// Keeps only lowercase alphanumeric characters so executable and app names match regardless of case or punctuation
/// (matching Freefall's `PASSWORD_MANAGER_APPS` normalisation).
fn squash(s: &str) -> String {
    clean(s)
        .chars()
        .map(fold_fullwidth)
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn fold_fullwidth(c: char) -> char {
    if ('\u{FF01}'..='\u{FF5E}').contains(&c) {
        char::from_u32(u32::from(c) - 0xFEE0).unwrap_or(c)
    } else if c == '\u{2019}' {
        '\''
    } else {
        c
    }
}

/// Strips a trailing `.exe` suffix case-insensitively without allocating or slicing inside a UTF-8 code point.
fn strip_exe_suffix(file: &str) -> &str {
    if file.len() >= 4 && file.as_bytes()[file.len() - 4..].eq_ignore_ascii_case(b".exe") {
        &file[..file.len() - 4]
    } else {
        file
    }
}

/// Normalises a window title before comparing it against `places.json` titles: strips invisible format characters,
/// normalises Unicode to NFC, folds fullwidth ASCII and curly apostrophes, lowercases and collapses whitespace.
fn normalize_title(s: &str) -> String {
    let cleaned: String = nfc(&clean(s)).chars().map(fold_fullwidth).flat_map(char::to_lowercase).collect();
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Returns whether `needle` appears in `haystack`, requiring non-ASCII-alphanumeric boundaries on any ASCII
/// alphanumeric edge so short names such as `omise` or `thaimart` do not match words like `promise` or `notthaimart`.
fn contains_title(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    let starts_ascii_alnum = needle.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric);
    let ends_ascii_alnum = needle.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric);
    let mut from = 0;
    while let Some(rel) = haystack[from..].find(needle) {
        let start = from + rel;
        let end = start + needle.len();
        let left_ok = !starts_ascii_alnum
            || start == 0
            || !haystack[..start].chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric());
        let right_ok = !ends_ascii_alnum
            || end == haystack.len()
            || !haystack[end..].chars().next().is_some_and(|c| c.is_ascii_alphanumeric());
        if left_ok && right_ok {
            return true;
        }
        let step = haystack[start..].chars().next().map_or(1, char::len_utf8);
        from = start + step;
    }
    false
}

/// Whether `app` is a listed place by its bundle identifier, executable file name or app name; returns the refusal
/// reason when matched.
pub fn refused_app(app: &App) -> Option<String> {
    let bundle = clean(&app.bundle).trim().to_ascii_lowercase();
    let file = app.path.rsplit(['/', '\\']).next().unwrap_or("");
    let stem = strip_exe_suffix(file);
    let exe = squash(stem);
    let name = squash(&app.name);
    for entry in &spec().entries {
        if !bundle.is_empty() && entry.bundles.iter().any(|b| b == &bundle) {
            return Some(entry.reason.clone());
        }
        if !entry.programs.is_empty()
            && entry.programs.iter().any(|p| {
                !p.is_empty() && ((!exe.is_empty() && exe.starts_with(p)) || (!name.is_empty() && name.starts_with(p)))
            })
        {
            return Some(entry.reason.clone());
        }
    }
    None
}

fn decode_percent(raw: &str) -> String {
    let mut s = tidy_address_str(raw);
    for _ in 0..8 {
        let (b, mut out, mut i, mut changed) = (s.as_bytes(), Vec::with_capacity(s.len()), 0, false);
        while i < b.len() {
            if b[i] == b'%' && i + 2 < b.len() {
                if let (Some(h), Some(l)) = ((b[i + 1] as char).to_digit(16), (b[i + 2] as char).to_digit(16)) {
                    out.push(((h << 4) | l) as u8);
                    i += 3;
                    changed = true;
                    continue;
                }
            }
            out.push(b[i]);
            i += 1;
        }
        if !changed { break; }
        s = tidy_address_str(&String::from_utf8_lossy(&out));
    }
    s.replace('\\', "/").to_ascii_lowercase()
}

fn canonical_path(raw: &str) -> String {
    let mut parts = Vec::new();
    for seg in raw.split('/') {
        if seg == ".." { parts.pop(); } else if !seg.is_empty() && seg != "." { parts.push(seg); }
    }
    format!("/{}", parts.join("/"))
}

fn unwrap_prefixes(mut s: &str) -> &str {
    loop {
        s = s.trim_start();
        let Some(p) = ["view-source:", "blob:"].iter().find(|p| {
            s.len() >= p.len() && s.is_char_boundary(p.len()) && s[..p.len()].eq_ignore_ascii_case(p)
        }) else { return s };
        s = &s[p.len()..];
    }
}

fn parse_unwrapped_url(address: &str) -> Option<tauri::Url> {
    let cleaned = tidy_address_str(address);
    tauri::Url::parse(unwrap_prefixes(cleaned.trim()))
        .ok()
        .or_else(|| tauri::Url::parse(unwrap_prefixes(decode_percent(&cleaned).trim())).ok())
}

fn is_devtools_address(address: &str, decoded: &DecodedAddress) -> bool {
    let Some(url) = parse_unwrapped_url(address) else {
        return false;
    };
    match url.scheme() {
        "devtools" | "chrome-devtools" | "edge-devtools" | "web-inspector" | "inspector" => true,
        "about" => {
            let path = canonical_path(&decode_percent(url.path()));
            matches!(path.trim_matches('/').split('/').next().unwrap_or(""), "devtools-toolbox" | "debugging")
        }
        "chrome" | "brave" | "edge" | "vivaldi" | "opera" | "arc" => {
            decoded.hosts.iter().any(|h| matches!(h.as_str(), "devtools" | "inspect"))
                || url.host_str().is_some_and(|h| matches!(h.to_ascii_lowercase().as_str(), "devtools" | "inspect"))
        }
        "file" => decoded.path.contains("/webinspectorui.framework/") || canonical_path(&decode_percent(url.path())).contains("/webinspectorui.framework/"),
        _ => false,
    }
}

fn is_devtools_title(norm: &str) -> bool {
    DEVTOOLS_TITLE_PREFIXES.iter().any(|prefix| {
        norm.strip_prefix(prefix).is_some_and(|r| {
            r.is_empty()
                || r.starts_with(" -")
                || r.starts_with(" —")
                || r.starts_with(" –")
                || r.starts_with(" |")
                || r.starts_with([':', '—', '–', '|'])
        })
    })
}

fn prefix_boundary(s: &str, prefix: &str) -> bool {
    s.strip_prefix(prefix).is_some_and(|r| r.is_empty() || r.starts_with(['/', '?', '#']))
}

fn host_path_matches(path: &str, rule: &str) -> bool {
    prefix_boundary(path, rule)
        || path.strip_prefix("/u/").and_then(|r| r.split_once('/')).is_some_and(|(n, tail)| {
            !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) && prefix_boundary(&format!("/{tail}"), rule)
        })
}

fn matches_internal(url: &tauri::Url, decoded: &DecodedAddress, dec_path: &str, url_path: &str, rules: &[String]) -> bool {
    let scheme = url.scheme();
    if rules.is_empty() || matches!(scheme, "http" | "https") {
        return false;
    }
    if scheme == "about" {
        let a = format!("about:{}", url_path.trim_start_matches('/'));
        return rules.iter().any(|r| prefix_boundary(&a, r));
    }
    let url_host = url.host_str().map(str::to_ascii_lowercase);
    decoded.hosts.iter().chain(url_host.iter()).any(|host| {
        [dec_path, url_path].iter().any(|&p| {
            let a = if p == "/" { format!("{scheme}://{host}") } else { format!("{scheme}://{host}{p}") };
            rules.iter().any(|r| prefix_boundary(&a, r))
        })
    })
}

fn is_extension_address(address: &str) -> bool {
    parse_unwrapped_url(address).is_some_and(|u| {
        matches!(
            u.scheme(),
            "chrome-extension" | "safari-web-extension" | "safari-extension" | "moz-extension" | "ms-browser-extension" | "extension"
        )
    })
}

/// Whether `address` points to a listed place (host, host+path, or internal browser page) or a browser developer
/// tools page, using `room::decoded_address`. An address still encoded past `DECODE_ROUNDS` is refused as well.
pub fn refused_address(address: &str) -> Option<String> {
    let Some(decoded) = decoded_address(address) else {
        return Some(OVER_ENCODED.into());
    };
    if is_devtools_address(address, &decoded) {
        return Some(DEVTOOLS_REASON.into());
    }
    let url = parse_unwrapped_url(address);
    let dec_path = canonical_path(&decoded.path);
    let url_path = url.as_ref().map(|u| canonical_path(&decode_percent(u.path())));
    for entry in &spec().entries {
        if entry.hosts.iter().any(|domain| decoded.hosts.iter().any(|h| host_matches(h, domain)))
            || url.as_ref().is_some_and(|u| {
                matches_internal(u, &decoded, &dec_path, url_path.as_deref().unwrap_or("/"), &entry.addresses)
            })
            || entry.host_paths.iter().any(|(d, p)| {
                decoded.hosts.iter().any(|h| host_matches(h, d))
                    && (host_path_matches(&dec_path, p) || url_path.as_deref().is_some_and(|u| host_path_matches(u, p)))
            })
        {
            return Some(entry.reason.clone());
        }
    }
    None
}

/// Whether `address` is a genuine external web HTTP/HTTPS origin with a non-empty host (never `about:blank`,
/// `about:srcdoc`, `data:`, `blob:null`, `chrome://`, `*-extension://`, `file://`, or format-only strings).
pub(crate) fn is_verified_web_origin(address: &str) -> bool {
    let cleaned = tidy_address_str(address);
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return false;
    }
    let Ok(url) = tauri::Url::parse(trimmed) else {
        return false;
    };
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|h| !h.trim_matches('.').is_empty())
}

/// Whether `app` is a known web browser (including Safari Web Apps and Chrome PWAs) whose windows may omit an address
/// and therefore fall back to title matching.
pub fn is_browser(app: &App) -> bool {
    let s = spec();
    let bundle = clean(&app.bundle).trim().to_ascii_lowercase();
    if !bundle.is_empty()
        && (s.browser_bundles.iter().any(|b| b == &bundle)
            || bundle.starts_with("com.apple.safari.webapp.")
            || bundle.starts_with("com.google.chrome.app."))
    {
        return true;
    }
    let file = app.path.rsplit(['/', '\\']).next().unwrap_or("");
    let stem = strip_exe_suffix(file);
    let exe = squash(stem);
    let name = squash(&app.name);
    exe == "appmodeloader" || s.browser_programs.iter().any(|p| !p.is_empty() && (exe == *p || name == *p))
}

/// Whether `title` matches a listed place's title (used for browsers that give no verified web origin and for
/// scrubbing background browser tab labels).
pub fn refused_title(title: &str) -> Option<String> {
    let norm = normalize_title(title);
    if norm.is_empty() {
        return None;
    }
    if is_devtools_title(&norm) {
        return Some(DEVTOOLS_REASON.into());
    }
    for entry in &spec().entries {
        if entry.titles.iter().any(|t| contains_title(&norm, t)) {
            return Some(entry.reason.clone());
        }
    }
    None
}

/// Whether a window is a listed place by any page address it shows, or, for browsers lacking a verified external
/// HTTP/HTTPS web origin (or whenever any top-level `AXWebArea` omitted its address), by its window title. Ordinary
/// non-browser documents (such as `thaimart-orders.csv` or `Instagram captions.docx`) and browser pages whose
/// `AXWebArea`s all expose verified non-listed HTTP/HTTPS origins (such as Google Sheets) are not refused by title.
pub fn refused_window_checked(
    app: &App,
    title: &str,
    addresses: &[String],
    unaddressed_web_area: bool,
) -> Option<String> {
    for address in addresses {
        if let Some(why) = refused_address(address) {
            return Some(why);
        }
    }
    if !is_browser(app) {
        return None;
    }
    if normalize_title(title).is_empty() && addresses.iter().any(|a| is_extension_address(a)) {
        return Some(UNTITLED_EXTENSION_REASON.into());
    }
    let has_verified_origin =
        !unaddressed_web_area && !addresses.is_empty() && addresses.iter().all(|a| is_verified_web_origin(a));
    if has_verified_origin {
        return None;
    }
    refused_title(title)
}

/// Convenience wrapper for [`refused_window_checked`] when all discovered `AXWebArea`s exposed an address.
#[cfg(test)]
pub fn refused_window(app: &App, title: &str, addresses: &[String]) -> Option<String> {
    refused_window_checked(app, title, addresses, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, Deserialize)]
    struct TestGroupSpec {
        label: String,
        reason: String,
    }

    #[derive(Debug, Deserialize)]
    struct TestEntry {
        name: String,
        group: Group,
        #[serde(default)]
        hosts: Vec<String>,
        #[serde(default)]
        host_paths: Vec<String>,
        #[serde(default)]
        addresses: Vec<String>,
        #[serde(default)]
        bundles: Vec<String>,
        #[serde(default)]
        programs: Vec<String>,
        #[serde(default)]
        titles: Vec<String>,
        source: String,
        #[serde(default)]
        note: Option<String>,
        #[serde(default)]
        reason: Option<String>,
    }

    #[derive(Debug, Deserialize)]
    struct TestSpec {
        about: String,
        groups: HashMap<Group, TestGroupSpec>,
        entries: Vec<TestEntry>,
    }

    fn raw_spec() -> TestSpec {
        serde_json::from_str(PLACES_JSON).expect("places.json must parse")
    }

    #[test]
    fn every_entry_has_a_valid_source_group_and_matcher_and_no_duplicates() {
        let raw = raw_spec();
        assert!(!raw.about.trim().is_empty());
        assert_eq!(raw.groups.len(), 5);
        for g in [Group::Bank, Group::Payment, Group::NoBots, Group::Passwords, Group::RemoteControl] {
            assert!(raw.groups.contains_key(&g), "missing group {g:?}");
            assert!(!raw.groups[&g].label.trim().is_empty(), "empty label for {g:?}");
            assert!(!raw.groups[&g].reason.trim().is_empty(), "empty reason for {g:?}");
            assert!(raw.entries.iter().any(|e| e.group == g), "no entries for {g:?}");
        }
        // Check required group wording rules.
        let no_bots_reason = raw.groups[&Group::NoBots].reason.to_ascii_lowercase();
        assert!(no_bots_reason.contains("automated use") && no_bots_reason.contains("file") && no_bots_reason.contains("connector"));
        for g in [Group::Bank, Group::Payment] {
            let r = raw.groups[&g].reason.to_ascii_lowercase();
            assert!(r.contains("themselves"), "{g:?}: {r}");
        }
        let mut seen_hosts = std::collections::HashSet::new();
        let mut seen_host_paths = std::collections::HashSet::new();
        let mut seen_addresses = std::collections::HashSet::new();
        let mut seen_bundles = std::collections::HashSet::new();
        for e in &raw.entries {
            assert!(!e.name.trim().is_empty(), "entry missing name");
            assert!(e.source.starts_with("https://"), "{} missing https source: {}", e.name, e.source);
            assert!(
                !e.hosts.is_empty()
                    || !e.host_paths.is_empty()
                    || !e.addresses.is_empty()
                    || !e.bundles.is_empty()
                    || !e.programs.is_empty()
                    || !e.titles.is_empty(),
                "{} has no matchers",
                e.name
            );
            for hp in &e.host_paths {
                let (h, p) = hp.split_once('/').unwrap_or_else(|| panic!("bad host_path: {hp}"));
                assert_eq!(hp, &hp.to_ascii_lowercase(), "host_path must be lowercase: {hp}");
                assert!(!h.is_empty() && !p.is_empty() && !hp.contains("://") && !p.split('/').any(|s| s == ".."), "bad host_path: {hp}");
                assert!(seen_host_paths.insert(hp.clone()), "duplicate host_path {hp}");
            }
            for a in &e.addresses {
                assert_eq!(a, &a.to_ascii_lowercase(), "address must be lowercase: {a}");
                assert!(a.contains(':'), "bad address rule: {a}");
                assert!(seen_addresses.insert(a.clone()), "duplicate address {a}");
            }
            for h in &e.hosts {
                assert_eq!(h, &h.to_ascii_lowercase(), "host must be lowercase: {h}");
                assert!(!h.contains("://") && !h.contains('/') && !h.starts_with('.') && !h.ends_with('.'), "bad host: {h}");
                assert!(seen_hosts.insert(h.clone()), "duplicate host {h}");
            }
            for b in &e.bundles {
                assert!(!b.trim().is_empty(), "blank bundle in {}", e.name);
                assert!(seen_bundles.insert(b.to_ascii_lowercase()), "duplicate bundle {b}");
            }
            for t in &e.titles {
                assert!(!t.trim().is_empty(), "blank title in {}", e.name);
            }
        }
        // Thaimart sits in no_bots with no custom reason and never names a Thaimart export or connector.
        let thaimart = raw.entries.iter().find(|e| e.name == "Thaimart").expect("Thaimart entry");
        assert_eq!(thaimart.group, Group::NoBots);
        assert!(thaimart.reason.is_none());
        assert_eq!(thaimart.source, "https://thaimart.com/terms-conditions");
        assert!(thaimart.hosts.iter().any(|h| h == "thaimart.com"));
        let note = thaimart.note.as_deref().unwrap_or("").to_ascii_lowercase();
        assert!(!note.contains("connector") && !note.contains("export"));
        assert!(note.contains("effective date") && note.contains("online seller agreement"));
    }

    #[test]
    fn host_matching_handles_subdomains_encodings_userinfo_ports_and_rejects_lookalikes() {
        for listed in [
            "https://seller.shopee.co.th/",
            "https://sub.seller.shopee.co.th/portal/orders",
            "https://accounts.shopee.co.th/login",
            "https://user:pass@seller.shopee.co.th:8443/orders?x=1",
            "https://s%65ller.shopee.co.th/",
            "https%3A%2F%2Fseller.shopee.co.th%2Forders",
            "https://x%2fy@seller.shopee.co.th/",
            "https://seller.shopee.co.th./",
            "HTTPS://SELLER.SHOPEE.CO.TH/",
            "https://seller\u{200B}.shopee.co.th/",
            "https://seller.shopee%E2%80%8B.co.th/",
            "https://seller.shopee%EF%BC%8Eco.th/",
            "https:/seller.shopee.co.th/",
            "https:///seller.shopee.co.th/",
            "view-source:https://seller.shopee.co.th/",
            "blob:https://seller.shopee.co.th/00000000-0000-0000-0000-000000000000",
            "https://seller。shopee。co。th/",
            "https://thaimart.com/",
            "https:/thaimart.com/",
            "https:///thaimart.com/",
            "https://thaimart%E2%80%8B.com/",
            "https://seller.thaimart.com/orders",
            "https://th%61imart.com/",
            "https://s%65ller.th%61imart.com/dashboard",
            "https://user@thaimart.com:443/seller",
            "https://x%2fy@thaimart.com/",
            "https://kbiz.kasikornbank.com/",
            "https://www.scbbusinessanywhere.com/",
            "https://pib.uob.com.sg/auth/",
            "https://www.bizchannel.cimbthai.com/corp/common2/login.do",
            "https://checkout.stripe.com/c/pay/cs_test_123",
            "https://client.2c2p.com:443/2.0/Login",
            "https://dashboard.omise.co/v2",
            "https://wallet.truemoney.com/",
            "https://my.1password.com/vaults",
            "https://remotedesktop.google.com/access",
        ] {
            assert!(refused_address(listed).is_some(), "expected refusal for {listed}");
        }

        // Still encoded after DECODE_ROUNDS (9 nested layers of %25): refused by both places and own_address.
        let nine_rounds = format!("https://%{}65xample.com/", "25".repeat(9));
        assert!(refused_address(&nine_rounds).is_some());
        assert!(crate::computer::room::own_address(&nine_rounds));

        // Look-alikes, bare shopee.co.th, query parameters and unrelated sites stay unmatched.
        for allowed in [
            "https://seller.shopee.co.th.example.com/",
            "https://notshopee.co.th/",
            "https://shopee.co.th/",
            "https://notthaimart.com/",
            "https://thaimart.com.example.org/",
            "https://evilpaypal.com/",
            "https://stripe.com.example.net/",
            "https://kasikornbank.com.attacker.test/",
            "https://example.com/?next=https://thaimart.com/",
            "https://example.com/seller.shopee.co.th",
            "https://thaimart.com@example.com/",
            "file:///Users/demo/thaimart.com.txt",
            "",
        ] {
            assert_eq!(refused_address(allowed), None, "unexpected refusal for {allowed}");
        }
    }

    #[test]
    fn title_matching_catches_no_address_browser_windows_without_false_positives() {
        let safari = App {
            pid: 10,
            name: "Safari".into(),
            bundle: "com.apple.Safari".into(),
            path: "/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari".into(),
            mine: true,
        };
        let editor = App {
            pid: 11,
            name: "TextEdit".into(),
            bundle: "com.apple.TextEdit".into(),
            path: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit".into(),
            mine: true,
        };
        for title in [
            "Thaimart - Safari",
            "Thaimart Seller",
            "Ｔｈａｉｍａｒｔ",
            "Thai\u{200B}mart",
            "K BIZ - Kasikornbank",
            "SCB Business Anywhere",
            "Stripe Checkout",
            "Omise Dashboard",
            "1Password",
            "Bitwarden Vault",
            "AnyDesk",
            "Chrome Remote Desktop",
        ] {
            assert!(refused_window(&safari, title, &[]).is_some(), "expected refusal for browser title {title}");
        }

        // Ordinary documents in non-browser apps (including apps whose names begin with a browser name, such as
        // Archive Utility starting with "arc") are never classified as browsers or refused by title.
        let archive_utility = App {
            pid: 43,
            name: "Archive Utility".into(),
            bundle: "com.apple.archiveutility".into(),
            path: "/System/Library/CoreServices/Applications/Archive Utility.app/Contents/MacOS/Archive Utility".into(),
            mine: true,
        };
        assert!(!is_browser(&archive_utility), "Archive Utility must not match the Arc browser entry");
        assert_eq!(refused_window(&archive_utility, "Thaimart.zip", &[]), None);

        // Arc without a bundle identifier still matches by exact normalized program name.
        let arc = App {
            pid: 44,
            name: "Arc".into(),
            bundle: String::new(),
            path: "/Applications/Arc.app/Contents/MacOS/Arc".into(),
            mine: true,
        };
        assert!(is_browser(&arc), "Arc must match as a browser");
        assert!(refused_window(&arc, "Thaimart - Arc", &[]).is_some());

        for doc in [
            "Instagram captions.docx",
            "flowaccount-invoices.xlsx",
            "thaimart-orders.csv",
            "K BIZ transfer receipt.pdf",
            "Letter to the bank.rtf",
        ] {
            assert_eq!(refused_window(&editor, doc, &[]), None, "non-browser doc refused: {doc}");
        }

        // A browser page that gives a known non-listed address is not refused by title.
        let sheets = vec!["https://docs.google.com/spreadsheets/d/demo".to_string()];
        assert_eq!(refused_window(&safari, "Facebook Ads budget - Google Sheets", &sheets), None);
        assert_eq!(refused_window(&safari, "Thaimart order export - Google Sheets", &sheets), None);

        // Non-web/internal browser URLs, extension popups, and zero-width strings must NEVER skip title fallback.
        for non_web in [
            "about:blank",
            "about:srcdoc",
            "data:text/html,<h1>K BIZ</h1>",
            "blob:null/1234-5678",
            "chrome://tab-search.top-chrome/",
            "chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/popup.html",
            "safari-web-extension://1234-5678/popup.html",
            "moz-extension://1234-5678/popup.html",
            "file:///Users/demo/kbiz.html",
            "\u{200B}",
        ] {
            let addrs = vec![non_web.to_string()];
            assert!(
                refused_window(&safari, "K BIZ - Kasikornbank", &addrs).is_some(),
                "non-web address {non_web:?} bypassed title fallback"
            );
            assert!(
                refused_window(&safari, "1Password", &addrs).is_some(),
                "non-web address {non_web:?} bypassed password-manager title fallback"
            );
        }

        // A sibling AXWebArea exposing an allowed https URL must NOT skip title fallback when another AXWebArea
        // omitted AXURL (`unaddressed_web_area == true`) or exposed a non-web URL (`about:blank`, `data:`,
        // `blob:null`, `*-extension://`, `file://`).
        assert!(
            refused_window_checked(&safari, "K BIZ - Kasikornbank", &["https://notes.example/".to_string()], true)
                .is_some(),
            "unaddressed sibling AXWebArea bypassed title fallback"
        );
        for mixed_non_web in [
            "about:blank",
            "data:text/html,<h1>K BIZ</h1>",
            "blob:null/1234-5678",
            "chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/popup.html",
            "file:///Users/demo/kbiz.html",
        ] {
            let mixed = vec!["https://notes.example/".to_string(), mixed_non_web.to_string()];
            assert!(
                refused_window(&safari, "K BIZ - Kasikornbank", &mixed).is_some(),
                "mixed https + {mixed_non_web:?} bypassed title fallback"
            );
        }

        // Safari Web Apps and Chrome PWAs count as browsers for title fallback.
        let safari_pwa = App {
            pid: 51,
            name: "K BIZ".into(),
            bundle: "com.apple.Safari.WebApp.1234-ABCD".into(),
            path: "/Users/demo/Applications/K BIZ.app/Contents/MacOS/WebApp".into(),
            mine: true,
        };
        let chrome_pwa = App {
            pid: 52,
            name: "1Password".into(),
            bundle: "com.google.Chrome.app.abcdef".into(),
            path: "/Users/demo/Applications/Chrome Apps.localized/1Password.app/Contents/MacOS/app_mode_loader".into(),
            mine: true,
        };
        assert!(is_browser(&safari_pwa));
        assert!(is_browser(&chrome_pwa));
        assert!(refused_window(&safari_pwa, "K BIZ - Kasikornbank", &[]).is_some());
        assert!(refused_window(&chrome_pwa, "1Password", &[]).is_some());

        // Decomposed / reordered Unicode in Thai window titles normalizes via NFC before title matching
        // (mai ek U+0E48 before sara uu U+0E39 -> NFC reorders to sara uu then mai ek).
        assert_eq!(normalize_title("ก\u{0E48}\u{0E38}"), "ก\u{0E38}\u{0E48}");
        assert!(refused_title("เข้าส\u{0E48}\u{0E39}ระบบผู้ขาย Shopee").is_some());

        // Regional 1Password & Bitwarden EU/CA hosts are refused.
        for regional in [
            "https://my.1password.eu/",
            "https://my.1password.ca/",
            "https://bitwarden.eu/",
            "https://id.bitwarden.eu/",
            "https://vault.bitwarden.eu/",
        ] {
            assert!(refused_address(regional).is_some(), "regional vault host not refused: {regional}");
        }

        for safe in [
            "Shopee Seller Centre",
            "Letter to the bank.rtf",
            "Promise.md",
            "Compromise notes",
            "notthaimart.com - Notes",
            "Untitled",
            "",
        ] {
            assert_eq!(refused_window(&safari, safe, &[]), None, "unexpected refusal for title {safe}");
        }
    }

    #[test]
    fn app_matching_refuses_password_managers_and_remote_control_by_bundle_or_program() {
        let app = |name: &str, bundle: &str, path: &str| App {
            pid: 99,
            name: name.into(),
            bundle: bundle.into(),
            path: path.into(),
            mine: true,
        };
        for (a, group_word) in [
            (app("1Password", "com.1password.1password", "/Applications/1Password.app/Contents/MacOS/1Password"), "password managers"),
            (app("Helper", " com.1password.1password ", "/Applications/Helper.app/Contents/MacOS/Helper"), "password managers"),
            (app("Helper", "", "C:\\Program Files\\1Password\\1Password.Exe"), "password managers"),
            (app("Helper", "com.1password.1password", "/Applications/Helper.app/Contents/MacOS/Helper"), "password managers"),
            (app("Bitwarden", "com.bitwarden.desktop", "/Applications/Bitwarden.app/Contents/MacOS/Bitwarden"), "password managers"),
            (app("KeePassXC", "org.keepassxc.keepassxc", "/Applications/KeePassXC.app/Contents/MacOS/KeePassXC"), "password managers"),
            (app("KeePass", "", "/Users/demo/bin/KeePass"), "password managers"),
            (app("Proton Pass", "me.proton.pass.electron", "/Applications/Proton Pass.app/Contents/MacOS/Proton Pass"), "password managers"),
            (app("AnyDesk", "com.philandro.anydesk", "/Applications/AnyDesk.app/Contents/MacOS/AnyDesk"), "remote control"),
            (app("TeamViewer", "com.teamviewer.TeamViewer", "/Applications/TeamViewer.app/Contents/MacOS/TeamViewer"), "remote control"),
            (app("RustDesk", "com.carriez.RustDesk", "/Applications/RustDesk.app/Contents/MacOS/RustDesk"), "remote control"),
            (app("Screen Sharing", "com.apple.ScreenSharing", "/System/Applications/Utilities/Screen Sharing.app/Contents/MacOS/Screen Sharing"), "remote control"),
            (app("iPhone Mirroring", "com.apple.ScreenContinuity", "/System/Applications/iPhone Mirroring.app/Contents/MacOS/iPhone Mirroring"), "remote control"),
        ] {
            let why = refused_app(&a).unwrap_or_else(|| panic!("expected refusal for {}", a.name));
            assert!(why.contains(group_word), "{}: {why}", a.name);
        }
        for safe in [
            app("TextEdit", "com.apple.TextEdit", "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit"),
            app("Notes", "com.apple.Notes", "/System/Applications/Notes.app/Contents/MacOS/Notes"),
            app("Safari", "com.apple.Safari", "/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari"),
            app("Shopee", "com.example.app", "/Applications/Shopee.app/Contents/MacOS/Shopee"),
            // Multibyte UTF-8 executable names (Thai, emoji, accented Latin) must never panic in `strip_exe_suffix`.
            app("ไทย", "com.example.thai", "/Applications/ไทย.app/Contents/MacOS/ไทย"),
            app("แอป", "com.example.app2", "แอป"),
            app("a😊b", "com.example.emoji", "a😊b"),
            app("éaé", "com.example.latin", "éaé"),
            app("ไทย", "com.example.thai2", "ไทย.ExE"),
        ] {
            assert_eq!(refused_app(&safe), None, "unexpected refusal for {}", safe.name);
            let _ = is_browser(&safe);
        }
    }

    #[test]
    fn browser_developer_tools_windows_are_refused_by_address_and_title_without_blocking_ordinary_pages() {
        let chrome = App {
            pid: 60,
            name: "Google Chrome".into(),
            bundle: "com.google.Chrome".into(),
            path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".into(),
            mine: true,
        };
        let safari = App {
            pid: 61,
            name: "Safari".into(),
            bundle: "com.apple.Safari".into(),
            path: "/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari".into(),
            mine: true,
        };
        let firefox = App {
            pid: 62,
            name: "Firefox".into(),
            bundle: "org.mozilla.firefox".into(),
            path: "/Applications/Firefox.app/Contents/MacOS/firefox".into(),
            mine: true,
        };
        let editor = App {
            pid: 63,
            name: "TextEdit".into(),
            bundle: "com.apple.TextEdit".into(),
            path: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit".into(),
            mine: true,
        };

        // Developer tools addresses are refused regardless of what page or title they inspect.
        for addr in [
            "devtools://devtools/bundled/inspector.html",
            "DEVTOOLS://devtools/bundled/inspector.html?ws=127.0.0.1:9222",
            "devtools\u{200B}://devtools/bundled/inspector.html",
            "devtools%3a//devtools/bundled/inspector.html",
            "chrome-devtools://devtools/bundled/inspector.html",
            "edge-devtools://devtools/bundled/inspector.html",
            "web-inspector://index.html",
            "inspector://index.html",
            "about:devtools-toolbox?type=tab&id=1",
            "about:%64evtools-toolbox",
            "about:./devtools-toolbox",
            "about:a/../devtools-toolbox",
            "about:a%3f/../devtools-toolbox",
            "%61bout:devtools-toolbox",
            "about:debugging#/runtime/this-firefox",
            "chrome://devtools/content/framework/toolbox-window.xhtml",
            "chrome://inspect/#devices",
            "chrome://ins%70ect/#devices",
            "chrome%3a//inspect/#devices",
            "edge://inspect/#devices",
            "brave://inspect/#devices",
            "file:///System/Library/PrivateFrameworks/WebInspectorUI.framework/Versions/A/Resources/Main.html",
            "view-source:devtools://devtools/bundled/inspector.html",
            "view-source%3adevtools://devtools/bundled/inspector.html",
            "view-source:  view-source:devtools://devtools/bundled/inspector.html",
            "blob:devtools://devtools/bundled/inspector.html",
            "blob:chrome://inspect",
        ] {
            let why = refused_address(addr).unwrap_or_else(|| panic!("expected refusal for {addr}"));
            assert!(why.to_ascii_lowercase().contains("developer tools"), "{addr}: {why}");
            assert!(refused_window(&chrome, "Example", &[addr.to_string()]).is_some(), "{addr}");
            assert!(
                refused_window(&chrome, "Example", &["https://example.com/".to_string(), addr.to_string()]).is_some(),
                "docked {addr}"
            );
        }

        // Detached developer tools windows without a devtools address (such as Safari's Web Inspector or
        // Firefox's Developer Tools) are refused by window title in browsers.
        for (browser, title) in [
            (&chrome, "DevTools"),
            (&chrome, "DevTools - example.com/dashboard"),
            (&chrome, "DevTools - seller.shopee.co.th/portal"),
            (&chrome, "DevTools - app.manut.xyz/approve/tok"),
            (&chrome, "Dev\u{200B}Tools - example.com"),
            (&safari, "Web Inspector"),
            (&safari, "Web Inspector — example.com"),
            (&safari, "Web Inspector—example.com"),
            (&safari, "Web Inspector - example.com"),
            (&safari, "ตัวตรวจสอบเว็บ — example.com"),
            (&firefox, "Developer Tools — https://example.com"),
            (&firefox, "Developer Tools — Inspector — example.com"),
            (&firefox, "Web Developer Tools"),
            (&firefox, "Browser Toolbox"),
            (&firefox, "Browser Console"),
            (&firefox, "เครื่องมือสำหรับนักพัฒนา — example.com"),
            (&firefox, "เครื่องมือสำหรับนักพัฒนาเว็บ"),
            (&firefox, "เครื่องมือสำหรับนักพัฒนาเว็บ — example.com"),
        ] {
            let why = refused_window(browser, title, &[])
                .unwrap_or_else(|| panic!("expected title refusal for {title}"));
            assert!(why.to_ascii_lowercase().contains("developer tools"), "{title}: {why}");
            assert!(refused_title(title).is_some(), "expected refused_title for {title}");
        }

        // Ordinary web pages (with verified HTTP/HTTPS origins), ordinary no-address titles, and non-browser
        // documents mentioning DevTools or Web Inspector stay allowed.
        for (app, title, addrs) in [
            (&chrome, "DevTools - Chrome for Developers", vec!["https://developer.chrome.com/docs/devtools".into()]),
            (&safari, "Web Inspector — WebKit", vec!["https://webkit.org/web-inspector/".into()]),
            (&firefox, "Developer Tools — MDN Web Docs", vec!["https://developer.mozilla.org/en-US/docs/Tools".into()]),
            (&chrome, "Using Chrome DevTools - Blog", vec![]),
            (&chrome, "DevTools-based guide", vec![]),
            (&safari, "Web Inspector guide", vec![]),
            (&firefox, "Notes on Developer Tools", vec![]),
            (&chrome, "Example", vec!["https://example.com/?next=devtools://devtools/bundled/inspector.html".into()]),
            (&chrome, "Settings", vec!["chrome://settings/".into()]),
            (&safari, "Notes", vec!["file:///Users/demo/devtools-notes.txt".into()]),
            (&editor, "DevTools - notes.txt", vec![]),
            (&editor, "Web Inspector.md", vec![]),
        ] {
            assert_eq!(refused_window(app, title, &addrs), None, "unexpected refusal for ({}, {title}, {addrs:?})", app.name);
        }
    }

    #[test]
    fn browser_password_pages_untitled_extensions_and_password_apps_are_refused_without_blocking_ordinary_titles() {
        let chrome = App {
            pid: 70,
            name: "Google Chrome".into(),
            bundle: "com.google.Chrome".into(),
            path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".into(),
            mine: true,
        };
        let safari = App {
            pid: 71,
            name: "Safari".into(),
            bundle: "com.apple.Safari".into(),
            path: "/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari".into(),
            mine: true,
        };
        let editor = App {
            pid: 72,
            name: "TextEdit".into(),
            bundle: "com.apple.TextEdit".into(),
            path: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit".into(),
            mine: true,
        };

        // Built-in browser password pages and Google/iCloud password pages by host/path.
        for addr in [
            "chrome://password-manager",
            "chrome://password-manager/passwords",
            "chrome://settings/passwords",
            "CHROME://SETTINGS/PASSWORDS",
            "chrome://settings/autofill/../passwords",
            "chrome://settings/%70asswords",
            "chrome://settings/a%3f/..%2fpasswords",
            "chrome%3a//settings/passwords",
            "view-source%3achrome://settings/passwords",
            "brave://password-manager/passwords",
            "brave://settings/passwords",
            "edge://wallet/passwords",
            "edge://settings/passwords",
            "vivaldi://password-manager/passwords",
            "opera://password-manager/passwords",
            "arc://password-manager/passwords",
            "about:logins",
            "about:%6cogins",
            "%61bout:logins",
            "about:a%3f/../logins",
            "view-source:  view-source:about:logins",
            "about:logins?filter=shop",
            "https://passwords.google.com/",
            "https://www.google.com/passwords",
            "https://www.google.com/a%3f/..%2fpasswords",
            "https://myaccount.google.com/passwords/settings",
            "https://myaccount.google.com/u/0/passwords",
            "https://myaccount.google.com/u/1/passwords/settings",
            "https://icloud.com/passwords",
            "https://www.icloud.com/passwords/",
            "https://www.icloud.com/passwords/item/1",
            "https://www.icloud.com/a/../passwords",
            "https://www.icloud.com/%70asswords",
            "https://www.icloud.com/a%3f/..%2fpasswords",
            "https://x%2fy@www.icloud.com/%70asswords",
            "https://keepersecurity.eu/vault",
            "https://govcloud.keepersecurity.us/vault",
        ] {
            let why = refused_address(addr).unwrap_or_else(|| panic!("expected refusal for {addr}"));
            assert!(why.contains("password managers"), "{addr}: {why}");
        }

        // Google and iCloud outside password paths stay allowed.
        for allowed in [
            "https://www.google.com/",
            "https://www.google.com/search?q=passwords",
            "https://docs.google.com/document/d/demo",
            "https://mail.google.com/mail/u/0/",
            "https://myaccount.google.com/u/0/security",
            "https://www.icloud.com/",
            "https://www.icloud.com/notes/",
            "https://www.icloud.com/iclouddrive/",
            "https://www.icloud.com/passwords-guide",
            "about:loginscreen",
            "chrome://settings/appearance",
        ] {
            assert_eq!(refused_address(allowed), None, "unexpected address refusal for {allowed}");
        }

        // English and Thai password manager titles in browsers without a verified origin.
        for title in [
            "Google Password Manager",
            "Password Manager - Google Chrome",
            "Saved Passwords",
            "Logins and Passwords",
            "iCloud Passwords",
            "เครื่องมือจัดการรหัสผ่าน",
            "เครื่องมือจัดการรหัสผ่านของ Google",
            "ตัวจัดการรหัสผ่าน",
            "การเข้าสู่ระบบและรหัสผ่าน",
            "รหัสผ่านที่บันทึกไว้",
            "รหัสผ่าน iCloud",
        ] {
            assert!(refused_window(&chrome, title, &[]).is_some(), "expected title refusal for {title}");
        }

        // Untitled browser extension windows are refused; named benign extensions and plain empty browser titles stay allowed.
        for ext in [
            "chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/popup.html",
            "chrome%2dextension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/popup.html",
            "chrome-extension%3a//aeblfdkhhhdcdjpifhhbdiojplfjncoa/popup.html",
            "safari-web-extension://1234-5678/popup.html",
            "safari-extension://1234-5678/popup.html",
            "moz-extension://1234-5678/popup.html",
        ] {
            for blank in ["", "   ", "\u{200B}"] {
                assert!(
                    refused_window(&chrome, blank, &[ext.to_string()]).is_some(),
                    "expected untitled extension refusal for ({blank:?}, {ext})"
                );
            }
            assert_eq!(refused_window(&chrome, "Grammarly", &[ext.to_string()]), None);
        }
        assert_eq!(refused_window(&safari, "", &[]), None);

        // Ordinary pages and documents that merely mention "password" must stay allowed.
        for (app, title, addrs) in [
            (&chrome, "How to choose a strong password", vec![]),
            (&chrome, "Reset your password - Example", vec![]),
            (&chrome, "Change password", vec![]),
            (&chrome, "Goal Keeper - Notes", vec![]),
            (&chrome, "ลืมรหัสผ่าน", vec![]),
            (&chrome, "เปลี่ยนรหัสผ่าน", vec![]),
            (&chrome, "Password Manager comparison - Google Docs", vec!["https://docs.google.com/document/d/1".into()]),
            (&chrome, "Best Password Manager", vec!["https://example.com/blog/password-manager".into()]),
            (&safari, "Notes - iCloud", vec!["https://www.icloud.com/notes/".into()]),
            (&editor, "Password reset notes.txt", vec![]),
            (&editor, "Password manager checklist.md", vec![]),
            (&editor, "เครื่องมือจัดการรหัสผ่าน.txt", vec![]),
        ] {
            assert_eq!(
                refused_window(app, title, &addrs),
                None,
                "unexpected refusal for ({}, {title}, {addrs:?})",
                app.name
            );
        }

        // Additional native macOS password manager apps.
        let mk = |name: &str, bundle: &str, path: &str| App {
            pid: 90,
            name: name.into(),
            bundle: bundle.into(),
            path: path.into(),
            mine: true,
        };
        for app in [
            mk("Keeper Password Manager", "", "/Applications/Keeper Password Manager.app/Contents/MacOS/Keeper"),
            mk("NordPass", "", "/Applications/NordPass.app/Contents/MacOS/NordPass"),
            mk("RoboForm", "", "/Applications/RoboForm.app/Contents/MacOS/RoboForm"),
            mk("Enpass", "in.sinew.Enpass-Desktop", "/Applications/Enpass.app/Contents/MacOS/Enpass"),
            mk("Helper", "in.sinew.Enpass-Desktop.App", "/Applications/Helper.app/Contents/MacOS/Helper"),
            mk("Strongbox", "", "/Applications/Strongbox.app/Contents/MacOS/Strongbox"),
            mk("MacPass", "com.hicknhacksoftware.MacPass", "/Applications/MacPass.app/Contents/MacOS/MacPass"),
        ] {
            let why = refused_app(&app).unwrap_or_else(|| panic!("expected refusal for {}", app.name));
            assert!(why.contains("password managers"), "{}: {why}", app.name);
        }
        assert_eq!(refused_app(&mk("Keeper of Notes", "", "/Applications/Keeper of Notes.app/Contents/MacOS/KeeperOfNotes")), None);
    }
}
