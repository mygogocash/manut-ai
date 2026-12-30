//! Computer use (item 82, docs/computer-use.md): the person's agent can look at and work the windows of any app on
//! this Mac when asked, as Orca's Computer Use does (`stablyai/orca`, MIT), and everything that changes something asks
//! first, once, through the chat's own card.
//!
//! - Settings › Computer reads the two permissions macOS keeps for this app, without asking for either ([`Status`],
//!   `computer_status`), and opens the right pane of System Settings for each (`computer_open`), which grants nothing
//!   by itself.
//! - A chat's Claude Code is handed an MCP server, this same program started as `manut --computer-mcp` (`mcp.rs`),
//!   and a skill that says how to use it (`SKILL.md`, from Orca's guide). The server relays each call to the shell
//!   over a socket only this user can open, which serves only this app's own program started under that chat's Claude
//!   Code, read from the kernel (`hub.rs`), and the shell does the looking and acting (`mac.rs`), so the permissions
//!   are the app's and every check is in one place (`room.rs`).
//! - Each call Claude Code asks permission for comes to the shell first (`tap.rs`): a look at an app the person allowed
//!   in this chat, or the list of apps, is answered at once; anything else is the chat's card, and only the person's
//!   Allow once lets that one call run, once.
//!
//! - A key the person sets (`snap.rs`, item 104) reads the front window of any app with the same reader and refusals,
//!   masks it, and opens a new chat whose box holds it, sent only when the person presses Send.
//!
//! Elsewhere than macOS there is no computer use: the commands say so and no chat is handed the tools.

pub mod capture;
pub mod hub;
pub mod keys;
pub mod mcp;
pub mod nfc;
pub mod outcome;
pub mod places;
pub mod privacy;
pub mod risk;
pub mod room;
pub mod settle;
pub mod snap;
pub mod stop;
pub mod tap;
pub mod vision;

#[cfg(test)]
pub mod stand;

#[cfg(test)]
mod c6_tests;

#[cfg(target_os = "macos")]
pub mod mac;

use serde::Serialize;

/// The MCP server's name in Claude Code's configuration: its tools are `mcp__manut-computer__<tool>`.
pub const SERVER: &str = "manut-computer";

/// The panes of System Settings the page opens, each a fixed address (the page names only the pane). The first two are the
/// addresses Orca opens for the same two permissions (`native/computer-use-macos/.../main.swift`,
/// `openAccessibilitySettings` and `openScreenRecordingSettings`; `src/main/ipc/developer-permissions`). The third is the
/// Files and Folders pane, where macOS lists the folders (Desktop, Documents, Downloads) an app was refused or allowed
/// (item 324b, the chat column's folder-permission page).
pub const ACCESSIBILITY_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
pub const SCREEN_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
pub const FOLDERS_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

/// What Settings › Computer shows, read without asking the person or macOS for anything.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Computer use works here at all (the Mac app).
    pub mac: bool,
    /// macOS lets this app use accessibility: read windows' text and controls, and act in them.
    pub accessibility: bool,
    /// macOS lets this app capture the screen: pictures of windows.
    pub screen: bool,
    /// This copy is signed with a Developer ID (or by the App Store), so macOS keeps both permissions across updates.
    /// An ad hoc or unsigned build (0.1.1) is tied to its own code, and each update is asked again (TN3127).
    pub signed: bool,
}

/// The address of `pane`, or None for anything but the three panes.
pub fn pane_address(pane: &str) -> Option<&'static str> {
    match pane {
        "accessibility" => Some(ACCESSIBILITY_PANE),
        "screen" => Some(SCREEN_PANE),
        "folders" => Some(FOLDERS_PANE),
        _ => None,
    }
}

/// Whether this running copy is signed by a certificate Apple issued (a Developer ID or the App Store), read from its
/// own signature: the code requirement `anchor apple generic` holds only then, and never for an ad hoc signature.
#[cfg(target_os = "macos")]
fn signed_by_apple() -> bool {
    use security_framework::os::macos::code_signing::{Flags, SecCode, SecRequirement};
    let Ok(req) = "anchor apple generic".parse::<SecRequirement>() else { return false };
    SecCode::for_self(Flags::NONE).and_then(|c| c.check_validity(Flags::NONE, &req)).is_ok()
}

