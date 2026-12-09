//! Phone simulators on this Mac (item 110, docs/phone-simulators.md): Xcode's iPhone simulators and Android Studio's
//! virtual devices, listed, started with no window, shut down, erased, and shown as pictures, with taps and typing on an
//! Android device.
//!
//! The tools are found by their files alone, and nothing is run to find them: `/usr/bin/xcrun` is a stub on a Mac without
//! developer tools, and running it opens macOS's install dialog, so `simctl` is run by its full path with `DEVELOPER_DIR`
//! set to the folder it was found in. Every command and flag below was read in the tool's own help on this Mac (Xcode
//! 27.2's `simctl help`, the emulator 37.3.10.0's `-help`, adb 1.0.41's `help`), or, for what runs inside an Android device
//! (`screencap`, `input`) and the emulator console's `kill` and `avd name`, in AOSP's source and Android's console page.
//!
//! Only simulators are ever reached: `simctl` knows nothing else, and an Android serial is used only when its emulator
//! console names one of this Mac's virtual devices, so a phone on a USB cable (whose serial is not `emulator-<n>`, and
//! which has no console) is never listed or touched. `devicectl`, Apple's tool for real devices, is never run. Nothing
//! here installs an app or publishes one.
//!
//! What leaves this module is a fixed word, a device's id, name, system and state, and a picture. A tool's own output is
//! never put in an error, and of `simctl`'s JSON only each runtime's name and each device's `udid`, `name`, `state` and
//! `isAvailable` become values: its paths (`dataPath`, `logPath`) are skipped by the parser.
//!
//! Every program runs through `Run`, which tests replace with a stand-in that records each argv and answers from a script,
//! so no test ever starts a simulator.

use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use data_encoding::BASE64URL_NOPAD;
use serde::{Deserialize, Serialize};
use tauri::State;

/// A picture's longer side at most, in pixels: sharp in the band at twice its size, and a phone screen near half a
/// megabyte, about fifteen of the relay's 32 KiB parts.
#[cfg(any(target_os = "macos", test))]
pub const MAX_SIDE: u32 = 1280;
/// 108g's caps for any picture that leaves the machine (`preview_view.rs`, `remote/views.ts`).
const MAX_BYTES: usize = 4 * 1024 * 1024;
const MAX_PIXELS: u32 = 4096;

/// Each listing command's limit. A whole listing is at most three of these and one console look an emulator, which the
/// client's own deadline for `sim_list` (machine-client's `SIM_LIST_MS`) is set above.
const LIST_LIMIT: Duration = Duration::from_secs(10);
/// The first boot after Xcode is installed or updated prepares the runtime and can take minutes.
const BOOT_LIMIT: Duration = Duration::from_secs(180);
const STEP_LIMIT: Duration = Duration::from_secs(60);
const SHOT_LIMIT: Duration = Duration::from_secs(10);
/// One tap, or one typing of at most `MAX_PARTS` parts in a single call.
const INPUT_LIMIT: Duration = Duration::from_secs(15);
/// An emulator's console answers `avd name` at once, or not at all while the device is still coming up.
const CONSOLE_LIMIT: Duration = Duration::from_secs(3);
/// The console ports run from 5554 to 5584 in twos (`emulator -help-port`), so no more emulators than this can run.
const MAX_EMULATORS: usize = 16;
/// How long a shut down waits for adb to list a device this app has just started.
const STOP_WAIT: Duration = Duration::from_secs(60);
/// The least time worth starting an input with, once its check is done.
const INPUT_LEAST: Duration = Duration::from_secs(2);
/// The most `input text` parts one typing is split into (a literal `%s` makes a part); more is refused as too long.
const MAX_PARTS: usize = 8;
const LIST_CAP: u64 = 2 << 20;
const SHOT_CAP: u64 = 32 << 20;
const SMALL_CAP: u64 = 64 << 10;
/// An Android device this app started counts as starting for this long before adb lists it, then as off.
const STARTING_FOR: Duration = Duration::from_secs(180);
/// An Android device told to shut down counts as stopping for this long while adb still lists it.
const STOPPING_FOR: Duration = Duration::from_secs(60);

/// The longest text one `input text` is given: what 108g's typing takes.
const MAX_TEXT: usize = 4096;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Platform {
    Ios,
    Android,
}

/// Off, starting, on and stopping; busy is a state this module does not know, which offers nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Power {
    Off,
    Starting,
    On,
    Stopping,
    Busy,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Device {
    /// `ios:<UDID>` or `android:<virtual device name>`.
    pub id: String,
    pub name: String,
    pub platform: Platform,
    /// "iOS 27.2", or "Android".
    pub system: String,
    pub state: Power,
}

/// Whether a tool is on this Mac, and whether it listed its devices.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Tool {
    Missing,
    Ready,
    /// installed, but it did not list its devices (Xcode not yet set up is the usual reason)
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Listing {
    pub ios: Tool,
    pub android: Tool,
    pub devices: Vec<Device>,
}

/// Which tools are here, by their files alone.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Found {
    pub ios: bool,
    pub android: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Picture {
    pub mime: &'static str,
    /// base64url without padding, as 108g's pictures are
    pub data: String,
    pub width: u32,
    pub height: u32,
}

/// 108g's click and typing, the same shape as `preview_view::Input`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Input {
    Click { x: f64, y: f64 },
    Text { text: String },
}

// ---------------------------------------------------------------------------------------------------------------------
// Finding the tools

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Xcode {
    pub developer: PathBuf,
    pub simctl: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Android {
    pub sdk: PathBuf,
    pub emulator: PathBuf,
    pub adb: PathBuf,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Tools {
    pub xcode: Option<Xcode>,
    pub android: Option<Android>,
}

/// Where Xcode's developer folder may be, in the order tried: `DEVELOPER_DIR` when absolute, the folder `xcode-select -s`
/// chose (`/var/db/xcode_select_link`), then Xcode and Xcode's beta in /Applications. The command line tools alone have no
/// `simctl`, so a choice of them is passed over by `find`.
pub fn xcode_dirs(developer_dir: Option<&OsStr>, selected: Option<PathBuf>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = developer_dir.map(PathBuf::from).into_iter().chain(selected).filter(|d| d.is_absolute()).collect();
    dirs.push(PathBuf::from("/Applications/Xcode.app/Contents/Developer"));
    dirs.push(PathBuf::from("/Applications/Xcode-beta.app/Contents/Developer"));
    dirs
}

/// Where Android's SDK may be, in the order tried: `ANDROID_HOME`, `ANDROID_SDK_ROOT` (each when absolute), then where
/// Android Studio puts it on a Mac. An app started from the Dock has no shell's environment, so it is usually the last.
pub fn android_dirs(android_home: Option<&OsStr>, sdk_root: Option<&OsStr>, home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = [android_home, sdk_root].into_iter().flatten().map(PathBuf::from).filter(|d| d.is_absolute()).collect();
    if let Some(home) = home.filter(|h| h.is_absolute()) {
        dirs.push(home.join("Library/Android/sdk"));
    }
    dirs
}

/// The first Xcode folder that holds `usr/bin/simctl` as a program, and the first SDK that holds both `emulator/emulator`
/// and `platform-tools/adb`: the emulator starts a device and adb reads its screen, so one without the other is no use.
pub fn find(xcode: &[PathBuf], android: &[PathBuf], is_program: impl Fn(&Path) -> bool) -> Tools {
    let exe = |name: &str| if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let xcode = xcode.iter().find_map(|dir| {
        let simctl = dir.join("usr/bin/simctl");
        is_program(&simctl).then(|| Xcode { developer: dir.clone(), simctl })
    });
    let android = android.iter().find_map(|dir| {
        let (emulator, adb) = (dir.join("emulator").join(exe("emulator")), dir.join("platform-tools").join(exe("adb")));
        (is_program(&emulator) && is_program(&adb)).then(|| Android { sdk: dir.clone(), emulator, adb })
    });
    Tools { xcode, android }
}

/// This computer's tools, by their files alone.
pub fn this_computer() -> Tools {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    find(
        &xcode_dirs(std::env::var_os("DEVELOPER_DIR").as_deref(), std::fs::read_link("/var/db/xcode_select_link").ok()),
        &android_dirs(std::env::var_os("ANDROID_HOME").as_deref(), std::env::var_os("ANDROID_SDK_ROOT").as_deref(), home.as_deref()),
        crate::sessions::is_program_file,
    )
}

// ---------------------------------------------------------------------------------------------------------------------
// The tools' versions (item 277b)

/// Each tool's version as the tool's own files say it, for a machine's status. Nothing is run: Xcode's `version.plist` and
/// the SDK's `source.properties` files hold them, so a status never waits on a process. A version a file does not give
/// cleanly is left out, never guessed.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Versions {
    pub xcode: Option<String>,
    pub emulator: Option<String>,
    pub platform_tools: Option<String>,
}

/// The most of a version file that is read: both are far smaller, and a file that is not is not one of theirs.
const VERSION_FILE_CAP: u64 = 8 * 1024;
/// The longest version kept, and what it may hold: dot separated numbers ("16.2", "35.4.9"). Whatever else a file says
/// (a path, a sentence, markup) is masked by leaving the version out, since the string reaches another machine's screen.
const VERSION_MAX: usize = 24;

fn version_ok(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= VERSION_MAX
        && v.split('.').all(|part| !part.is_empty() && part.len() <= 9 && part.bytes().all(|b| b.is_ascii_digit()))
}

/// `CFBundleShortVersionString` from an Xcode `version.plist`: the `<string>` right after that key.
pub fn plist_version(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok()?;
    let after = &text[text.find("<key>CFBundleShortVersionString</key>")? + "<key>CFBundleShortVersionString</key>".len()..];
    let open = after.find("<string>")?;
    // Only whitespace may sit between the key and its string, or the string belongs to another key.
    if !after[..open].trim().is_empty() {
        return None;
    }
    let rest = &after[open + "<string>".len()..];
    let v = rest[..rest.find("</string>")?].trim();
    version_ok(v).then(|| v.to_string())
}

/// `Pkg.Revision` from an SDK package's `source.properties`: "35.4.9" for the emulator.
pub fn revision_version(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok()?;
    let v = text.lines().find_map(|l| l.strip_prefix("Pkg.Revision="))?.trim();
    version_ok(v).then(|| v.to_string())
}

/// What the files of `tools` say, read through `read` (the real one caps what it takes).
pub fn versions_of(tools: &Tools, read: impl Fn(&Path) -> Option<Vec<u8>>) -> Versions {
    let xcode = tools.xcode.as_ref().and_then(|x| read(&x.developer.parent()?.join("version.plist"))).and_then(|b| plist_version(&b));
    let revision = |sub: &str| tools.android.as_ref().and_then(|a| read(&a.sdk.join(sub).join("source.properties"))).and_then(|b| revision_version(&b));
    Versions { xcode, emulator: revision("emulator"), platform_tools: revision("platform-tools") }
}

/// The file's bytes, or nothing when it is longer than the cap. A prefix is never handed on as if it were the whole file:
/// a revision line cut mid-number ("35.4.9" out of "35.4.9-rc1") would otherwise pass for a complete version.
fn read_capped(path: &Path) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut out = Vec::new();
    // One byte past the cap tells a file of exactly the cap from a longer one.
    std::fs::File::open(path).ok()?.take(VERSION_FILE_CAP + 1).read_to_end(&mut out).ok()?;
    (out.len() as u64 <= VERSION_FILE_CAP).then_some(out)
}

// ---------------------------------------------------------------------------------------------------------------------
// Running them

/// What a program answered: its exit code and at most the cap of its standard output.
pub struct Output {
    pub code: Option<i32>,
    pub out: Vec<u8>,
}

/// What runs a tool. The real one is `tasks.rs`'s bounded runner (no shell, nothing on standard input, a deadline and a
/// cap) and, for the emulator, a child left running on its own; tests give a stand-in.
pub trait Run: Send + Sync {
    fn run(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], limit: Duration, cap: u64) -> Result<Output, String>;
    /// Starts a program that keeps running after this call (the emulator), with nothing on its input or outputs, and calls
    /// `ended` once it has ended. Answers its process id.
    fn spawn(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], ended: Box<dyn FnOnce() + Send>) -> Result<u32, String>;
    /// Asks a program this app started to end (SIGTERM), for an emulator adb never came to know.
    fn terminate(&self, pid: u32) -> Result<(), String>;
}

pub struct Processes;

