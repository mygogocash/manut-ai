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
//! - Work's grace is kept here for each channel, on the shell's own monotonic clock: begun only by a passkey answer this
//!   shell checked for a Work act on that channel (item 206b, `remote_passkey.rs`), renewed while it holds when the page
//!   says an act was done, ended with the channel, and forgotten whole when the switch turns off or the page builds its
//!   server again.
//! - Since item 206b the passkey challenges live here too: issued, checked against each phone's own record and spent here,
//!   and dropped for a phone the record no longer keeps or holds narrower.
//!
//! The page still makes all of its own checks, and a request is done only when both say yes; where the two disagree on a
//! passkey the stricter one is asked. So this slice can only refuse more than the page did, never less. What it cannot do
//! yet is stop a script that skips the page's call to it: the channel's keys and the acts are still in the page, and
//! moving them here is what the rest of item 206 does.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

#[cfg(any(target_os = "macos", test))]
use crate::remote_keys::Doc;
use crate::remote_keys::Level;
use crate::remote_passkey::{Answer, Binding, Challenges, Issued, Rp, StoredPasskey};

/// Work's grace: the first Work request of a channel, and the first after this long without one, asks for the passkey
/// (`WORK_IDLE_MS` in `src/remote/work.ts`).
pub const WORK_IDLE: Duration = Duration::from_secs(15 * 60);

/// The most channels whose grace is kept at once. A Mac pairs at most seven phones, each with a channel on each of three
/// roads at most; past this the one renewed longest ago is let go, which only ever asks for a passkey again.
pub const GRACES_MAX: usize = 64;

/// The most in-flight passkey verifications tracked while their counter store runs outside the gate's lock. Past this
/// bound the oldest ticket is dropped, which only refuses that late answer instead of letting the map grow unbounded.
pub const PENDING_MAX: usize = GRACES_MAX;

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
    #[cfg(test)]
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

