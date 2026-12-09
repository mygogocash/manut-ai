//! The same app at login, with its page hidden. Nothing registers at startup or while status is read. The only
//! writer requires the current consent version, and login-item calls are behind a stand-in for tests.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// The consent sheet's version. 2: item 153i's line, "Terminals and agents keep running while Manut AI restarts or updates."
/// (shown while the terminal helper's switch is on; the owner's words, 1 Dec 2026), so a person who accepted version 1 is asked
/// again and sees it.
pub const CONSENT_VERSION: u32 = 2;
/// The sheet without that line, as it reads while the helper's switch is off: the words a yes to version 1 was given to.
pub const CONSENT_VERSION_WITHOUT_HELPER: u32 = 1;

/// The version of the sheet as a person sees it now. The line is there only while the terminal helper's switch is on, so only
/// then is version 2 asked for; with the switch off nothing a person sees has changed, and a yes to version 1 still stands
/// (the lead's call within the owner's answer of 1 Dec 2026, train 18).
pub fn sheet_version(helper_on: bool) -> u32 {
    if helper_on {
        CONSENT_VERSION
    } else {
        CONSENT_VERSION_WITHOUT_HELPER
    }
}

/// Reads the terminal helper's saved switch (`term_daemon::page::switch_on`) each time the choice is read, so a switch turned
/// on asks again of a yes that was given to the sheet without its line. A stand-in in tests.
pub type HelperSwitch = Box<dyn Fn() -> bool + Send>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LoginState {
    #[cfg(any(target_os = "macos", test))]
    NotRegistered,
    #[cfg(any(target_os = "macos", test))]
    Enabled,
    #[cfg(any(target_os = "macos", test))]
    RequiresApproval,
    #[cfg(any(target_os = "macos", test))]
    NotFound,
    Unavailable,
}

impl LoginState {
    /// The login item is registered, running or waiting for the person's approval in System Settings.
    #[cfg(any(target_os = "macos", test))]
    fn is_registered(self) -> bool {
        matches!(self, LoginState::Enabled | LoginState::RequiresApproval)
    }

    /// The login item is not registered, or the system does not know it.
    #[cfg(any(target_os = "macos", test))]
    fn is_gone(self) -> bool {
        matches!(self, LoginState::NotRegistered | LoginState::NotFound)
    }

    // Where there is no login item the system only ever says `Unavailable`, the one state built there, so these two are
    // false; the four states that say more are the Mac's alone, and a build that cannot make them does not name them.
    #[cfg(not(any(target_os = "macos", test)))]
    fn is_registered(self) -> bool {
        false
    }

    #[cfg(not(any(target_os = "macos", test)))]
    fn is_gone(self) -> bool {
        false
    }
}

pub trait LoginItem: Send {
    fn status(&self) -> LoginState;
    fn register(&mut self) -> Result<(), ()>;
    fn unregister(&mut self) -> Result<(), ()>;
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Choice {
    pub on: bool,
    pub consent_version: u32,
}

impl Choice {
    /// On, with a yes to the sheet as it reads now. Version 2 holds every line version 1 has, so it stands either way; version 1
    /// stands only while the helper's switch is off. Any other number, an unknown later one included, is off.
    pub fn enabled(self, helper_on: bool) -> bool {
        self.on && (self.consent_version == CONSENT_VERSION || self.consent_version == sheet_version(helper_on))
    }
}

pub fn file(home: &Path) -> PathBuf {
    home.join(".manut").join("machine.json")
}

pub fn load(path: &Path) -> Choice {
    std::fs::read(path).ok().and_then(|raw| serde_json::from_slice(&raw).ok()).unwrap_or_default()
}

/// Change visibility before Tauri creates the configured windows, so a machine never flashes its main window.
pub fn prepare_start(config: &mut tauri::Config, on: bool) -> bool {
    let hidden = cfg!(target_os = "macos") && on;
    if hidden {
        if let Some(window) = config.app.windows.iter_mut().find(|window| window.label == "main") {
            window.visible = false;
        }
    }
    hidden
}

fn save(path: &Path, choice: Choice) -> Result<(), Error> {
    let parent = path.parent().ok_or(Error::Storage)?;
    std::fs::create_dir_all(parent).map_err(|_| Error::Storage)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(&choice).map_err(|_| Error::Storage)?).map_err(|_| Error::Storage)?;
    std::fs::rename(&tmp, path).map_err(|_| Error::Storage)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    ConsentRequired,
    Unavailable,
    LoginItem,
    Storage,
}

