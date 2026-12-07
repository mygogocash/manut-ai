//! The phone session's gate in the trusted core (item 206, docs/remote-access.md, "The gate in the core"): the first part
//! of the phone session host to leave the page for the shell. Before it, the page (`src/remote/serve.ts`) alone decided
//! whether a paired phone's request was one its level covers and whether Work's 15 minutes of grace still held, from the
//! level the page held in memory and a time the page kept. A script injected into the window could change either.
//!
//! Now the shell decides both as well, from what only it holds:
//!
//! - What each request needs is the request table of `@manut/remote-channel`'s `levels.ts`, compiled into the shell
//!   (`remote_gate_table.json`, written from that table by `src/remote/gateTable.test.ts`, which fails when the two
//!   differ). A name the table does not hold is refused, and the names that stay on the machine are refused by name.
//! - Each phone's level is the one in its keychain record, learned by the shell each time it reads or writes that
//!   record (`learn`, called from `remote_keys.rs`), never a level the page or the phone sends. A phone the shell has
//!   not learned is refused everything.
//! - Work's grace is kept here for each channel, on the shell's own monotonic clock: renewed when the page says an act
//!   was done, ended with the channel, and forgotten whole when the switch turns off or the page builds its server again.
//!
//! The page still makes all of its own checks, and a request is done only when both say yes; where the two disagree on a
//! passkey the stricter one is asked. So this slice can only refuse more than the page did, never less. What it cannot do
//! yet is stop a script that skips the page's call to it: the channel's keys and the acts are still in the page, and
//! moving them here is what the rest of item 206 does.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use crate::remote_keys::{Doc, Level};

/// Work's grace: the first Work request of a channel, and the first after this long without one, asks for the passkey
/// (`WORK_IDLE_MS` in `src/remote/work.ts`).
pub const WORK_IDLE: Duration = Duration::from_secs(15 * 60);

/// The most channels whose grace is kept at once. A Mac pairs at most seven phones, each with a channel on each of three
/// roads at most; past this the one renewed longest ago is let go, which only ever asks for a passkey again.
pub const GRACES_MAX: usize = 64;

/// When a request needs the person's passkey (rule R6 of docs/multi-machine.md, part 11).
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Passkey {
    None,
    Session,
    Each,
}

impl Passkey {
    /// The stricter of two: `each` asks every time, `session` once in the grace, `none` never.
    pub fn stricter(self, other: Passkey) -> Passkey {
        let rank = |p: Passkey| match p {
            Passkey::None => 0,
            Passkey::Session => 1,
            Passkey::Each => 2,
        };
        if rank(other) > rank(self) { other } else { self }
    }
}

/// A permission only Work may hold.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Permission {
    Terminal,
    Manage,
}

/// What one request needs.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub level: Level,
    pub permission: Option<Permission>,
    pub passkey: Passkey,
}

/// One row: a request's rule, and the narrower rule of its one other form, if it has one.
#[derive(Deserialize, Clone, Copy, Debug)]
#[serde(deny_unknown_fields)]
struct Row {
    level: Level,
    permission: Option<Permission>,
    passkey: Passkey,
    /// `reply` that says No: it only holds back.
    no: Option<Rule>,
    /// A request that acts on the asking connection alone (`revoke` of itself, `set_level` narrowing its own).
    own: Option<Rule>,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Table {
    requests: HashMap<String, Row>,
    stays: Vec<String>,
}

/// The table as `levels.ts` has it, checked against it by the page's test.
const TABLE_TEXT: &str = include_str!("remote_gate_table.json");

fn table() -> &'static Table {
    static TABLE: OnceLock<Table> = OnceLock::new();
    // The text is compiled in and checked by this file's tests, so a table that does not read is a build that never
    // passed them; it is read as one that holds nothing, which refuses every request.
    TABLE.get_or_init(|| serde_json::from_str(TABLE_TEXT).unwrap_or(Table { requests: HashMap::new(), stays: Vec::new() }))
}

