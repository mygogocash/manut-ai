//! Security refusal rules evaluated before UI Automation touches any window.
//!
//! Pure and OS-neutral so every refusal category can be tested with synthetic
//! window facts on any platform as well as enforced live on Windows.
//!
//! Refused categories (fail-closed):
//! - The secure desktop (Winlogon, UAC consent desktop, Screen-saver, or any
//!   desktop that cannot be opened or is not `"Default"`).
//! - Windows belonging to a higher integrity level than our process, SYSTEM or
//!   Protected processes, or any process whose integrity level cannot be read.
//! - Password managers and Credential Manager.
//! - Windows Security, UAC, SmartScreen, BitLocker and sign-in/lock prompts.
//! - Windows Settings, Control Panel, Registry Editor and MMC.
//! - Manut AI's own process, executables, and approval/delete/join pages.
//! - Processes with unreadable image paths or unattributed Store frame hosts.

use std::fmt;

use crate::privacy::{is_password_manager, squash, strip_exe_suffix};

/// Standard Windows mandatory integrity level RIDs.
pub const INTEGRITY_UNTRUSTED: u32 = 0x0000;
pub const INTEGRITY_LOW: u32 = 0x1000;
pub const INTEGRITY_MEDIUM: u32 = 0x2000;
pub const INTEGRITY_MEDIUM_PLUS: u32 = 0x2100;
pub const INTEGRITY_HIGH: u32 = 0x3000;
pub const INTEGRITY_SYSTEM: u32 = 0x4000;
pub const INTEGRITY_PROTECTED: u32 = 0x5000;

/// The only interactive Windows desktop that may be read.
pub const DEFAULT_DESKTOP: &str = "Default";

/// Windows Security, credential prompts, UAC, SmartScreen, BitLocker,
/// Microsoft account sign-in brokers and lock screen executables (squashed
/// stem, lowercase alphanumeric).
const WINDOWS_SECURITY_APPS: &[&str] = &[
    "sechealthui",
    "securityhealthsystray",
    "securityhealthservice",
    "securityhealthhost",
    "credentialuibroker",
    "consent",
    "logonui",
    "lockapp",
    "smartscreen",
    "winlogon",
    "lsass",
    "bitlockerwizard",
    "bitlockerwizardelev",
    "bdeuisrv",
    "useraccountcontrolsettings",
    "microsoftaadbrokerplugin",
    "cloudexperiencehost",
];

/// Window class names used by Windows Security / Credential UI prompts.
const WINDOWS_SECURITY_CLASSES: &[&str] = &["Credential Dialog Xaml Host"];

/// Windows Settings and privileged system configuration tools (squashed stem).
const WINDOWS_SETTINGS_APPS: &[&str] = &[
    "systemsettings",
    "systemsettingsadminflows",
    "systemsettingsbroker",
    "control",
    "regedit",
    "mmc",
];

/// English Control Panel titles hosted inside `explorer.exe` / `control.exe` /
/// `rundll32.exe` (squashed).
const CONTROL_PANEL_TITLES: &[&str] = &[
    "controlpanel",
    "allcontrolpanelitems",
    "useraccounts",
    "windowsdefenderfirewall",
    "bitlockerdriveencryption",
];

/// Additional Windows password managers beyond Freefall's shared list.
const EXTRA_PASSWORD_MANAGER_APPS: &[&str] = &[
    "enpass",
    "nordpass",
    "roboform",
    "keeperpasswordmanager",
    "pwsafe",
    "kpm",
    "kasperskypasswordmanager",
    "stickypassword",
    "passbolt",
];

/// Shared host executables that draw other programs' windows and are never bound
/// directly.
const SHARED_HOST_APPS: &[&str] = &["windowsterminal", "applicationframehost"];

