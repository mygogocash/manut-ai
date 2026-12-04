//! The update channel (item 111, owner 27 Nov 2026; opt-in Alpha, item 111f, owner 4 Dec 2026): Stable or Alpha, chosen in
//! Settings › General › Updates and kept on this Mac by the page. The person sees "Alpha"; inside, the channel is still
//! named `nightly`, as the workflow, its feed and its key are, so nothing already published moves.
//!
//! Why this is Rust and not one more option on the page's `check()`: `@tauri-apps/plugin-updater` 2.14.1's `check` takes
//! only headers, timeout, proxy and target, so the page cannot name an endpoint or a key. `tauri-plugin-updater` 2.14.1
//! does let the shell: `UpdaterBuilder::endpoints` and `UpdaterBuilder::pubkey` override tauri.conf.json's for one check,
//! and the update that check makes keeps that key for its download (its own `context`). So the page names a channel and
//! this file maps it to one feed and the one key that feed is signed with. The page never sends an address or a key.
//!
//! The rule since 111f (it replaces 141c's "a stable build refuses Nightly"): a check on Stable reads Stable's feed and
//! verifies against the stable key only; a check on Alpha reads Alpha's feed and verifies against the alpha key only. A
//! feed is never verified with the other channel's key. Both keys are pinned at build time: the stable one is the public
//! key in the repository's tauri.conf.json (read from the file itself, so a nightly build's `--config` override of the
//! plugin's key does not change it), and the alpha one is `NIGHTLY_UPDATER_PUBKEY` given to the build, which the release
//! and nightly workflows pass from the repository variable of that name. A build made without it holds no alpha key and
//! refuses Alpha here before the updater is reached or a request is made, as 141c did.
//!
//! Both channels come here, Stable too: a nightly build's tauri.conf.json names Alpha's feed and key (nightly.mjs), so the
//! plugin's own `check` would read Alpha there even with Stable chosen. The update this makes goes into the same resource
//! table the plugin's own `check` uses, so the plugin's `download` and `install` commands act on it unchanged.

use serde::Serialize;
use tauri::{Manager, Webview};
use tauri_plugin_updater::UpdaterExt;

/// Stable's feed, the same address tauri.conf.json carries. GitHub serves `releases/latest` from the newest release that is
/// published and not a prerelease, so it moves only when the owner publishes. A test pins the two together.
pub const STABLE_FEED: &str = "https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json";
/// Alpha's feed: one fixed prerelease, tagged `nightly`, whose only job is to hold `nightly.json`. GitHub has no
/// "latest prerelease" address, so the nightly workflow (.github/workflows/nightly-desktop.yml) rewrites this file after
/// every good build; it names the files of that night's `nightly-<date>` release.
pub const NIGHTLY_FEED: &str = "https://github.com/mygogocash/manut-ai/releases/download/nightly/nightly.json";

/// The alpha key's public half as this build was given it, or None. Public by nature, so baking it in is safe; an empty
/// value counts as none (`alpha_key`).
const BUILT_ALPHA_KEY: Option<&str> = option_env!("NIGHTLY_UPDATER_PUBKEY");

/// The page's word for a refused Alpha: a build without the key cannot verify Alpha's files, so it never asks for them.
const NO_ALPHA: &str = "Alpha updates need a build that holds the alpha key";

/// The stable key: the updater's public key in the repository's tauri.conf.json as it was at build time.
pub fn stable_key() -> String {
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json is JSON");
    conf["plugins"]["updater"]["pubkey"].as_str().unwrap_or_default().trim().to_string()
}

/// The alpha key this build holds. None for no value, an empty one, or the stable key itself: the nightly must have a key
/// of its own (nightly.mjs refuses the stable one too), or "never verify a feed with the other channel's key" means nothing.
pub fn alpha_key(built: Option<&str>, stable: &str) -> Option<String> {
    let key = built?.trim();
    (!key.is_empty() && key != stable).then(|| key.to_string())
}

/// What one check reads and the only key it trusts.
#[derive(Debug, PartialEq, Eq)]
pub struct Plan {
    pub feed: &'static str,
    pub pubkey: String,
}

/// The feed and key for `channel`. An unknown name is refused, and so is Alpha in a build that holds no alpha key.
pub fn plan(channel: &str, stable: &str, alpha: Option<&str>) -> Result<Plan, String> {
    match channel {
        "stable" => Ok(Plan { feed: STABLE_FEED, pubkey: stable.to_string() }),
        "nightly" => alpha.map(|k| Plan { feed: NIGHTLY_FEED, pubkey: k.to_string() }).ok_or_else(|| NO_ALPHA.to_string()),
        _ => Err(format!("Unknown update channel: {channel}")),
    }
}

/// What the page's `Update` class is built from: the plugin's own `check` returns exactly these fields.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    rid: tauri::ResourceId,
    current_version: String,
    version: String,
    date: Option<String>,
    body: Option<String>,
    raw_json: serde_json::Value,
}