impl Run for Processes {
    fn run(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], limit: Duration, cap: u64) -> Result<Output, String> {
        let ran = crate::tasks::run_capped_bytes(exe, argv, env, limit, cap)?;
        Ok(Output { code: ran.code, out: ran.out })
    }
    fn spawn(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], ended: Box<dyn FnOnce() + Send>) -> Result<u32, String> {
        use std::process::{Command, Stdio};
        let mut cmd = Command::new(exe);
        cmd.args(argv).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        for (k, v) in env {
            cmd.env(k, v);
        }
        // Its own process group, so a signal meant for the app (Control-C in a terminal while developing) does not reach
        // the emulator: a device keeps running until Shut down, as one started from Android Studio does.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        crate::platform::no_console_window(&mut cmd);
        crate::appimage::host_env(&mut cmd);
        let mut child = cmd.spawn().map_err(|_| "not_started".to_string())?;
        let pid = child.id();
        // Waited on by a thread of its own, so an emulator that ends while the app runs leaves nothing behind, and says so.
        std::thread::spawn(move || {
            let _ = child.wait();
            ended();
        });
        Ok(pid)
    }
    #[cfg(unix)]
    fn terminate(&self, pid: u32) -> Result<(), String> {
        let pid = libc::pid_t::try_from(pid).map_err(|_| "not_stopped".to_string())?;
        // SAFETY: kill(2) with a process id this app started and still watches (its launch's mark stands), and SIGTERM,
        // which asks the emulator (QEMU) to end as a person's Control-C would.
        if unsafe { libc::kill(pid, libc::SIGTERM) } == 0 { Ok(()) } else { Err("not_stopped".into()) }
    }
    #[cfg(not(unix))]
    fn terminate(&self, _pid: u32) -> Result<(), String> {
        Err("not_stopped".into())
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Ids, names and answers

#[derive(Clone, Debug, PartialEq, Eq)]
enum Target {
    Ios(String),
    Android(String),
}

/// An upper-case UUID, as `simctl` writes a device's `udid`: never `booted` or `all`, the two words it reads as many devices.
fn udid_ok(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_digit() || (b'A'..=b'F').contains(c) })
}

/// A virtual device's name as Android Studio makes them: letters, digits, `.`, `_` and `-`, starting with a letter or a
/// digit, so that it is never read as one of the emulator's options.
fn avd_ok(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty() && b.len() <= 100 && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(c))
}

fn target(id: &str) -> Option<Target> {
    if let Some(udid) = id.strip_prefix("ios:") {
        return udid_ok(udid).then(|| Target::Ios(udid.to_string()));
    }
    id.strip_prefix("android:").filter(|n| avd_ok(n)).map(|n| Target::Android(n.to_string()))
}

#[derive(Deserialize)]
struct SimList {
    devices: HashMap<String, Vec<SimDevice>>,
}

/// The four fields read of a device; serde skips every other one, its paths among them.
#[derive(Deserialize)]
struct SimDevice {
    udid: String,
    name: String,
    state: String,
    #[serde(rename = "isAvailable", default)]
    is_available: bool,
}

/// `iOS-27-2` (or `iOS-27-2-iPhone19-4`, a runtime made for one device) as its version numbers.
fn ios_version(runtime: &str) -> Option<(u32, u32)> {
    let rest = runtime.strip_prefix("com.apple.CoreSimulator.SimRuntime.iOS-")?;
    let mut parts = rest.split('-');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
    Some((major, minor))
}

/// A name as shown: trimmed, no control characters, at most 100 characters.
fn shown_name(name: &str) -> Option<String> {
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(100).collect();
    (!name.is_empty()).then_some(name)
}

/// `simctl list --json devices available` as this Mac's iPhone and iPad simulators, newest system first; None when it is
/// not that answer. Only iOS runtimes are read: watchOS, tvOS and visionOS wait.
pub fn ios_devices(json: &[u8]) -> Option<Vec<Device>> {
    let list: SimList = serde_json::from_slice(json).ok()?;
    let mut found: Vec<((u32, u32), Device)> = Vec::new();
    for (runtime, devices) in list.devices {
        let Some(version) = ios_version(&runtime) else { continue };
        for d in devices {
            let Some(name) = shown_name(&d.name) else { continue };
            if !d.is_available || !udid_ok(&d.udid) {
                continue;
            }
            let state = match d.state.as_str() {
                "Shutdown" => Power::Off,
                "Booted" => Power::On,
                "Booting" => Power::Starting,
                "Shutting Down" => Power::Stopping,
                _ => Power::Busy,
            };
            let system = format!("iOS {}.{}", version.0, version.1);
            found.push((version, Device { id: format!("ios:{}", d.udid), name, platform: Platform::Ios, system, state }));
        }
    }
    found.sort_by(|(va, a), (vb, b)| vb.cmp(va).then_with(|| a.name.cmp(&b.name)).then_with(|| a.id.cmp(&b.id)));
    Some(found.into_iter().map(|(_, d)| d).collect())
}

/// `emulator -list-avds`: one name a line. Anything else the emulator prints there (newer ones print `INFO | ...` lines)
/// is not a name by `avd_ok`, so it is passed over.
pub fn avd_names(out: &[u8]) -> Vec<String> {
    let mut names: Vec<String> = String::from_utf8_lossy(out).lines().map(str::trim).filter(|l| avd_ok(l)).map(String::from).collect();
    names.sort();
    names.dedup();
    names
}

/// An emulator's serial, `emulator-<console port>`: anything else is a real device, or one adb reaches over the network.
fn emulator_serial(s: &str) -> bool {
    s.strip_prefix("emulator-").is_some_and(|n| !n.is_empty() && n.len() <= 5 && n.bytes().all(|b| b.is_ascii_digit()))
}

/// `adb devices`: each emulator's serial and adb's word for it (`device`, `offline`, ...). Its first line is a heading,
/// and a serial that is not an emulator's is left out here, before anything is asked of it.
pub fn adb_emulators(out: &[u8]) -> Vec<(String, String)> {
    String::from_utf8_lossy(out)
        .lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            let (serial, state) = (words.next()?, words.next()?);
            emulator_serial(serial).then(|| (serial.to_string(), state.to_string()))
        })
        .collect()
}

/// The emulator console's answer to `avd name`: the name on its first line, then `OK`.
pub fn avd_name_answer(out: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(out);
    let first = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    avd_ok(first).then(|| first.to_string())
}

/// What `emulator` is given to start a device: no window, no sound and no camera of the Mac's (a device can be set to use
/// `webcam0`), so starting one raises no macOS permission prompt, no boot animation, and no usage reports to Google.
/// Erase starts it with `-wipe-data` ("reset the user data image"), since the emulator has no erase without starting.
pub fn start_argv(name: &str, wipe: bool) -> Vec<String> {
    let mut argv = vec!["-avd", name, "-no-window", "-no-audio", "-no-boot-anim", "-camera-back", "emulated", "-camera-front", "emulated", "-no-metrics"];
    if wipe {
        argv.push("-wipe-data");
    }
    argv.into_iter().map(String::from).collect()
}

/// The first whole PNG in `bytes` (T3 Code's `extractPng`, MIT, `pingdotgg/t3code` at `1194aa4d`): `screencap` may print a
/// warning around its picture, a device with several displays for one.
pub fn first_png(bytes: &[u8]) -> Option<&[u8]> {
    const SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
    let start = bytes.windows(8).position(|w| w == SIGNATURE)?;
    let mut chunk = start + 8;
    while chunk + 12 <= bytes.len() {
        let length = u32::from_be_bytes(bytes[chunk..chunk + 4].try_into().ok()?) as usize;
        let end = chunk.checked_add(12)?.checked_add(length)?;
        if end > bytes.len() {
            return None;
        }
        if &bytes[chunk + 4..chunk + 8] == b"IEND" {
            return Some(&bytes[start..end]);
        }
        chunk = end;
    }
    None
}

/// A PNG's width and height, from its header chunk.
fn png_size(png: &[u8]) -> Option<(u32, u32)> {
    if png.len() < 24 || &png[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes(png[16..20].try_into().ok()?);
    let height = u32::from_be_bytes(png[20..24].try_into().ok()?);
    (width > 0 && height > 0).then_some((width, height))
}

/// A PNG fit to leave the machine: on a Mac scaled so its longer side is at most `MAX_SIDE` by 108g's ImageIO encoder;
/// elsewhere passed as it is when within 108g's caps, and refused otherwise.
fn fit(png: &[u8], width: u32, height: u32) -> Result<(Vec<u8>, u32, u32), String> {
    #[cfg(target_os = "macos")]
    let (bytes, width, height) = if width.max(height) > MAX_SIDE { crate::preview_view::scale_png(png, MAX_SIDE)? } else { (png.to_vec(), width, height) };
    #[cfg(not(target_os = "macos"))]
    let bytes = png.to_vec();
    if bytes.len() > MAX_BYTES || width > MAX_PIXELS || height > MAX_PIXELS {
        return Err("picture_too_large".into());
    }
    Ok((bytes, width, height))
}

/// Only printable ASCII is typed: `input text` uses the virtual keyboard's key map, which has no key for a Thai letter or
/// an emoji, and AOSP's `sendText` has no fallback for one.
fn text_ok(text: &str) -> bool {
    !text.is_empty() && text.len() <= MAX_TEXT && text.bytes().all(|b| (0x20..=0x7e).contains(&b))
}

/// `text` in the parts `input text` is given one by one: it reads `%s` inside one argument as a space (AOSP's
/// `sendText`), so the text is split between a `%` and an `s` that follows it, and arrives as typed.
pub fn text_parts(text: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut part = String::new();
    let mut after_percent = false;
    for c in text.chars() {
        if c == 's' && after_percent {
            parts.push(std::mem::take(&mut part));
        }
        part.push(c);
        after_percent = c == '%';
    }
    if !part.is_empty() {
        parts.push(part);
    }
    parts
}

/// One word for the device's shell (T3 Code's `androidShellWord`, MIT, `pingdotgg/t3code` at `1194aa4d`): `adb shell`
/// joins its words and hands them to that shell unquoted, so a word that is not plain goes in single quotes.
pub fn shell_word(word: &str) -> String {
    if !word.is_empty() && word.bytes().all(|b| b.is_ascii_alphanumeric() || b"_@%+=:,./-".contains(&b)) {
        word.to_string()
    } else {
        format!("'{}'", word.replace('\'', "'\\''"))
    }
}

fn strings(words: &[&str]) -> Vec<String> {
    words.iter().map(|w| w.to_string()).collect()
}

// ---------------------------------------------------------------------------------------------------------------------
// The simulators

#[derive(Default)]
struct Marks {
    /// Android devices this app started: when, which launch (an older launch's end never clears a newer one's mark), and
    /// its process, once started.
    started: HashMap<String, (Instant, u64, Option<u32>)>,
    next_launch: u64,
    /// Android devices told to shut down, and when.
    stopping: HashMap<String, Instant>,
    /// Each running Android device's serial and adb's word for it (`device`, `offline`), from the newest listing.
    serials: HashMap<String, (String, String)>,
    /// How many Starts (Erase included) and Shut downs each Android device has had. A listing reads these before it looks
    /// and leaves alone a device whose count has changed by the time it writes (`list_android`).
    acts: HashMap<String, u64>,
}

pub struct Simulators {
    run: Box<dyn Run>,
    tools: Box<dyn Fn() -> Tools + Send + Sync>,
    now: Box<dyn Fn() -> Instant + Send + Sync>,
    /// How a shut down waits between looks for a device it is starting to appear in adb's list (a test's clock instead).
    pause: Box<dyn Fn(Duration) + Send + Sync>,
    /// Shared with each emulator's watcher, which frees its launch's mark when the emulator ends.
    marks: Arc<Mutex<Marks>>,
    /// The size of the last screenshot of each device, before scaling, which a tap's place is measured against.
    sizes: Mutex<HashMap<String, (u32, u32)>>,
    /// Devices with a start, shut down, erase or input under way: one at a time each.
    busy: Mutex<HashSet<String>>,
}

/// What a shut down reaches: an emulator's console, or the process of an emulator this app started that adb never listed.
enum Stopping {
    Console(String),
    Process(u32),
}

/// Lets go of a device's turn when its action ends, however it ends.
struct Turn<'a> {
    busy: &'a Mutex<HashSet<String>>,
    id: String,
}
impl Drop for Turn<'_> {
    fn drop(&mut self) {
        self.busy.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.id);
    }
}

impl Simulators {
    pub fn new(run: Box<dyn Run>, tools: Box<dyn Fn() -> Tools + Send + Sync>, now: Box<dyn Fn() -> Instant + Send + Sync>) -> Self {
        Self { run, tools, now, pause: Box::new(std::thread::sleep), marks: Arc::default(), sizes: Mutex::default(), busy: Mutex::default() }
    }

    pub fn real() -> Self {
        Self::new(Box::new(Processes), Box::new(this_computer), Box::new(Instant::now))
    }