/// Window titles set by Manut AI's own windows and every supported locale and
/// state of its approval, deletion, and join web pages (`apps/web/src/`).
const OWN_TITLES: &[&str] = &[
    "manut ai",
    // Approval page (en, ja, ko, th, zh) across pending, sending, sent, declined
    "approve a reply",
    "sending the reply",
    "reply sent",
    "reply declined",
    "返信の承認",
    "返信を送信中",
    "返信を送信しました",
    "返信を見送りました",
    "답장 승인",
    "답장을 보내는 중",
    "답장을 보냈습니다",
    "답장을 보내지 않았습니다",
    "ข้อความตอบกลับที่รอคุณอยู่",
    "กำลังส่งข้อความตอบกลับ",
    "ส่งข้อความตอบกลับแล้ว",
    "ไม่ส่งข้อความตอบกลับ",
    "批准回复",
    "正在发送回复",
    "回复已发送",
    "回复已拒绝",
    // Workspace / legacy shop deletion page (en, ja, ko, th, zh)
    "delete your workspace's data",
    "delete your shop's data",
    "ワークスペースのデータの削除",
    "워크스페이스 데이터 삭제",
    "ลบข้อมูลพื้นที่ทำงานของคุณ",
    "删除工作区数据",
    // Workspace / legacy shop join page (en, ja, ko, th, zh)
    "join a workspace",
    "join a shop",
    "ワークスペースに参加",
    "워크스페이스 참여",
    "เข้าร่วมพื้นที่ทำงาน",
    "加入工作区",
];

/// Localized Credential Manager titles hosted inside `explorer.exe` /
/// `control.exe` / `rundll32.exe` (squashed).
const CREDENTIAL_MANAGER_TITLES: &[&str] = &[
    "credentialmanager",
    "資格情報マネージャー",
    "자격증명관리자",
    "凭据管理器",
    "ตัวจัดการข้อมูลรับรอง",
    "anmeldeinformationsverwaltung",
    "gestionnairedecertificats",
    "administradordecredenciales",
];

/// Unicode general category Cf ranges (invisible format characters: bidi
/// overrides, zero-width spaces/joiners, BOM), matching `room.rs` so hidden
/// format characters cannot evade title-based refusals.
const FORMAT: [(char, char); 21] = [
    ('\u{AD}', '\u{AD}'),
    ('\u{600}', '\u{605}'),
    ('\u{61C}', '\u{61C}'),
    ('\u{6DD}', '\u{6DD}'),
    ('\u{70F}', '\u{70F}'),
    ('\u{890}', '\u{891}'),
    ('\u{8E2}', '\u{8E2}'),
    ('\u{180E}', '\u{180E}'),
    ('\u{200B}', '\u{200F}'),
    ('\u{202A}', '\u{202E}'),
    ('\u{2060}', '\u{2064}'),
    ('\u{2066}', '\u{206F}'),
    ('\u{FEFF}', '\u{FEFF}'),
    ('\u{FFF9}', '\u{FFFB}'),
    ('\u{110BD}', '\u{110BD}'),
    ('\u{110CD}', '\u{110CD}'),
    ('\u{13430}', '\u{1343F}'),
    ('\u{1BCA0}', '\u{1BCA3}'),
    ('\u{1D173}', '\u{1D17A}'),
    ('\u{E0001}', '\u{E0001}'),
    ('\u{E0020}', '\u{E007F}'),
];

fn clean_title(t: &str) -> String {
    t.chars()
        .filter(|c| !FORMAT.iter().any(|(a, b)| (*a..=*b).contains(c)))
        .collect()
}

/// Static refusal category. Carries no `String` payload so no window title,
/// path, or text can leak through error messages or debug output.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    SecureDesktop,
    OwnApp,
    HigherIntegrity,
    UnreadableProcess,
    SharedHost,
    WindowsSecurity,
    Settings,
    PasswordManager,
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let msg = match self {
            Refusal::SecureDesktop => "secure or unavailable desktop",
            Refusal::OwnApp => "own application window or approval page",
            Refusal::HigherIntegrity => "higher or unreadable process integrity level",
            Refusal::UnreadableProcess => "unreadable process identity",
            Refusal::SharedHost => "shared multi-app host window",
            Refusal::WindowsSecurity => "Windows Security or credential prompt",
            Refusal::Settings => "Windows Settings or system configuration tool",
            Refusal::PasswordManager => "password manager or credential vault",
        };
        f.write_str(msg)
    }
}