/// Which form of a request the page read: `no` only for a `reply` that says No and carries no answer, `own` only for a
/// `revoke` of the asking device or a `set_level` of its own level (the page's `ruleFor`).
#[derive(Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Form {
    #[default]
    Full,
    No,
    Own,
}

/// The rule one request needs, or `None` for a name the table does not hold.
pub fn rule_for(name: &str, form: Form) -> Option<Rule> {
    let row = table().requests.get(name)?;
    Some(match (form, row.no, row.own) {
        (Form::No, Some(no), _) => no,
        (Form::Own, _, Some(own)) => own,
        _ => Rule { level: row.level, permission: row.permission, passkey: row.passkey },
    })
}

/// What a phone holds, as its keychain record says.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Grant {
    pub level: Level,
    pub terminal: bool,
    pub manage: bool,
}

fn rank(level: Level) -> u8 {
    match level {
        Level::Watch => 0,
        Level::Answer => 1,
        Level::Work => 2,
    }
}

/// Whether `grant` holds what `rule` needs. Terminal or Manage without Work is no grant at all (`isGrant`).
pub fn covers(grant: Grant, rule: Rule) -> bool {
    if (grant.terminal || grant.manage) && grant.level != Level::Work {
        return false;
    }
    if rank(grant.level) < rank(rule.level) {
        return false;
    }
    match rule.permission {
        None => true,
        Some(Permission::Terminal) => grant.terminal,
        Some(Permission::Manage) => grant.manage,
    }
}

/// The shell's own state for the phone sessions: each phone's grant as its record says, and each channel's grace.
#[derive(Debug, Default)]
pub struct Gate {
    /// `None` until the shell has read or written the keychain's record; every request is refused until then.
    grants: Option<HashMap<String, Grant>>,
    graces: HashMap<(String, String), Instant>,
    /// Counts every change of what the phones hold (a level, a permission, a phone gone) and every reset. A renewal
    /// carries the count read before its act, so an act that began under a grant since changed renews nothing.
    epoch: u64,
}

impl Gate {
    pub fn new() -> Self {
        Gate::default()
    }

    /// Learns every phone's grant from the record as it is kept now. A phone no longer kept, or no longer at Work, loses
    /// its channels' grace at once.
    pub fn learn(&mut self, doc: &Doc) {
        let grants: HashMap<String, Grant> =
            doc.devices.iter().map(|d| (d.id.clone(), Grant { level: d.level, terminal: d.terminal, manage: d.manage })).collect();
        self.graces.retain(|(device, _), _| grants.get(device).is_some_and(|g| g.level == Level::Work));
        if self.grants.as_ref() != Some(&grants) {
            self.epoch += 1;
        }
        self.grants = Some(grants);
    }

    /// Learns that nothing is kept: no phone may do anything.
    pub fn learn_none(&mut self) {
        self.grants = Some(HashMap::new());
        self.graces.clear();
        self.epoch += 1;
    }