/// Reads the two permissions and the signature. Nothing here can show a prompt: both reads are the ones Apple
/// documents as asking nothing.
pub fn status() -> Status {
    #[cfg(target_os = "macos")]
    {
        Status { mac: true, accessibility: mac::accessibility_granted(), screen: mac::screen_granted(), signed: signed_by_apple() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        Status { mac: false, accessibility: false, screen: false, signed: false }
    }
}

/// Settings › Computer reads where things stand (each time it opens, on Re-check, and when the window comes back to the
/// front from System Settings).
#[tauri::command]
pub async fn computer_status() -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(status).await.map_err(|e| e.to_string())
}

/// Opens `pane` ("accessibility", "screen" or "folders") of System Settings › Privacy & Security, where the person turns Manut AI
/// on. Grants nothing: only the person can, there.
#[tauri::command]
pub async fn computer_open(pane: String) -> Result<(), String> {
    let address = pane_address(&pane).ok_or("not a pane computer use opens")?;
    if !cfg!(target_os = "macos") {
        return Err("Computer use is on the Mac only".into());
    }
    tauri_plugin_opener::open_url(address, None::<&str>).map_err(|e| e.to_string())
}

/// Current active computer use job snapshot for the small running bar, if any (main window only).
#[tauri::command]
pub fn computer_job_status(webview: tauri::Webview) -> Result<Option<stop::ComputerJob>, String> {
    crate::main_window_only(webview.label())?;
    Ok(hub::job_status())
}

/// Main window subscribes to computer use job status updates on a private channel (never an app-wide event).
#[tauri::command]
pub fn computer_job_listen(webview: tauri::Webview, on_state: tauri::ipc::Channel<Option<stop::ComputerJob>>) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    hub::listen_jobs(std::sync::Arc::new(move |job| {
        let _ = on_state.send(job);
    }));
    Ok(())
}

/// Stop button on the running bar: stops every active computer use room immediately, drops waiting actions and releases
/// held keys/buttons (main window only).
#[tauri::command]
pub async fn computer_stop(webview: tauri::Webview) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(hub::stop_all).await.map_err(|e| e.to_string())
}