/// Facts collected about a window before UI Automation is permitted to touch it.
///
/// Custom `Debug` implementation redacts `exe_path` and `title` so formatting
/// `WindowFacts` for diagnostics can never leak a window title or file path.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct WindowFacts {
    /// Owner process ID (after Store CoreWindow attribution).
    pub pid: u32,
    /// This process's own PID.
    pub own_pid: u32,
    /// Full executable image path of `pid`, or `None` when unreadable.
    pub exe_path: Option<String>,
    /// Window title, used only for local refusal matching (never returned in errors).
    pub title: String,
    /// Win32 window class name.
    pub class: String,
    /// Mandatory integrity RID of `pid`, or `None` when unreadable.
    pub integrity: Option<u32>,
    /// Mandatory integrity RID of this process, or `None` when unreadable.
    pub own_integrity: Option<u32>,
    /// Name of the active input desktop (`UOI_NAME`), or `None` when opening it failed.
    pub desktop: Option<String>,
    /// True when the window is a Store frame whose `CoreWindow` owner could not be resolved.
    pub unattributed_frame_host: bool,
}

impl fmt::Debug for WindowFacts {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WindowFacts")
            .field("pid", &self.pid)
            .field("own_pid", &self.own_pid)
            .field("exe_path", &self.exe_path.as_ref().map(|_| "<redacted>"))
            .field("title", &if self.title.is_empty() { "" } else { "<redacted>" })
            .field("class", &self.class)
            .field("integrity", &self.integrity)
            .field("own_integrity", &self.own_integrity)
            .field("desktop", &self.desktop)
            .field("unattributed_frame_host", &self.unattributed_frame_host)
            .finish()
    }
}

/// Refuse unless the active input desktop was opened and is `"Default"`.
pub fn check_desktop(desktop: Option<&str>) -> Result<(), Refusal> {
    match desktop {
        Some(name) if name.eq_ignore_ascii_case(DEFAULT_DESKTOP) => Ok(()),
        _ => Err(Refusal::SecureDesktop),
    }
}

/// Refuse when either integrity level is unreadable, when the target runs at a
/// higher integrity level than our process, or when the target is SYSTEM or
/// higher.
pub fn check_integrity(target: Option<u32>, own: Option<u32>) -> Result<(), Refusal> {
    let (Some(target), Some(own)) = (target, own) else {
        return Err(Refusal::HigherIntegrity);
    };
    if target > own || target >= INTEGRITY_SYSTEM {
        return Err(Refusal::HigherIntegrity);
    }
    Ok(())
}

fn exe_stem_squashed(exe: &str) -> String {
    let file = exe.rsplit(['\\', '/']).next().unwrap_or(exe);
    squash(strip_exe_suffix(file))
}

fn is_own_window(exe_squashed: &str, title: &str) -> bool {
    if exe_squashed == "manut" || exe_squashed == "manutai" {
        return true;
    }
    let normalized = clean_title(title).to_lowercase().replace('\u{2019}', "'");
    OWN_TITLES.iter().any(|own| normalized.contains(own))
}

fn normalize_caption(title: &str) -> String {
    clean_title(title)
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_ascii_punctuation())
        .flat_map(char::to_lowercase)
        .collect()
}

fn is_windows_security(exe_squashed: &str, class: &str, title: &str) -> bool {
    if WINDOWS_SECURITY_APPS.iter().any(|s| exe_squashed == *s) {
        return true;
    }
    if WINDOWS_SECURITY_CLASSES.iter().any(|c| class.eq_ignore_ascii_case(c)) {
        return true;
    }
    let clean = normalize_caption(title);
    matches!(exe_squashed, "explorer" | "control" | "rundll32")
        && CREDENTIAL_MANAGER_TITLES.iter().any(|t| clean == *t)
}

fn is_windows_settings(exe_squashed: &str, title: &str) -> bool {
    if WINDOWS_SETTINGS_APPS.iter().any(|s| exe_squashed == *s) {
        return true;
    }
    if matches!(exe_squashed, "explorer" | "control" | "rundll32") {
        let clean = squash(&clean_title(title));
        return CONTROL_PANEL_TITLES.iter().any(|t| clean == *t);
    }
    false
}