    /// The count a renewal must carry to be taken.
    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    /// Whether the request may go on, and the passkey it needs; otherwise the page's word for the refusal.
    pub fn admit(&self, device: &str, name: &str, form: Form) -> Result<Passkey, &'static str> {
        let t = table();
        if t.stays.iter().any(|s| s == name) {
            return Err("stays_on_mac");
        }
        let rule = rule_for(name, form).ok_or("unknown_request")?;
        let grant = self.grants.as_ref().and_then(|g| g.get(device)).ok_or("unknown_device")?;
        if covers(*grant, rule) { Ok(rule.passkey) } else { Err("level") }
    }

    /// Whether this channel is inside Work's grace at `now`. A clock that went back reads as outside it.
    pub fn in_grace(&self, device: &str, session: &str, now: Instant) -> bool {
        let Some(grant) = self.grants.as_ref().and_then(|g| g.get(device)) else { return false };
        if grant.level != Level::Work {
            return false;
        }
        self.graces
            .get(&(device.to_owned(), session.to_owned()))
            .is_some_and(|last| now.checked_duration_since(*last).is_some_and(|gone| gone < WORK_IDLE))
    }

    /// Starts or renews this channel's grace, only for a phone kept at Work and only when `epoch` is the count the act
    /// began under: an act that finished after its phone was narrowed and restored must not skip the passkey.
    pub fn renew(&mut self, device: &str, session: &str, epoch: u64, now: Instant) -> bool {
        if epoch != self.epoch
            || !self.grants.as_ref().and_then(|g| g.get(device)).is_some_and(|g| g.level == Level::Work) {
            return false;
        }
        let key = (device.to_owned(), session.to_owned());
        if !self.graces.contains_key(&key) && self.graces.len() >= GRACES_MAX {
            if let Some(oldest) = self.graces.iter().min_by_key(|(_, at)| **at).map(|(k, _)| k.clone()) {
                self.graces.remove(&oldest);
            }
        }
        self.graces.insert(key, now);
        true
    }

    /// A channel's grace never outlives it.
    pub fn end(&mut self, device: &str, session: &str) {
        self.graces.remove(&(device.to_owned(), session.to_owned()));
    }

    /// Forgets every channel's grace: the switch went off, or the page built its server again and every channel it knew
    /// is gone.
    pub fn reset(&mut self) {
        self.graces.clear();
        self.epoch += 1;
    }
}

/// The most characters (code points) a `send_file`'s words may hold (item 343b): the API's `MAX_FILE_CHARS`, so a file sent to a
/// Mac's chat meets the same rule as one sent to the chat with Manut.
pub const FILE_MAX_CHARS: usize = 20_000;
/// The longest name of one, in characters: the API's `MAX_FILE_NAME_CHARS`.
pub const FILE_NAME_MAX_CHARS: usize = 120;

/// A `send_file`'s file as the agent is handed it: checked and masked here.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct SentFile {
    pub name: String,
    pub text: String,
}

/// What a file's name may not hold, as the API's `FROM_REFUSED`: a control character (`Cc`), a line or paragraph separator, a
/// double quote.
fn refused_in_name(c: char) -> bool {
    c.is_control() || c == '\u{2028}' || c == '\u{2029}' || c == '"'
}

/// A `send_file`'s file (item 343b), checked by the shell's own limits and masked by its own masker (`mask::mask_secrets`, the
/// package's masker step for step), or the page's word for why not: `file_too_long` past the limit, `bad_file` for a name the
/// API would not take or words that are empty or not text. The page checked the same before it challenged; this is the check
/// that does not rest on the page, and what it hands back is what the agent is given. Nothing of the file is logged.
///
/// It is not a request of its own and admits nothing: `send_file` is admitted by [`Gate::admit`] from the table, at `send`'s
/// level and passkey, and only then is its file read here.
pub fn check_file(name: &str, text: &str) -> Result<SentFile, &'static str> {
    if name.trim().is_empty() || name != name.trim() || name.chars().count() > FILE_NAME_MAX_CHARS || name.chars().any(refused_in_name) {
        return Err("bad_file");
    }
    if text.trim().is_empty() || text.contains('\0') || text.contains('\u{FFFD}') {
        return Err("bad_file");
    }
    if text.chars().count() > FILE_MAX_CHARS {
        return Err("file_too_long");
    }
    Ok(SentFile { name: crate::mask::mask_secrets(name), text: crate::mask::mask_secrets(text) })
}

static GATE: Mutex<Option<Gate>> = Mutex::new(None);

/// The app's one gate.
pub fn gate() -> MutexGuard<'static, Option<Gate>> {
    GATE.lock().unwrap_or_else(|e| e.into_inner())
}

fn with<T>(run: impl FnOnce(&mut Gate) -> T) -> T {
    let mut held = gate();
    run(held.get_or_insert_with(Gate::new))
}