    /// The same, with its own way of waiting between looks (tests move their clock instead of sleeping).
    #[cfg(test)]
    pub fn with_pause(mut self, pause: Box<dyn Fn(Duration) + Send + Sync>) -> Self {
        self.pause = pause;
        self
    }

    fn marks(&self) -> std::sync::MutexGuard<'_, Marks> {
        self.marks.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn turn(&self, id: &str) -> Result<Turn<'_>, String> {
        let mut busy = self.busy.lock().unwrap_or_else(|e| e.into_inner());
        if !busy.insert(id.to_string()) {
            return Err("busy".into());
        }
        Ok(Turn { busy: &self.busy, id: id.to_string() })
    }

    pub fn found(&self) -> Found {
        let tools = (self.tools)();
        Found { ios: tools.xcode.is_some(), android: tools.android.is_some() }
    }

    /// The tools' versions, from their files (item 277b).
    pub fn versions(&self) -> Versions {
        versions_of(&(self.tools)(), read_capped)
    }

    fn simctl(&self, xcode: &Xcode, argv: &[&str], limit: Duration, cap: u64) -> Result<Output, String> {
        let developer = xcode.developer.to_string_lossy();
        self.run.run(&xcode.simctl, &strings(argv), &[("DEVELOPER_DIR", &developer)], limit, cap)
    }

    fn adb(&self, android: &Android, argv: &[&str], limit: Duration, cap: u64) -> Result<Output, String> {
        self.run.run(&android.adb, &strings(argv), &[], limit, cap)
    }

    /// Which virtual device the emulator at `serial` runs, by its console's own answer.
    fn console_name(&self, android: &Android, serial: &str) -> Option<String> {
        let answer = self.adb(android, &["-s", serial, "emu", "avd", "name"], CONSOLE_LIMIT, SMALL_CAP).ok()?;
        if answer.code != Some(0) {
            return None;
        }
        avd_name_answer(&answer.out)
    }

    fn list_ios(&self, xcode: &Xcode) -> Option<Vec<Device>> {
        let ran = self.simctl(xcode, &["list", "--json", "devices", "available"], LIST_LIMIT, LIST_CAP + 1).ok()?;
        if ran.code != Some(0) || ran.out.len() as u64 > LIST_CAP {
            return None;
        }
        ios_devices(&ran.out)
    }

    fn list_android(&self, android: &Android) -> Option<Vec<Device>> {
        // Each device's count of Starts and Shut downs as this look begins. A listing takes seconds, up to one console look
        // for each emulator, and since item 110a it may run beside a Start or a Shut down of the same session. What it saw of
        // a device acted on meanwhile is older than the marks that act set, so it writes nothing of that device: not its
        // serial, not the clearing of a mark, which would call a device that is starting off, or one that is closing on.
        let acts_before = self.marks().acts.clone();
        let avds = self.run.run(&android.emulator, &strings(&["-list-avds"]), &[], LIST_LIMIT, SMALL_CAP).ok()?;
        if avds.code != Some(0) {
            return None;
        }
        let names = avd_names(&avds.out);
        // adb's list says which emulators run. When adb does not answer, nothing is known of them, so the tool has failed:
        // a device is never called off on a guess, since Start and Erase (which wipes) are offered only for one that is off.
        let listed = self.adb(android, &["devices"], LIST_LIMIT, SMALL_CAP).ok().filter(|out| out.code == Some(0))?;
        let mut by_name: HashMap<String, (String, String)> = HashMap::new();
        // An emulator whose console does not say which device it runs could be any device not otherwise accounted for.
        let mut unnamed = false;
        let emulators = adb_emulators(&listed.out);
        // More emulators than the console ports allow is not an answer this reader understands: the ones past the limit
        // are not asked, so every device they could be is busy rather than off.
        if emulators.len() > MAX_EMULATORS {
            unnamed = true;
        }
        for (serial, state) in emulators.into_iter().take(MAX_EMULATORS) {
            match self.console_name(android, &serial) {
                Some(name) if names.contains(&name) => {
                    by_name.insert(name, (serial, state));
                }
                // a device of another folder of virtual devices: not one of these
                Some(_) => {}
                None => unnamed = true,
            }
        }
        let now = (self.now)();
        let mut marks = self.marks();
        let acted: HashSet<String> = marks.acts.iter().filter(|(name, count)| acts_before.get(*name) != Some(*count)).map(|(name, _)| name.clone()).collect();
        let kept: Vec<(String, (String, String))> = marks.serials.iter().filter(|(name, _)| acted.contains(*name)).map(|(n, s)| (n.clone(), s.clone())).collect();
        marks.serials = by_name.iter().filter(|(name, _)| !acted.contains(*name)).map(|(n, s)| (n.clone(), s.clone())).chain(kept).collect();
        let devices = names
            .into_iter()
            .map(|name| {
                let state = match by_name.get(&name).map(|(_, s)| s.as_str()) {
                    _ if acted.contains(&name) => Self::since_act(&marks, &name, now),
                    Some(_) if marks.stopping.get(&name).is_some_and(|t| now.duration_since(*t) < STOPPING_FOR) => Power::Stopping,
                    Some("device") => {
                        marks.started.remove(&name);
                        Power::On
                    }
                    Some("offline") => Power::Starting,
                    Some(_) => Power::Busy,
                    None => {
                        marks.stopping.remove(&name);
                        match marks.started.get(&name) {
                            Some((t, _, _)) if now.duration_since(*t) < STARTING_FOR => Power::Starting,
                            _ => {
                                marks.started.remove(&name);
                                // Off only when every running emulator said which device it runs.
                                if unnamed { Power::Busy } else { Power::Off }
                            }
                        }
                    }
                };
                Device { id: format!("android:{name}"), name, platform: Platform::Android, system: "Android".into(), state }
            })
            .collect();
        Some(devices)
    }

    /// A device started or shut down while a listing looked, as that act's own marks say it: closing or starting while
    /// they last, and otherwise busy, which offers nothing until the next listing looks again.
    fn since_act(marks: &Marks, name: &str, now: Instant) -> Power {
        if marks.stopping.get(name).is_some_and(|t| now.duration_since(*t) < STOPPING_FOR) {
            Power::Stopping
        } else if marks.started.get(name).is_some_and(|(t, _, _)| now.duration_since(*t) < STARTING_FOR) {
            Power::Starting
        } else {
            Power::Busy
        }
    }

    pub fn list(&self) -> Listing {
        let tools = (self.tools)();
        let (ios, mut devices) = match &tools.xcode {
            None => (Tool::Missing, Vec::new()),
            Some(x) => self.list_ios(x).map_or((Tool::Failed, Vec::new()), |d| (Tool::Ready, d)),
        };
        let android = match &tools.android {
            None => Tool::Missing,
            Some(a) => match self.list_android(a) {
                Some(d) => {
                    devices.extend(d);
                    Tool::Ready
                }
                None => Tool::Failed,
            },
        };
        Listing { ios, android, devices }
    }

    /// The device as listed now, with the tools that reach it; refused when it is not this Mac's.
    fn listed(&self, id: &str) -> Result<(Tools, Target, Power), String> {
        let target = target(id).ok_or("unknown_device")?;
        let tools = (self.tools)();
        let devices = match &target {
            Target::Ios(_) => tools.xcode.as_ref().and_then(|x| self.list_ios(x)),
            Target::Android(_) => tools.android.as_ref().and_then(|a| self.list_android(a)),
        }
        .ok_or("unknown_device")?;
        let state = devices.iter().find(|d| d.id == id).map(|d| d.state).ok_or("unknown_device")?;
        Ok((tools, target, state))
    }

    /// The serial a running Android device is at, from the newest listing, asked `avd name` again right before the command
    /// that uses it. A serial is an emulator's console port, which another device takes once this one stops (stopped
    /// outside the app, say), so one that names another device is forgotten and refused (`not_on`); the next listing finds
    /// it again. This never lists itself, so a picture or an input is never held up behind every console's answer, and the
    /// check is the last thing before the command. A picture, a tap and typing need a device adb calls `device`; a shut
    /// down (`any_state`) also takes one still starting.
    fn serial(&self, android: &Android, name: &str, any_state: bool) -> Result<String, String> {
        let known = self.marks().serials.get(name).cloned();
        match known {
            Some((serial, state)) if (any_state || state == "device") && self.console_name(android, &serial).as_deref() == Some(name) => Ok(serial),
            Some(_) => {
                self.marks().serials.remove(name);
                Err("not_on".into())
            }
            None => Err("not_on".into()),
        }
    }

    fn ok(ran: Result<Output, String>, refusal: &str) -> Result<(), String> {
        match ran {
            Ok(out) if out.code == Some(0) => Ok(()),
            _ => Err(refusal.to_string()),
        }
    }

    pub fn start(&self, id: &str) -> Result<(), String> {
        self.start_if(id, &|| Ok(()))
    }

    /// `start`, with `still` asked once the device has been listed, right before it is booted or launched: a phone's
    /// Start checks its grant again there, since the listing can take seconds (remote_sim_acts.rs).
    pub fn start_if(&self, id: &str, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        let _turn = self.turn(id)?;
        let (tools, target, state) = self.listed(id)?;
        if state != Power::Off {
            return Err("not_off".into());
        }
        still()?;
        match target {
            Target::Ios(udid) => Self::ok(self.simctl(tools.xcode.as_ref().ok_or("unknown_device")?, &["boot", &udid], BOOT_LIMIT, SMALL_CAP), "not_started"),
            Target::Android(name) => self.start_android(tools.android.as_ref().ok_or("unknown_device")?, &name, false),
        }
    }

    fn start_android(&self, android: &Android, name: &str, wipe: bool) -> Result<(), String> {
        let sdk = android.sdk.to_string_lossy();
        let launch = {
            let now = (self.now)();
            let mut marks = self.marks();
            marks.next_launch += 1;
            let launch = marks.next_launch;
            marks.started.insert(name.to_string(), (now, launch, None));
            marks.stopping.remove(name);
            *marks.acts.entry(name.to_string()).or_default() += 1;
            launch
        };
        let forget = move |marks: &mut Marks, name: &str| {
            if marks.started.get(name).is_some_and(|(_, l, _)| *l == launch) {
                marks.started.remove(name);
            }
        };
        // An emulator that ends before adb lists it (a broken device, one already running elsewhere) frees its mark at once,
        // so Start is offered again rather than after three minutes; only this launch's mark, never a newer one's.
        let (marks, owned) = (Arc::clone(&self.marks), name.to_string());
        let ended: Box<dyn FnOnce() + Send> = Box::new(move || forget(&mut marks.lock().unwrap_or_else(|e| e.into_inner()), &owned));
        // The emulator finds its SDK from ANDROID_SDK_ROOT (its own `-help-environment`), which an app started from the
        // Dock does not have.
        match self.run.spawn(&android.emulator, &start_argv(name, wipe), &[("ANDROID_SDK_ROOT", &sdk)], ended) {
            Ok(pid) => {
                if let Some(mark) = self.marks().started.get_mut(name).filter(|(_, l, _)| *l == launch) {
                    mark.2 = Some(pid);
                }
                Ok(())
            }
            Err(why) => {
                forget(&mut self.marks(), name);
                Err(why)
            }
        }
    }

    /// What a shut down reaches: the device's console (`emu kill`), found by listing again while adb has not yet listed a
    /// device this app has just started (it can take some seconds after launch); or, when a minute passes and adb never
    /// came to know it, the emulator process this app started, which is asked to end. Shut down never leaves it starting.
    fn to_stop(&self, android: &Android, name: &str) -> Result<Stopping, String> {
        let deadline = (self.now)() + STOP_WAIT;
        loop {
            self.list_android(android);
            if let Ok(serial) = self.serial(android, name, true) {
                return Ok(Stopping::Console(serial));
            }
            let launch = self.marks().started.get(name).map(|(_, _, pid)| *pid);
            match launch {
                // not started by this app, or it has already ended: nothing to stop
                None => return Err("not_on".into()),
                Some(pid) if (self.now)() >= deadline => return pid.map(Stopping::Process).ok_or_else(|| "not_on".to_string()),
                Some(_) => (self.pause)(Duration::from_secs(1)),
            }
        }
    }

    pub fn stop(&self, id: &str) -> Result<(), String> {
        self.stop_if(id, &|| Ok(()))
    }

    /// `stop`, with `still` asked right before the device is told to shut down or its process to end: after the listing
    /// for either, and for Android after the wait for its console, which can last a minute (`to_stop`).
    pub fn stop_if(&self, id: &str, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        let _turn = self.turn(id)?;
        let (tools, target, state) = self.listed(id)?;
        if !matches!(state, Power::On | Power::Starting) {
            return Err("not_on".into());
        }
        match target {
            Target::Ios(udid) => still().and_then(|()| Self::ok(self.simctl(tools.xcode.as_ref().ok_or("unknown_device")?, &["shutdown", &udid], STEP_LIMIT, SMALL_CAP), "not_stopped")),
            Target::Android(name) => {
                let android = tools.android.as_ref().ok_or("unknown_device")?;
                let stopping = self.to_stop(android, &name)?;
                still()?;
                match stopping {
                    Stopping::Console(serial) => Self::ok(self.adb(android, &["-s", &serial, "emu", "kill"], STEP_LIMIT, SMALL_CAP), "not_stopped")?,
                    Stopping::Process(pid) => self.run.terminate(pid)?,
                }
                let now = (self.now)();
                let mut marks = self.marks();
                marks.stopping.insert(name.clone(), now);
                marks.started.remove(&name);
                marks.serials.remove(&name);
                *marks.acts.entry(name.clone()).or_default() += 1;
                Ok(())
            }
        }
    }

    /// Takes a device back to new. Only while it is off: `simctl erase` needs that, and it keeps Erase a deliberate press.
    pub fn erase(&self, id: &str) -> Result<(), String> {
        let _turn = self.turn(id)?;
        let (tools, target, state) = self.listed(id)?;
        if state != Power::Off {
            return Err("not_off".into());
        }
        match target {
            Target::Ios(udid) => Self::ok(self.simctl(tools.xcode.as_ref().ok_or("unknown_device")?, &["erase", &udid], STEP_LIMIT, SMALL_CAP), "not_erased"),
            Target::Android(name) => self.start_android(tools.android.as_ref().ok_or("unknown_device")?, &name, true),
        }
    }

    /// The device's screen now, as a PNG fit to leave the machine. It is read only from a device that is on, and an
    /// Android device's serial is asked which device it runs before every picture.
    pub fn picture(&self, id: &str) -> Result<Picture, String> {
        let target = target(id).ok_or("unknown_device")?;
        let tools = (self.tools)();
        let ran = match &target {
            Target::Ios(udid) => self.simctl(tools.xcode.as_ref().ok_or("unknown_device")?, &["io", udid, "screenshot", "--type=png", "-"], SHOT_LIMIT, SHOT_CAP),
            Target::Android(name) => {
                let android = tools.android.as_ref().ok_or("unknown_device")?;
                let serial = self.serial(android, name, false)?;
                let shot = self.adb(android, &["-s", &serial, "shell", "-n", "-T", "screencap", "-p"], SHOT_LIMIT, SHOT_CAP);
                // Asked again after the capture: a picture is this device's only when its console named it on both sides of
                // it, since another emulator would have to take the port and then give it back to this one in between.
                if self.console_name(android, &serial).as_deref() != Some(name.as_str()) {
                    self.marks().serials.remove(name);
                    return Err("no_picture".into());
                }
                shot
            }
        };
        let out = match ran {
            Ok(out) if out.code == Some(0) => out.out,
            _ => {
                // A device that went away is looked up again next time rather than asked at an old serial.
                if let Target::Android(name) = &target {
                    self.marks().serials.remove(name);
                }
                return Err("no_picture".into());
            }
        };
        let png = first_png(&out).ok_or("no_picture")?;
        let (width, height) = png_size(png).ok_or("no_picture")?;
        self.sizes.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), (width, height));
        let (bytes, width, height) = fit(png, width, height)?;
        Ok(Picture { mime: "image/png", data: BASE64URL_NOPAD.encode(&bytes), width, height })
    }

    /// A tap or typing, on an Android device only: `simctl` has no command for either. One at a time for each device, and
    /// none while it starts, shuts down or is erased, so two typings never interleave their letters.
    pub fn input(&self, id: &str, input: &Input) -> Result<(), String> {
        self.input_if(id, input, &|| Ok(()))
    }

    /// `input`, with `still` called once the device has been looked up and its turn taken, right before the tap or the
    /// typing is sent: its refusal sends nothing (a phone's view, item 206j, whose hold may have gone meanwhile).
    pub fn input_if(&self, id: &str, input: &Input, still: &dyn Fn() -> Result<(), String>) -> Result<(), String> {
        let target = target(id).ok_or("unknown_device")?;
        let Target::Android(name) = target else { return Err("unsupported".into()) };
        let device_shell: Vec<String> = match input {
            Input::Click { x, y } => {
                if !(x.is_finite() && y.is_finite() && (0.0..1.0).contains(x) && (0.0..1.0).contains(y)) {
                    return Err("malformed".into());
                }
                // The place is a fraction of the picture, turned into the device's own pixels from its last screenshot.
                let (width, height) = *self.sizes.lock().unwrap_or_else(|e| e.into_inner()).get(id).ok_or("no_picture")?;
                let px = ((x * width as f64) as u32).min(width - 1);
                let py = ((y * height as f64) as u32).min(height - 1);
                strings(&["input", "tap", &px.to_string(), &py.to_string()])
            }
            Input::Text { text } => {
                if !text_ok(text) {
                    return Err("text_unsupported".into());
                }
                // Each part is its own `input text` (literal `%s` survives that way), all in one call joined by `&&`, so
                // the device stops at the first that fails and the whole typing is bounded as one operation. A text of
                // more parts than that is refused before anything is typed.
                let parts = text_parts(text);
                if parts.len() > MAX_PARTS {
                    return Err("too_long".into());
                }
                let mut words = Vec::new();
                for (i, part) in parts.iter().enumerate() {
                    if i > 0 {
                        words.push("&&".to_string());
                    }
                    words.extend(["input".to_string(), "text".to_string(), shell_word(part)]);
                }
                words
            }
        };
        let typing = matches!(input, Input::Text { .. });
        let began = (self.now)();
        let _turn = self.turn(id)?;
        let tools = (self.tools)();
        let android = tools.android.as_ref().ok_or("unknown_device")?;
        let serial = self.serial(android, &name, false)?;
        // The whole input is bounded as one, its check included, so the answer comes inside a phone's 20 seconds; with too
        // little time left nothing is sent.
        let left = INPUT_LIMIT.checked_sub((self.now)().duration_since(began)).filter(|left| *left >= INPUT_LEAST).ok_or("not_delivered")?;
        still()?;
        let mut argv = strings(&["-s", &serial, "shell", "-n", "-T"]);
        argv.extend(device_shell);
        match self.run.run(&android.adb, &argv, &[], left, SMALL_CAP) {
            Ok(out) if out.code == Some(0) => Ok(()),
            // Typing that reached adb and did not finish may have typed some of its parts: the person is told to look
            // before sending again, rather than told nothing arrived.
            _ if typing => Err("uncertain".into()),
            _ => Err("not_delivered".into()),
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Commands for the main page. lib.rs's caller guard refuses every other window, and since item 206i each handler checks
// its caller itself too (`main_only`): starting, stopping and erasing a simulator are acts, and a paired phone's acts no
// longer come this way at all (remote_sim_acts.rs answers them in the shell), so no window but main has a reason to call
// one.

async fn blocking<R: tauri::Runtime, T: Send + 'static>(
    webview: &tauri::Webview<R>,
    sims: &Arc<Simulators>,
    work: impl FnOnce(&Simulators) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::remote_relay::main_only(webview)?;
    let sims = sims.clone();
    tauri::async_runtime::spawn_blocking(move || work(&sims)).await.map_err(|_| "not_taken".to_string())?
}

/// Which tools are on this Mac, by their files alone: nothing is run.
#[tauri::command]
pub async fn simulators_found<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>) -> Result<Found, String> {
    blocking(&webview, &sims, |s| Ok(s.found())).await
}