fn is_extra_password_manager(exe_squashed: &str) -> bool {
    !exe_squashed.is_empty()
        && EXTRA_PASSWORD_MANAGER_APPS
            .iter()
            .any(|m| exe_squashed.starts_with(m))
}

/// Evaluate all non-title security refusals (desktop, own PID, unattributed
/// frame host, integrity level, executable name, and window class) so callers
/// can skip `GetWindowTextW` altogether on already-refused windows.
pub fn check_window_without_title(facts: &WindowFacts) -> Result<(), Refusal> {
    check_desktop(facts.desktop.as_deref())?;
    if facts.pid == 0 || facts.pid == facts.own_pid {
        return Err(Refusal::OwnApp);
    }
    if facts.unattributed_frame_host {
        return Err(Refusal::SharedHost);
    }
    check_integrity(facts.integrity, facts.own_integrity)?;
    let Some(exe) = facts.exe_path.as_deref().filter(|p| !p.trim().is_empty()) else {
        return Err(Refusal::UnreadableProcess);
    };
    let stem = exe_stem_squashed(exe);
    if stem.is_empty() {
        return Err(Refusal::UnreadableProcess);
    }
    if SHARED_HOST_APPS.iter().any(|h| stem == *h) {
        return Err(Refusal::SharedHost);
    }
    if stem == "manut" || stem == "manutai" {
        return Err(Refusal::OwnApp);
    }
    if WINDOWS_SECURITY_APPS.iter().any(|s| stem == *s)
        || WINDOWS_SECURITY_CLASSES
            .iter()
            .any(|c| facts.class.eq_ignore_ascii_case(c))
    {
        return Err(Refusal::WindowsSecurity);
    }
    if WINDOWS_SETTINGS_APPS.iter().any(|s| stem == *s) {
        return Err(Refusal::Settings);
    }
    if is_password_manager(exe, "") || is_extra_password_manager(&stem) {
        return Err(Refusal::PasswordManager);
    }
    Ok(())
}