/// Whether `name` is one the table keeps on the machine (`STAYS_ON_MACHINE`), which no phone may ask.
pub fn stays_on_mac(name: &str) -> bool {
    table().stays.iter().any(|s| s == name)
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

/// Whether `now` takes away anything `before` held: a lower level, or Terminal or Manage gone.
#[cfg(any(target_os = "macos", test))]
fn narrower(before: Grant, now: Grant) -> bool {
    rank(now.level) < rank(before.level) || (before.terminal && !now.terminal) || (before.manage && !now.manage)
}

/// The request id a Work act's challenge is bound to on one channel (serve.ts: `askBinding("machine-work", sessionKey)`,
/// with `sessionKey` the JSON of the device and the session). The two are JSON arrays of strings, written as the page's
/// `JSON.stringify` writes them.
pub fn work_binding(device: &str, session: &str) -> String {
    let key = serde_json::to_string(&[device, session]).unwrap_or_default();
    serde_json::to_string(&["machine-work", key.as_str()]).unwrap_or_default()
}

/// The shell's own state for the phone sessions: each phone's grant and passkey as its record says, each channel's grace,
/// the open passkey challenges (item 206b), and the passkey answers it checked that may begin a grace.
#[derive(Default)]
pub struct Gate {
    /// `None` until the shell has read or written the keychain's record; every request is refused until then.
    grants: Option<HashMap<String, Grant>>,
    graces: HashMap<(String, String), Instant>,
    /// Counts every change of what the phones hold (a level, a permission, a phone gone) and every reset. A renewal
    /// carries the count read before its act, so an act that began under a grant since changed renews nothing.
    epoch: u64,
    /// Each phone's passkey from its record, the only one its answers are checked against.
    passkeys: HashMap<String, StoredPasskey>,
    challenges: Challenges,
    /// The relying party of the server the page last built; `None` before one, which checks no answer as right.
    rp: Option<Rp>,
    /// A Work act's passkey answer this shell checked, by device and the request id its challenge was bound to, with the
    /// count it was checked under: the one thing that may begin a channel's grace (`renew`). Spent by that renewal.
    proofs: HashMap<(String, String), (u64, Instant)>,
    /// Answers checked under the gate's lock whose counter write is currently running on a blocking worker, keyed by a
    /// monotonic ticket. Any close, revoke, narrowing, reset or new server clears the matching entries so a late finish
    /// fails closed and records no proof.
    pending: HashMap<u64, (String, String)>,
    next_ticket: u64,
}

impl Gate {
    pub fn new() -> Self {
        Gate::default()
    }

    /// Learns every phone's grant and passkey from the record as it is kept now. A phone no longer kept, or no longer at
    /// Work, loses its channels' grace at once; one no longer kept, or narrowed, loses its open challenges and the answers
    /// it proved (item 206b): what it was asked under is no longer what it holds.
    #[cfg(any(target_os = "macos", test))]
    pub fn learn(&mut self, doc: &Doc) {
        let grants: HashMap<String, Grant> =
            doc.devices.iter().map(|d| (d.id.clone(), Grant { level: d.level, terminal: d.terminal, manage: d.manage })).collect();
        self.graces.retain(|(device, _), _| grants.get(device).is_some_and(|g| g.level == Level::Work));
        if let Some(before) = &self.grants {
            for (device, held) in before {
                if grants.get(device).is_none_or(|now| narrower(*held, *now)) {
                    self.challenges.revoke(device);
                    self.proofs.retain(|(d, _), _| d != device);
                    self.pending.retain(|_, (d, _)| d != device);
                }
            }
        }
        if self.grants.as_ref() != Some(&grants) {
            self.epoch += 1;
        }
        self.grants = Some(grants);
        self.passkeys = doc
            .devices
            .iter()
            .filter_map(|d| StoredPasskey::of_record(&d.credential_id, &d.public_key, d.sign_count).map(|p| (d.id.clone(), p)))
            .collect();
    }

    /// Learns that nothing is kept: no phone may do anything.
    #[cfg(any(target_os = "macos", test))]
    pub fn learn_none(&mut self) {
        self.grants = Some(HashMap::new());
        self.graces.clear();
        self.passkeys.clear();
        self.challenges.clear();
        self.proofs.clear();
        self.pending.clear();
        self.epoch += 1;
    }

    /// The page built its server for an API origin: its relying party is the one every answer is checked against from now
    /// on, and nothing the last server issued or proved is kept.
    pub fn begin(&mut self, rp: Rp) {
        self.rp = Some(rp);
        self.challenges.clear();
        self.proofs.clear();
        self.pending.clear();
    }

    /// A challenge for one decision, refused for a phone the shell does not keep.
    pub fn issue(&mut self, binding: Binding, nonce: [u8; 32], now: Instant, wall_ms: u64) -> Result<Issued, &'static str> {
        if !self.grants.as_ref().is_some_and(|g| g.contains_key(&binding.device_id)) {
            return Err("unknown_device");
        }
        self.challenges.issue(binding, nonce, now, wall_ms)
    }

    pub fn spend(&mut self, id: &str, device: &str) -> bool {
        self.challenges.spend(id, device)
    }

    pub fn revoke(&mut self, device: &str) -> usize {
        self.proofs.retain(|(d, _), _| d != device);
        self.pending.retain(|_, (d, _)| d != device);
        self.challenges.revoke(device)
    }

    /// Tracks an answer that passed `verify` while its counter write runs outside this lock, bounding the map so a flood
    /// of stalled writes only drops the oldest ticket and fails it closed.
    fn begin_pending(&mut self, binding: &Binding) -> u64 {
        if self.pending.len() >= PENDING_MAX {
            if let Some(oldest) = self.pending.keys().min().copied() {
                self.pending.remove(&oldest);
            }
        }
        let ticket = self.next_ticket;
        self.next_ticket = self.next_ticket.wrapping_add(1);
        self.pending.insert(ticket, (binding.device_id.clone(), binding.request_id.clone()));
        ticket
    }

    /// Checks one answer against the phone's own passkey and this server's relying party, spending its challenge: what
    /// it was bound to, the counter to store, and the count it was checked under (for `prove`).
    pub fn verify(&mut self, answer: &Answer, device: &str, now: Instant) -> Result<(Binding, u32, u64), &'static str> {
        let (binding, count) = self.challenges.verify(answer, device, self.passkeys.get(device), self.rp.as_ref(), now)?;
        Ok((binding, count, self.epoch))
    }

    /// Notes a checked answer to a Work act, once its counter is stored, so the renewal after that act may begin the
    /// channel's grace; only when nothing the phones hold changed since it was checked, and only for a phone at Work.
    pub fn prove(&mut self, binding: &Binding, epoch: u64, now: Instant) {
        if epoch != self.epoch || !binding.request_id.starts_with(r#"["machine-work","#)
            || !self.grants.as_ref().and_then(|g| g.get(&binding.device_id)).is_some_and(|g| g.level == Level::Work) {
            return;
        }
        let key = (binding.device_id.clone(), binding.request_id.clone());
        if !self.proofs.contains_key(&key) && self.proofs.len() >= GRACES_MAX {
            if let Some(oldest) = self.proofs.iter().min_by_key(|(_, (_, at))| *at).map(|(k, _)| k.clone()) {
                self.proofs.remove(&oldest);
            }
        }
        self.proofs.insert(key, (epoch, now));
    }

    /// Spends this channel's proof, if one waits that was checked under the current count less than `WORK_IDLE` ago.
    fn take_proof(&mut self, device: &str, session: &str, now: Instant) -> bool {
        let Some((epoch, at)) = self.proofs.remove(&(device.to_owned(), work_binding(device, session))) else { return false };
        epoch == self.epoch && now.checked_duration_since(at).is_some_and(|gone| gone < WORK_IDLE)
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
    /// began under: an act that finished after its phone was narrowed and restored must not skip the passkey. Since item
    /// 206b a grace is only begun by a passkey answer this shell checked for a Work act on this very channel (`prove`),
    /// and otherwise only renewed while it still holds, so a page that says an act was done can keep a grace going but
    /// never start one the person did not prove.
    pub fn renew(&mut self, device: &str, session: &str, epoch: u64, now: Instant) -> bool {
        if epoch != self.epoch
            || !self.grants.as_ref().and_then(|g| g.get(device)).is_some_and(|g| g.level == Level::Work) {
            return false;
        }
        let active = self.in_grace(device, session, now);
        // Always consume any pending Work proof on an authorized renewal, even when grace is already active, so a proof
        // from a Work act during active grace cannot survive grace eviction and start grace again later.
        let proved = self.take_proof(device, session, now);
        if !active && !proved {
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

    /// A channel's grace, proofs, in-flight verifications and open Work challenges never outlive it: closing the channel
    /// drops every one bound to `(device, session)` without touching other channels or chat asks.
    pub fn end(&mut self, device: &str, session: &str) {
        let request_id = work_binding(device, session);
        self.graces.remove(&(device.to_owned(), session.to_owned()));
        self.proofs.remove(&(device.to_owned(), request_id.clone()));
        self.challenges.revoke_request(device, &request_id);
        self.pending.retain(|_, (d, r)| d != device || r != &request_id);
    }

    /// Forgets every channel's grace, every open challenge and every proof: the switch went off, or the page built its
    /// server again and every channel it knew is gone.
    pub fn reset(&mut self) {
        self.graces.clear();
        self.challenges.clear();
        self.proofs.clear();
        self.pending.clear();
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

/// The app's one gate as a lock, for what checks a passkey answer in the shell itself (item 206i, `remote_sim_acts.rs`).
pub fn gate_lock() -> &'static Mutex<Option<Gate>> {
    &GATE
}

fn with<T>(run: impl FnOnce(&mut Gate) -> T) -> T {
    let mut held = gate();
    run(held.get_or_insert_with(Gate::new))
}

/// Called by `remote_keys.rs` with the record each time it reads one or writes one.
#[cfg(any(target_os = "macos", test))]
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

fn wall_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// The page built its server (item 206b): answers are checked from now on against the relying party of the API origin the
/// shell kept when the switch turned on (item 206d, `remote_relay::kept_origin`), never one the page names, and every
/// challenge the last server issued is spent. `off` with no origin kept (the switch off), and `invalid` for one that is not
/// an origin a phone's page lives at.
#[tauri::command]
pub fn remote_passkey_begin(webview: tauri::Webview) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    let origin = crate::remote_relay::kept_origin().ok_or(crate::remote_channel::word::OFF)?;
    let rp = Rp::of_origin(&origin).ok_or("invalid")?;
    with(|g| g.begin(rp));
    Ok(())
}

/// Draws a fresh 32-byte nonce outside the gate lock before issuing a challenge, returning `busy` if the system RNG
/// fails so no zeroed array exists prior to filling (CodeQL `rust/hard-coded-cryptographic-value`, alert #75). Both
/// clocks are sampled after acquiring the lock so challenge expiry and cleanup use post-wait timestamps.
fn issue_with_nonce_source(
    lock: &Mutex<Option<Gate>>,
    binding: Binding,
    draw: impl FnOnce() -> Option<[u8; 32]>,
    now: impl FnOnce() -> Instant,
    wall: impl FnOnce() -> u64,
) -> Result<Issued, &'static str> {
    let nonce = draw().ok_or("busy")?;
    let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
    held.get_or_insert_with(Gate::new).issue(binding, nonce, now(), wall())
}

/// A new challenge for one decision, from the system's own generator: its id (the nonce) and when it expires. `busy`
/// while the Mac's or this device's share is full or the RNG cannot answer, `invalid` for a binding it cannot bind,
/// `unknown_device` for a phone not kept.
#[tauri::command]
pub fn remote_passkey_issue(binding: Binding) -> Result<Issued, String> {
    issue_with_nonce_source(&GATE, binding, crate::remote_door::random32, Instant::now, wall_ms).map_err(String::from)
}

/// What a checked answer was bound to, and its counter, as the page is told.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Verified {
    pub binding: Binding,
    pub sign_count: u32,
}

/// Checks a phone's passkey answer against its own record's passkey, spending its challenge, and stores a counter that
/// moved on in the keychain before saying yes; otherwise the page's word for why not (`DecisionChallenges.verify`'s, and
/// `counter` for one the keychain would not take). Runs on a blocking worker so keychain access never blocks Tauri's
/// main thread. Nothing of the answer is logged.
#[tauri::command]
pub async fn remote_passkey_verify(device: String, answer: Answer) -> Result<Verified, String> {
    verify_on_worker(&GATE, device, answer, |device, count| {
        crate::remote_keys::store_answer_count(device, wall_ms(), count)
    })
    .await
    .map_err(String::from)
}

/// Runs verification and its blocking counter store on Tauri's blocking worker pool so a slow or prompted keychain write
/// never blocks the UI thread, mapping a worker failure to the fixed refusal word `unknown`.
async fn verify_on_worker<L, S>(lock: L, device: String, answer: Answer, store: S) -> Result<Verified, &'static str>
where
    L: std::ops::Deref<Target = Mutex<Option<Gate>>> + Send + 'static,
    S: FnOnce(&str, u32) -> Result<(), String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let checked = check_answer(&lock, &device, &answer)?;
        finish_answer(&lock, checked, |count| store(&device, count))
    })
    .await
    .map_err(|_| "unknown")?
}