/// Called by `remote_keys.rs` with the record each time it reads one or writes one.
pub fn learn(doc: Option<&Doc>) {
    with(|g| match doc {
        Some(doc) => g.learn(doc),
        None => g.learn_none(),
    });
}

/// Forgets every grace (the switch turned off).
pub fn reset() {
    with(Gate::reset);
}

/// Whether a paired phone's request may go on, and the passkey it needs (`none`, `session` or `each`); otherwise the
/// page's word for why not (`stays_on_mac`, `unknown_request`, `unknown_device`, `level`). Read from the shell's own table
/// and the phone's keychain record, never from anything the page says of the phone's level.
#[tauri::command]
pub fn remote_gate_admit(device: String, name: String, form: Form) -> Result<Passkey, String> {
    with(|g| g.admit(&device, &name, form)).map_err(String::from)
}

/// Whether this channel is inside Work's 15 minutes, on the shell's own clock.
#[tauri::command]
pub fn remote_gate_grace(device: String, session: String) -> bool {
    with(|g| g.in_grace(&device, &session, Instant::now()))
}

/// Starts or renews this channel's grace after an act; false for a phone the shell does not hold at Work.
#[tauri::command]
pub fn remote_gate_renew(device: String, session: String, epoch: u64) -> bool {
    with(|g| g.renew(&device, &session, epoch, Instant::now()))
}

/// The count a renewal must carry, read before the act it follows.
#[tauri::command]
pub fn remote_gate_epoch() -> u64 {
    with(|g| g.epoch())
}

/// Ends this channel's grace with the channel.
#[tauri::command]
pub fn remote_gate_end(device: String, session: String) {
    with(|g| g.end(&device, &session));
}

/// Forgets every channel's grace, as the page builds its server again.
#[tauri::command]
pub fn remote_gate_reset() {
    reset();
}