struct Inner {
    choice: Choice,
    login: Box<dyn LoginItem>,
    path: Option<PathBuf>,
    helper: HelperSwitch,
}

pub struct Machine(Mutex<Inner>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub on: bool,
    pub login_item: LoginState,
    pub keep_awake: crate::power::Status,
    pub hidden: bool,
    /// The terminal helper (item 153i), so the machines page can say what it keeps. Off, with nothing to ask, until the shell
    /// fills it (`machine_status`): this type knows nothing of sessions.
    pub helper: crate::term_daemon::settings::Status,
}

impl Machine {
    pub fn new(path: Option<PathBuf>, login: Box<dyn LoginItem>, helper: HelperSwitch) -> Self {
        let choice = path.as_deref().map(load).unwrap_or_default();
        Self(Mutex::new(Inner { choice, login, path, helper }))
    }

    pub fn on(&self) -> bool {
        let inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
        inner.choice.enabled((inner.helper)())
    }

    pub fn status(&self, keep_awake: crate::power::Status, hidden: bool) -> Status {
        let inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
        Status { on: inner.choice.enabled((inner.helper)()), login_item: inner.login.status(), keep_awake, hidden, helper: crate::term_daemon::settings::Status::off() }
    }

    pub fn set(&self, on: bool, consent_version: Option<u32>) -> Result<(), Error> {
        let mut inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
        // Even a direct shell call cannot register before the page supplies acceptance of these words: the sheet as it reads
        // now, so a yes to the sheet without the helper's line never stands for the sheet with it.
        let sheet = sheet_version((inner.helper)());
        if on && consent_version != Some(sheet) {
            return Err(Error::ConsentRequired);
        }
        let path = inner.path.clone().ok_or(Error::Storage)?;
        let before = inner.login.status();
        if on && before == LoginState::Unavailable {
            return Err(Error::Unavailable);
        }
        let changed = if on {
            if before.is_registered() {
                false
            } else {
                let _ = inner.login.register();
                // macOS can refuse immediate execution while recording the request for the person's approval.
                if !inner.login.status().is_registered() {
                    return Err(Error::LoginItem);
                }
                true
            }
        } else if before.is_registered() {
            let _ = inner.login.unregister();
            if !inner.login.status().is_gone() {
                return Err(Error::LoginItem);
            }
            true
        } else {
            false
        };
        let choice = Choice { on, consent_version: if on { sheet } else { inner.choice.consent_version } };
        if let Err(error) = save(&path, choice) {
            // A preference that could not be kept must not silently leave a newly installed login item behind.
            if on && changed {
                inner.login.unregister().map_err(|_| Error::LoginItem)?;
            }
            return Err(error);
        }
        inner.choice = choice;
        Ok(())
    }
}

/// No new binding crate: the existing objc2 runtime calls the methods declared in the SDK's SMAppService.h.
pub struct Os;