/// What a checked answer was bound to, its counter, the count of grants it was checked under, and its in-flight ticket.
pub(crate) type Checked = (Binding, u32, u64, u64);

/// Removes an in-flight ticket if `finish_answer` exits early or panics while the counter store runs outside the lock.
struct PendingGuard<'a> {
    lock: &'a Mutex<Option<Gate>>,
    ticket: Option<u64>,
}

impl Drop for PendingGuard<'_> {
    fn drop(&mut self) {
        if let Some(ticket) = self.ticket.take() {
            let mut held = self.lock.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(gate) = held.as_mut() {
                gate.pending.remove(&ticket);
            }
        }
    }
}

/// The first half of `remote_passkey_verify`: the answer checked against the passkey the gate learned, under its lock,
/// and recorded in `pending` so any invalidation before the counter store finishes cancels it.
pub(crate) fn check_answer(lock: &Mutex<Option<Gate>>, device: &str, answer: &Answer) -> Result<Checked, &'static str> {
    let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
    let gate = held.get_or_insert_with(Gate::new);
    let (binding, sign_count, epoch) = gate.verify(answer, device, Instant::now())?;
    let ticket = gate.begin_pending(&binding);
    Ok((binding, sign_count, epoch, ticket))
}

/// The second half: the counter stored, then the answer noted as proved if nothing invalidated it while the store ran.
/// The store runs outside the gate's lock, since the write learns the record again (`remote_keys::change`) and that
/// takes it, so the check above and this store are not one step. Two answers from one phone checked against the same
/// stored count could both reach here (item 206b-f). What makes it atomic is the store: it reads the count again inside
/// the keychain's one read-and-write and refuses a nonzero counter that does not move on (`with_answer_count`), so the
/// second is refused. It is called for every answer, a passkey that never counts (0 each time) included, so no answer
/// is let through on a cached count alone. If the channel closed, the device was revoked or narrowed, or the server
/// reset while the store ran, the ticket is gone and the answer is refused with no proof recorded.
pub(crate) fn finish_answer(
    lock: &Mutex<Option<Gate>>,
    (binding, sign_count, epoch, ticket): Checked,
    store: impl FnOnce(u32) -> Result<(), String>,
) -> Result<Verified, &'static str> {
    let mut guard = PendingGuard { lock, ticket: Some(ticket) };
    store(sign_count).map_err(|_| "counter")?;
    // Disarm before acquiring the gate lock so Drop never attempts to re-enter the same mutex.
    let ticket = guard.ticket.take();
    let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
    let gate = held.get_or_insert_with(Gate::new);
    if !ticket.is_some_and(|t| gate.pending.remove(&t).is_some()) {
        return Err("unknown");
    }
    gate.prove(&binding, epoch, Instant::now());
    Ok(Verified { binding, sign_count })
}