/// A `send_file`'s file, checked and masked (item 343b, [`check_file`]); otherwise `bad_file` or `file_too_long`.
#[tauri::command]
pub fn remote_gate_file(name: String, text: String) -> Result<SentFile, String> {
    check_file(&name, &text).map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_keys::Device;

    const A: &str = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    const B: &str = "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB";

    fn device(id: &str, level: Level, terminal: bool, manage: bool) -> Device {
        Device {
            id: id.into(),
            name: "Phone".into(),
            paired_at: 1,
            last_seen: None,
            k: "0".repeat(64),
            token_hash: "A".repeat(43),
            credential_id: format!("cred{}", &id[..4]),
            public_key: "A".repeat(43),
            sign_count: 0,
            level,
            terminal,
            manage,
        }
    }

    fn doc(devices: Vec<Device>) -> Doc {
        Doc { v: 1, host: None, devices }
    }

    fn gate_with(devices: Vec<Device>) -> Gate {
        let mut g = Gate::new();
        g.learn(&doc(devices));
        g
    }

    /// The compiled table reads whole, and holds every request the page serves, each with the rule `levels.ts` gives.
    #[test]
    fn the_compiled_table_reads_and_holds_the_rules_of_levels_ts() {
        let t: Table = serde_json::from_str(TABLE_TEXT).expect("the table reads");
        assert!(t.requests.len() >= 30, "{}", t.requests.len());
        let r = |name: &str| rule_for(name, Form::Full).unwrap();
        assert_eq!(r("list"), Rule { level: Level::Watch, permission: None, passkey: Passkey::None });
        assert_eq!(r("allow"), Rule { level: Level::Answer, permission: None, passkey: Passkey::Each });
        assert_eq!(r("start"), Rule { level: Level::Work, permission: None, passkey: Passkey::Session });
        assert_eq!(r("term_open"), Rule { level: Level::Work, permission: Some(Permission::Terminal), passkey: Passkey::Each });
        assert_eq!(r("file_save"), Rule { level: Level::Work, permission: Some(Permission::Terminal), passkey: Passkey::Session });
        assert_eq!(r("update"), Rule { level: Level::Work, permission: Some(Permission::Manage), passkey: Passkey::Each });
        // Item 278g: a machine's role from afar, with Manage and a passkey each time, and no narrower form of its own.
        assert_eq!(r("set_role"), Rule { level: Level::Work, permission: Some(Permission::Manage), passkey: Passkey::Each });
        assert_eq!(rule_for("set_role", Form::Own).unwrap(), r("set_role"));
        assert_eq!(rule_for("reply", Form::No).unwrap(), Rule { level: Level::Watch, permission: None, passkey: Passkey::None });
        assert_eq!(rule_for("revoke", Form::Own).unwrap().passkey, Passkey::None);
        // A form a row does not have is read as the full request, never as a narrower one.
        assert_eq!(rule_for("allow", Form::No).unwrap(), r("allow"));
        assert_eq!(rule_for("start", Form::Own).unwrap(), r("start"));
        assert!(t.stays.iter().any(|s| s == "sim_erase") && t.stays.iter().any(|s| s == "allow_always"));
    }

    /// Nothing is admitted before the shell has read the record, nor for a phone it does not keep.
    #[test]
    fn refuses_every_request_until_the_record_is_learned_and_for_a_phone_not_kept() {
        let g = Gate::new();
        assert_eq!(g.admit(A, "list", Form::Full), Err("unknown_device"));
        let g = gate_with(vec![device(A, Level::Work, true, true)]);
        assert_eq!(g.admit(B, "list", Form::Full), Err("unknown_device"));
        let mut g = g;
        g.learn_none();
        assert_eq!(g.admit(A, "list", Form::Full), Err("unknown_device"));
    }

    /// What stays on the machine is refused by name at every level, before the phone is even looked up; a name the table
    /// does not hold is refused as unknown.
    #[test]
    fn refuses_what_stays_on_the_machine_and_names_it_does_not_know() {
        let g = gate_with(vec![device(A, Level::Work, true, true)]);
        for name in ["allow_always", "sim_erase", "vault", "settings", "pair"] {
            assert_eq!(g.admit(A, name, Form::Full), Err("stays_on_mac"), "{name}");
            assert_eq!(g.admit(B, name, Form::Full), Err("stays_on_mac"), "{name}");
        }
        assert_eq!(g.admit(A, "constructor", Form::Full), Err("unknown_request"));
        assert_eq!(g.admit(A, "", Form::Full), Err("unknown_request"));
    }

    /// Each level is held to its own requests, and Terminal and Manage only with Work.
    #[test]
    fn holds_each_level_to_its_requests() {
        let g = gate_with(vec![device(A, Level::Watch, false, false), device(B, Level::Answer, false, false)]);
        assert_eq!(g.admit(A, "list", Form::Full), Ok(Passkey::None));
        assert_eq!(g.admit(A, "allow", Form::Full), Err("level"));
        assert_eq!(g.admit(A, "reply", Form::Full), Err("level"));
        assert_eq!(g.admit(A, "reply", Form::No), Ok(Passkey::None));
        assert_eq!(g.admit(A, "revoke", Form::Full), Ok(Passkey::Each));
        assert_eq!(g.admit(A, "revoke", Form::Own), Ok(Passkey::None));
        assert_eq!(g.admit(B, "allow", Form::Full), Ok(Passkey::Each));
        assert_eq!(g.admit(B, "start", Form::Full), Err("level"));
        let g = gate_with(vec![device(A, Level::Work, false, false), device(B, Level::Work, true, true)]);
        assert_eq!(g.admit(A, "start", Form::Full), Ok(Passkey::Session));
        assert_eq!(g.admit(A, "term_open", Form::Full), Err("level"));
        assert_eq!(g.admit(A, "update", Form::Full), Err("level"));
        assert_eq!(g.admit(B, "term_open", Form::Full), Ok(Passkey::Each));
        assert_eq!(g.admit(B, "update", Form::Full), Ok(Passkey::Each));
    }

    /// A record that holds Terminal or Manage below Work (which the keychain's own check refuses to write) grants nothing
    /// of them, and nothing wider.
    #[test]
    fn a_permission_below_work_is_no_grant() {
        let bad = Grant { level: Level::Answer, terminal: true, manage: false };
        assert!(!covers(bad, rule_for("list", Form::Full).unwrap()));
        assert!(!covers(bad, rule_for("term_input", Form::Full).unwrap()));
    }

    /// The grace holds for 15 minutes from the last act on the shell's clock, for that channel alone, and never for a
    /// phone not at Work.
    #[test]
    fn keeps_works_grace_for_each_channel_on_its_own_clock() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false), device(B, Level::Answer, false, false)]);
        let t0 = Instant::now();
        assert!(!g.in_grace(A, "1", t0));
        assert!(g.renew(A, "1", g.epoch(), t0));
        assert!(g.in_grace(A, "1", t0 + Duration::from_secs(60)));
        assert!(!g.in_grace(A, "2", t0 + Duration::from_secs(60)), "another channel of the same phone");
        assert!(g.in_grace(A, "1", t0 + WORK_IDLE - Duration::from_millis(1)));
        assert!(!g.in_grace(A, "1", t0 + WORK_IDLE));
        // A clock read before the renewal is outside the grace, never inside it.
        if let Some(before) = t0.checked_sub(Duration::from_secs(1)) {
            assert!(!g.in_grace(A, "1", before));
        }
        assert!(!g.renew(B, "1", g.epoch(), t0), "a phone at Answer has no Work grace");
        assert!(!g.in_grace(B, "1", t0));
        g.end(A, "1");
        assert!(!g.in_grace(A, "1", t0 + Duration::from_secs(1)));
    }

    /// A phone narrowed below Work or unpaired loses its grace at once, and turning it back to Work does not bring it
    /// back; the switch's reset forgets every grace.
    #[test]
    fn narrowing_unpairing_and_the_switch_end_the_grace() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false), device(B, Level::Work, false, false)]);
        let t0 = Instant::now();
        g.renew(A, "1", g.epoch(), t0);
        g.renew(B, "1", g.epoch(), t0);
        g.learn(&doc(vec![device(A, Level::Answer, false, false), device(B, Level::Work, false, false)]));
        g.learn(&doc(vec![device(A, Level::Work, false, false), device(B, Level::Work, false, false)]));
        assert!(!g.in_grace(A, "1", t0));
        assert!(g.in_grace(B, "1", t0));
        g.learn(&doc(vec![device(A, Level::Work, false, false)]));
        assert!(!g.in_grace(B, "1", t0));
        assert_eq!(g.admit(B, "list", Form::Full), Err("unknown_device"));
        g.renew(A, "1", g.epoch(), t0);
        g.reset();
        assert!(!g.in_grace(A, "1", t0));
    }

    /// An act that began before its phone was narrowed and restored carries an old count, so it renews nothing; a reset
    /// does the same for every act in flight.
    #[test]
    fn a_renewal_from_before_a_grant_change_is_refused() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false)]);
        let t0 = Instant::now();
        let began = g.epoch();
        g.learn(&doc(vec![device(A, Level::Answer, false, false)]));
        g.learn(&doc(vec![device(A, Level::Work, false, false)]));
        assert!(!g.renew(A, "1", began, t0));
        assert!(!g.in_grace(A, "1", t0));
        assert!(g.renew(A, "1", g.epoch(), t0));
        // A record learned again with nothing changed leaves the count alone.
        let same = g.epoch();
        g.learn(&doc(vec![device(A, Level::Work, false, false)]));
        assert_eq!(g.epoch(), same);
        g.reset();
        assert!(!g.renew(A, "1", same, t0));
    }

    /// The graces kept are bounded; past the bound the one renewed longest ago goes, which only asks again.
    #[test]
    fn keeps_at_most_graces_max_channels() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false)]);
        let t0 = Instant::now();
        for n in 0..GRACES_MAX + 3 {
            g.renew(A, &n.to_string(), g.epoch(), t0 + Duration::from_millis(n as u64));
        }
        assert_eq!(g.graces.len(), GRACES_MAX);
        assert!(!g.in_grace(A, "0", t0 + Duration::from_secs(1)));
        assert!(g.in_grace(A, &(GRACES_MAX + 2).to_string(), t0 + Duration::from_secs(1)));
    }

    /// A file goes with a message exactly where a message goes (item 343b): the same rule from the compiled table, and the same
    /// answer for every grant a record could hold, the ones the keychain refuses to write included.
    #[test]
    fn send_file_is_admitted_exactly_where_send_is() {
        assert_eq!(rule_for("send_file", Form::Full), rule_for("send", Form::Full));
        assert_eq!(rule_for("send_file", Form::Full), Some(Rule { level: Level::Work, permission: None, passkey: Passkey::Session }));
        for level in [Level::Watch, Level::Answer, Level::Work] {
            for terminal in [false, true] {
                for manage in [false, true] {
                    let g = gate_with(vec![device(A, level, terminal, manage)]);
                    assert_eq!(g.admit(A, "send_file", Form::Full), g.admit(A, "send", Form::Full), "{level:?} {terminal} {manage}");
                    for form in [Form::No, Form::Own] {
                        assert_eq!(g.admit(A, "send_file", form), g.admit(A, "send", form), "a narrower form it does not have");
                    }
                }
            }
        }
        // A phone the shell has not learned is refused it, and it is no name that stays on the machine.
        assert_eq!(gate_with(vec![]).admit(A, "send_file", Form::Full), Err("unknown_device"));
        let t: Table = serde_json::from_str(TABLE_TEXT).unwrap();
        assert!(!t.stays.iter().any(|s| s == "send_file"));
    }

    /// Where `send` asks for the session's passkey, so does a file: a Work phone is told `session`, and a channel outside Work's
    /// grace is not in it, so the page challenges; one renewed by an act is in it, as for a message. Below Work it is refused
    /// whole, with no passkey to give.
    #[test]
    fn send_file_needs_the_passkey_where_send_does() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false), device(B, Level::Answer, false, false)]);
        let t0 = Instant::now();
        assert_eq!(g.admit(A, "send_file", Form::Full), Ok(Passkey::Session));
        assert!(!g.in_grace(A, "1", t0), "a fresh channel asks for the passkey");
        assert!(g.renew(A, "1", g.epoch(), t0));
        assert!(g.in_grace(A, "1", t0 + Duration::from_secs(1)));
        assert!(!g.in_grace(A, "1", t0 + WORK_IDLE), "and again after 15 idle minutes");
        assert_eq!(g.admit(B, "send_file", Form::Full), Err("level"));
    }

    /// The file's limits are the API's: 20,000 characters (not bytes) and a 120-character name on one line with no double
    /// quote; past them, or with words that are empty or not text, it is refused, never cut.
    #[test]
    fn check_file_refuses_a_file_past_its_limits_and_never_cuts() {
        let ok = check_file("notes.txt", &"a".repeat(FILE_MAX_CHARS)).unwrap();
        assert_eq!(ok.text.chars().count(), FILE_MAX_CHARS);
        // Characters, not bytes: 20,000 Thai letters are 60,000 bytes and are taken.
        assert!(check_file("notes.txt", &"ก".repeat(FILE_MAX_CHARS)).is_ok());
        assert_eq!(check_file("notes.txt", &"a".repeat(FILE_MAX_CHARS + 1)), Err("file_too_long"));
        assert_eq!(check_file("notes.txt", &"ก".repeat(FILE_MAX_CHARS + 1)), Err("file_too_long"));
        assert!(check_file(&"n".repeat(FILE_NAME_MAX_CHARS), "words").is_ok());
        assert_eq!(check_file(&"n".repeat(FILE_NAME_MAX_CHARS + 1), "words"), Err("bad_file"));
        for name in ["", "   ", " notes.txt", "notes.txt ", "two\nlines", "say \"hi\"", "tab\there", "line\u{2028}sep", "bell\u{7}"] {
            assert_eq!(check_file(name, "words"), Err("bad_file"), "{name:?}");
        }
        for text in ["", "  \n ", "nul\0inside", "not text \u{FFFD}"] {
            assert_eq!(check_file("notes.txt", text), Err("bad_file"), "{text:?}");
        }
    }

    /// The agent is handed the file masked by the shell's own masker, its name too.
    #[test]
    fn check_file_masks_a_key_before_the_agent_sees_it() {
        let key = format!("ghp_{}", "x".repeat(36));
        let got = check_file(&format!("{key}.txt"), &format!("deploy with credential={key}\nthen restart")).unwrap();
        assert!(!got.text.contains(&key) && !got.name.contains(&key), "{got:?}");
        assert!(got.text.contains(crate::mask::mask_mark()) && got.text.ends_with("then restart"));
    }

    /// Finding words in the chats (item 348b) is a read at Watch with no passkey: every paired level may ask it, a phone the
    /// shell does not hold may not, and no name that stays on the machine is reachable as, or through, a search.
    #[test]
    fn search_is_a_watch_read_with_no_passkey_and_reaches_nothing_that_stays() {
        assert_eq!(rule_for("search", Form::Full), Some(Rule { level: Level::Watch, permission: None, passkey: Passkey::None }));
        // A search has no narrower or wider form: whatever form the page names, the shell reads the same rule.
        assert_eq!(rule_for("search", Form::No), rule_for("search", Form::Full));
        assert_eq!(rule_for("search", Form::Own), rule_for("search", Form::Full));
        let g = gate_with(vec![
            device(A, Level::Watch, false, false),
            device(B, Level::Answer, false, false),
        ]);
        assert_eq!(g.admit(A, "search", Form::Full), Ok(Passkey::None));
        assert_eq!(g.admit(B, "search", Form::Full), Ok(Passkey::None));
        let work = gate_with(vec![device(A, Level::Work, true, true)]);
        assert_eq!(work.admit(A, "search", Form::Full), Ok(Passkey::None));
        // Below Watch there is no level: a phone not learned, or no longer kept, is refused.
        assert_eq!(Gate::new().admit(A, "search", Form::Full), Err("unknown_device"));
        assert_eq!(g.admit("CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC", "search", Form::Full), Err("unknown_device"));
        let mut gone = gate_with(vec![device(A, Level::Watch, false, false)]);
        gone.learn_none();
        assert_eq!(gone.admit(A, "search", Form::Full), Err("unknown_device"));
        // A record holding a permission below Work is no grant, so it cannot search either.
        assert!(!covers(Grant { level: Level::Watch, terminal: false, manage: true }, rule_for("search", Form::Full).unwrap()));
        // The table never holds `search` among what stays, and nothing that stays is a search by another spelling.
        let t = table();
        assert!(!t.stays.iter().any(|s| s == "search"));
        for name in &t.stays {
            assert_eq!(g.admit(A, name, Form::Full), Err("stays_on_mac"), "{name}");
            assert!(!name.contains("search"), "{name}");
        }
        for name in ["Search", "search ", "search.vault", "search_settings"] {
            assert_eq!(g.admit(A, name, Form::Full), Err("unknown_request"), "{name}");
        }
    }

    #[test]
    fn the_stricter_passkey_is_asked() {
        assert_eq!(Passkey::None.stricter(Passkey::Session), Passkey::Session);
        assert_eq!(Passkey::Each.stricter(Passkey::Session), Passkey::Each);
        assert_eq!(Passkey::Session.stricter(Passkey::None), Passkey::Session);
    }
}