/// New message sent in chat `scope` (`"agent:<session>"` or `"buddy:<chat_id>"`) while a computer use job runs: lets
/// the action in hand finish, raises the run number on that chat's room alone, and tells the agent "the person said
/// more" on its next call (main window only).
#[tauri::command]
pub async fn computer_redirect(webview: tauri::Webview, scope: String) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    let scope = scope.trim().to_string();
    if scope.is_empty() || scope.len() > 256 {
        return Err("invalid computer redirect scope".into());
    }
    tauri::async_runtime::spawn_blocking(move || hub::redirect_scope(&scope)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The page names a pane, never an address, and only the three panes open.
    #[test]
    fn opens_only_the_three_panes_of_system_settings() {
        assert_eq!(pane_address("folders"), Some("x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"));
        assert_eq!(pane_address("accessibility"), Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"));
        assert_eq!(pane_address("screen"), Some("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"));
        for other in ["", "Accessibility", "microphone", "x-apple.systempreferences:com.apple.preference.security", "https://example.com", "screen ", "Folders", "files"] {
            assert_eq!(pane_address(other), None, "{other}");
        }
    }

    /// Reading where things stand asks nothing: no function that prompts is named anywhere in computer use, and nothing
    /// asks macOS to grant anything (the two prompting calls, and Accessibility's prompt option). Only the person can
    /// grant either permission, in System Settings. ScreenCaptureKit (`SCShareableContent`) appears only inside
    /// `capture.rs`, strictly gated behind `CGPreflightScreenCaptureAccess()`.
    #[test]
    fn reading_the_permissions_never_prompts() {
        let files = [
            ("mod.rs", include_str!("mod.rs")),
            ("mac.rs", include_str!("mac.rs")),
            ("nfc.rs", include_str!("nfc.rs")),
            ("places.rs", include_str!("places.rs")),
            ("risk.rs", include_str!("risk.rs")),
            ("room.rs", include_str!("room.rs")),
            ("hub.rs", include_str!("hub.rs")),
            ("tap.rs", include_str!("tap.rs")),
            ("mcp.rs", include_str!("mcp.rs")),
            ("snap.rs", include_str!("snap.rs")),
            ("stop.rs", include_str!("stop.rs")),
            ("privacy.rs", include_str!("privacy.rs")),
            ("settle.rs", include_str!("settle.rs")),
            ("outcome.rs", include_str!("outcome.rs")),
            ("vision.rs", include_str!("vision.rs")),
        ];
        for (name, src) in files {
            // Ensure `#[cfg(test)]\nmod tests` sits at the end of every file so production code is never skipped.
            let mut parts = src.split("#[cfg(test)]\nmod tests");
            let head = parts.next().unwrap();
            if let Some(tail) = parts.next() {
                assert!(
                    parts.next().is_none() && tail.trim_end().ends_with('}'),
                    "{name}: #[cfg(test)] mod tests must sit at the bottom of the file"
                );
            }
            // the code, without the comments that name what is not here
            let code: String = head.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
            // and no event tap, which macOS lets run only with Input Monitoring or Accessibility asked for (the snapshot's
            // key is a Carbon hot key, snap.rs, which needs neither)
            for banned in ["AXIsProcessTrustedWithOptions", "kAXTrustedCheckOptionPrompt", "CGRequestScreenCaptureAccess", "AXMakeProcessTrusted", "tccutil", "SCShareableContent", "CGEventTapCreate", "CGRequestListenEventAccess"] {
                assert!(!code.contains(banned), "{name}: {banned}");
            }
        }
        // `capture.rs` never names any prompting API or deprecated CGWindowListCreateImage; SCShareableContent is gated
        // behind `screen_granted()` (`CGPreflightScreenCaptureAccess`).
        let cap_code: String = include_str!("capture.rs").split("#[cfg(test)]\nmod tests").next().unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        for banned in ["AXIsProcessTrustedWithOptions", "kAXTrustedCheckOptionPrompt", "CGRequestScreenCaptureAccess", "AXMakeProcessTrusted", "tccutil", "CGEventTapCreate", "CGRequestListenEventAccess", "CGWindowListCreateImage"] {
            assert!(!cap_code.contains(banned), "capture.rs must not contain {banned}");
        }
        let mac = include_str!("mac.rs");
        let mac_code: String = mac.split("#[cfg(test)]\nmod tests").next().unwrap().lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        assert!(mac_code.contains("fn AXIsProcessTrusted() -> u8"));
        assert!(mac_code.contains("fn CGPreflightScreenCaptureAccess() -> bool"));
        assert!(mac_code.contains("CGWindowListCopyWindowInfo(LIST_ON_SCREEN, 0)"), "window_at_point must filter on-screen windows only");
        assert!(mac_code.contains("fn window_numbers("), "mac.rs must implement Desk::window_numbers without walking trees");
        assert!(!mac_code.contains("CGWindowListCreateImage"), "deprecated CGWindowListCreateImage must be replaced by ScreenCaptureKit");
        assert!(!mac_code.contains("SCShareableContent"), "SCShareableContent belongs solely in capture.rs behind screen_granted()");
        assert!(cap_code.contains("screen_granted()"), "capture.rs must gate ScreenCaptureKit behind screen_granted()");
    }

    /// The signature is read from this very program: a test binary is never signed by a Developer ID, so it reads as
    /// one whose permissions an update would lose. (The two permission reads are not called here: they are the Mac's
    /// own, and the owner's steps check them.)
    #[cfg(target_os = "macos")]
    #[test]
    fn a_copy_not_signed_by_apple_reads_as_unsigned() {
        assert!(!signed_by_apple());
    }

    #[test]
    fn the_status_reaches_the_page_in_its_own_names() {
        let v = serde_json::to_value(Status { mac: true, accessibility: true, screen: false, signed: false }).unwrap();
        assert_eq!(v, serde_json::json!({"mac": true, "accessibility": true, "screen": false, "signed": false}));
    }

    /// What the app declares does not change for computer use: Apple documents no usage line for Accessibility or
    /// Screen capture (its list of protected resources has none), and the hardened runtime's resource-access
    /// entitlements cover neither (Apple's Hardened Runtime page), so `Info.plist` keeps voice's two lines and
    /// `Entitlements.plist` its one entitlement.
    #[test]
    fn declares_nothing_new_for_computer_use() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let info = plist::Value::from_file(dir.join("Info.plist")).unwrap();
        let mut keys: Vec<&String> = info.as_dictionary().unwrap().keys().collect();
        keys.sort();
        assert_eq!(keys, ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription"]);
        let ent = plist::Value::from_file(dir.join("Entitlements.plist")).unwrap();
        let ent: Vec<&String> = ent.as_dictionary().unwrap().keys().collect();
        assert_eq!(ent, ["com.apple.security.device.audio-input"]);
    }
}