/// The versions of those tools, from their files: nothing is run.
#[tauri::command]
pub async fn simulators_versions<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>) -> Result<Versions, String> {
    blocking(&webview, &sims, |s| Ok(s.versions())).await
}

#[tauri::command]
pub async fn simulators_list<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>) -> Result<Listing, String> {
    blocking(&webview, &sims, |s| Ok(s.list())).await
}

#[tauri::command]
pub async fn simulators_start<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>, id: String) -> Result<(), String> {
    blocking(&webview, &sims, move |s| s.start(&id)).await
}

#[tauri::command]
pub async fn simulators_stop<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>, id: String) -> Result<(), String> {
    blocking(&webview, &sims, move |s| s.stop(&id)).await
}

#[tauri::command]
pub async fn simulators_erase<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>, id: String) -> Result<(), String> {
    blocking(&webview, &sims, move |s| s.erase(&id)).await
}

#[tauri::command]
pub async fn simulators_picture<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>, id: String) -> Result<Picture, String> {
    blocking(&webview, &sims, move |s| s.picture(&id)).await
}

#[tauri::command]
pub async fn simulators_input<R: tauri::Runtime>(webview: tauri::Webview<R>, sims: State<'_, Arc<Simulators>>, id: String, input: Input) -> Result<(), String> {
    blocking(&webview, &sims, move |s| s.input(&id, &input)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const UDID_A: &str = "0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
    const UDID_B: &str = "11111111-2222-4333-8444-555555555555";
    const AVD: &str = "Pixel_Test_API_36";

    /// A 64 by 32 PNG, the same hand-built fixture as preview_view/mac.rs's.
    fn png() -> Vec<u8> {
        data_encoding::BASE64.decode(b"iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAAXElEQVR4nO3QMREAIBDAsBeAMlThHGRkoEP2Xmftc382OkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAO0BL3So06mz1ogAAAAASUVORK5CYII=").unwrap()
    }

    /// The same PNG with its header saying it is `width` by `height`, for the tap's arithmetic (its pixels never decode).
    fn png_said(width: u32, height: u32) -> Vec<u8> {
        let mut p = png();
        p[16..20].copy_from_slice(&width.to_be_bytes());
        p[20..24].copy_from_slice(&height.to_be_bytes());
        p
    }

    /// A list in the shape of Xcode 27.2's `simctl list --json devices available` (its field names), every value made up.
    fn sim_json() -> Vec<u8> {
        json!({"devices": {
            "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
                {"dataPath": "/Users/someone/Library/Developer/CoreSimulator/Devices/X/data", "dataPathSize": 1, "logPath": "/Users/someone/log", "logPathSize": 1,
                 "udid": UDID_A, "isAvailable": true, "deviceTypeIdentifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro", "state": "Shutdown", "name": "iPhone 18 Pro", "lastUsedAt": "2026-11-30T00:00:00Z"},
                {"udid": "booted", "isAvailable": true, "state": "Booted", "name": "Not a udid"},
                {"udid": "abcdefab-cdef-4abc-8def-abcdefabcdef", "isAvailable": true, "state": "Booted", "name": "Lower case"},
                {"udid": "22222222-3333-4444-8555-666666666666", "isAvailable": false, "state": "Shutdown", "name": "Unavailable"}
            ],
            "com.apple.CoreSimulator.SimRuntime.iOS-26-1": [
                {"udid": UDID_B, "isAvailable": true, "state": "Booted", "name": "iPad Air"}
            ],
            "com.apple.CoreSimulator.SimRuntime.watchOS-12-0": [
                {"udid": "33333333-4444-4555-8666-777777777777", "isAvailable": true, "state": "Shutdown", "name": "Apple Watch"}
            ]
        }})
        .to_string()
        .into_bytes()
    }

    #[derive(Clone, Debug, PartialEq)]
    struct Call {
        exe: String,
        argv: Vec<String>,
        env: Vec<(String, String)>,
        spawned: bool,
    }

    /// A stand-in for every tool: it records each call and answers from what the test set.
    #[derive(Default)]
    struct Stand {
        calls: Mutex<Vec<Call>>,
        answers: Mutex<HashMap<String, (i32, Vec<u8>)>>,
        /// Each started program's end, called by a test when that program is to end.
        ends: Mutex<Vec<Box<dyn FnOnce() + Send>>>,
        /// Answers given once each, in order, before the standing answer for that argv.
        queued: Mutex<HashMap<String, std::collections::VecDeque<(i32, Vec<u8>)>>>,
        /// The processes asked to end.
        terminated: Mutex<Vec<u32>>,
        /// Run on every call with its argv, before it answers (a test's way to let time pass during one).
        on_call: Mutex<Option<Box<dyn Fn(&str) + Send>>>,
        /// Calls held once each: the first call with that argv says it has come and waits until the test lets it go, with
        /// no lock held, so a Start or a Shut down can run beside a listing that is still looking.
        holds: Mutex<HashMap<String, (std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>>,
    }
    impl Stand {
        /// Holds the next call with `argv`: the receiver hears when it has come, and the call goes on when the sender sends.
        fn hold(&self, argv: &str) -> (std::sync::mpsc::Receiver<()>, std::sync::mpsc::Sender<()>) {
            let (came, heard) = std::sync::mpsc::channel();
            let (go, wait) = std::sync::mpsc::channel();
            self.holds.lock().unwrap().insert(argv.to_string(), (came, wait));
            (heard, go)
        }
        fn answer(&self, argv: &str, code: i32, out: impl Into<Vec<u8>>) {
            self.answers.lock().unwrap().insert(argv.to_string(), (code, out.into()));
        }
        fn queue(&self, argv: &str, code: i32, out: impl Into<Vec<u8>>) {
            self.queued.lock().unwrap().entry(argv.to_string()).or_default().push_back((code, out.into()));
        }
        fn calls(&self) -> Vec<Call> {
            self.calls.lock().unwrap().clone()
        }
        fn argvs(&self) -> Vec<String> {
            self.calls().iter().map(|c| format!("{} {}", Path::new(&c.exe).file_name().unwrap().to_string_lossy(), c.argv.join(" "))).collect()
        }
        fn clear(&self) {
            self.calls.lock().unwrap().clear();
        }
        fn record(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], spawned: bool) {
            self.calls.lock().unwrap().push(Call {
                exe: exe.to_string_lossy().into(),
                argv: argv.to_vec(),
                env: env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
                spawned,
            });
        }
    }
    impl Run for Arc<Stand> {
        fn run(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], _: Duration, _: u64) -> Result<Output, String> {
            self.record(exe, argv, env, false);
            let key = format!("{} {}", exe.file_name().unwrap().to_string_lossy(), argv.join(" "));
            if let Some(hook) = self.on_call.lock().unwrap().as_ref() {
                hook(&key);
            }
            let held = self.holds.lock().unwrap().remove(&key);
            if let Some((came, wait)) = held {
                let _ = came.send(());
                let _ = wait.recv();
            }
            if let Some((code, out)) = self.queued.lock().unwrap().get_mut(&key).and_then(|q| q.pop_front()) {
                return Ok(Output { code: Some(code), out });
            }
            match self.answers.lock().unwrap().get(&key) {
                Some((code, out)) => Ok(Output { code: Some(*code), out: out.clone() }),
                None => Ok(Output { code: Some(1), out: Vec::new() }),
            }
        }
        fn spawn(&self, exe: &Path, argv: &[String], env: &[(&str, &str)], ended: Box<dyn FnOnce() + Send>) -> Result<u32, String> {
            self.record(exe, argv, env, true);
            let mut ends = self.ends.lock().unwrap();
            ends.push(ended);
            Ok(4000 + ends.len() as u32)
        }
        fn terminate(&self, pid: u32) -> Result<(), String> {
            self.terminated.lock().unwrap().push(pid);
            Ok(())
        }
    }

    struct Rig {
        stand: Arc<Stand>,
        clock: Arc<Mutex<Instant>>,
        sims: Simulators,
    }
    impl Rig {
        fn advance(&self, by: Duration) {
            *self.clock.lock().unwrap() += by;
        }
    }

    fn tools(ios: bool, android: bool) -> Tools {
        Tools {
            xcode: ios.then(|| Xcode { developer: PathBuf::from("/X/Developer"), simctl: PathBuf::from("/X/Developer/usr/bin/simctl") }),
            android: android.then(|| Android { sdk: PathBuf::from("/S/sdk"), emulator: PathBuf::from("/S/sdk/emulator/emulator"), adb: PathBuf::from("/S/sdk/platform-tools/adb") }),
        }
    }

    fn rig(ios: bool, android: bool) -> Rig {
        rig_pausing(ios, android, |_| {})
    }

    /// A rig whose waits move its clock and then run `hook` with the stand-in (a test's way to make adb list a device
    /// while a shut down waits for it).
    fn rig_pausing(ios: bool, android: bool, hook: impl Fn(&Stand) + Send + Sync + 'static) -> Rig {
        let stand = Arc::new(Stand::default());
        let clock = Arc::new(Mutex::new(Instant::now()));
        let (c, p, s) = (clock.clone(), clock.clone(), stand.clone());
        let sims = Simulators::new(Box::new(stand.clone()), Box::new(move || tools(ios, android)), Box::new(move || *c.lock().unwrap()))
            .with_pause(Box::new(move |d| {
                *p.lock().unwrap() += d;
                hook(&s);
            }));
        stand.answer("simctl list --json devices available", 0, sim_json());
        stand.answer("emulator -list-avds", 0, format!("INFO    | Storing crashdata in: /tmp/x\n{AVD}\nOther_Device\n"));
        stand.answer("adb devices", 0, "List of devices attached\n\n");
        Rig { stand, clock, sims }
    }

    /// The Android device as running at `emulator-5554` in adb's word `state`, with a USB phone beside it.
    fn running(r: &Rig, state: &str) {
        r.stand.answer("adb devices", 0, format!("List of devices attached\nemulator-5554\t{state}\nR58M1234567\tdevice\n\n"));
        r.stand.answer("adb -s emulator-5554 emu avd name", 0, format!("{AVD}\r\nOK\r\n"));
    }

    fn state_of(r: &Rig, id: &str) -> Option<Power> {
        r.sims.list().devices.into_iter().find(|d| d.id == id).map(|d| d.state)
    }

    // Paths like `/Custom/Developer` are absolute only where a path has no drive letter.
    #[cfg(unix)]
    #[test]
    fn xcode_is_looked_for_in_its_developer_dir_its_selected_folder_then_applications() {
        let dirs = xcode_dirs(Some(OsStr::new("/Custom/Developer")), Some(PathBuf::from("/Library/Developer/CommandLineTools")));
        assert_eq!(dirs, ["/Custom/Developer", "/Library/Developer/CommandLineTools", "/Applications/Xcode.app/Contents/Developer", "/Applications/Xcode-beta.app/Contents/Developer"].map(PathBuf::from));
        // a relative folder would find a program in whatever folder the app runs in
        assert_eq!(xcode_dirs(Some(OsStr::new("Developer")), Some(PathBuf::from("relative")))[0], PathBuf::from("/Applications/Xcode.app/Contents/Developer"));
    }

    #[cfg(unix)]
    #[test]
    fn android_is_looked_for_in_its_two_variables_then_android_studios_own_place() {
        let dirs = android_dirs(Some(OsStr::new("/A/home")), Some(OsStr::new("/A/root")), Some(Path::new("/Users/someone")));
        assert_eq!(dirs, ["/A/home", "/A/root", "/Users/someone/Library/Android/sdk"].map(PathBuf::from));
        assert_eq!(android_dirs(Some(OsStr::new("sdk")), None, None), Vec::<PathBuf>::new());
    }

    #[test]
    fn a_tool_counts_only_when_its_programs_are_there_and_nothing_is_run_to_find_out() {
        let dir = std::env::temp_dir().join(format!("manut-sims-find-{}", std::process::id()));
        let clt = dir.join("CommandLineTools");
        let xcode = dir.join("Xcode/Developer");
        std::fs::create_dir_all(clt.join("usr/bin")).unwrap();
        std::fs::create_dir_all(xcode.join("usr/bin")).unwrap();
        std::fs::write(xcode.join("usr/bin/simctl"), "").unwrap();
        let half = dir.join("half-sdk");
        let sdk = dir.join("sdk");
        for d in [half.join("emulator"), sdk.join("emulator"), sdk.join("platform-tools")] {
            std::fs::create_dir_all(d).unwrap();
        }
        let exe = |name: &str| if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
        std::fs::write(half.join("emulator").join(exe("emulator")), "").unwrap();
        std::fs::write(sdk.join("emulator").join(exe("emulator")), "").unwrap();
        std::fs::write(sdk.join("platform-tools").join(exe("adb")), "").unwrap();
        // the command line tools have no simctl, and an SDK with an emulator but no adb cannot show a screen
        let found = find(&[clt.clone(), xcode.clone()], &[half.clone(), sdk.clone()], |p| p.is_file());
        assert_eq!(found.xcode, Some(Xcode { developer: xcode.clone(), simctl: xcode.join("usr/bin/simctl") }));
        assert_eq!(found.android.as_ref().map(|a| a.sdk.clone()), Some(sdk.clone()));
        assert_eq!(find(&[clt], &[half], |p| p.is_file()), Tools::default());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn simctls_list_is_read_for_ios_devices_only_and_never_for_their_paths() {
        let devices = ios_devices(&sim_json()).unwrap();
        assert_eq!(
            devices,
            vec![
                Device { id: format!("ios:{UDID_A}"), name: "iPhone 18 Pro".into(), platform: Platform::Ios, system: "iOS 27.2".into(), state: Power::Off },
                Device { id: format!("ios:{UDID_B}"), name: "iPad Air".into(), platform: Platform::Ios, system: "iOS 26.1".into(), state: Power::On },
            ]
        );
        assert!(!serde_json::to_string(&devices).unwrap().contains("/Users/someone"));
        assert_eq!(ios_devices(b"not json"), None);
        assert_eq!(ios_devices(b"{}"), None);
    }

    #[test]
    fn simctls_states_and_a_runtime_made_for_one_device() {
        let list = |state: &str| {
            json!({"devices": {"com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4": [{"udid": UDID_A, "isAvailable": true, "state": state, "name": " iPhone\u{7} 19 "}]}}).to_string()
        };
        for (word, power) in [("Shutdown", Power::Off), ("Booted", Power::On), ("Booting", Power::Starting), ("Shutting Down", Power::Stopping), ("Creating", Power::Busy)] {
            let d = ios_devices(list(word).as_bytes()).unwrap();
            assert_eq!((d[0].state, d[0].system.as_str(), d[0].name.as_str()), (power, "iOS 27.2", "iPhone 19"), "{word}");
        }
    }

    #[test]
    fn ids_name_only_a_simulator_and_never_a_word_a_tool_reads_as_many_devices_or_an_option() {
        assert_eq!(target(&format!("ios:{UDID_A}")), Some(Target::Ios(UDID_A.into())));
        assert_eq!(target(&format!("android:{AVD}")), Some(Target::Android(AVD.into())));
        for bad in ["ios:booted", "ios:all", "ios:0a1b2c3d-4e5f-4061-8293-a4b5c6d7e8f9", "android:-wipe-data", "android:", "android:a b", "android:../x", "ipad:x", UDID_A, "android:emulator-5554;kill"] {
            assert_eq!(target(bad), None, "{bad}");
        }
        assert!(!avd_ok(&"a".repeat(101)));
    }

    #[test]
    fn the_emulators_list_and_adbs_are_read_as_names_and_emulator_serials_only() {
        assert_eq!(avd_names(b"INFO    | Storing crashdata in: /tmp/x\nB_dev\nA_dev\n\n-flag\nA_dev\n"), vec!["A_dev", "B_dev"]);
        assert_eq!(
            adb_emulators(b"List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M1234567\tdevice\n192.168.1.20:5555\tdevice\nemulator-x\tdevice\n"),
            vec![("emulator-5554".to_string(), "device".to_string()), ("emulator-5556".to_string(), "offline".to_string())]
        );
        assert_eq!(avd_name_answer(b"Pixel_9\r\nOK\r\n").as_deref(), Some("Pixel_9"));
        assert_eq!(avd_name_answer(b"KO: unknown command\r\n"), None);
    }

    #[test]
    fn the_first_whole_png_is_taken_from_around_a_warning() {
        let p = png();
        let mut noisy = b"[Warning] Multiple displays were found, but no display id was specified!\n".to_vec();
        noisy.extend(&p);
        noisy.extend(b"\ntrailing");
        assert_eq!(first_png(&noisy), Some(&p[..]));
        assert_eq!(first_png(&p[..p.len() - 3]), None);
        assert_eq!(first_png(b"no picture here"), None);
        assert_eq!(png_size(&p), Some((64, 32)));
    }

    #[test]
    fn typed_text_is_split_where_input_would_read_a_space_and_quoted_for_the_devices_shell() {
        assert_eq!(text_parts("hello world 100%sure"), vec!["hello world 100%", "sure"]);
        assert_eq!(text_parts("%%s"), vec!["%%", "s"]);
        assert_eq!(text_parts("a%sb%sc"), vec!["a%", "sb%", "sc"]);
        assert_eq!(text_parts("50% off"), vec!["50% off"]);
        assert_eq!(text_parts("%"), vec!["%"]);
        assert_eq!(shell_word("plain-word_1.2/3@x+y=z:a,b%"), "plain-word_1.2/3@x+y=z:a,b%");
        assert_eq!(shell_word("hello world"), "'hello world'");
        assert_eq!(shell_word("it's"), "'it'\\''s'");
        assert_eq!(shell_word("; rm -rf / $(id) `id`"), "'; rm -rf / $(id) `id`'");
        assert_eq!(shell_word(""), "''");
        assert!(text_ok("Hello, world! ~"));
        for bad in ["", "สวัสดี", "smile \u{1F600}", "tab\there", "line\nbreak"] {
            assert!(!text_ok(bad), "{bad:?}");
        }
        assert!(!text_ok(&"a".repeat(MAX_TEXT + 1)));
    }

    #[test]
    fn a_device_starts_with_no_window_sound_camera_or_reports() {
        assert_eq!(
            start_argv(AVD, false),
            ["-avd", AVD, "-no-window", "-no-audio", "-no-boot-anim", "-camera-back", "emulated", "-camera-front", "emulated", "-no-metrics"]
        );
        assert_eq!(start_argv(AVD, true).last().map(String::as_str), Some("-wipe-data"));
    }

    #[test]
    fn listing_runs_exactly_these_commands_and_simctl_by_its_own_path_with_its_developer_dir() {
        let r = rig(true, true);
        running(&r, "device");
        let listing = r.sims.list();
        assert_eq!((listing.ios, listing.android), (Tool::Ready, Tool::Ready));
        assert_eq!(
            r.stand.argvs(),
            ["simctl list --json devices available", "emulator -list-avds", "adb devices", "adb -s emulator-5554 emu avd name"]
        );
        let calls = r.stand.calls();
        assert_eq!(calls[0].exe, "/X/Developer/usr/bin/simctl");
        assert_eq!(calls[0].env, vec![("DEVELOPER_DIR".to_string(), "/X/Developer".to_string())]);
        assert!(calls.iter().all(|c| !c.spawned && !c.exe.ends_with("xcrun")));
        // the USB phone is never asked anything, and never listed
        assert!(!r.stand.argvs().iter().any(|a| a.contains("R58M")));
        let ids: Vec<_> = listing.devices.iter().map(|d| (d.id.clone(), d.state)).collect();
        assert_eq!(
            ids,
            vec![
                (format!("ios:{UDID_A}"), Power::Off),
                (format!("ios:{UDID_B}"), Power::On),
                ("android:Other_Device".into(), Power::Off),
                (format!("android:{AVD}"), Power::On),
            ]
        );
    }

    #[test]
    fn a_missing_tool_is_missing_and_one_that_cannot_list_has_failed() {
        let r = rig(false, false);
        assert_eq!(r.sims.list(), Listing { ios: Tool::Missing, android: Tool::Missing, devices: vec![] });
        assert_eq!(r.sims.found(), Found { ios: false, android: false });
        assert!(r.stand.calls().is_empty());
        let r = rig(true, true);
        r.stand.answer("simctl list --json devices available", 69, "You have not agreed to the Xcode license agreements.");
        r.stand.answer("emulator -list-avds", 1, "");
        let listing = r.sims.list();
        assert_eq!((listing.ios, listing.android, listing.devices.len()), (Tool::Failed, Tool::Failed, 0));
    }

    #[test]
    fn an_iphone_simulator_starts_shuts_down_and_erases_with_simctl_alone() {
        let r = rig(true, false);
        for argv in [format!("simctl boot {UDID_A}"), format!("simctl shutdown {UDID_B}"), format!("simctl erase {UDID_A}")] {
            r.stand.answer(&argv, 0, "");
        }
        r.sims.start(&format!("ios:{UDID_A}")).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), &format!("simctl boot {UDID_A}"));
        // it is listed as off, so it may not be shut down, and one that is on may not start or be erased
        assert_eq!(r.sims.stop(&format!("ios:{UDID_A}")), Err("not_on".into()));
        assert_eq!(r.sims.start(&format!("ios:{UDID_B}")), Err("not_off".into()));
        assert_eq!(r.sims.erase(&format!("ios:{UDID_B}")), Err("not_off".into()));
        r.sims.stop(&format!("ios:{UDID_B}")).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), &format!("simctl shutdown {UDID_B}"));
        r.sims.erase(&format!("ios:{UDID_A}")).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), &format!("simctl erase {UDID_A}"));
        assert!(r.stand.calls().iter().all(|c| c.exe == "/X/Developer/usr/bin/simctl" && !c.spawned));
    }

    /// A phone's Start or Shut down checks its grant again once the device is listed, and for Android once its console is
    /// found, right before the act: a refusal there boots, launches, kills and ends nothing (CodeRabbit on #908).
    #[test]
    fn a_refused_check_before_the_act_begins_nothing() {
        let no = || Err::<(), String>("level".into());
        let asked = std::sync::atomic::AtomicUsize::new(0);
        let counted = || {
            asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        };
        let r = rig(true, false);
        r.stand.answer(&format!("simctl shutdown {UDID_B}"), 0, "");
        assert_eq!(r.sims.start_if(&format!("ios:{UDID_A}"), &no), Err("level".into()));
        assert_eq!(r.sims.stop_if(&format!("ios:{UDID_B}"), &no), Err("level".into()));
        assert!(!r.stand.argvs().iter().any(|a| a.contains("boot") || a.contains("shutdown")));
        r.sims.stop_if(&format!("ios:{UDID_B}"), &counted).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), &format!("simctl shutdown {UDID_B}"));

        let r = rig(false, true);
        let id = format!("android:{AVD}");
        assert_eq!(r.sims.start_if(&id, &no), Err("level".into()));
        assert!(!r.stand.calls().iter().any(|c| c.spawned));
        r.sims.start_if(&id, &counted).unwrap();
        running(&r, "device");
        r.stand.answer("adb -s emulator-5554 emu kill", 0, "OK\r\n");
        assert_eq!(r.sims.stop_if(&id, &no), Err("level".into()));
        assert!(!r.stand.argvs().iter().any(|a| a.contains("emu kill")));
        assert_eq!(state_of(&r, &id), Some(Power::On), "still on, and not marked stopping");
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[test]
    fn a_failed_simctl_says_a_fixed_word_and_never_its_own_output() {
        let r = rig(true, false);
        r.stand.answer(&format!("simctl boot {UDID_A}"), 149, "Unable to boot device: /Users/someone/secret path");
        assert_eq!(r.sims.start(&format!("ios:{UDID_A}")), Err("not_started".into()));
    }

    #[test]
    fn a_device_that_is_not_this_macs_is_refused_before_anything_acts_on_it() {
        let r = rig(true, true);
        for id in ["ios:99999999-8888-4777-8666-555555555555", "android:Not_Here", "ios:booted", "android:R58M1234567"] {
            r.stand.clear();
            assert_eq!(r.sims.start(id), Err("unknown_device".into()), "{id}");
            assert!(r.stand.calls().iter().all(|c| !c.spawned && (c.argv[0] == "list" || c.argv == ["-list-avds"] || c.argv == ["devices"])), "{id}");
        }
    }

    #[test]
    fn an_android_device_starts_detached_counts_as_starting_then_on_and_shuts_down_through_its_console() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        r.sims.start(&id).unwrap();
        let spawned = r.stand.calls().into_iter().find(|c| c.spawned).unwrap();
        assert_eq!(spawned.exe, "/S/sdk/emulator/emulator");
        assert_eq!(spawned.argv, start_argv(AVD, false));
        assert_eq!(spawned.env, vec![("ANDROID_SDK_ROOT".to_string(), "/S/sdk".to_string())]);
        // not yet in adb's list: starting, for three minutes, then off again
        assert_eq!(state_of(&r, &id), Some(Power::Starting));
        assert_eq!(r.sims.start(&id), Err("not_off".into()));
        r.advance(STARTING_FOR);
        assert_eq!(state_of(&r, &id), Some(Power::Off));
        r.sims.start(&id).unwrap();
        running(&r, "offline");
        assert_eq!(state_of(&r, &id), Some(Power::Starting));
        running(&r, "device");
        assert_eq!(state_of(&r, &id), Some(Power::On));
        r.stand.answer("adb -s emulator-5554 emu kill", 0, "OK\r\n");
        r.sims.stop(&id).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), "adb -s emulator-5554 emu kill");
        assert_eq!(state_of(&r, &id), Some(Power::Stopping));
        r.stand.answer("adb devices", 0, "List of devices attached\n\n");
        assert_eq!(state_of(&r, &id), Some(Power::Off));
    }

    #[test]
    fn an_android_erase_starts_the_device_with_its_data_reset_and_only_while_it_is_off() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        assert_eq!(r.sims.erase(&id), Err("not_off".into()));
        assert!(!r.stand.calls().iter().any(|c| c.spawned));
        r.stand.answer("adb devices", 0, "List of devices attached\n\n");
        r.sims.erase(&id).unwrap();
        let spawned = r.stand.calls().into_iter().find(|c| c.spawned).unwrap();
        assert_eq!(spawned.argv, start_argv(AVD, true));
        assert_eq!(state_of(&r, &id), Some(Power::Starting));
    }

    #[test]
    fn a_picture_is_the_png_each_tool_writes_to_its_output() {
        let r = rig(true, true);
        r.stand.answer(&format!("simctl io {UDID_B} screenshot --type=png -"), 0, png());
        let p = r.sims.picture(&format!("ios:{UDID_B}")).unwrap();
        assert_eq!((p.mime, p.width, p.height), ("image/png", 64, 32));
        assert_eq!(BASE64URL_NOPAD.decode(p.data.as_bytes()).unwrap(), png());
        running(&r, "device");
        r.sims.list();
        let mut noisy = b"WARNING: linker: something\n".to_vec();
        noisy.extend(png());
        r.stand.answer("adb -s emulator-5554 shell -n -T screencap -p", 0, noisy);
        r.stand.clear();
        let p = r.sims.picture(&format!("android:{AVD}")).unwrap();
        assert_eq!((p.width, p.height), (64, 32));
        assert_eq!(r.stand.argvs(), ["adb -s emulator-5554 emu avd name", "adb -s emulator-5554 shell -n -T screencap -p", "adb -s emulator-5554 emu avd name"]);
    }

    #[test]
    fn no_picture_from_a_device_that_is_off_answers_badly_or_is_not_a_simulator() {
        let r = rig(true, true);
        assert_eq!(r.sims.picture(&format!("ios:{UDID_A}")), Err("no_picture".into()));
        r.stand.answer(&format!("simctl io {UDID_A} screenshot --type=png -"), 0, "not a png");
        assert_eq!(r.sims.picture(&format!("ios:{UDID_A}")), Err("no_picture".into()));
        // an Android device adb does not list has no serial to ask
        assert_eq!(r.sims.picture(&format!("android:{AVD}")), Err("not_on".into()));
        assert_eq!(r.sims.picture("ios:booted"), Err("unknown_device".into()));
    }

    /// A grey PNG of `width` by `height`, built by hand: its pixels in one stored (uncompressed) deflate block.
    fn grey_png(width: u32, height: u32) -> Vec<u8> {
        fn crc32(data: &[u8]) -> u32 {
            let mut c = 0xFFFF_FFFFu32;
            for &b in data {
                c ^= b as u32;
                for _ in 0..8 {
                    c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
                }
            }
            !c
        }
        fn chunk(out: &mut Vec<u8>, kind: &[u8], data: &[u8]) {
            out.extend((data.len() as u32).to_be_bytes());
            let mut body = kind.to_vec();
            body.extend(data);
            out.extend(&body);
            out.extend(crc32(&body).to_be_bytes());
        }
        let raw: Vec<u8> = (0..height).flat_map(|_| std::iter::once(0u8).chain(std::iter::repeat_n(128u8, width as usize))).collect();
        assert!(raw.len() <= 65535);
        let (mut a, mut b) = (1u32, 0u32);
        for &d in &raw {
            a = (a + d as u32) % 65521;
            b = (b + a) % 65521;
        }
        let mut zlib = vec![0x78, 0x01, 1];
        zlib.extend((raw.len() as u16).to_le_bytes());
        zlib.extend((!(raw.len() as u16)).to_le_bytes());
        zlib.extend(&raw);
        zlib.extend(((b << 16) | a).to_be_bytes());
        let mut header = width.to_be_bytes().to_vec();
        header.extend(height.to_be_bytes());
        header.extend([8, 0, 0, 0, 0]);
        let mut out = vec![137, 80, 78, 71, 13, 10, 26, 10];
        chunk(&mut out, b"IHDR", &header);
        chunk(&mut out, b"IDAT", &zlib);
        chunk(&mut out, b"IEND", &[]);
        out
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_large_screen_is_scaled_to_the_longer_side_cap_by_the_imageio_encoder() {
        let wide = grey_png(2000, 16);
        assert_eq!(png_size(&wide), Some((2000, 16)));
        let (bytes, w, h) = fit(&wide, 2000, 16).unwrap();
        assert_eq!(w, MAX_SIDE);
        assert!(h <= 16);
        assert_eq!(png_size(&bytes), Some((w, h)));
        // a screen already within the cap is passed as it is
        let small = grey_png(600, 16);
        assert_eq!(fit(&small, 600, 16).unwrap().0, small);
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn elsewhere_a_screen_within_108gs_caps_passes_and_a_larger_one_is_refused() {
        let wide = grey_png(2000, 16);
        assert_eq!(fit(&wide, 2000, 16).unwrap(), (wide.clone(), 2000, 16));
        assert_eq!(fit(&wide, 5000, 16).err().as_deref(), Some("picture_too_large"));
    }

    #[test]
    fn taps_land_in_the_devices_own_pixels_and_need_a_screenshot_first() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        r.sims.list();
        assert_eq!(r.sims.input(&id, &Input::Click { x: 0.5, y: 0.25 }), Err("no_picture".into()));
        r.stand.answer("adb -s emulator-5554 shell -n -T screencap -p", 0, png_said(1080, 2400));
        // The header says 1,080 by 2,400 over the fixture's 64 by 32 pixels, so how the picture itself fares does not
        // matter here: the size a tap is measured against is the one the device's screenshot says, kept before scaling.
        let _ = r.sims.picture(&id);
        r.stand.answer("adb -s emulator-5554 shell -n -T input tap 540 600", 0, "");
        r.sims.input(&id, &Input::Click { x: 0.5, y: 0.25 }).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), "adb -s emulator-5554 shell -n -T input tap 540 600");
        for (x, y) in [(1.0, 0.5), (-0.1, 0.5), (f64::NAN, 0.5), (0.5, f64::INFINITY)] {
            assert_eq!(r.sims.input(&id, &Input::Click { x, y }), Err("malformed".into()));
        }
        // A phone's view reads its hold again once the device was looked up: refused then, nothing is sent to the device.
        let sent = r.stand.argvs().len();
        let looked = std::sync::atomic::AtomicBool::new(false);
        let still = || {
            looked.store(true, std::sync::atomic::Ordering::SeqCst);
            Err("not_taken".to_string())
        };
        assert_eq!(r.sims.input_if(&id, &Input::Click { x: 0.5, y: 0.25 }, &still), Err("not_taken".into()));
        assert!(looked.load(std::sync::atomic::Ordering::SeqCst));
        assert!(r.stand.argvs()[sent..].iter().all(|a| !a.contains("input tap")), "{:?}", &r.stand.argvs()[sent..]);
    }

    #[test]
    fn typing_goes_in_quoted_parts_and_text_the_keyboard_cannot_type_is_refused_before_anything_runs() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        r.sims.list();
        r.stand.answer("adb -s emulator-5554 shell -n -T input text 'hello world 100%' && input text sure", 0, "");
        r.stand.clear();
        r.sims.input(&id, &Input::Text { text: "hello world 100%sure".into() }).unwrap();
        // the serial is asked which device it is before anything is typed into it, and the parts go in one call
        assert_eq!(r.stand.argvs(), ["adb -s emulator-5554 emu avd name", "adb -s emulator-5554 shell -n -T input text 'hello world 100%' && input text sure"]);
        r.stand.clear();
        assert_eq!(r.sims.input(&id, &Input::Text { text: "สวัสดี".into() }), Err("text_unsupported".into()));
        assert!(r.stand.calls().is_empty());
        // a part the device did not take stops the rest
        r.stand.clear();
        // typing that reached adb and failed may have typed some of it: uncertain, not "nothing arrived"
        assert_eq!(r.sims.input(&id, &Input::Text { text: "a%sb".into() }), Err("uncertain".into()));
        assert_eq!(r.stand.argvs(), ["adb -s emulator-5554 emu avd name", "adb -s emulator-5554 shell -n -T input text a% && input text sb"]);
        // more parts than one typing takes is refused before anything runs
        r.stand.clear();
        assert_eq!(r.sims.input(&id, &Input::Text { text: "%s".repeat(MAX_PARTS) }), Err("too_long".into()));
        assert!(r.stand.calls().is_empty());
    }

    #[test]
    fn a_serial_another_device_took_is_asked_again_and_never_tapped() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        r.sims.list();
        // The device stopped outside the app and another took its console port: the remembered serial now names Other_Device.
        r.stand.answer("adb -s emulator-5554 emu avd name", 0, "Other_Device\r\nOK\r\n");
        r.stand.answer("adb devices", 0, "List of devices attached\nemulator-5554\tdevice\n\n");
        r.stand.clear();
        assert_eq!(r.sims.input(&id, &Input::Text { text: "hi".into() }), Err("not_on".into()));
        assert!(!r.stand.argvs().iter().any(|a| a.contains("input text")), "{:?}", r.stand.argvs());
        // nor is a picture taken of it under this device's name, right after a listing too
        r.stand.answer("adb -s emulator-5554 shell -n -T screencap -p", 0, png());
        r.stand.clear();
        assert_eq!(r.sims.picture(&id), Err("not_on".into()));
        assert!(!r.stand.argvs().iter().any(|a| a.contains("screencap")), "{:?}", r.stand.argvs());
        running(&r, "device");
        r.sims.list();
        r.stand.clear();
        r.sims.picture(&id).unwrap();
        assert_eq!(r.stand.argvs(), ["adb -s emulator-5554 emu avd name", "adb -s emulator-5554 shell -n -T screencap -p", "adb -s emulator-5554 emu avd name"]);
    }

    #[test]
    fn a_device_is_never_off_on_a_guess_so_start_and_erase_wait_for_a_sure_answer() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        // adb did not answer: the tool has failed, and the device is not listed as off
        r.stand.answer("adb devices", 1, "cannot connect to daemon");
        assert_eq!(r.sims.list().android, Tool::Failed);
        assert_eq!(r.sims.erase(&id), Err("unknown_device".into()));
        // an emulator runs whose console does not say which device it is: every device it could be is busy
        r.stand.answer("adb devices", 0, "List of devices attached\nemulator-5556\toffline\n\n");
        assert_eq!(state_of(&r, &id), Some(Power::Busy));
        assert_eq!(r.sims.erase(&id), Err("not_off".into()));
        assert_eq!(r.sims.start(&id), Err("not_off".into()));
        assert!(!r.stand.calls().iter().any(|c| c.spawned));
        // once it says, the others are off again
        r.stand.answer("adb -s emulator-5556 emu avd name", 0, "Other_Device\r\nOK\r\n");
        assert_eq!(state_of(&r, &id), Some(Power::Off));
    }

    #[test]
    fn an_emulator_that_ends_early_frees_its_launch_and_never_a_newer_one() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        r.sims.start(&id).unwrap();
        assert_eq!(state_of(&r, &id), Some(Power::Starting));
        // the emulator ends before adb ever lists it: Start is offered at once, not after three minutes
        let first = r.stand.ends.lock().unwrap().remove(0);
        first();
        assert_eq!(state_of(&r, &id), Some(Power::Off));
        // A launch whose mark ran out while it lived, then a newer launch, then the older one's end: the newer mark stands.
        r.sims.start(&id).unwrap();
        r.advance(STARTING_FOR);
        assert_eq!(state_of(&r, &id), Some(Power::Off));
        r.sims.start(&id).unwrap();
        let (older, newer) = { let mut ends = r.stand.ends.lock().unwrap(); (ends.remove(0), ends.remove(0)) };
        older();
        assert_eq!(state_of(&r, &id), Some(Power::Starting));
        newer();
        assert_eq!(state_of(&r, &id), Some(Power::Off));
    }

    #[test]
    fn shut_down_while_starting_waits_for_adb_to_list_the_device_and_then_kills_it() {
        let r = rig_pausing(false, true, |stand| {
            // after the first wait, adb lists the device still starting, and its console answers
            stand.answer("adb devices", 0, format!("List of devices attached\nemulator-5554\toffline\n\n"));
            stand.answer("adb -s emulator-5554 emu avd name", 0, format!("{AVD}\r\nOK\r\n"));
            stand.answer("adb -s emulator-5554 emu kill", 0, "OK\r\n");
        });
        let id = format!("android:{AVD}");
        r.sims.start(&id).unwrap();
        r.sims.stop(&id).unwrap();
        assert_eq!(r.stand.argvs().last().unwrap(), "adb -s emulator-5554 emu kill");
        // one adb never comes to know within the wait is ended by its process, the one this app started
        let r = rig(false, true);
        r.sims.start(&id).unwrap();
        r.sims.stop(&id).unwrap();
        assert!(!r.stand.argvs().iter().any(|a| a.contains("emu kill")));
        assert_eq!(*r.stand.terminated.lock().unwrap(), vec![4001]);
        // and once it has ended, there is nothing of this app's to stop
        let r = rig(false, true);
        r.sims.start(&id).unwrap();
        let end = r.stand.ends.lock().unwrap().remove(0);
        end();
        assert_eq!(r.sims.stop(&id), Err("not_on".into()));
        assert!(r.stand.terminated.lock().unwrap().is_empty());
    }

    /// A listing looks for seconds and may run beside a Start (item 110a). What it saw of a device started meanwhile is
    /// older than the Start, so it keeps the Start's mark, brings back no serial, and says the device is starting
    /// (item 110a's review, from CodeRabbit on #154).
    #[test]
    fn a_listing_that_looked_before_a_start_leaves_what_the_start_set() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        // The listing has seen the device running and is asking its console which device it is.
        let (came, go) = r.stand.hold("adb -s emulator-5554 emu avd name");
        std::thread::scope(|s| {
            let looking = s.spawn(|| r.sims.list());
            came.recv().unwrap();
            // Meanwhile the device is closed outside the app and started again here.
            r.stand.answer("adb devices", 0, "List of devices attached\n\n");
            r.sims.start(&id).unwrap();
            go.send(()).unwrap();
            let seen = looking.join().unwrap();
            assert_eq!(seen.devices.iter().find(|d| d.id == id).map(|d| d.state), Some(Power::Starting));
        });
        assert_eq!(r.sims.marks().serials.get(AVD), None);
        // The Start's mark stands, so the next listing still says starting while adb has not yet listed the device.
        assert_eq!(state_of(&r, &id), Some(Power::Starting));
    }

    /// A device acted on while a listing looked, whose act's marks are already gone (its emulator ended at once), is said
    /// busy by that listing and never off: its look is older than the act, and Start and Erase (which wipes) are offered
    /// only for a device seen to be off. The next listing looks after the act.
    #[test]
    fn a_listing_that_looked_before_a_start_that_already_ended_never_says_off() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        let (came, go) = r.stand.hold("adb -s emulator-5554 emu avd name");
        std::thread::scope(|s| {
            let looking = s.spawn(|| r.sims.list());
            came.recv().unwrap();
            r.stand.answer("adb devices", 0, "List of devices attached\n\n");
            r.sims.start(&id).unwrap();
            let end = r.stand.ends.lock().unwrap().remove(0);
            end();
            go.send(()).unwrap();
            assert_eq!(looking.join().unwrap().devices.iter().find(|d| d.id == id).map(|d| d.state), Some(Power::Busy));
        });
        assert_eq!(state_of(&r, &id), Some(Power::Off));
    }

    /// The same for a Shut down: a listing that looked while the device was starting, before adb listed it, keeps the Shut
    /// down's mark when it ends after it, so a device adb still lists as it closes is said to be stopping, not on.
    #[test]
    fn a_listing_that_looked_before_a_shut_down_leaves_what_the_shut_down_set() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        r.sims.start(&id).unwrap();
        // Another emulator runs beside it, whose console the listing is asking when the Shut down comes.
        r.stand.answer("adb devices", 0, "List of devices attached\nemulator-5556\tdevice\n\n");
        r.stand.answer("adb -s emulator-5556 emu avd name", 0, "Other_Device\r\nOK\r\n");
        let (came, go) = r.stand.hold("adb -s emulator-5556 emu avd name");
        std::thread::scope(|s| {
            let looking = s.spawn(|| r.sims.list());
            came.recv().unwrap();
            // adb never lists it within the wait, so the Shut down ends the process this app started.
            r.sims.stop(&id).unwrap();
            assert_eq!(*r.stand.terminated.lock().unwrap(), vec![4001]);
            go.send(()).unwrap();
            let seen = looking.join().unwrap();
            assert_eq!(seen.devices.iter().find(|d| d.id == id).map(|d| d.state), Some(Power::Stopping));
        });
        // The Shut down's mark stands: adb now lists the device as it closes, and it is said to be stopping.
        running(&r, "device");
        assert_eq!(state_of(&r, &id), Some(Power::Stopping));
    }

    #[test]
    fn more_emulators_than_the_console_ports_allow_leave_no_device_off() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        let many: String = (0..=MAX_EMULATORS).map(|i| format!("emulator-{}\tdevice\n", 5600 + 2 * i)).collect();
        r.stand.answer("adb devices", 0, format!("List of devices attached\n{many}\n"));
        for i in 0..=MAX_EMULATORS {
            r.stand.answer(&format!("adb -s emulator-{} emu avd name", 5600 + 2 * i), 0, "Someone_Else\r\nOK\r\n");
        }
        assert_eq!(state_of(&r, &id), Some(Power::Busy));
        assert_eq!(r.sims.erase(&id), Err("not_off".into()));
    }

    #[test]
    fn a_picture_is_kept_only_when_the_console_named_the_device_on_both_sides_of_the_capture() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        r.sims.list();
        r.stand.answer("adb -s emulator-5554 shell -n -T screencap -p", 0, png());
        // named before the capture, another device's after it: the port changed hands in between
        r.stand.queue("adb -s emulator-5554 emu avd name", 0, format!("{AVD}\r\nOK\r\n"));
        r.stand.queue("adb -s emulator-5554 emu avd name", 0, "Other_Device\r\nOK\r\n");
        assert_eq!(r.sims.picture(&id), Err("no_picture".into()));
        // the serial is forgotten, so nothing more is asked of it until a listing finds the device again
        r.stand.clear();
        assert_eq!(r.sims.picture(&id), Err("not_on".into()));
        assert!(r.stand.calls().is_empty());
    }

    #[test]
    fn an_input_is_bounded_as_one_check_included() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        r.sims.list();
        r.stand.answer("adb -s emulator-5554 shell -n -T input text hi", 0, "");
        // the check took nearly all of the input's time: nothing is typed, and nothing is uncertain
        let clock = r.clock.clone();
        *r.stand.on_call.lock().unwrap() = Some(Box::new(move |argv: &str| {
            if argv.ends_with("emu avd name") {
                *clock.lock().unwrap() += INPUT_LIMIT - INPUT_LEAST + Duration::from_millis(1);
            }
        }));
        r.stand.clear();
        assert_eq!(r.sims.input(&id, &Input::Text { text: "hi".into() }), Err("not_delivered".into()));
        assert!(!r.stand.argvs().iter().any(|a| a.contains("input text")));
        *r.stand.on_call.lock().unwrap() = None;
        r.sims.input(&id, &Input::Text { text: "hi".into() }).unwrap();
        // a tap that failed says not delivered: it either landed or did not
        r.stand.answer("adb -s emulator-5554 shell -n -T screencap -p", 0, png_said(100, 100));
        let _ = r.sims.picture(&id);
        assert_eq!(r.sims.input(&id, &Input::Click { x: 0.5, y: 0.5 }), Err("not_delivered".into()));
    }

    #[test]
    fn input_waits_its_turn_behind_another_action_on_the_device() {
        let r = rig(false, true);
        let id = format!("android:{AVD}");
        running(&r, "device");
        r.sims.list();
        let held = r.sims.turn(&id).unwrap();
        r.stand.clear();
        assert_eq!(r.sims.input(&id, &Input::Text { text: "hi".into() }), Err("busy".into()));
        assert!(r.stand.calls().is_empty());
        drop(held);
    }

    #[test]
    fn an_iphone_simulator_takes_no_tap_or_typing() {
        let r = rig(true, false);
        assert_eq!(r.sims.input(&format!("ios:{UDID_B}"), &Input::Click { x: 0.5, y: 0.5 }), Err("unsupported".into()));
        assert_eq!(r.sims.input(&format!("ios:{UDID_B}"), &Input::Text { text: "hi".into() }), Err("unsupported".into()));
        assert!(r.stand.calls().is_empty());
    }

    #[test]
    fn one_action_at_a_time_for_each_device() {
        let r = rig(true, false);
        let held = r.sims.turn("ios:x").unwrap();
        assert_eq!(r.sims.turn("ios:x").err().as_deref(), Some("busy"));
        assert!(r.sims.turn("ios:y").is_ok());
        drop(held);
        assert!(r.sims.turn("ios:x").is_ok());
    }

    #[test]
    fn input_takes_108gs_click_and_typing_and_nothing_else() {
        assert_eq!(serde_json::from_value::<Input>(json!({"kind": "click", "x": 0.1, "y": 0.2})).unwrap(), Input::Click { x: 0.1, y: 0.2 });
        assert_eq!(serde_json::from_value::<Input>(json!({"kind": "text", "text": "hi"})).unwrap(), Input::Text { text: "hi".into() });
        assert!(serde_json::from_value::<Input>(json!({"kind": "text", "text": "hi", "shell": "id"})).is_err());
        assert!(serde_json::from_value::<Input>(json!({"kind": "key", "key": "home"})).is_err());
    }

    /// The real terminate: a program this app started ends on SIGTERM, and its end is told.
    #[cfg(unix)]
    #[test]
    fn the_real_terminate_ends_a_started_program() {
        let ended = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let e = ended.clone();
        let pid = Processes.spawn(Path::new("/bin/sleep"), &["30".to_string()], &[], Box::new(move || e.store(true, std::sync::atomic::Ordering::SeqCst))).unwrap();
        Processes.terminate(pid).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !ended.load(std::sync::atomic::Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(ended.load(std::sync::atomic::Ordering::SeqCst));
    }

    /// The real runner, against a stand-in program: a screenshot's bytes come through unchanged, and a started program
    /// keeps running on its own after the call.
    #[cfg(unix)]
    #[test]
    fn the_real_runner_passes_a_pngs_bytes_through_and_leaves_a_started_program_running() {
        use crate::test_programs::write_program;
        let dir = std::env::temp_dir().join(format!("manut-sims-run-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let picture = dir.join("picture.png");
        std::fs::write(&picture, png()).unwrap();
        let tool = dir.join("tool");
        // Written so no other test's program can hold it busy as it starts (test_programs.rs, item 110a).
        write_program(&tool, format!("#!/bin/sh\n[ \"$DEVELOPER_DIR\" = /X ] || exit 3\ncat '{}'\n", picture.display()), 0o755);
        let out = Processes.run(&tool, &[], &[("DEVELOPER_DIR", "/X")], Duration::from_secs(10), SHOT_CAP).unwrap();
        assert_eq!((out.code, out.out), (Some(0), png()));
        let marker = dir.join("started");
        let starter = dir.join("starter");
        write_program(&starter, format!("#!/bin/sh\nsleep 0.2\necho \"$ANDROID_SDK_ROOT\" > '{}'\n", marker.display()), 0o755);
        let ended = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let e = ended.clone();
        Processes.spawn(&starter, &[], &[("ANDROID_SDK_ROOT", "/S")], Box::new(move || e.store(true, std::sync::atomic::Ordering::SeqCst))).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !ended.load(std::sync::atomic::Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        // it ran on its own after the call, and its end was told once it ended
        assert!(ended.load(std::sync::atomic::Ordering::SeqCst));
        assert_eq!(std::fs::read_to_string(&marker).unwrap_or_default().trim(), "/S");
        std::fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn versions_come_from_the_tools_files_and_only_when_they_are_plain_numbers() {
        let plist = b"<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>16.2</string>\n</dict>";
        assert_eq!(plist_version(plist).as_deref(), Some("16.2"));
        // a string that belongs to another key, markup, a path or a sentence is no version
        assert_eq!(plist_version(b"<key>CFBundleShortVersionString</key><key>x</key><string>16.2</string>"), None);
        assert_eq!(plist_version(b"<key>CFBundleShortVersionString</key><string>16.2 /Users/me</string>"), None);
        assert_eq!(plist_version(b"<key>CFBundleShortVersionString</key><string><b>1</b></string>"), None);
        assert_eq!(plist_version(b"\xff\xfe"), None);
        assert_eq!(revision_version(b"Pkg.Desc=Emulator\nPkg.Revision=35.4.9\n").as_deref(), Some("35.4.9"));
        assert_eq!(revision_version(b"Pkg.Revision=35.4.9-rc1\n"), None);
        assert_eq!(revision_version(b"Pkg.Revision=1.2.3.4.5.6.7.8.9.1.2.3.4.5\n"), None);
        assert_eq!(revision_version(b"Pkg.Revision=\n"), None);
        assert_eq!(revision_version(b"nothing here"), None);
    }

    #[test]
    fn versions_are_read_through_the_files_beside_each_tool_and_never_by_running_it() {
        // Compared as paths, not text, so the separators `join` writes on Windows still match.
        let files = |p: &Path| {
            if p == Path::new("/X/version.plist") {
                Some(b"<key>CFBundleShortVersionString</key><string>16.2</string>".to_vec())
            } else if p == Path::new("/S/sdk/emulator/source.properties") {
                Some(b"Pkg.Revision=35.4.9\n".to_vec())
            } else if p == Path::new("/S/sdk/platform-tools/source.properties") {
                Some(b"Pkg.Revision=<script>\n".to_vec())
            } else {
                None
            }
        };
        assert_eq!(
            versions_of(&tools(true, true), files),
            Versions { xcode: Some("16.2".into()), emulator: Some("35.4.9".into()), platform_tools: None }
        );
        assert_eq!(versions_of(&tools(false, false), files), Versions::default());
        // the page reads these names, so the wire spelling is pinned
        assert_eq!(serde_json::to_string(&versions_of(&tools(true, true), files)).unwrap(), r#"{"xcode":"16.2","emulator":"35.4.9","platformTools":null}"#);
        // `versions` asks the real files, so a stand-in tool whose files are not there says nothing and runs nothing
        let r = rig(true, true);
        assert_eq!(r.sims.versions(), Versions::default());
        assert!(r.stand.calls().is_empty());
    }

    #[test]
    fn a_version_file_is_read_to_its_cap_and_no_further() {
        let dir = std::env::temp_dir().join(format!("manut-ver-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let big = dir.join("big");
        std::fs::write(&big, vec![b'a'; 100_000]).unwrap();
        // longer than the cap is refused whole, never a prefix
        assert!(read_capped(&big).is_none());
        // a file that ends right after a revision cut at the cap must not report the cut revision
        let mut cut = format!("#{}\n", "x".repeat(8171)).into_bytes();
        cut.extend_from_slice(b"Pkg.Revision=35.4.9-rc1\n");
        let cut_path = dir.join("cut");
        std::fs::write(&cut_path, &cut).unwrap();
        assert!(read_capped(&cut_path).and_then(|b| revision_version(&b)).is_none());
        // exactly the cap, and a small complete file, still read
        let exact = dir.join("exact");
        std::fs::write(&exact, vec![b'a'; VERSION_FILE_CAP as usize]).unwrap();
        assert_eq!(read_capped(&exact).map(|b| b.len()), Some(VERSION_FILE_CAP as usize));
        let small = dir.join("small");
        std::fs::write(&small, b"Pkg.Revision=35.4.9\n").unwrap();
        assert_eq!(read_capped(&small).and_then(|b| revision_version(&b)).as_deref(), Some("35.4.9"));
        assert!(read_capped(&dir.join("missing")).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Every simulator command answers main's page only, checked in its own handler (item 206i): from another window none
    /// runs a tool, and from main the same calls reach the handler and get its answer.
    #[test]
    fn the_simulator_commands_answer_main_only_and_run_nothing_for_another_window() {
        use tauri::ipc::{CallbackFn, InvokeBody};
        use tauri::webview::InvokeRequest;
        let r = rig(true, true);
        let stand = r.stand.clone();
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                simulators_found,
                simulators_versions,
                simulators_list,
                simulators_start,
                simulators_stop,
                simulators_erase,
                simulators_picture,
                simulators_input,
            ])
            .manage(Arc::new(r.sims))
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let other = tauri::WebviewWindowBuilder::new(&app, "other", Default::default()).build().unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, crate::MAIN, Default::default()).build().unwrap();
        let call = |window: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str, body: serde_json::Value| {
            tauri::test::get_ipc_response(window, InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            })
        };
        let calls = [
            ("simulators_found", json!({})),
            ("simulators_versions", json!({})),
            ("simulators_list", json!({})),
            ("simulators_start", json!({"id": format!("android:{AVD}")})),
            ("simulators_stop", json!({"id": format!("android:{AVD}")})),
            ("simulators_erase", json!({"id": format!("android:{AVD}")})),
            ("simulators_picture", json!({"id": format!("android:{AVD}")})),
            ("simulators_input", json!({"id": format!("android:{AVD}"), "input": {"kind": "click", "x": 1, "y": 1}})),
        ];
        for (cmd, body) in &calls {
            assert_eq!(call(&other, cmd, body.clone()).unwrap_err(), json!("off"), "{cmd} from another window");
        }
        assert!(stand.calls.lock().unwrap().is_empty(), "no tool ran for another window");
        assert!(call(&main, "simulators_list", json!({})).is_ok(), "from main the handler runs");
        assert!(!stand.calls.lock().unwrap().is_empty());
    }
}