#[cfg(target_os = "macos")]
mod mac {
    use objc2::{
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject},
    };
    use objc2_foundation::NSError;

    #[link(name = "ServiceManagement", kind = "framework")]
    extern "C" {}

    fn framework_loaded() -> bool {
        static LOADED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        *LOADED.get_or_init(|| {
            // A framework used only through runtime class lookup can be stripped from the executable's load commands.
            // Keep one process-lifetime handle to the system framework before looking up its class. libc is already
            // the shell's Unix dependency; this loads no user-supplied path and invokes no login-item service.
            // SAFETY: the SDK's dlopen takes a NUL-terminated path and these flags. The framework must stay loaded
            // for as long as any Objective-C service object can be used, so its handle is deliberately not closed.
            unsafe {
                !libc::dlopen(c"/System/Library/Frameworks/ServiceManagement.framework/ServiceManagement".as_ptr(), libc::RTLD_LAZY | libc::RTLD_LOCAL)
                    .is_null()
            }
        })
    }

    fn service() -> Option<Retained<AnyObject>> {
        // Development runs and all unit tests must never change this Mac's real login items. A missing class also
        // keeps the existing macOS 11 minimum: SMAppService itself arrived in macOS 13.
        if cfg!(debug_assertions) || cfg!(test) {
            return None;
        }
        if !framework_loaded() {
            return None;
        }
        let class = AnyClass::get(c"SMAppService")?;
        // SAFETY: the framework is linked, the class exists, and mainAppService returns an autoreleased object.
        unsafe { msg_send![class, mainAppService] }
    }

    impl super::LoginItem for super::Os {
        fn status(&self) -> super::LoginState {
            let Some(service) = service() else { return super::LoginState::Unavailable };
            // SAFETY: status is the NSInteger property on this SMAppService object (SMAppService.h).
            let status: isize = unsafe { msg_send![&service, status] };
            match status {
                0 => super::LoginState::NotRegistered,
                1 => super::LoginState::Enabled,
                2 => super::LoginState::RequiresApproval,
                3 => super::LoginState::NotFound,
                _ => super::LoginState::Unavailable,
            }
        }
        fn register(&mut self) -> Result<(), ()> {
            let service = service().ok_or(())?;
            // SAFETY: the SDK declares a BOOL result and permits a null NSError out pointer. No OS text, paths or
            // other state is returned to the page or logs; Settings uses the read-back status and a fixed error.
            let ok: bool = unsafe { msg_send![&service, registerAndReturnError: std::ptr::null_mut::<*mut NSError>()] };
            if ok {
                Ok(())
            } else {
                Err(())
            }
        }
        fn unregister(&mut self) -> Result<(), ()> {
            let service = service().ok_or(())?;
            // SAFETY: as registerAndReturnError above, with the matching unregister method.
            let ok: bool = unsafe { msg_send![&service, unregisterAndReturnError: std::ptr::null_mut::<*mut NSError>()] };
            if ok {
                Ok(())
            } else {
                Err(())
            }
        }
    }

    #[cfg(test)]
    #[test]
    fn framework_loads_without_creating_or_registering_a_login_item() {
        assert!(framework_loaded());
        assert!(service().is_none(), "unit tests cannot reach mainAppService");
    }
}