/// Looks for an update on `channel`'s feed. None means this is the newest build on that channel. The updater installs only
/// a version newer than the running one, so going back to Stable on an Alpha build waits for the next stable release newer
/// than it rather than going back a version (docs/decisions/111f-alpha-channel.md).
#[tauri::command]
pub async fn check_update_channel<R: tauri::Runtime>(webview: Webview<R>, channel: String, timeout: Option<u64>) -> Result<Option<Metadata>, String> {
    let stable = stable_key();
    let alpha = alpha_key(BUILT_ALPHA_KEY, &stable);
    check_with_keys(webview, &channel, timeout, &stable, alpha.as_deref()).await
}

async fn check_with_keys<R: tauri::Runtime>(webview: Webview<R>, channel: &str, timeout: Option<u64>, stable: &str, alpha: Option<&str>) -> Result<Option<Metadata>, String> {
    // The App Store edition has no updater plugin registered (lib.rs), and asking its state would panic.
    if crate::app_store::APP_STORE {
        return Err("This edition is updated by the Mac App Store".into());
    }
    let plan = plan(channel, stable, alpha)?;
    let url = tauri::Url::parse(plan.feed).map_err(|e| e.to_string())?;
    let mut builder = webview.updater_builder().endpoints(vec![url]).map_err(|e| e.to_string())?.pubkey(plan.pubkey);
    if let Some(ms) = timeout {
        builder = builder.timeout(std::time::Duration::from_millis(ms));
    }
    let updater = builder.build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let meta = Metadata {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        date: None,
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
        rid: webview.resources_table().add(update),
    };
    Ok(Some(meta))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALPHA: &str = "made-up-alpha-public-key";

    fn mock_window() -> tauri::WebviewWindow<tauri::test::MockRuntime> {
        let app = tauri::test::mock_builder().build(tauri::test::mock_context(tauri::test::noop_assets())).unwrap();
        tauri::WebviewWindowBuilder::new(&app, "updates", Default::default()).build().unwrap()
    }

    #[test]
    fn alpha_reads_alphas_feed_with_the_alpha_key_only() {
        let stable = stable_key();
        assert_eq!(plan("nightly", &stable, Some(ALPHA)), Ok(Plan { feed: NIGHTLY_FEED, pubkey: ALPHA.into() }));
    }

    #[test]
    fn stable_reads_stables_feed_with_the_stable_key_only_whether_or_not_the_build_holds_alpha() {
        let stable = stable_key();
        assert!(!stable.is_empty());
        for alpha in [None, Some(ALPHA)] {
            assert_eq!(plan("stable", &stable, alpha), Ok(Plan { feed: STABLE_FEED, pubkey: stable.clone() }));
        }
    }

    #[test]
    fn a_build_with_no_alpha_key_refuses_alpha_before_any_request() {
        // No updater plugin is registered, so reaching it would panic instead of making a network request.
        let window = mock_window();
        let result = tauri::async_runtime::block_on(check_with_keys(window.as_ref().clone(), "nightly", Some(1), &stable_key(), None));
        assert_eq!(result.err().as_deref(), Some(NO_ALPHA));
        assert_eq!(plan("nightly", &stable_key(), None), Err(NO_ALPHA.to_string()));
    }

    #[test]
    fn an_unknown_channel_is_refused_before_any_request() {
        let window = mock_window();
        for bad in ["", "alpha", "Nightly", "beta", "https://example.com/x.json"] {
            let result = tauri::async_runtime::block_on(check_with_keys(window.as_ref().clone(), bad, Some(1), &stable_key(), Some(ALPHA)));
            assert_eq!(result.err(), Some(format!("Unknown update channel: {bad}")), "{bad}");
        }
    }

    #[test]
    fn the_alpha_key_is_none_when_missing_empty_or_the_stable_key() {
        let stable = stable_key();
        assert_eq!(alpha_key(None, &stable), None);
        assert_eq!(alpha_key(Some(""), &stable), None);
        assert_eq!(alpha_key(Some("  \n"), &stable), None);
        assert_eq!(alpha_key(Some(&stable), &stable), None);
        assert_eq!(alpha_key(Some(&format!(" {stable}\n")), &stable), None);
        assert_eq!(alpha_key(Some(&format!("{ALPHA}\n")), &stable), Some(ALPHA.to_string()));
    }

    #[test]
    fn each_channel_reads_its_own_https_feed() {
        assert_ne!(STABLE_FEED, NIGHTLY_FEED);
        for feed in [STABLE_FEED, NIGHTLY_FEED] {
            assert!(feed.starts_with("https://github.com/mygogocash/manut-ai/releases/"), "{feed}");
            tauri::Url::parse(feed).unwrap();
        }
    }

    #[test]
    fn stable_is_the_endpoint_and_key_tauri_conf_json_carries() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["plugins"]["updater"]["endpoints"], serde_json::json!([STABLE_FEED]));
        assert_eq!(conf["plugins"]["updater"]["pubkey"].as_str().map(str::trim), Some(stable_key().as_str()));
    }
}