/// Evaluate all security refusals for a window before UI Automation touches it.
pub fn check_window(facts: &WindowFacts) -> Result<(), Refusal> {
    check_window_without_title(facts)?;
    let exe = facts.exe_path.as_deref().unwrap_or("");
    let stem = exe_stem_squashed(exe);
    if is_own_window(&stem, &facts.title) {
        return Err(Refusal::OwnApp);
    }
    if is_windows_security(&stem, &facts.class, &facts.title) {
        return Err(Refusal::WindowsSecurity);
    }
    if is_windows_settings(&stem, &facts.title) {
        return Err(Refusal::Settings);
    }
    let cleaned_title = clean_title(&facts.title);
    if is_password_manager(exe, &cleaned_title) || is_extra_password_manager(&stem) {
        return Err(Refusal::PasswordManager);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ordinary_facts() -> WindowFacts {
        WindowFacts {
            pid: 200,
            own_pid: 100,
            exe_path: Some(r"C:\Apps\win-desk-fixture.exe".into()),
            title: "WinDesk Fixture ร้านมิ้นท์".into(),
            class: "WinDeskFixture".into(),
            integrity: Some(INTEGRITY_MEDIUM),
            own_integrity: Some(INTEGRITY_MEDIUM),
            desktop: Some("Default".into()),
            unattributed_frame_host: false,
        }
    }

    #[test]
    fn allows_an_ordinary_same_integrity_window_on_default_desktop() {
        assert_eq!(check_window(&ordinary_facts()), Ok(()));
        // Lower integrity (AppContainer / Low) under our Medium process is allowed.
        let low = WindowFacts {
            integrity: Some(INTEGRITY_LOW),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&low), Ok(()));
    }

    #[test]
    fn refuses_the_secure_desktop_and_unreadable_desktop() {
        for desktop in [None, Some(""), Some("Winlogon"), Some("Screen-saver"), Some("UAC")] {
            let f = WindowFacts {
                desktop: desktop.map(str::to_string),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&f), Err(Refusal::SecureDesktop), "{desktop:?}");
        }
        assert_eq!(check_desktop(Some("default")), Ok(()));
    }

    #[test]
    fn refuses_higher_system_or_unreadable_integrity_level() {
        let elevated = WindowFacts {
            integrity: Some(INTEGRITY_HIGH),
            own_integrity: Some(INTEGRITY_MEDIUM),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&elevated), Err(Refusal::HigherIntegrity));

        // Even an elevated reader must refuse SYSTEM / Protected processes.
        let system = WindowFacts {
            integrity: Some(INTEGRITY_SYSTEM),
            own_integrity: Some(INTEGRITY_HIGH),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&system), Err(Refusal::HigherIntegrity));

        let system_same = WindowFacts {
            integrity: Some(INTEGRITY_SYSTEM),
            own_integrity: Some(INTEGRITY_SYSTEM),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&system_same), Err(Refusal::HigherIntegrity));

        let unknown_target = WindowFacts {
            integrity: None,
            ..ordinary_facts()
        };
        assert_eq!(check_window(&unknown_target), Err(Refusal::HigherIntegrity));

        let unknown_self = WindowFacts {
            own_integrity: None,
            ..ordinary_facts()
        };
        assert_eq!(check_window(&unknown_self), Err(Refusal::HigherIntegrity));
    }

    #[test]
    fn refuses_password_managers_and_credential_manager() {
        for exe in [
            r"C:\Program Files\1Password\app\8\1Password.exe",
            r"C:\Program Files\Bitwarden\Bitwarden.exe",
            r"C:\Program Files\KeePassXC\KeePassXC.exe",
            r"C:\Program Files\KeePass\KeePass.exe",
            r"C:\Program Files\Dashlane\Dashlane.exe",
            r"C:\Program Files\LastPass\LastPass.exe",
            r"C:\Program Files\Proton\Pass\Proton Pass.exe",
            r"C:\Program Files\Enpass\Enpass.exe",
            r"C:\Program Files\NordPass\NordPass.exe",
            r"C:\Program Files\RoboForm\RoboForm.exe",
            r"C:\Program Files\Password Safe\pwsafe.exe",
            r"C:\Program Files\Kaspersky\kpm.exe",
            r"C:\Program Files\Sticky Password\StickyPassword.exe",
            r"C:\Program Files\Passbolt\Passbolt.exe",
        ] {
            let f = WindowFacts {
                exe_path: Some(exe.into()),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&f), Err(Refusal::PasswordManager), "{exe}");
            assert_eq!(check_window_without_title(&f), Err(Refusal::PasswordManager), "{exe}");
        }
        // Explorer Credential Manager (English with bidi format chars, plus localized captions).
        for cred_title in [
            "Credential\u{200B} Manager",
            "資格情報マネージャー",
            "자격 증명 관리자",
            "凭据管理器",
            "ตัวจัดการข้อมูลรับรอง",
        ] {
            let cred = WindowFacts {
                exe_path: Some(r"C:\Windows\explorer.exe".into()),
                title: cred_title.into(),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&cred), Err(Refusal::WindowsSecurity), "{cred_title}");
        }
    }

    #[test]
    fn refuses_windows_security_and_credential_prompts() {
        for exe in [
            r"C:\Windows\SystemApps\Microsoft.SecHealthUI_8wekyb3d8bbwe\SecHealthUI.exe",
            r"C:\Windows\System32\SecurityHealthSystray.exe",
            r"C:\Windows\System32\CredentialUIBroker.exe",
            r"C:\Windows\System32\consent.exe",
            r"C:\Windows\System32\LogonUI.exe",
            r"C:\Windows\SystemApps\Microsoft.LockApp_cw5n1h2txyewy\LockApp.exe",
            r"C:\Windows\System32\smartscreen.exe",
            r"C:\Windows\System32\winlogon.exe",
            r"C:\Windows\System32\BitLockerWizard.exe",
            r"C:\Windows\SystemApps\Microsoft.AAD.BrokerPlugin_cw5n1h2txyewy\Microsoft.AAD.BrokerPlugin.exe",
            r"C:\Windows\SystemApps\Microsoft.Windows.CloudExperienceHost_cw5n1h2txyewy\CloudExperienceHost.exe",
        ] {
            let f = WindowFacts {
                exe_path: Some(exe.into()),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&f), Err(Refusal::WindowsSecurity), "{exe}");
        }
        let xaml_cred = WindowFacts {
            class: "Credential Dialog Xaml Host".into(),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&xaml_cred), Err(Refusal::WindowsSecurity));
    }

    #[test]
    fn refuses_windows_settings_and_system_config_tools() {
        for exe in [
            r"C:\Windows\ImmersiveControlPanel\SystemSettings.exe",
            r"C:\Windows\System32\SystemSettingsAdminFlows.exe",
            r"C:\Windows\System32\SystemSettingsBroker.exe",
            r"C:\Windows\System32\control.exe",
            r"C:\Windows\regedit.exe",
            r"C:\Windows\System32\mmc.exe",
        ] {
            let f = WindowFacts {
                exe_path: Some(exe.into()),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&f), Err(Refusal::Settings), "{exe}");
        }
        // Control Panel windows hosted inside explorer.exe.
        for cp_title in ["Control Panel", "All Control Panel Items", "User Accounts"] {
            let f = WindowFacts {
                exe_path: Some(r"C:\Windows\explorer.exe".into()),
                title: cp_title.into(),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&f), Err(Refusal::Settings), "{cp_title}");
        }
    }

    #[test]
    fn refuses_own_app_approval_pages_unreadable_process_and_shared_hosts() {
        let same_pid = WindowFacts {
            pid: 100,
            own_pid: 100,
            ..ordinary_facts()
        };
        assert_eq!(check_window(&same_pid), Err(Refusal::OwnApp));

        let other_manut = WindowFacts {
            exe_path: Some(r"C:\Program Files\Manut AI\manut.exe".into()),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&other_manut), Err(Refusal::OwnApp));

        for tab_title in [
            "Approve\u{202E} a reply - Chrome",
            "Sending the reply - Chrome",
            "Reply sent - Edge",
            "Reply declined - Firefox",
            "返信の承認 - Google Chrome",
            "返信を送信中 - Chrome",
            "返信を送信しました - Chrome",
            "返信を見送りました - Chrome",
            "답장 승인 - Chrome",
            "ข้อความตอบกลับที่รอคุณอยู่ - Chrome",
            "กำลังส่งข้อความตอบกลับ - Chrome",
            "批准回复 - Chrome",
            "ワークスペースのデータの削除 - Chrome",
            "ลบข้อมูลพื้นที่ทำงานของคุณ - Chrome",
            "워크스페이스 참여 - Chrome",
            "加入工作区 - Chrome",
        ] {
            let approval_tab = WindowFacts {
                exe_path: Some(r"C:\Program Files\Google\Chrome\chrome.exe".into()),
                title: tab_title.into(),
                ..ordinary_facts()
            };
            assert_eq!(check_window(&approval_tab), Err(Refusal::OwnApp), "{tab_title}");
        }

        let no_exe = WindowFacts {
            exe_path: None,
            ..ordinary_facts()
        };
        assert_eq!(check_window(&no_exe), Err(Refusal::UnreadableProcess));

        let unattributed = WindowFacts {
            unattributed_frame_host: true,
            ..ordinary_facts()
        };
        assert_eq!(check_window(&unattributed), Err(Refusal::SharedHost));

        let terminal = WindowFacts {
            exe_path: Some(r"C:\Program Files\WindowsApps\Terminal\WindowsTerminal.exe".into()),
            ..ordinary_facts()
        };
        assert_eq!(check_window(&terminal), Err(Refusal::SharedHost));
    }

    #[test]
    fn refusal_messages_contain_no_window_title_or_executable_path() {
        let secret_title = "UniqueSecretWindowTitle-9911";
        let secret_path = r"C:\Users\Demo\PrivateFolder\1Password.exe";
        let f = WindowFacts {
            exe_path: Some(secret_path.into()),
            title: secret_title.into(),
            ..ordinary_facts()
        };
        let err = check_window(&f).unwrap_err();
        let display = err.to_string();
        let debug = format!("{err:?}");
        let facts_debug = format!("{f:?}");
        assert!(!display.contains(secret_title) && !display.contains("PrivateFolder"));
        assert!(!debug.contains(secret_title) && !debug.contains("PrivateFolder"));
        assert!(!facts_debug.contains(secret_title) && !facts_debug.contains("PrivateFolder"));
    }
}