#[cfg(not(target_os = "macos"))]
impl LoginItem for Os {
    fn status(&self) -> LoginState {
        LoginState::Unavailable
    }
    fn register(&mut self) -> Result<(), ()> {
        Err(())
    }
    fn unregister(&mut self) -> Result<(), ()> {
        Err(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    };

    /// The terminal helper's saved switch as the machine reads it, turned by the test.
    fn switch(flag: &Arc<AtomicBool>) -> HelperSwitch {
        let flag = flag.clone();
        Box::new(move || flag.load(Ordering::Relaxed))
    }

    struct Calls {
        log: Vec<&'static str>,
        state: LoginState,
        registered: Option<LoginState>,
        refuse_off: bool,
    }
    struct Fake(Arc<Mutex<Calls>>);
    impl LoginItem for Fake {
        fn status(&self) -> LoginState {
            let mut calls = self.0.lock().unwrap();
            calls.log.push("read");
            calls.state
        }
        fn register(&mut self) -> Result<(), ()> {
            let mut calls = self.0.lock().unwrap();
            calls.log.push("register");
            match calls.registered {
                Some(state) => {
                    calls.state = state;
                    Ok(())
                }
                None => Err(()),
            }
        }
        fn unregister(&mut self) -> Result<(), ()> {
            let mut calls = self.0.lock().unwrap();
            calls.log.push("unregister");
            if calls.refuse_off {
                return Err(());
            }
            calls.state = LoginState::NotRegistered;
            Ok(())
        }
    }
    struct Fixture {
        home: PathBuf,
        calls: Arc<Mutex<Calls>>,
        /// On unless a test turns it off, so `CONSENT_VERSION` is the sheet as it reads now in the tests written before the switch
        /// mattered.
        helper: Arc<AtomicBool>,
        machine: Machine,
    }
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let home = std::env::temp_dir().join(format!("manut-machine-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            std::fs::create_dir_all(&home).unwrap();
            let calls = Arc::new(Mutex::new(Calls { log: vec![], state: LoginState::NotRegistered, registered: Some(LoginState::Enabled), refuse_off: false }));
            let helper = Arc::new(AtomicBool::new(true));
            let machine = Machine::new(Some(file(&home)), Box::new(Fake(calls.clone())), switch(&helper));
            Self { home, calls, helper, machine }
        }
        fn helper(&self, on: bool) {
            self.helper.store(on, Ordering::Relaxed);
        }
        fn writes(&self) -> Vec<&'static str> {
            self.calls.lock().unwrap().log.iter().copied().filter(|s| *s != "read").collect()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.home);
        }
    }

    #[test]
    fn no_login_item_or_preference_changes_before_current_consent() {
        let f = Fixture::new();
        assert!(!f.machine.on());
        for consent in [None, Some(0), Some(CONSENT_VERSION + 1)] {
            assert_eq!(f.machine.set(true, consent), Err(Error::ConsentRequired));
        }
        assert!(f.writes().is_empty());
        assert!(!file(&f.home).exists());
        assert!(!f.machine.on());
    }

    #[test]
    fn only_machine_mode_hides_the_main_window_before_it_is_built() {
        for on in [false, true] {
            let mut config = tauri::Config::default();
            let main = tauri::utils::config::WindowConfig::default();
            let mut other = main.clone();
            other.label = "other".into();
            config.app.windows = vec![main, other];
            let hidden = prepare_start(&mut config, on);
            assert_eq!(hidden, cfg!(target_os = "macos") && on);
            assert_eq!(config.app.windows[0].visible, !hidden);
            assert!(config.app.windows[1].visible);
        }
    }

    #[test]
    fn on_registers_off_unregisters_and_each_state_is_read_back() {
        let f = Fixture::new();
        f.machine.set(true, Some(CONSENT_VERSION)).unwrap();
        assert!(load(&file(&f.home)).enabled(true));
        assert!(f.machine.on());
        assert_eq!(f.calls.lock().unwrap().log, ["read", "register", "read"]);
        f.machine.set(false, None).unwrap();
        assert!(!load(&file(&f.home)).enabled(true));
        assert_eq!(f.calls.lock().unwrap().log, ["read", "register", "read", "read", "unregister", "read"]);
        assert_eq!(f.writes(), ["register", "unregister"]);
    }

    #[test]
    fn status_reports_macos_approval_power_and_visibility_without_writing() {
        let f = Fixture::new();
        f.calls.lock().unwrap().registered = Some(LoginState::RequiresApproval);
        f.machine.set(true, Some(CONSENT_VERSION)).unwrap();
        let awake = crate::power::Status { enabled: true, held: false };
        let status = f.machine.status(awake, true);
        assert!(status.on && status.hidden);
        assert_eq!(status.login_item, LoginState::RequiresApproval);
        assert_eq!(status.keep_awake, awake);
        // A person may change macOS's own approval while this app remains open.
        f.calls.lock().unwrap().state = LoginState::Enabled;
        assert_eq!(f.machine.status(awake, false).login_item, LoginState::Enabled);
        assert_eq!(f.writes(), ["register"]);
        f.machine.set(false, None).unwrap();
        assert_eq!(f.writes(), ["register", "unregister"]);
    }

    #[test]
    fn approval_needed_is_read_back_even_if_register_reports_execution_was_denied() {
        struct Denied(bool);
        impl LoginItem for Denied {
            fn status(&self) -> LoginState {
                if self.0 {
                    LoginState::RequiresApproval
                } else {
                    LoginState::NotRegistered
                }
            }
            fn register(&mut self) -> Result<(), ()> {
                self.0 = true;
                Err(())
            }
            fn unregister(&mut self) -> Result<(), ()> {
                self.0 = false;
                Ok(())
            }
        }
        let f = Fixture::new();
        let machine = Machine::new(Some(file(&f.home)), Box::new(Denied(false)), switch(&f.helper));
        machine.set(true, Some(CONSENT_VERSION)).unwrap();
        assert!(machine.on());
        assert_eq!(machine.status(crate::power::Status { enabled: true, held: false }, true).login_item, LoginState::RequiresApproval);
        machine.set(false, None).unwrap();
        assert!(!machine.on());
    }

    #[test]
    fn opening_existing_choice_and_repeating_an_on_do_not_register_again() {
        let f = Fixture::new();
        f.machine.set(true, Some(CONSENT_VERSION)).unwrap();
        let next = Machine::new(Some(file(&f.home)), Box::new(Fake(f.calls.clone())), switch(&f.helper));
        assert!(next.on());
        next.set(true, Some(CONSENT_VERSION)).unwrap();
        assert_eq!(f.writes(), ["register"]);
    }

    #[test]
    fn a_consent_given_before_the_terminal_helpers_line_is_asked_again() {
        // the sheet gained 153i's line while the helper's switch is on (the fixture's), so the version went up: the earlier yes no
        // longer turns the machine on by itself
        let f = Fixture::new();
        std::fs::create_dir_all(file(&f.home).parent().unwrap()).unwrap();
        std::fs::write(file(&f.home), r#"{"on":true,"consentVersion":1}"#).unwrap();
        assert!(!load(&file(&f.home)).enabled(true));
        let machine = Machine::new(Some(file(&f.home)), Box::new(Fake(f.calls.clone())), switch(&f.helper));
        assert!(!machine.on());
        assert_eq!(machine.set(true, Some(1)), Err(Error::ConsentRequired));
        assert!(f.writes().is_empty());
    }

    #[test]
    fn a_yes_to_the_sheet_without_the_helpers_line_stands_while_the_switch_is_off() {
        // A Mac that runs as a machine on a yes given before 153i's line keeps running as one after the update while the helper's
        // switch is off, since nothing the sheet shows has changed (the lead's call within the owner's answer, train 18).
        let f = Fixture::new();
        f.helper(false);
        f.calls.lock().unwrap().state = LoginState::Enabled;
        std::fs::create_dir_all(file(&f.home).parent().unwrap()).unwrap();
        std::fs::write(file(&f.home), r#"{"on":true,"consentVersion":1}"#).unwrap();
        let machine = Machine::new(Some(file(&f.home)), Box::new(Fake(f.calls.clone())), switch(&f.helper));
        let awake = crate::power::Status { enabled: true, held: false };
        assert!(machine.on(), "a version-1 yes stopped the machine with the switch off");
        assert!(machine.status(awake, true).on);
        // The switch on: the sheet gains the line, which that yes never covered, so the machine waits for the person to read it.
        f.helper(true);
        assert!(!machine.on());
        assert!(!machine.status(awake, true).on);
        assert_eq!(machine.set(true, Some(CONSENT_VERSION_WITHOUT_HELPER)), Err(Error::ConsentRequired));
        machine.set(true, Some(CONSENT_VERSION)).unwrap();
        assert!(machine.on());
        // A yes to the sheet with the line holds every line of the one without it.
        f.helper(false);
        assert!(machine.on());
        // and the login item already there was never registered a second time
        assert!(f.writes().is_empty());
    }

    #[test]
    fn a_yes_given_with_the_switch_off_is_asked_again_when_the_switch_comes_on() {
        let f = Fixture::new();
        f.helper(false);
        // The sheet shown has no helper's line, so only a yes to that sheet is taken: version 2 is words the person was not shown.
        assert_eq!(f.machine.set(true, Some(CONSENT_VERSION)), Err(Error::ConsentRequired));
        assert!(f.writes().is_empty());
        f.machine.set(true, Some(CONSENT_VERSION_WITHOUT_HELPER)).unwrap();
        assert!(f.machine.on());
        assert_eq!(load(&file(&f.home)).consent_version, CONSENT_VERSION_WITHOUT_HELPER);
        f.helper(true);
        assert!(!f.machine.on(), "a yes given without the helper's line stood for the sheet with it");
        assert_eq!(sheet_version(true), CONSENT_VERSION);
        assert_eq!(sheet_version(false), CONSENT_VERSION_WITHOUT_HELPER);
    }

    #[test]
    fn missing_broken_and_old_consent_choices_start_off() {
        let f = Fixture::new();
        std::fs::create_dir_all(file(&f.home).parent().unwrap()).unwrap();
        for raw in ["broken", "{}", r#"{"on":true,"consentVersion":0}"#, r#"{"on":"yes","consentVersion":1}"#] {
            std::fs::write(file(&f.home), raw).unwrap();
            assert!(!load(&file(&f.home)).enabled(true) && !load(&file(&f.home)).enabled(false));
        }
        assert!(f.writes().is_empty());
    }

    #[test]
    fn failures_do_not_claim_a_login_item_was_installed_or_removed() {
        let f = Fixture::new();
        f.calls.lock().unwrap().registered = None;
        assert_eq!(f.machine.set(true, Some(CONSENT_VERSION)), Err(Error::LoginItem));
        assert!(!f.machine.on());
        assert!(!file(&f.home).exists());
        f.calls.lock().unwrap().registered = Some(LoginState::Enabled);
        f.machine.set(true, Some(CONSENT_VERSION)).unwrap();
        f.calls.lock().unwrap().refuse_off = true;
        assert_eq!(f.machine.set(false, None), Err(Error::LoginItem));
        assert!(f.machine.on());
        assert!(load(&file(&f.home)).enabled(true));
    }

    #[test]
    fn an_unwritable_preference_rolls_back_a_new_registration() {
        let f = Fixture::new();
        std::fs::write(f.home.join(".manut"), "stand-in file blocks the directory").unwrap();
        assert_eq!(f.machine.set(true, Some(CONSENT_VERSION)), Err(Error::Storage));
        assert_eq!(f.writes(), ["register", "unregister"]);
        assert!(!f.machine.on());
    }

    #[test]
    fn unsupported_systems_and_unit_tests_use_no_real_login_item() {
        assert_eq!(Os.status(), LoginState::Unavailable);
        let f = Fixture::new();
        f.calls.lock().unwrap().state = LoginState::Unavailable;
        assert_eq!(f.machine.set(true, Some(CONSENT_VERSION)), Err(Error::Unavailable));
        assert!(f.writes().is_empty());
    }

    #[test]
    fn off_can_be_kept_when_macos_no_longer_finds_the_service() {
        let f = Fixture::new();
        f.machine.set(true, Some(CONSENT_VERSION)).unwrap();
        f.calls.lock().unwrap().state = LoginState::NotFound;
        f.machine.set(false, None).unwrap();
        assert!(!f.machine.on());
        assert!(!load(&file(&f.home)).enabled(true));
    }
}