/// Spends, unchecked, the challenge a refused answer names when it waits for this device (item 108m).
#[tauri::command]
pub fn remote_passkey_spend(id: String, device: String) -> bool {
    with(|g| g.spend(&id, &device))
}

/// Drops every challenge that waits for this device, and what it proved (Unpair).
#[tauri::command]
pub fn remote_passkey_revoke(device: String) -> usize {
    with(|g| g.revoke(&device))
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

    /// Notes a checked passkey answer to a Work act on this channel, as `remote_passkey_verify` does once it holds.
    fn prove(g: &mut Gate, device: &str, session: &str, now: Instant) {
        let binding = Binding { device_id: device.into(), request_id: work_binding(device, session), revision: 1, option_id: "o".into() };
        g.prove(&binding, g.epoch(), now);
    }

    /// A Work act proved by the passkey and then done: the renewal after it begins the channel's grace.
    fn start(g: &mut Gate, device: &str, session: &str, now: Instant) -> bool {
        prove(g, device, session, now);
        g.renew(device, session, g.epoch(), now)
    }

    /// A device whose record holds a stand-in authenticator's real passkey.
    fn keyed(id: &str, level: Level, a: &crate::remote_passkey::testing::Authenticator) -> Device {
        let mut d = device(id, level, false, false);
        d.credential_id = crate::remote_keys::b64url(&a.passkey.credential_id);
        d.public_key = crate::remote_keys::b64url(&a.passkey.public_key);
        d.sign_count = a.passkey.sign_count;
        d
    }

    /// Draws a fresh 32-byte nonce from the system's random generator so tests never pass hard-coded nonces into the gate.
    fn random_nonce() -> [u8; 32] {
        crate::remote_door::random32().expect("the system's random source")
    }

    /// The page reads a Work act's binding as `JSON.stringify(["machine-work", JSON.stringify([device, session])])`.
    #[test]
    fn the_work_binding_is_the_pages() {
        assert_eq!(work_binding(A, "7"), format!(r#"["machine-work","[\"{A}\",\"7\"]"]"#));
    }

    /// A page that says an act was done can keep a grace going, but never begin one: only a passkey answer this shell
    /// checked for a Work act on that very channel does, once, and only under the count it was checked at.
    #[test]
    fn only_a_passkey_the_shell_checked_begins_a_grace() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false)]);
        let t0 = Instant::now();
        assert!(!g.renew(A, "1", g.epoch(), t0), "no proof, no grace");
        assert!(!g.in_grace(A, "1", t0));
        // A proof for another channel, or for an Allow, begins nothing here.
        prove(&mut g, A, "2", t0);
        let allow = Binding { device_id: A.into(), request_id: r#"["chat-1","ask-1"]"#.into(), revision: 1, option_id: "once".into() };
        g.prove(&allow, g.epoch(), t0);
        assert!(!g.renew(A, "1", g.epoch(), t0));
        // This channel's proof begins it, and is spent: once the grace lapses a page's word cannot begin it again.
        prove(&mut g, A, "1", t0);
        assert!(g.renew(A, "1", g.epoch(), t0));
        assert!(g.renew(A, "1", g.epoch(), t0 + Duration::from_secs(60)), "renewed while it holds");
        let later = t0 + Duration::from_secs(60) + WORK_IDLE;
        assert!(!g.in_grace(A, "1", later));
        assert!(!g.renew(A, "1", g.epoch(), later));
        // A proof checked before a grant changed, or past the grace's length, begins nothing.
        let mut g = gate_with(vec![device(A, Level::Work, false, false)]);
        prove(&mut g, A, "1", t0);
        g.learn(&doc(vec![device(A, Level::Work, true, false)]));
        assert!(!g.renew(A, "1", g.epoch(), t0));
        prove(&mut g, A, "1", t0);
        assert!(!g.renew(A, "1", g.epoch(), t0 + WORK_IDLE));
        // Nor one from before the channel ended, or before a reset.
        prove(&mut g, A, "1", t0);
        g.end(A, "1");
        assert!(!g.renew(A, "1", g.epoch(), t0));
        prove(&mut g, A, "1", t0);
        g.reset();
        assert!(!g.renew(A, "1", g.epoch(), t0));
        // A phone below Work proves nothing.
        let mut g = gate_with(vec![device(B, Level::Answer, false, false)]);
        prove(&mut g, B, "1", t0);
        assert!(g.proofs.is_empty());
    }

    /// The whole road in the shell: a challenge issued for a Work act, answered with the record's own passkey, proves the
    /// channel; the same answer again, another phone's key or a phone not kept proves nothing.
    #[test]
    fn a_challenge_issued_and_answered_here_checks_against_the_records_passkey() {
        use crate::remote_passkey::testing::{assertion, authenticator, rp, Shape};
        use crate::remote_passkey::decision_challenge;
        let phone = authenticator(0xc1, 0);
        let mut g = gate_with(vec![keyed(A, Level::Work, &phone)]);
        let t0 = Instant::now();
        let binding = Binding { device_id: A.into(), request_id: work_binding(A, "1"), revision: 1, option_id: "answer:x".into() };
        // A phone the shell does not keep is issued nothing.
        assert_eq!(g.issue(Binding { device_id: B.into(), ..binding.clone() }, random_nonce(), t0, 0), Err("unknown_device"));
        // Before the page names its server's origin, no answer is right.
        let n_origin = random_nonce();
        let issued = g.issue(binding.clone(), n_origin, t0, 0).unwrap();
        let signed = assertion(&phone, &decision_challenge(&n_origin, &binding).unwrap(), &Shape { origin: Some("https://manut.xyz"), ..Shape::default() });
        assert_eq!(g.verify(&signed.answer(&issued.id, &binding), A, t0).map(|v| v.1), Err("wrong_origin"));
        g.begin(rp());
        let n_ok = random_nonce();
        let issued = g.issue(binding.clone(), n_ok, t0, 0).unwrap();
        let signed = assertion(&phone, &decision_challenge(&n_ok, &binding).unwrap(), &Shape::default());
        let answer = signed.answer(&issued.id, &binding);
        let (bound, count, epoch) = g.verify(&answer, A, t0).unwrap();
        assert_eq!((bound.clone(), count), (binding.clone(), 0));
        assert_eq!(g.verify(&answer, A, t0).map(|v| v.1), Err("unknown"));
        g.prove(&bound, epoch, t0);
        assert!(g.renew(A, "1", g.epoch(), t0));
        // Another phone's key, sent as this phone's, is checked against this phone's record and fails.
        let thief = authenticator(0xc1, 0);
        let n_forged = random_nonce();
        let issued = g.issue(binding.clone(), n_forged, t0, 0).unwrap();
        let forged = assertion(&thief, &decision_challenge(&n_forged, &binding).unwrap(), &Shape::default());
        assert_eq!(g.verify(&forged.answer(&issued.id, &binding), A, t0).map(|v| v.1), Err("bad_signature"));
        // Unpaired while its answer was on its way, its challenge is gone.
        let n_late = random_nonce();
        let issued = g.issue(binding.clone(), n_late, t0, 0).unwrap();
        g.learn(&doc(vec![]));
        let late = assertion(&phone, &decision_challenge(&n_late, &binding).unwrap(), &Shape::default());
        assert_eq!(g.verify(&late.answer(&issued.id, &binding), A, t0).map(|v| v.1), Err("unknown"));
    }

    /// `issue_with_nonce_source` draws distinct non-zero 32-byte nonces outside the gate lock, samples both clocks only
    /// after acquiring the lock, and fails closed with `busy` without sampling clocks or storing a challenge on RNG error.
    #[test]
    fn issue_with_nonce_source_draws_fresh_nonces_and_fails_closed_on_rng_error() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::{mpsc, Arc};
        let lock = Arc::new(Mutex::new(Some(gate_with(vec![device(A, Level::Work, false, false)]))));
        let t0 = Instant::now();
        let binding = Binding { device_id: A.into(), request_id: work_binding(A, "1"), revision: 1, option_id: "once".into() };
        assert_eq!(
            issue_with_nonce_source(
                &lock,
                binding.clone(),
                || None,
                || panic!("monotonic clock must not be sampled on RNG error"),
                || panic!("wall clock must not be sampled on RNG error"),
            ),
            Err("busy"),
        );
        assert_eq!(lock.lock().unwrap().as_ref().unwrap().challenges.len(), 0);

        // Hold the gate lock on another thread until `draw` completes so this proves nonce generation runs outside the
        // lock and both clocks are sampled only after the lock is acquired.
        let (locked_tx, locked_rx) = mpsc::channel();
        let (drawn_tx, drawn_rx) = mpsc::channel();
        let unlocked = Arc::new(AtomicBool::new(false));
        let holder = {
            let lock = Arc::clone(&lock);
            let unlocked = Arc::clone(&unlocked);
            std::thread::spawn(move || {
                let guard = lock.lock().unwrap();
                locked_tx.send(()).unwrap();
                drawn_rx.recv().unwrap();
                unlocked.store(true, Ordering::Release);
                drop(guard);
            })
        };
        locked_rx.recv().unwrap();
        let first = issue_with_nonce_source(
            &lock,
            binding.clone(),
            || {
                let nonce = crate::remote_door::random32();
                drawn_tx.send(()).unwrap();
                nonce
            },
            || {
                assert!(unlocked.load(Ordering::Acquire), "monotonic clock must be sampled after acquiring the gate lock");
                t0
            },
            || {
                assert!(unlocked.load(Ordering::Acquire), "wall clock must be sampled after acquiring the gate lock");
                0
            },
        )
        .unwrap();
        holder.join().unwrap();

        let second = issue_with_nonce_source(&lock, binding, crate::remote_door::random32, || t0, || 0).unwrap();
        assert_ne!(first.id, second.id);
        let first_bytes = crate::remote_keys::from_b64url(&first.id).unwrap();
        let second_bytes = crate::remote_keys::from_b64url(&second.id).unwrap();
        assert_eq!(first_bytes.len(), 32);
        assert_eq!(second_bytes.len(), 32);
        assert!(first_bytes.iter().any(|&b| b != 0));
        assert!(second_bytes.iter().any(|&b| b != 0));
    }

    /// Two answers from one phone carrying the same counter, both checked against the same stored count before either is
    /// stored (as they could be if these commands ever ran at once), cannot both succeed: the store reads the count again
    /// and refuses the one that does not move on, in either order (item 206b-f). Each store writes a stand-in record and
    /// teaches the gate from it, as `remote_keys::change` does with the keychain's.
    #[test]
    fn two_answers_with_the_same_counter_cannot_both_succeed() {
        use crate::remote_passkey::decision_challenge;
        use crate::remote_passkey::testing::{assertion, authenticator, rp, Shape};
        use std::cell::RefCell;
        for first_stored in [0usize, 1] {
            let phone = authenticator(0xc1, 5);
            let record = RefCell::new(doc(vec![keyed(A, Level::Work, &phone)]));
            let lock: Mutex<Option<Gate>> = Mutex::new(Some(gate_with(record.borrow().devices.clone())));
            let t0 = Instant::now();
            lock.lock().unwrap().as_mut().unwrap().begin(rp());
            // Two Allows on two asks, each with its own challenge, both signed with the phone's next counter, 6.
            let answers: Vec<Answer> = [7u8, 8]
                .into_iter()
                .map(|ask| {
                    let nonce = random_nonce();
                    let binding = Binding { device_id: A.into(), request_id: format!(r#"["chat-1","ask-{ask}"]"#), revision: 1, option_id: "once".into() };
                    let issued = lock.lock().unwrap().as_mut().unwrap().issue(binding.clone(), nonce, t0, 0).unwrap();
                    let shape = Shape { sign_count: Some(6), ..Shape::default() };
                    assertion(&phone, &decision_challenge(&nonce, &binding).unwrap(), &shape).answer(&issued.id, &binding)
                })
                .collect();
            let mut checked: Vec<Option<Checked>> = Vec::new();
            for answer in &answers {
                checked.push(Some(check_answer(&lock, A, answer).expect("both pass the check against the stored 5")));
            }
            let store = |count: u32| -> Result<(), String> {
                let next = crate::remote_keys::with_answer_count(record.borrow().clone(), A, 1, count)?;
                lock.lock().unwrap().as_mut().unwrap().learn(&next);
                *record.borrow_mut() = next;
                Ok(())
            };
            let second = 1 - first_stored;
            let a = finish_answer(&lock, checked[first_stored].take().unwrap(), store);
            let b = finish_answer(&lock, checked[second].take().unwrap(), store);
            assert_eq!(a.map(|v| v.sign_count), Ok(6));
            assert_eq!(b.map(|v| v.sign_count), Err("counter"), "the same counter is not taken twice");
            assert_eq!(record.borrow().devices[0].sign_count, 6);
            assert!(lock.lock().unwrap().as_ref().unwrap().pending.is_empty());
        }
    }

    /// `verify_on_worker` runs the blocking counter store off the caller's thread so keychain I/O never blocks Tauri's
    /// main thread, serialises two concurrent calls carrying the same nonzero counter so only one succeeds, and maps a
    /// worker panic to `unknown` while cleaning up the in-flight ticket.
    #[test]
    fn verify_on_worker_runs_off_the_callers_thread_and_handles_concurrent_same_counter() {
        use crate::remote_passkey::decision_challenge;
        use crate::remote_passkey::testing::{assertion, authenticator, rp, Shape};
        use std::sync::{Arc, Barrier};
        let phone = authenticator(0xc1, 5);
        let record = Arc::new(Mutex::new(doc(vec![keyed(A, Level::Work, &phone)])));
        let lock = Arc::new(Mutex::new(Some(gate_with(record.lock().unwrap().devices.clone()))));
        lock.lock().unwrap().as_mut().unwrap().begin(rp());

        // Single call: prove the blocking store runs on a worker thread rather than the caller's thread.
        let caller = std::thread::current().id();
        let binding = Binding { device_id: A.into(), request_id: r#"["chat-1","ask-off-main"]"#.into(), revision: 1, option_id: "once".into() };
        let n_single = random_nonce();
        let issued = lock.lock().unwrap().as_mut().unwrap().issue(binding.clone(), n_single, Instant::now(), 0).unwrap();
        let answer = assertion(&phone, &decision_challenge(&n_single, &binding).unwrap(), &Shape { sign_count: Some(6), ..Shape::default() })
            .answer(&issued.id, &binding);
        let worker_thread = Arc::new(Mutex::new(None));
        let got = {
            let record = Arc::clone(&record);
            let lock_for_store = Arc::clone(&lock);
            let worker_thread = Arc::clone(&worker_thread);
            tauri::async_runtime::block_on(verify_on_worker(Arc::clone(&lock), A.into(), answer, move |dev, count| {
                *worker_thread.lock().unwrap() = Some(std::thread::current().id());
                let mut rec = record.lock().unwrap();
                let next = crate::remote_keys::with_answer_count(rec.clone(), dev, 1, count)?;
                lock_for_store.lock().unwrap().as_mut().unwrap().learn(&next);
                *rec = next;
                Ok(())
            }))
        };
        assert_eq!(got.map(|v| v.sign_count), Ok(6));
        assert_ne!(*worker_thread.lock().unwrap(), Some(caller), "store must run off the caller's thread");
        assert!(lock.lock().unwrap().as_ref().unwrap().pending.is_empty());

        // Two concurrent calls carrying the same nonzero counter (7 against stored 6): synchronize both inside `store`
        // after both pass `check_answer`, so the atomic store check must admit exactly one and refuse the other.
        let answers: Vec<Answer> = [12u8, 13]
            .into_iter()
            .map(|ask| {
                let nonce = random_nonce();
                let b = Binding { device_id: A.into(), request_id: format!(r#"["chat-1","ask-race-{ask}"]"#), revision: 1, option_id: "once".into() };
                let issued = lock.lock().unwrap().as_mut().unwrap().issue(b.clone(), nonce, Instant::now(), 0).unwrap();
                assertion(&phone, &decision_challenge(&nonce, &b).unwrap(), &Shape { sign_count: Some(7), ..Shape::default() })
                    .answer(&issued.id, &b)
            })
            .collect();
        let barrier = Arc::new(Barrier::new(2));
        let (r1, r2) = tauri::async_runtime::block_on(async {
            let spawn_one = |answer: Answer| {
                let lock = Arc::clone(&lock);
                let lock_for_store = Arc::clone(&lock);
                let record = Arc::clone(&record);
                let barrier = Arc::clone(&barrier);
                tauri::async_runtime::spawn(verify_on_worker(lock, A.into(), answer, move |dev, count| {
                    barrier.wait();
                    let mut rec = record.lock().unwrap();
                    let next = crate::remote_keys::with_answer_count(rec.clone(), dev, 2, count)?;
                    lock_for_store.lock().unwrap().as_mut().unwrap().learn(&next);
                    *rec = next;
                    Ok(())
                }))
            };
            let h1 = spawn_one(answers[0].clone());
            let h2 = spawn_one(answers[1].clone());
            (h1.await.unwrap(), h2.await.unwrap())
        });
        let outcomes = [r1.map(|v| v.sign_count), r2.map(|v| v.sign_count)];
        assert_eq!(outcomes.iter().filter(|r| **r == Ok(7)).count(), 1);
        assert_eq!(outcomes.iter().filter(|r| **r == Err("counter")).count(), 1);
        assert_eq!(record.lock().unwrap().devices[0].sign_count, 7);
        assert!(lock.lock().unwrap().as_ref().unwrap().pending.is_empty());

        // A worker panic never leaks its message and still drops the in-flight ticket via `PendingGuard`.
        let panic_binding = Binding { device_id: A.into(), request_id: r#"["chat-1","ask-panic"]"#.into(), revision: 1, option_id: "once".into() };
        let n_panic = random_nonce();
        let issued = lock.lock().unwrap().as_mut().unwrap().issue(panic_binding.clone(), n_panic, Instant::now(), 0).unwrap();
        let answer = assertion(&phone, &decision_challenge(&n_panic, &panic_binding).unwrap(), &Shape { sign_count: Some(8), ..Shape::default() })
            .answer(&issued.id, &panic_binding);
        let panicked = tauri::async_runtime::block_on(verify_on_worker(Arc::clone(&lock), A.into(), answer, |_, _| {
            panic!("simulated keychain panic");
        }));
        assert_eq!(panicked.map(|v| v.sign_count), Err("unknown"));
        assert!(lock.lock().unwrap().as_ref().unwrap().pending.is_empty());
    }

    /// Closing a channel, revoking or narrowing a device, resetting or starting a new server while the counter store runs
    /// off-thread cancels the in-flight verification so it returns `unknown` and records no Work proof. Closing another
    /// channel leaves it intact, and the in-flight map never grows past `PENDING_MAX`.
    #[test]
    fn in_flight_work_verify_cannot_prove_after_channel_end_or_invalidation() {
        use crate::remote_passkey::decision_challenge;
        use crate::remote_passkey::testing::{assertion, authenticator, rp, Shape};
        use std::sync::{mpsc, Arc};

        let run_interleaved = |invalidate: fn(&mut Gate), expect_ok: bool| {
            let phone = authenticator(0xc1, 1);
            let lock = Arc::new(Mutex::new(Some(gate_with(vec![keyed(A, Level::Work, &phone)]))));
            lock.lock().unwrap().as_mut().unwrap().begin(rp());
            let binding = Binding { device_id: A.into(), request_id: work_binding(A, "1"), revision: 1, option_id: "answer:x".into() };
            let n_interleaved = random_nonce();
            let issued = lock.lock().unwrap().as_mut().unwrap().issue(binding.clone(), n_interleaved, Instant::now(), 0).unwrap();
            let answer = assertion(&phone, &decision_challenge(&n_interleaved, &binding).unwrap(), &Shape { sign_count: Some(2), ..Shape::default() })
                .answer(&issued.id, &binding);
            let (entered_tx, entered_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            let result = tauri::async_runtime::block_on(async {
                let handle = tauri::async_runtime::spawn(verify_on_worker(Arc::clone(&lock), A.into(), answer, move |_, _| {
                    entered_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                    Ok(())
                }));
                entered_rx.recv().unwrap();
                {
                    let mut held = lock.lock().unwrap();
                    invalidate(held.as_mut().unwrap());
                }
                release_tx.send(()).unwrap();
                handle.await.unwrap()
            });
            let mut held = lock.lock().unwrap();
            let gate = held.as_mut().unwrap();
            assert!(gate.pending.is_empty());
            if expect_ok {
                assert_eq!(result.map(|v| v.sign_count), Ok(2));
                assert!(gate.renew(A, "1", gate.epoch(), Instant::now()));
            } else {
                assert_eq!(result.map(|v| v.sign_count), Err("unknown"));
                assert!(gate.proofs.is_empty());
                assert!(!gate.renew(A, "1", gate.epoch(), Instant::now()));
            }
        };

        // Ending the same channel, revoking the device, resetting, starting a new server or narrowing mid-store all cancel.
        run_interleaved(|g| g.end(A, "1"), false);
        run_interleaved(|g| { g.revoke(A); }, false);
        run_interleaved(|g| g.reset(), false);
        run_interleaved(|g| g.begin(rp()), false);
        run_interleaved(|g| g.learn(&doc(vec![device(A, Level::Answer, false, false)])), false);
        // Ending another channel on the same phone does not cancel channel "1"'s verification.
        run_interleaved(|g| g.end(A, "2"), true);

        // `PENDING_MAX` + 1: overflowing the in-flight bound drops the oldest ticket and fails it closed.
        let phone = authenticator(0xc2, 0);
        let lock: Mutex<Option<Gate>> = Mutex::new(Some(gate_with(vec![keyed(A, Level::Work, &phone)])));
        let binding = Binding { device_id: A.into(), request_id: work_binding(A, "overflow"), revision: 1, option_id: "o".into() };
        let (first_ticket, epoch) = {
            let mut held = lock.lock().unwrap();
            let g = held.as_mut().unwrap();
            let first = g.begin_pending(&binding);
            for _ in 0..PENDING_MAX {
                g.begin_pending(&binding);
            }
            assert_eq!(g.pending.len(), PENDING_MAX);
            (first, g.epoch())
        };
        let evicted = finish_answer(&lock, (binding, 0, epoch, first_ticket), |_| Ok(()));
        assert_eq!(evicted.map(|v| v.sign_count), Err("unknown"));
        assert!(lock.lock().unwrap().as_ref().unwrap().proofs.is_empty());
    }

    /// A renewal during active grace consumes any pending Work proof instead of leaving it behind, so evicting the
    /// grace entry afterwards cannot restart grace from that already-used proof, while active grace still renews without
    /// a proof.
    #[test]
    fn renew_spends_a_pending_work_proof_even_while_grace_is_active() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false)]);
        let t0 = Instant::now();
        assert!(start(&mut g, A, "1", t0));
        // A Work act requiring a passkey during active grace records a proof; the renewal after it must spend it.
        let t1 = t0 + Duration::from_secs(60);
        prove(&mut g, A, "1", t1);
        assert!(g.in_grace(A, "1", t1));
        assert!(g.renew(A, "1", g.epoch(), t1));
        assert!(g.proofs.is_empty(), "pending Work proof must be spent on renewal during active grace");
        // Active grace still renews normally when no proof is waiting.
        assert!(g.renew(A, "1", g.epoch(), t1 + Duration::from_secs(30)));
        // Evict channel "1" from the bounded grace map before `t1 + WORK_IDLE` expires.
        for n in 2..=(GRACES_MAX + 1) {
            assert!(start(&mut g, A, &n.to_string(), t1 + Duration::from_secs(40) + Duration::from_millis(n as u64)));
        }
        let t2 = t1 + Duration::from_secs(120);
        assert!(!g.in_grace(A, "1", t2));
        assert!(!g.renew(A, "1", g.epoch(), t2), "an already-used proof cannot restart grace after eviction");
    }

    /// Closing a channel revokes its open Work challenges so an outstanding answer cannot create a proof for the closed
    /// channel, while leaving other channels' Work challenges and chat ask challenges untouched.
    #[test]
    fn ending_a_channel_revokes_its_pending_work_challenges_and_nothing_else() {
        use crate::remote_passkey::decision_challenge;
        use crate::remote_passkey::testing::{assertion, authenticator, rp, Shape};
        let phone_a = authenticator(0xc1, 0);
        let phone_b = authenticator(0xc2, 0);
        let mut g = gate_with(vec![keyed(A, Level::Work, &phone_a), keyed(B, Level::Work, &phone_b)]);
        let t0 = Instant::now();
        g.begin(rp());
        let issue_signed = |g: &mut Gate, phone: &crate::remote_passkey::testing::Authenticator, binding: &Binding| {
            let nonce = random_nonce();
            let issued = g.issue(binding.clone(), nonce, t0, 0).unwrap();
            assertion(phone, &decision_challenge(&nonce, binding).unwrap(), &Shape::default()).answer(&issued.id, binding)
        };
        let closed_b = Binding { device_id: A.into(), request_id: work_binding(A, "1"), revision: 1, option_id: "answer:x".into() };
        let other_chan_b = Binding { device_id: A.into(), request_id: work_binding(A, "2"), revision: 1, option_id: "answer:x".into() };
        let allow_b = Binding { device_id: A.into(), request_id: r#"["chat-1","ask-1"]"#.into(), revision: 1, option_id: "once".into() };
        let other_dev_b = Binding { device_id: B.into(), request_id: work_binding(B, "1"), revision: 1, option_id: "answer:x".into() };
        let closed_1 = issue_signed(&mut g, &phone_a, &closed_b);
        let closed_2 = issue_signed(&mut g, &phone_a, &closed_b);
        let other_chan = issue_signed(&mut g, &phone_a, &other_chan_b);
        let allow_ans = issue_signed(&mut g, &phone_a, &allow_b);
        let other_dev = issue_signed(&mut g, &phone_b, &other_dev_b);

        g.end(A, "1");
        assert_eq!(g.verify(&closed_1, A, t0).map(|v| v.1), Err("unknown"));
        assert_eq!(g.verify(&closed_2, A, t0).map(|v| v.1), Err("unknown"));
        assert!(g.proofs.is_empty());
        assert!(!g.renew(A, "1", g.epoch(), t0));

        // Other channels on A, chat asks on A and channel "1" on B still verify cleanly.
        assert!(g.verify(&other_chan, A, t0).is_ok());
        assert!(g.verify(&allow_ans, A, t0).is_ok());
        assert!(g.verify(&other_dev, B, t0).is_ok());
    }

    /// A phone narrowed loses its open challenges and what it proved; one widened, or learned again unchanged, keeps
    /// them. A reset, a new server and Unpair each spend every challenge they cover.
    #[test]
    fn narrowing_unpairing_a_reset_and_a_new_server_spend_challenges() {
        let mut g = gate_with(vec![device(A, Level::Work, false, false), device(B, Level::Answer, false, false)]);
        let t0 = Instant::now();
        let b = |d: &str, n: &str| Binding { device_id: d.into(), request_id: n.into(), revision: 1, option_id: "o".into() };
        g.issue(b(A, "1"), random_nonce(), t0, 0).unwrap();
        g.issue(b(B, "1"), random_nonce(), t0, 0).unwrap();
        g.learn(&doc(vec![device(A, Level::Work, true, false), device(B, Level::Answer, false, false)]));
        assert_eq!(g.challenges.len(), 2, "widened and unchanged keep theirs");
        g.learn(&doc(vec![device(A, Level::Answer, false, false), device(B, Level::Answer, false, false)]));
        assert_eq!(g.challenges.len(), 1, "narrowed loses its own");
        assert_eq!(g.revoke(B), 1);
        g.issue(b(A, "2"), random_nonce(), t0, 0).unwrap();
        g.reset();
        assert_eq!(g.challenges.len(), 0);
        g.issue(b(A, "3"), random_nonce(), t0, 0).unwrap();
        g.begin(crate::remote_passkey::testing::rp());
        assert_eq!(g.challenges.len(), 0);
        g.issue(b(A, "4"), random_nonce(), t0, 0).unwrap();
        g.learn_none();
        assert_eq!(g.challenges.len(), 0);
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
        assert!(start(&mut g, A, "1", t0));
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
        start(&mut g, A, "1", t0);
        start(&mut g, B, "1", t0);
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
        prove(&mut g, A, "1", t0);
        assert!(!g.renew(A, "1", began, t0));
        assert!(!g.in_grace(A, "1", t0));
        assert!(start(&mut g, A, "1", t0));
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
            start(&mut g, A, &n.to_string(), t0 + Duration::from_millis(n as u64));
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
        assert!(start(&mut g, A, "1", t0));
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
